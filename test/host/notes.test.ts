// The built bundle in OpenCode 2.6.7's real embedded host, over real RPC routes with a separate synthetic notes store:
// meeting time and attribution cross the RPC door, a cursor continues in a fresh host, a declined notes edit writes
// nothing and emits no change, and an append whose reply is lost stays spent across a restart while one passage remains.
import "../support/data-home.ts"
import { ROOT } from "./isolate.ts"
import { until } from "../support/until.ts"
import assert from "node:assert/strict"
import { existsSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { after, test } from "node:test"
import { defaultExecutionPath } from "@we-the-rebel-alliance/plugin-contract/execution"
import { BOUNDARY_MEETINGS } from "../support/fake.ts"
import { fakeHost } from "../support/handlers.ts"
import { HOST_VERSION, rpcRefusal, startWisprFlowHost } from "../support/opencode-host.ts"

const entry = fileURLToPath(new URL("../../dist/index.js", import.meta.url))
const FIXED_NOW = Date.parse("2026-11-25T09:00:00.000Z")
const SINCE = "2026-11-01"

after(() => rmSync(ROOT, { recursive: true, force: true }))

type Host = Awaited<ReturnType<typeof startWisprFlowHost>>

async function allowSession(host: Host): Promise<string> {
  const session = await host.client.session.create({
    location: { directory: host.directory },
    agent: "build",
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  return session.id
}

const rpc = (host: Host, method: string, sessionID: string, input: Readonly<Record<string, unknown>>) =>
  host.client.rpc.call({ rpcID: "wisprflow", method, input: { sessionID, input }, location: { directory: host.directory } })

/** A worked fixed-viewer-zone example of an emitted UTC instant, with its offset; not a plugin answer formatter. */
function viewerTime(iso: string, timeZone: string): { readonly local: string; readonly offset: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(new Date(iso))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? ""
  return { local: `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`, offset: part("timeZoneName") }
}

test("fixed DST boundary meeting time, link and summary cross the RPC door, and a cursor continues in a fresh OpenCode host", { timeout: 180_000 }, async () => {
  assert.equal(HOST_VERSION, "2.6.7")
  const root = join(ROOT, "meeting-routes")
  const fake = fakeHost({ meetings: { work: BOUNDARY_MEETINGS, personal: [] } })
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake, clock: FIXED_NOW })
    const session = await allowSession(host)
    const first = await rpc(host, "events_list", session, { source: "wisprflow", account: "work", since: SINCE, limit: 1 })
    const page = first.output as {
      readonly cursor?: string
      readonly more?: boolean
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly text: string; readonly url?: string | null; readonly labels?: readonly string[] }[]
    }
    assert.equal(page.events.length, 1)
    const firstEvent = page.events[0]
    assert.ok(firstEvent !== undefined)
    assert.equal(firstEvent.external_id, "boundary-before")
    assert.equal(firstEvent.occurred_at, "2026-11-01T05:30:00.000Z")
    assert.equal(firstEvent.text, "Summary wording before the clock change.", "the event carries the summary wording")
    assert.equal(firstEvent.url, "https://notes.wisprflow.ai/shared/boundary-before", "the meeting link crosses the door")
    assert.equal(firstEvent.labels?.includes("transcript"), true, "the transcript flag is kept as a label")
    const firstSerialized = JSON.stringify(firstEvent)
    assert.equal(firstSerialized.includes("Exact transcript wording"), false, "transcript wording is not summary text")
    assert.equal(firstSerialized.includes("Private notes"), false, "private notes and content stay out")
    assert.deepEqual(viewerTime(firstEvent.occurred_at, "America/New_York"), { local: "2026-11-01 01:30", offset: "GMT-04:00" })
    assert.ok(typeof page.cursor === "string" && page.cursor.length > 0)
    assert.equal(page.more, true)
    const cursor = page.cursor
    await host.close()
    host = undefined

    host = await startWisprFlowHost({ entry, root, fake, clock: FIXED_NOW })
    const resumedSession = await allowSession(host)
    const next = await rpc(host, "events_list", resumedSession, { source: "wisprflow", account: "work", cursor, limit: 1 })
    const nextPage = next.output as {
      readonly cursor?: string
      readonly more?: boolean
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly text: string; readonly url?: string | null; readonly labels?: readonly string[] }[]
    }
    assert.deepEqual(nextPage.events.map((event) => event.external_id), ["boundary-after"], "the fresh host continues after the first page without repeating it")
    const after = nextPage.events[0]
    assert.ok(after !== undefined)
    assert.equal(after.occurred_at, "2026-11-01T06:30:00.000Z")
    assert.equal(after.text, "Summary wording after the clock change.")
    assert.equal(after.url, "https://notes.wisprflow.ai/shared/boundary-after")
    assert.equal(after.labels?.includes("transcript"), true)
    assert.deepEqual(viewerTime(after.occurred_at, "America/New_York"), { local: "2026-11-01 01:30", offset: "GMT-05:00" })
    assert.ok(typeof nextPage.cursor === "string" && nextPage.cursor.length > 0)
    assert.equal(nextPage.more, true)
    const third = await rpc(host, "events_list", resumedSession, { source: "wisprflow", account: "work", cursor: nextPage.cursor, limit: 1 })
    const thirdPage = third.output as {
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly text: string; readonly url?: string | null; readonly labels?: readonly string[] }[]
    }
    assert.deepEqual(thirdPage.events.map((event) => event.external_id), ["boundary-local-day"])
    const localDay = thirdPage.events[0]
    assert.ok(localDay !== undefined)
    assert.equal(localDay.occurred_at, "2026-11-02T03:30:00.000Z")
    assert.equal(localDay.text, "Summary wording at the local day boundary.")
    assert.equal(localDay.url, "https://notes.wisprflow.ai/shared/boundary-local-day")
    assert.equal(localDay.labels?.includes("transcript"), false)
    assert.deepEqual(viewerTime(localDay.occurred_at, "America/New_York"), { local: "2026-11-01 22:30", offset: "GMT-05:00" })
    assert.equal(JSON.stringify(thirdPage).includes("Exact transcript wording"), false)
  } finally {
    await host?.close()
  }
})

test("the shipped skills registered in the host carry the fixed-viewer-zone conversion and attribution guidance", { timeout: 180_000 }, async () => {
  const root = join(ROOT, "skill-guidance")
  const fake = fakeHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake })
    const skills = await until("the shipped skills are registered", async () => {
      const { data } = await host?.client.skill.list({ location: { directory: host.directory } }) ?? { data: [] }
      const wisprflow = data.find((skill) => skill.id === "wisprflow")
      const brief = data.find((skill) => skill.id === "wisprflow-meeting-brief")
      return wisprflow?.content !== undefined && brief?.content !== undefined ? { wisprflow: wisprflow.content, brief: brief.content } : undefined
    })
    assert.match(skills.wisprflow, /convert each timestamp\s+with the viewer's own time zone, including\s+daylight-saving boundaries/)
    assert.match(skills.wisprflow, /Keep the meeting's\s+share link/)
    assert.match(skills.wisprflow, /provider's summary, not the private notes or the\s+transcript body/)
    assert.match(skills.brief, /a summary is not a transcript, and quote transcript wording only\s+from `view_transcript`, never from a summary/)
    assert.match(skills.brief, /local time converted from Wispr Flow's UTC timestamp with the viewer's own\s+time zone, including daylight-saving boundaries/)
    assert.match(skills.brief, /each\s+meeting's existing share link/)
  } finally {
    await host?.close()
  }
})

test("a declined commit_notes_edit through the host ask writes nothing, leaves notes unchanged and emits no changed event", { timeout: 180_000 }, async () => {
  const root = join(ROOT, "declined-edit")
  const fake = fakeHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake })
    const previewSession = await allowSession(host)
    const notesBefore = fake.state.notes.work?.get("w-01")
    const planned = await rpc(host, "plan_notes_edit", previewSession, { account: "work", meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" })
    const plan = planned.output as { readonly planId?: string; readonly method?: string }
    assert.equal(plan.method, "commit_notes_edit")
    assert.ok(typeof plan.planId === "string" && plan.planId.length > 0)
    assert.equal(fake.calls.length, 0, "the preview called no vendor tool")
    assert.equal(host.emitted.length, 0, "the preview emitted no bus event")
    const askSession = await host.client.session.create({
      location: { directory: host.directory },
      agent: "build",
      permissions: [{ action: "wisprflow.commit_notes_edit", resource: "*", effect: "ask" }],
    })
    const pending = rpcRefusal(() => rpc(host as Host, "commit_notes_edit", askSession.id, { planId: plan.planId }))
    const asked = until(
      "the declined notes edit ask",
      async () => {
        const requests = await host?.client.permission.list({ sessionID: askSession.id }).catch(() => [])
        const request = requests?.find((entry) => entry.action === "wisprflow.commit_notes_edit")
        if (request === undefined) return undefined
        await host?.client.permission.reply({
          sessionID: askSession.id,
          requestID: request.id,
          decision: "reject",
          message: "Synthetic person declined the notes edit.",
        })
        return request.id
      },
      30_000,
    )
    const refused = await pending
    assert.ok((await asked).length > 0)
    assert.equal(refused.code, "PERMISSION_DENIED")
    assert.equal(fake.calls.filter((call) => call.tool === "edit_meeting_notes").length, 0, "declining made no edit write")
    assert.equal(fake.state.notes.work?.get("w-01"), notesBefore, "the independent notes store is unchanged")
    assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0, "declining emitted no changed event")
  } finally {
    await host?.close()
  }
})

test("an applied-then-lost notes append through the host stays spent after restart, keeps one passage, and a new append is separate", { timeout: 240_000 }, async () => {
  const root = join(ROOT, "lost-append")
  const fake = fakeHost({ writeFailAfter: { work: "the connection dropped after the request was sent" } })
  const firstText = "## Prep\n\nSynthetic appended passage through the host."
  const secondText = "## Follow-up\n\nA deliberately new host append."
  const journal = defaultExecutionPath("wisprflow")
  assert.ok(process.env.XDG_DATA_HOME !== undefined && journal.startsWith(process.env.XDG_DATA_HOME), "the default journal is under the temporary data home")
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake })
    const session = await allowSession(host)
    const planned = await rpc(host, "plan_notes_append", session, { account: "work", meeting_id: "w-01", text: firstText })
    const plan = planned.output as { readonly planId?: string }
    assert.ok(typeof plan.planId === "string" && plan.planId.length > 0)
    const lost = await rpcRefusal(() => rpc(host as Host, "commit_notes_append", session, { planId: plan.planId }))
    assert.equal(lost.code, "UNAVAILABLE")
    assert.match(lost.message, /Do not retry automatically/)
    const afterLoss = fake.state.notes.work?.get("w-01") ?? ""
    assert.equal(afterLoss.split(firstText).length - 1, 1, "the provider applied the append once before losing the reply")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1)
    assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0)
    assert.equal(existsSync(journal), true, "the default registrar opened its durable journal under the temporary data home")
    await host.close()
    host = undefined
    assert.equal(existsSync(journal), true, "the journal survives the host restart")
    delete fake.state.failAfter.work

    host = await startWisprFlowHost({ entry, root, fake })
    const freshSession = await allowSession(host)
    const replay = await rpcRefusal(() => rpc(host as Host, "commit_notes_append", freshSession, { planId: plan.planId }))
    assert.equal(replay.code, "PLAN_USED", "the spent plan cannot append again after the restart")
    assert.equal(fake.state.notes.work?.get("w-01"), afterLoss, "the restart replay leaves the notes and one passage alone")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1, "no ambiguous append reached the provider again")
    assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 0)

    const nextPlanned = await rpc(host, "plan_notes_append", freshSession, { account: "work", meeting_id: "w-01", text: secondText })
    const nextPlan = nextPlanned.output as { readonly planId?: string }
    assert.ok(typeof nextPlan.planId === "string" && nextPlan.planId.length > 0)
    const committed = await rpc(host, "commit_notes_append", freshSession, { planId: nextPlan.planId })
    const output = committed.output as { readonly output?: Record<string, unknown> }
    assert.equal(output.output?.["already_present"], undefined)
    const finalNotes = fake.state.notes.work?.get("w-01") ?? ""
    assert.equal(finalNotes.split(firstText).length - 1, 1, "the first appended passage remains once")
    assert.equal(finalNotes.split(secondText).length - 1, 1, "the deliberately new append is a separate passage")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 2, "only the new preview's commit ran a new write")
    assert.equal(host.emitted.filter((entry) => entry.event === "changed").length, 1, "only the successful new commit emitted changed")
  } finally {
    await host?.close()
  }
})
