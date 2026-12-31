/** The handlers, driven through their real entry, against a synthetic MCP host and a fixed clock. */
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest as installed, packageName, version } from "../../src/manifest.ts"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { createProvider, type ConnectionInfo, type Host, type ServerInfo, type ServerStatus, type ToolInfo } from "../../src/provider/client.ts"
import { MEETINGS, NOW, PERSONAL, PERSONAL_SCRATCHPAD, SCRATCHPAD, UPCOMING } from "./fake.ts"
import { wisprflow, type Meeting, type ScratchpadNote, type UpcomingEvent } from "./fake.ts"

/** The options the fixture and the T1 host use: two aliases. */
export const OPTIONS = { accounts: { work: {}, personal: {} } } as const

interface SyntheticFolder {
  id: string
  name: string
  owner?: string
  is_mine: boolean
  shared: boolean
  owner_outside_company: boolean
  sharing_blocked: boolean
  member_count?: number
  shared_with: (string | Record<string, unknown>)[]
}

interface SyntheticRule {
  readonly id: string
  readonly folderID: string
  readonly scope: "all" | "from_this"
  readonly startsFrom: string
  readonly meetingID?: string
  readonly calendarID?: string
  readonly added: Set<string>
}

interface SyntheticCredential {
  id: string
  label: string
  method: "key" | "oauth" | "external"
  sharedIdentity: string | null
}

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
  /** The answer each write tool returns, by the tool's name; a tool with none answers its stateful default. */
  readonly answers?: Readonly<Record<string, Record<string, unknown>>>
  /** A tool name the server does not list, as a policy or an account setting can turn one off. */
  readonly missing?: readonly string[]
  /** An alias whose write tool throws this message before changing state. */
  readonly writeFail?: Readonly<Record<string, string>>
  /** An alias whose write tool changes state and then throws, simulating an ambiguous outcome. */
  readonly writeFailAfter?: Readonly<Record<string, string>>
  /** Synthetic folders per alias, replacing the default fixture. */
  readonly folders?: Readonly<Record<string, readonly SyntheticFolder[]>>
  /** Synthetic Scratchpad notes per alias, replacing the default fixture. */
  readonly scratchpad?: Readonly<Record<string, readonly ScratchpadNote[]>>
  /** A hook run after an awaited folder or rule read completes, for re-sign drift regressions. */
  readonly afterRead?: (tool: string, alias: string) => void
}

/** One call the vendor's tools took, in order, with the alias whose server answered it. */
interface ToolCall {
  readonly alias: string
  readonly tool: string
  readonly input: Record<string, unknown>
}

/** The stateful synthetic provider state the tests inspect after an undo or an ambiguous write. */
interface FakeState {
  readonly folders: Record<string, Map<string, SyntheticFolder>>
  readonly memberships: Record<string, Map<string, Set<string>>>
  readonly rules: Record<string, Map<string, SyntheticRule>>
  readonly notes: Record<string, Map<string, string>>
  readonly nextRule: Record<string, number>
  readonly credentials: Record<string, SyntheticCredential>
  /** A write tool that applies its effect and then drops the reply, by alias; a test may clear it after one attempt. */
  readonly failAfter: Record<string, string>
}

interface FakeHost {
  readonly host: Host
  /** Every vendor tool call, in order, with the alias whose server answered it. */
  readonly calls: ToolCall[]
  /** The `search_meetings` calls alone, in order. */
  readonly searches: { readonly alias: string; readonly input: Record<string, unknown> }[]
  /** Mutable synthetic folder, membership and series-rule state. */
  readonly state: FakeState
}

/** The read-only vendor tools the fake host answers for this plugin. */
const READS = ["search_meetings", "list_upcoming_meetings", "list_folders", "list_series_rules", "get_meeting_attachments", "search_scratchpad_notes"] as const

/** The write tools, which answer a stateful object and record what they were called with. */
const WRITES = [
  "add_to_meeting_notes",
  "edit_meeting_notes",
  "create_folder",
  "rename_folder",
  "add_meeting_to_folder",
  "remove_meeting_from_folder",
  "add_series_to_folder",
  "stop_adding_series_to_folder",
] as const

const folder = (id: string, name: string, extra: Partial<SyntheticFolder> = {}): SyntheticFolder => ({
  id,
  name,
  owner: "Wispr Flow (synthetic)",
  is_mine: true,
  shared: false,
  owner_outside_company: false,
  sharing_blocked: false,
  member_count: 1,
  shared_with: [],
  ...extra,
})

/** Invented folders with distinct private, shared, external-company and sharing-blocked audiences. */
function defaultFolders(alias: string): SyntheticFolder[] {
  if (alias === "personal") {
    return [folder("p-folder", "Personal", { owner: "Wispr Flow (personal)" })]
  }
  return [
    folder("fol-01", "Pilot", { owner: "Wispr Flow (work)" }),
    folder("folder-shared", "Customer Onboarding", {
      owner: "Wispr Flow (work)",
      shared: true,
      member_count: 3,
      shared_with: [
        { id: "user-ada", name: "Ada Example" },
        { id: "user-lin", name: "Lin Sample" },
      ],
    }),
    folder("folder-external", "Partner Briefings", {
      owner: "Bo Placeholder (partner)",
      is_mine: false,
      shared: true,
      owner_outside_company: true,
      member_count: 4,
      shared_with: [
        { id: "user-bo", name: "Bo Placeholder" },
        { id: "user-ada", name: "Ada Example" },
      ],
    }),
    folder("folder-blocked", "Restricted", {
      owner: "Wispr Flow (work)",
      shared: true,
      sharing_blocked: true,
      member_count: 2,
      shared_with: [{ id: "user-ada", name: "Ada Example" }],
    }),
  ]
}

/**
 * A host with one MCP server per alias, a sign-in per signed-in alias, and every vendor tool this plugin calls: the
 * read tools it runs itself and its stateful folder and series writes.
 */
export function fakeHost(options: HostOptions = {}): FakeHost {
  const aliases = Object.keys(OPTIONS.accounts)
  const signedIn = options.signedIn ?? aliases
  const meetings: Readonly<Record<string, readonly Meeting[]>> = options.meetings ?? { work: MEETINGS, personal: PERSONAL }
  const upcoming: Readonly<Record<string, readonly UpcomingEvent[]>> = options.upcoming ?? { work: UPCOMING, personal: [] }
  const calls: ToolCall[] = []
  const searches: { alias: string; input: Record<string, unknown> }[] = []
  const serverName = (alias: string) => (alias === "default" ? "wisprflow" : `wisprflow-${alias}`)
  const listed = new Set<string>([...READS, ...WRITES].filter((tool) => !(options.missing ?? []).includes(tool)))

  const state: FakeState = {
    folders: {},
    memberships: {},
    rules: {},
    notes: {},
    nextRule: {},
    credentials: {},
    failAfter: { ...(options.writeFailAfter ?? {}) },
  }
  const STARTS_FROM = "2026-01-01T00:00:00Z"
  for (const alias of aliases) {
    state.nextRule[alias] = 2
    state.credentials[alias] = { id: `cred-${alias}`, label: `Wispr Flow (${alias})`, method: "oauth", sharedIdentity: null }
    const folders = options.folders?.[alias] ?? defaultFolders(alias)
    state.folders[alias] = new Map(
      folders.map((entry) => [
        entry.id,
        { ...entry, ...(entry.shared_with === undefined ? {} : { shared_with: [...entry.shared_with] }) },
      ]),
    )
    state.memberships[alias] = new Map(folders.map((entry) => [entry.id, new Set<string>()]))
    state.rules[alias] = new Map()
    state.notes[alias] = new Map((meetings[alias] ?? []).map((entry) => [entry.id, entry.notes ?? ""]))
    const seeded = state.folders[alias]?.has("folder-shared") === true ? "folder-shared" : state.folders[alias]?.keys().next().value
    if (seeded !== undefined) {
      state.rules[alias]?.set("rule-01", { id: "rule-01", folderID: seeded, scope: "all", startsFrom: STARTS_FROM, added: new Set() })
    }
  }

  const folderOf = (alias: string, id: unknown) =>
    typeof id === "string" ? state.folders[alias]?.get(id) : undefined
  const membershipOf = (alias: string, folderID: string): Set<string> => {
    let members = state.memberships[alias]?.get(folderID)
    if (members === undefined) {
      members = new Set()
      state.memberships[alias]?.set(folderID, members)
    }
    return members
  }

  const notesOf = (alias: string): Map<string, string> => {
    let notes = state.notes[alias]
    if (notes === undefined) {
      notes = new Map()
      state.notes[alias] = notes
    }
    return notes
  }

  /** Apply one write to the synthetic state and return the default answer its change produces. */
  const applyWrite = (alias: string, tool: string, value: Record<string, unknown>): Record<string, unknown> => {
    const folderID = typeof value["folder_id"] === "string" ? value["folder_id"] : undefined
    const meetingID = typeof value["meeting_id"] === "string" ? value["meeting_id"] : undefined
    const calendarID = typeof value["calendar_id"] === "string" ? value["calendar_id"] : undefined
    const noteTarget = meetingID ?? calendarID
    if (tool === "add_to_meeting_notes" && noteTarget !== undefined && typeof value["text"] === "string") {
      const text = value["text"]
      const notes = notesOf(alias)
      const existing = notes.get(noteTarget) ?? ""
      // The provider's own repeat rule: text that already ends the notes is a no-op with already_present true.
      if (existing.endsWith(text)) return { outcome: "ok", already_present: true }
      notes.set(noteTarget, existing === "" ? text : `${existing}\n${text}`)
      return { outcome: "ok" }
    }
    if (tool === "edit_meeting_notes" && noteTarget !== undefined && typeof value["old_text"] === "string" && typeof value["new_text"] === "string") {
      const notes = notesOf(alias)
      const existing = notes.get(noteTarget) ?? ""
      if (!existing.includes(value["old_text"])) throw new Error("the old text was not found in the synthetic meeting notes")
      notes.set(noteTarget, existing.replace(value["old_text"], value["new_text"]))
      return { outcome: "ok" }
    }
    if (tool === "add_meeting_to_folder" && folderID !== undefined && meetingID !== undefined) {
      const members = membershipOf(alias, folderID)
      if (members.has(meetingID)) return { outcome: "ok", already_in_folder: true }
      members.add(meetingID)
      return { outcome: "ok" }
    }
    if (tool === "remove_meeting_from_folder" && folderID !== undefined && meetingID !== undefined) {
      membershipOf(alias, folderID).delete(meetingID)
      return { outcome: "ok" }
    }
    if (tool === "rename_folder" && folderID !== undefined && typeof value["name"] === "string") {
      const held = folderOf(alias, folderID)
      if (held !== undefined) held.name = value["name"]
      return { outcome: "ok" }
    }
    if (tool === "create_folder" && typeof value["name"] === "string") {
      const folders = state.folders[alias]
      let number = (folders?.size ?? 0) + 1
      let id = `fol-created-${number}`
      while (folders?.has(id) === true) id = `fol-created-${++number}`
      if (folders !== undefined) {
        folders.set(id, folder(id, value["name"], { owner: "Wispr Flow (synthetic)" }))
        membershipOf(alias, id)
      }
      return { outcome: "ok", folder_id: id, name: value["name"] }
    }
    if (tool === "add_series_to_folder" && folderID !== undefined) {
      const rules = state.rules[alias]
      if (rules === undefined) return { outcome: "ok" }
      const scope = value["scope"] === "from_this" ? "from_this" : "all"
      const calendarID = typeof value["calendar_id"] === "string" ? value["calendar_id"] : undefined
      const existing = [...rules.values()].find(
        (rule) =>
          rule.folderID === folderID &&
          rule.scope === scope &&
          rule.meetingID === meetingID &&
          rule.calendarID === calendarID,
      )
      if (existing !== undefined) {
        return { outcome: "ok", rule_id: existing.id, folder_id: folderID, scope, added_count: 0, already_on: true }
      }
      let number = state.nextRule[alias] ?? 1
      let ruleID = `rule-${String(number).padStart(2, "0")}`
      while (rules.has(ruleID)) ruleID = `rule-${String(++number).padStart(2, "0")}`
      state.nextRule[alias] = number + 1
      const added = new Set<string>()
      if (meetingID !== undefined) {
        membershipOf(alias, folderID).add(meetingID)
        added.add(meetingID)
      }
      rules.set(ruleID, {
        id: ruleID,
        folderID,
        scope,
        startsFrom: STARTS_FROM,
        ...(meetingID === undefined ? {} : { meetingID }),
        ...(calendarID === undefined ? {} : { calendarID }),
        added,
      })
      return { outcome: "added", rule_id: ruleID, folder_id: folderID, scope, added_count: added.size }
    }
    if (tool === "stop_adding_series_to_folder") {
      const rules = state.rules[alias]
      if (rules === undefined) return { stopped: false }
      let rule = typeof value["rule_id"] === "string" ? rules.get(value["rule_id"]) : undefined
      if (rule === undefined && folderID !== undefined) {
        const calendarID = typeof value["calendar_id"] === "string" ? value["calendar_id"] : undefined
        rule = [...rules.values()].find(
          (candidate) =>
            candidate.folderID === folderID &&
            ((meetingID !== undefined && candidate.meetingID === meetingID) ||
              (calendarID !== undefined && candidate.calendarID === calendarID)),
        )
      }
      if (rule === undefined) return { stopped: false }
      rules.delete(rule.id)
      let removed = 0
      if (value["past_meetings"] === "remove_added") {
        const members = membershipOf(alias, rule.folderID)
        for (const id of rule.added) if (members.delete(id)) removed += 1
      } else if (value["past_meetings"] === "remove_all") {
        const members = membershipOf(alias, rule.folderID)
        removed = members.size
        members.clear()
      }
      return {
        stopped: true,
        rule_id: rule.id,
        folder_id: rule.folderID,
        scope: rule.scope,
        starts_from: rule.startsFrom,
        removed_count: removed,
        unchecked_count: 0,
      }
    }
    return { outcome: "ok" }
  }

  const servers = (): ServerInfo[] =>
    aliases.map((alias) => {
      const status = options.status?.[alias] ?? (signedIn.includes(alias) ? { status: "connected" as const } : { status: "needs_auth" as const })
      return { name: serverName(alias), status, integrationID: `int-${serverName(alias)}` }
    })

  const tools = (): ToolInfo[] =>
    aliases.flatMap((alias) => {
      const stateStatus = options.status?.[alias]?.status ?? (signedIn.includes(alias) ? "connected" : "needs_auth")
      if (stateStatus !== "connected") return []
      const search = wisprflow(options.pageSize ?? 2, meetings[alias] ?? [])
      const events = upcoming[alias] ?? []
      return [...READS, ...WRITES]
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
            if (tool === "list_folders") {
              const output = { folders: [...(state.folders[alias]?.values() ?? [])].map((entry) => ({ ...entry })) }
              options.afterRead?.(tool, alias)
              return { output }
            }
            if (tool === "list_series_rules") {
              const filter = typeof value["folder_id"] === "string" ? value["folder_id"] : undefined
              const rules = [...(state.rules[alias]?.values() ?? [])]
                .filter((rule) => filter === undefined || rule.folderID === filter)
                .map((rule) => ({
                  rule_id: rule.id,
                  folder_id: rule.folderID,
                  scope: rule.scope,
                  starts_from: rule.startsFrom,
                  ...(rule.meetingID === undefined ? {} : { meeting_id: rule.meetingID }),
                  ...(rule.calendarID === undefined ? {} : { calendar_id: rule.calendarID }),
                }))
              options.afterRead?.(tool, alias)
              return { output: { rules } }
            }
            if (tool === "get_meeting_attachments") {
              return { output: { attachments: [], has_more: false } }
            }
            if (tool === "search_scratchpad_notes") {
              const notes = options.scratchpad?.[alias] ?? (alias === "personal" ? PERSONAL_SCRATCHPAD : SCRATCHPAD)
              return { output: { notes: [...notes], count: notes.length, has_more: false } }
            }
            const external = (tool === "add_meeting_to_folder" || tool === "add_series_to_folder") && folderOf(alias, value["folder_id"])?.owner_outside_company === true
            if (external && value["confirm_external"] !== true) throw new Error("external folder requires explicit confirmation")
            const failure = options.writeFail?.[alias]
            if (failure !== undefined) throw new Error(failure)
            const applied = applyWrite(alias, tool, value)
            const ambiguous = state.failAfter[alias]
            if (ambiguous !== undefined) throw new Error(ambiguous)
            const answer = options.answers?.[tool] ?? applied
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
      const credential = state.credentials[alias]
      if (credential === undefined) return undefined
      return {
        type: "credential",
        id: credential.id,
        label: credential.label,
        method: credential.method,
        ...(credential.sharedIdentity === null ? {} : { experimental: { identity: credential.sharedIdentity } }),
      }
    },
  }
  return { host, calls, searches, state }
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
    hostVersion: "2.6.7",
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
  method: "status" | "accounts_list" | "probe" | "events_list" | "calendar_agenda" | "folders_list" | "scratchpad_list" | "series_list",
  input: Readonly<Record<string, unknown>>,
  account = "work",
  unguardedAgents?: () => Promise<UnguardedAgentsResult>,
): Promise<unknown> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  return handler.run(input, callFor(account, unguardedAgents))
}
