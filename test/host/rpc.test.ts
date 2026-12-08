// `events_list` over OpenCode 2.4.5's real RPC door, with the synthetic Wispr Flow account the unit tests use.
//
// The page schema carries `pattern` keywords, and OpenCode 2.4.5 refuses to encode an RPC answer against a schema it
// does not trust. `plugin-contract` attaches its Standard Schema validator to every RPC output schema from v0.4.1 on,
// so the page crosses the door. This test drives the built bundle to a successful page, so a contract below v0.4.1
// fails here with `rpc.invalid_output` rather than passing on the refusal paths alone.
import "../support/data-home.ts"
import { ROOT } from "./isolate.ts"
import assert from "node:assert/strict"
import { mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { after, before, describe, test } from "node:test"
import { OpenCode } from "@opencode/sdk"
import type { OpenCodeClient } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import { fakeHost } from "../support/handlers.ts"
import type { Meeting } from "../support/fake.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))
const VERSION = "2.4.5"
const OPTIONS = { accounts: { work: {}, personal: {} } }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The work account's meetings, dated from the run's own clock: one settled three hours ago with attendees, a share
 * link and a summary, one settled five hours ago with none. The source lists a meeting once it started two hours ago
 * and reads 29 days back, so the page stays populated on every day the test runs.
 */
const NOW = Date.now()
const HOUR = 3_600_000
const MEETINGS: readonly Meeting[] = [
  {
    id: "rpc-01",
    title: "Quarterly review",
    start_time: new Date(NOW - 3 * HOUR).toISOString(),
    attendees: [
      { name: "Ada Example", email: "ada@example.test" },
      { name: "Lin Sample" },
    ],
    share_link: "https://notes.example.com/shared/rpc-01",
    has_transcript: true,
    summary: "The quarterly review summary.",
  },
  { id: "rpc-02", title: "Follow-up sync", start_time: new Date(NOW - 5 * HOUR).toISOString(), attendees: [] },
]
/** Seven days back, inside the 29-day window the source reads, so no gap is answered. */
const SINCE = new Date(NOW - 7 * 86_400_000).toISOString()

type Client = Omit<OpenCodeClient, "plugin"> & {
  readonly plugin: ((plugin: Plugin.Plugin) => Promise<void>) & OpenCodeClient["plugin"]
  readonly close: () => Promise<void>
}

async function until(what: string, check: () => Promise<unknown>, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let last: unknown
  for (;;) {
    try {
      if (await check()) return
    } catch (error) {
      last = error
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs} ms waiting until ${what}${last === undefined ? "" : `: ${last instanceof Error ? last.message : String(last)}`}`)
    }
    await sleep(25)
  }
}

/**
 * The shipped bundle, with the synthetic host its unit tests use: one connected MCP server per alias, a signed-in
 * credential for each, and the vendor's `search_meetings` tool over the meetings dated from this run's clock. The
 * bundle's own `setup` runs, so the RPC output schema it registers is the one the installed contract builds.
 */
async function bundledPlugin(): Promise<Plugin.Plugin> {
  const built = ((await import(pathToFileURL(join(root, "dist", "index.js")).href)) as { default: Plugin.Plugin }).default
  const fake = fakeHost({ meetings: { work: MEETINGS, personal: [] } })
  return Plugin.define({
    id: built.id,
    async setup(context) {
      const wrapped = new Proxy(context, {
        get(target, key, receiver) {
          if (key === "options") return OPTIONS
          if (key === "tool") return { ...target.tool, list: async () => await fake.host.tools() }
          if (key === "mcp") return { ...target.mcp, list: async () => ({ data: await fake.host.servers() }) }
          if (key === "integration") {
            return {
              ...target.integration,
              connection: {
                ...target.integration.connection,
                active: async (integrationID: string) => await fake.host.activeConnection(integrationID),
              },
            }
          }
          return Reflect.get(target, key, receiver)
        },
      })
      return built.setup(wrapped as never)
    },
  })
}

describe("events_list over the OpenCode 2.4.5 RPC door", () => {
  const work = join(ROOT, "work")
  const location = { directory: work }
  let client: Client

  before(
    async () => {
      mkdirSync(work, { recursive: true })
      client = (await OpenCode.create({
        plugins: [await bundledPlugin()],
        app: { version: VERSION },
        config: {
          content: JSON.stringify({
            providers: { lmstudio: { settings: { baseURL: "" } }, ollama: { settings: { baseURL: "" } }, vllm: { settings: { baseURL: "" } } },
          }),
          directory: join(ROOT, "config"),
          project: false,
          claude: false,
        },
        database: { path: join(ROOT, "rpc.db") },
        models: { fetch: false },
        fs: { filewatcher: false },
        fetch: (input: Request | string | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return globalThis.fetch(input, init)
          return Promise.reject(new Error(`the host test blocked a fetch to ${url.origin}`))
        },
        log: { level: "error", emit: () => {} },
      })) as unknown as Client
      await until("the Wispr Flow plugin is active", async () => {
        const { data } = await client.plugin.list({ location })
        const entry = data.find((plugin) => plugin.id === "wisprflow")
        if (entry?.state?.status === "failed") throw new Error(`the Wispr Flow plugin failed: ${entry.state.error}`)
        return entry?.state?.status === "active"
      })
    },
    { timeout: 180_000 },
  )

  after(async () => {
    await client?.close().catch(() => undefined)
    rmSync(ROOT, { recursive: true, force: true })
  })

  test("answers a populated page for the signed-in account", { timeout: 60_000 }, async () => {
    const session = await client.session.create({ location, agent: "build" })
    const answer = await client.rpc.call({
      rpcID: "wisprflow",
      method: "events_list",
      input: { sessionID: session.id, input: { source: "wisprflow", account: "work", since: SINCE } },
      location,
    })
    const page = answer.output as { source: string; account: string; events: readonly unknown[]; trust: string }
    assert.equal(page.source, "wisprflow")
    assert.equal(page.account, "work")
    assert.equal(page.trust, "untrusted")
    assert.ok(page.events.length > 0, "the page lists the account's meetings")
    const events = page.events as readonly { external_id?: string; actors?: readonly unknown[]; url?: string | null; text?: string }[]
    const meeting = events.find((event) => event.external_id === "rpc-01")
    assert.ok(meeting, "the settled meeting with every field is listed")
    assert.ok((meeting?.actors ?? []).length > 0, "its attendees are actors")
    assert.equal(meeting?.url, "https://notes.example.com/shared/rpc-01", "its share link crosses the door")
    assert.equal(meeting?.text, "The quarterly review summary.", "its summary crosses the door")
  })
})
