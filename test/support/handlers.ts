/** The handlers, driven through their real entry, against a synthetic MCP host and a fixed clock. */
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest as installed, packageName, version } from "../../src/manifest.ts"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { createProvider, type ConnectionInfo, type Host, type ServerInfo, type ServerStatus, type ToolInfo } from "../../src/provider/client.ts"
import { MEETINGS, NOW, PERSONAL, UPCOMING } from "./fake.ts"
import { wisprflow, type Meeting, type UpcomingEvent } from "./fake.ts"

/** The options the fixture and the T1 host use: two aliases. */
export const OPTIONS = { accounts: { work: {}, personal: {} } } as const

interface HostOptions {
  /** The aliases whose sign-in OpenCode holds; the others answer `needs_auth`. */
  readonly signedIn?: readonly string[]
  /** A server's state by alias; it overrides `signedIn`. */
  readonly status?: Readonly<Record<string, ServerStatus>>
  /** Each alias's meetings; the default is the work fixture and one personal meeting. */
  readonly meetings?: Readonly<Record<string, readonly Meeting[]>>
  readonly pageSize?: number
  /** An alias whose `search_meetings` throws this message, as the vendor's tool can. */
  readonly fail?: Readonly<Record<string, string>>
  /** Each alias's upcoming events; the default is the work fixture, and none for the personal account. */
  readonly upcoming?: Readonly<Record<string, readonly UpcomingEvent[]>>
  /** The answer each write tool returns, by the tool's name; a tool with none answers an `ok` outcome. */
  readonly answers?: Readonly<Record<string, Record<string, unknown>>>
  /** A tool name the server does not list, as a policy or an account setting can turn one off. */
  readonly missing?: readonly string[]
  /** An alias whose write tool throws this message. */
  readonly writeFail?: Readonly<Record<string, string>>
}

/** One call the vendor's tools took, in order, with the alias whose server answered it. */
interface ToolCall {
  readonly alias: string
  readonly tool: string
  readonly input: Record<string, unknown>
}

interface FakeHost {
  readonly host: Host
  /** Every vendor tool call, in order, with the alias whose server answered it. */
  readonly calls: ToolCall[]
  /** The `search_meetings` calls alone, in order. */
  readonly searches: { readonly alias: string; readonly input: Record<string, unknown> }[]
}

/** The vendor tools this plugin's own code calls, which the fake host answers. */
const TOOLS = ["search_meetings", "list_upcoming_meetings"] as const

/** The write tools, which answer a fixed object and record what they were called with. */
const WRITES = [
  "add_to_meeting_notes",
  "edit_meeting_notes",
  "create_folder",
  "rename_folder",
  "add_meeting_to_folder",
  "remove_meeting_from_folder",
  "add_series_to_folder",
  "stop_adding_series_to_folder",
  "get_meeting_attachments",
  "list_series_rules",
] as const

/**
 * The two series tools' own answers: Wispr Flow names the rule it made or stopped as `rule_id` beside the `folder_id`
 * it filed into, so the fake does the same and a commit that mistook one for the other would show it.
 */
const SERIES_ANSWERS: Readonly<Record<string, Record<string, unknown>>> = {
  add_series_to_folder: { outcome: "added", rule_id: "rule-01", added_count: 3 },
  stop_adding_series_to_folder: { stopped: true, rule_id: "rule-01", removed_count: 0, unchecked_count: 0 },
}

/**
 * A host with one MCP server per alias, a sign-in per signed-in alias, and every vendor tool this plugin calls: the two
 * reads it runs itself and the ten it runs for a preview or a commit.
 */
export function fakeHost(options: HostOptions = {}): FakeHost {
  const aliases = Object.keys(OPTIONS.accounts)
  const signedIn = options.signedIn ?? aliases
  const meetings: Readonly<Record<string, readonly Meeting[]>> = options.meetings ?? { work: MEETINGS, personal: PERSONAL }
  const upcoming: Readonly<Record<string, readonly UpcomingEvent[]>> = options.upcoming ?? { work: UPCOMING, personal: [] }
  const calls: ToolCall[] = []
  const searches: { alias: string; input: Record<string, unknown> }[] = []
  const serverName = (alias: string) => (alias === "default" ? "wisprflow" : `wisprflow-${alias}`)
  const listed = new Set<string>([...TOOLS, ...WRITES].filter((tool) => !(options.missing ?? []).includes(tool)))

  const servers = (): ServerInfo[] =>
    aliases.map((alias) => {
      const status = options.status?.[alias] ?? (signedIn.includes(alias) ? { status: "connected" as const } : { status: "needs_auth" as const })
      return { name: serverName(alias), status, integrationID: `int-${serverName(alias)}` }
    })

  const tools = (): ToolInfo[] =>
    aliases.flatMap((alias) => {
      const state = options.status?.[alias]?.status ?? (signedIn.includes(alias) ? "connected" : "needs_auth")
      if (state !== "connected") return []
      const search = wisprflow(options.pageSize ?? 2, meetings[alias] ?? [])
      const events = upcoming[alias] ?? []
      return [...TOOLS, ...WRITES]
        .filter((tool) => listed.has(tool))
        .map((tool) => ({
          id: `${serverName(alias)}_${tool}`,
          async execute(input: unknown) {
            const value = (input ?? {}) as Record<string, unknown>
            calls.push({ alias, tool, input: value })
            if (tool === "search_meetings") {
              searches.push({ alias, input: value })
              const failure = options.fail?.[alias]
              if (failure !== undefined) throw new Error(failure)
              return { output: await search.search(value) }
            }
            if (tool === "list_upcoming_meetings") {
              const sorted = [...events].sort((left, right) => Date.parse(left.start_time) - Date.parse(right.start_time))
              return { output: { window_hours: value["window_hours"] ?? 24, events: sorted, count: sorted.length, has_more: false, calendar_connected: true } }
            }
            const failure = options.writeFail?.[alias]
            if (failure !== undefined) throw new Error(failure)
            const answer = options.answers?.[tool] ?? {
              ...(SERIES_ANSWERS[tool] ?? { outcome: "ok" }),
              ...(typeof value["folder_id"] === "string" ? { folder_id: value["folder_id"] } : {}),
              ...(typeof value["meeting_id"] === "string" ? { meeting_id: value["meeting_id"] } : {}),
            }
            // The request is echoed as the tool's own record of what it was called with, and a stated answer wins over
            // it: a test that names a different folder id or rule id proves the commit read the answer, not the echo.
            return { output: { __tool: tool, ...value, ...answer } }
          },
        }))
    })

  const host: Host = {
    tools: async () => tools(),
    servers: async () => servers(),
    activeConnection: async (integrationID: string): Promise<ConnectionInfo | undefined> => {
      const alias = aliases.find((candidate) => integrationID === `int-${serverName(candidate)}`)
      if (alias === undefined || !signedIn.includes(alias)) return undefined
      return { type: "credential", id: `cred-${alias}`, label: `Wispr Flow (${alias})` }
    },
  }
  return { host, calls, searches }
}

/** A runtime with the real manifest, the given host and a fixed clock. */
export function runtimeFor(host: FakeHost = fakeHost(), overrides: Partial<HandlerRuntime> = {}): HandlerRuntime {
  const plan = accountsOf(installed, OPTIONS)
  if (!plan.ok) throw new Error(plan.problems.join("; "))
  return {
    plugin: installed.plugin.name,
    packageName,
    manifest: installed,
    version,
    hostVersion: "2.6.4",
    accounts: plan.value.accounts,
    accountProblems: [],
    provider: createProvider({ plugin: installed.plugin.name, packageName, host: host.host }),
    clock: () => NOW,
    ...overrides,
  }
}

/** The call context a handler sees, as `register` builds it. */
export function callFor(account: string, unguardedAgents: () => Promise<UnguardedAgentsResult> = async () => ({ ok: true, agents: [] })): MethodCall {
  return {
    sessionID: "ses_test",
    agent: "build",
    messageID: "msg_test",
    id: "call_test",
    signal: new AbortController().signal,
    progress: async () => undefined,
    account,
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    unguardedAgents,
  } as unknown as MethodCall
}

/** Run one handler with an account and the input `register` would pass. */
export async function run(
  runtime: HandlerRuntime,
  method: "status" | "accounts_list" | "probe" | "events_list" | "calendar_agenda",
  input: Readonly<Record<string, unknown>>,
  account = "work",
  unguardedAgents?: () => Promise<UnguardedAgentsResult>,
): Promise<unknown> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  return handler.run(input, callFor(account, unguardedAgents))
}
