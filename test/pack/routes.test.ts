// The packed tarball, installed and loaded into the embedded OpenCode 2.6.7 host, over real plugin routes with a
// separate synthetic notes store: meeting time, link and summary attribution, event cursor continuation in a fresh
// host, a declined notes edit, and an applied-then-lost append that stays spent across a restart while one passage remains.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import { defaultExecutionPath } from "@we-the-rebel-alliance/plugin-contract/execution"
import { until } from "../support/until.ts"

const repo = fileURLToPath(new URL("../..", import.meta.url))
const VERSION = "2.6.7"
const HOUR = 3_600_000
const DAY = 24 * HOUR

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", env })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${result.status}):\n${result.stderr}\n${result.stdout}`)
  return result.stdout
}

function isolated(base: string): NodeJS.ProcessEnv {
  const home = join(base, "home")
  const env = {
    HOME: home,
    OPENCODE_TEST_HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    TMPDIR: join(base, "tmp"),
  }
  for (const dir of Object.values(env)) mkdirSync(dir, { recursive: true })
  return env
}

function localDate(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ""
  return `${part("year")}-${part("month")}-${part("day")}`
}

test("the packed tarball serves meeting attribution, cursor continuation, a declined edit and a recovered append", { timeout: 300_000 }, async () => {
  const work = realpathSync(mkdtempSync(join(realpathSync("/tmp"), "wisprflow-pack-routes-")))
  const saved = new Map<string, string | undefined>()
  try {
    run(process.execPath, [join(repo, "scripts", "bundle.mjs")], repo)
    const packed = run("npm", ["pack", "--ignore-scripts", "--pack-destination", work], repo).trim().split("\n").at(-1)
    assert.ok(packed?.endsWith(".tgz"), `npm pack answered ${String(packed)}`)
    if (packed === undefined) throw new Error("npm pack answered no tarball name")
    const project = join(work, "project")
    mkdirSync(project)
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "wisprflow-pack-routes-probe", private: true, type: "module" }))
    run("npm", ["install", join(work, packed), `@opencode/plugin@${VERSION}`, "--ignore-scripts", "--no-audit", "--no-fund"], project)
    const installed = join(project, "node_modules", "@we-the-rebel-alliance", "wisprflow-plugin")
    assert.ok(readdirSync(join(installed, "dist")).includes("index.js"), "the tarball ships dist/index.js")
    const entry = join(installed, "dist", "index.js")

    const hostBase = join(work, "host")
    mkdirSync(hostBase)
    for (const [key, value] of Object.entries(isolated(hostBase))) {
      saved.set(key, process.env[key])
      process.env[key] = value
    }
    const { startWisprFlowHost, rpcRefusal } = await import("../support/opencode-host.ts")
    const { fakeHost } = await import("../support/handlers.ts")

    const now = Date.now()
    const since = new Date(now - 7 * DAY).toISOString()
    const meetings = [
      {
        id: "pack-01",
        title: "Packed earlier synthetic meeting",
        start_time: new Date(now - 5 * HOUR).toISOString(),
        attendees: [{ name: "Ada Example", email: "ada@example.test" }],
        share_link: "https://notes.example.test/shared/pack-01",
        has_transcript: true,
        summary: "Packed synthetic summary wording for pack-01.",
        notes: "Packed private notes for pack-01.",
        transcript: "Packed exact transcript wording for pack-01.",
      },
      {
        id: "pack-02",
        title: "Packed later synthetic meeting",
        start_time: new Date(now - 3 * HOUR).toISOString(),
        attendees: [],
        share_link: "https://notes.example.test/shared/pack-02",
        has_transcript: false,
        summary: "Packed synthetic summary wording for pack-02.",
        transcript: "Packed exact transcript wording for pack-02.",
      },
    ]
    const allow = async (host: { readonly directory: string; readonly client: { readonly session: { create(input: Record<string, unknown>): Promise<{ id: string }> } } }) => {
      const session = await host.client.session.create({
        location: { directory: host.directory },
        agent: "build",
        permissions: [{ action: "*", resource: "*", effect: "allow" }],
      })
      return session.id
    }
    const rpc = (host: { readonly directory: string; readonly client: { readonly rpc: { call(input: Record<string, unknown>): Promise<{ output?: unknown }> } } }, method: string, sessionID: string, input: Record<string, unknown>) =>
      host.client.rpc.call({ rpcID: "wisprflow", method, input: { sessionID, input }, location: { directory: host.directory } })

    let host: Awaited<ReturnType<typeof startWisprFlowHost>> | undefined
    try {
      // Meeting time, link, summary wording and cursor continuation through the packed tarball in a fresh host.
      const eventRoot = join(hostBase, "events")
      const eventFake = fakeHost({ meetings: { work: meetings, personal: [] } })
      host = await startWisprFlowHost({ entry, root: eventRoot, fake: eventFake })
      const session = await allow(host)
      const guidance = await until("the packed skills are registered", async () => {
        const { data } = await host?.client.skill.list({ location: { directory: host.directory } }) ?? { data: [] }
        const brief = data.find((skill) => skill.id === "wisprflow-meeting-brief")
        return brief?.content
      })
      assert.match(guidance, /local time converted from Wispr Flow's UTC timestamp with the viewer's own\s+time zone, including daylight-saving boundaries/)
      assert.match(guidance, /quote transcript wording only\s+from `view_transcript`, never from a summary/)
      assert.match(guidance, /each\s+meeting's existing share link/)
      const first = await rpc(host, "events_list", session, { source: "wisprflow", account: "work", since, limit: 1 })
      const page = first.output as { readonly cursor?: string; readonly more?: boolean; readonly events: readonly { external_id: string; text: string; url?: string | null; labels?: readonly string[]; occurred_at: string }[] }
      assert.equal(page.events[0]?.external_id, "pack-01")
      assert.equal(page.events[0]?.text, "Packed synthetic summary wording for pack-01.")
      assert.equal(page.events[0]?.url, "https://notes.example.test/shared/pack-01")
      assert.equal(page.events[0]?.labels?.includes("transcript"), true)
      assert.equal(JSON.stringify(page).includes("Packed exact transcript wording"), false)
      assert.equal(JSON.stringify(page).includes("Packed private notes"), false)
      const occurred = String(page.events[0]?.occurred_at)
      assert.equal(occurred, new Date(now - 5 * HOUR).toISOString())
      const viewerZone = new Date(occurred).getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago"
      assert.notEqual(localDate(occurred, viewerZone), occurred.slice(0, 10), "the viewer's local day can differ from the UTC date")
      assert.ok(typeof page.cursor === "string" && page.cursor.length > 0)
      assert.equal(page.more, true)
      const cursor = page.cursor
      await host.close()
      host = undefined
      host = await startWisprFlowHost({ entry, root: eventRoot, fake: eventFake })
      const resumed = await rpc(host, "events_list", await allow(host), { source: "wisprflow", account: "work", cursor, limit: 1 })
      const next = resumed.output as { readonly events: readonly { external_id: string; text: string; url?: string | null; labels?: readonly string[] }[] }
      assert.deepEqual(next.events.map((event) => event.external_id), ["pack-02"])
      assert.equal(next.events[0]?.text, "Packed synthetic summary wording for pack-02.")
      assert.equal(next.events[0]?.url, "https://notes.example.test/shared/pack-02")
      assert.equal(next.events[0]?.labels?.includes("transcript"), false)
      await host.close()
      host = undefined

      // A declined edit through the packed tarball writes nothing and emits no changed event.
      const declineRoot = join(hostBase, "decline")
      const declineFake = fakeHost()
      host = await startWisprFlowHost({ entry, root: declineRoot, fake: declineFake })
      const previewSession = await allow(host)
      const before = declineFake.state.notes.work?.get("w-01")
      const planned = await rpc(host, "plan_notes_edit", previewSession, { account: "work", meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" })
      const plan = planned.output as { readonly planId?: string }
      assert.ok(typeof plan.planId === "string" && plan.planId.length > 0)
      const askSession = await host.client.session.create({
        location: { directory: host.directory },
        agent: "build",
        permissions: [{ action: "wisprflow.commit_notes_edit", resource: "*", effect: "ask" }],
      })
      const pending = rpcRefusal(() => rpc(host as never, "commit_notes_edit", askSession.id, { planId: plan.planId }))
      await until(
        "the packed declined edit ask",
        async () => {
          const requests = await host?.client.permission.list({ sessionID: askSession.id }).catch(() => [])
          const request = requests?.find((entry) => entry.action === "wisprflow.commit_notes_edit")
          if (request === undefined) return undefined
          await host?.client.permission.reply({ sessionID: askSession.id, requestID: request.id, decision: "reject", message: "Synthetic decline." })
          return request.id
        },
        30_000,
      )
      const refused = await pending
      assert.equal(refused.code, "PERMISSION_DENIED")
      assert.equal(declineFake.calls.filter((call) => call.tool === "edit_meeting_notes").length, 0)
      assert.equal(declineFake.state.notes.work?.get("w-01"), before)
      assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0)
      await host.close()
      host = undefined

      // An applied-then-lost append through the packed tarball stays spent across restart and a new append is separate.
      const lostRoot = join(hostBase, "lost")
      const lostFake = fakeHost({ writeFailAfter: { work: "the connection dropped after the request was sent" } })
      const firstText = "## Prep\n\nPacked synthetic appended passage."
      const secondText = "## Follow-up\n\nPacked deliberately new append."
      const journal = defaultExecutionPath("wisprflow")
      assert.ok(process.env.XDG_DATA_HOME !== undefined && journal.startsWith(process.env.XDG_DATA_HOME), "the default journal is under the temporary data home")
      host = await startWisprFlowHost({ entry, root: lostRoot, fake: lostFake })
      const lostSession = await allow(host)
      const appendPlan = (await rpc(host, "plan_notes_append", lostSession, { account: "work", meeting_id: "w-01", text: firstText })).output as { planId?: string }
      assert.ok(typeof appendPlan.planId === "string" && appendPlan.planId.length > 0)
      const lost = await rpcRefusal(() => rpc(host as never, "commit_notes_append", lostSession, { planId: appendPlan.planId }))
      assert.equal(lost.code, "UNAVAILABLE")
      assert.match(lost.message, /Do not retry automatically/)
      const afterLoss = lostFake.state.notes.work?.get("w-01") ?? ""
      assert.equal(afterLoss.split(firstText).length - 1, 1)
      assert.equal(lostFake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1)
      assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0)
      assert.equal(existsSync(journal), true, "the packed default registrar opened its durable journal under the temporary data home")
      await host.close()
      host = undefined
      assert.equal(existsSync(journal), true, "the journal survives the packed host restart")
      delete lostFake.state.failAfter.work
      host = await startWisprFlowHost({ entry, root: lostRoot, fake: lostFake })
      const freshSession = await allow(host)
      const replay = await rpcRefusal(() => rpc(host as never, "commit_notes_append", freshSession, { planId: appendPlan.planId }))
      assert.equal(replay.code, "PLAN_USED")
      assert.equal(lostFake.state.notes.work?.get("w-01"), afterLoss)
      assert.equal(lostFake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1)
      assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0)
      const nextPlan = (await rpc(host, "plan_notes_append", freshSession, { account: "work", meeting_id: "w-01", text: secondText })).output as { planId?: string }
      assert.ok(typeof nextPlan.planId === "string" && nextPlan.planId.length > 0)
      const committed = (await rpc(host, "commit_notes_append", freshSession, { planId: nextPlan.planId })).output as { output?: Record<string, unknown> }
      assert.equal(committed.output?.["already_present"], undefined)
      const finalNotes = lostFake.state.notes.work?.get("w-01") ?? ""
      assert.equal(finalNotes.split(firstText).length - 1, 1)
      assert.equal(finalNotes.split(secondText).length - 1, 1)
      assert.equal(lostFake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 2)
      assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 1)
    } finally {
      await host?.close()
    }
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(work, { recursive: true, force: true })
  }
})
