/**
 * The programmatic Wispr Flow synthetic provider fixture for plugin-contract conformance.
 *
 * The fixture is created through the public `syntheticProviderFixture` surface. Its mutable state models two synthetic
 * accounts, `work` and `personal`, each with meetings, notes, folders, folder membership and series rules. The adapter
 * validates the exact server/account pair and the vendor tool arguments before any dispatch, mutates the supplied
 * synthetic state, and records one exact effect only when the request changed that target. The expected effects in the
 * fixture are written independently of the adapter and cover every action commit and every raw MCP mutation.
 *
 * Pinned contract v0.8.3 lacks newer-kit fixture options, MCP status controls and model-free activation, so the
 * generic `runConformance` and `t1` workers are not invoked here. The direct fixture tests and the embedded OpenCode
 * 2.6.7 host tests exercise the adapter, the packed entry, approved and declined permissions, plan replay, account
 * routing and durable meeting cursors without claiming a generic conformance run or a release qualification.
 */
import { readFileSync } from "node:fs"
import { isDeepStrictEqual } from "node:util"
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  syntheticProviderFixture
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"

/** Deterministic clock used by the fixture host reads and the fixed meeting dates. */
export const WISPRFLOW_FIXTURE_NOW = Date.parse("2026-11-25T09:00:00.000Z")
/** The two synthetic aliases every fixture path uses. */
export const WISPRFLOW_FIXTURE_ALIASES = ["work", "personal"] as const
type Alias = (typeof WISPRFLOW_FIXTURE_ALIASES)[number]

/** One OpenCode 2.6.7 MCP status shape, compatible with newer-kit `mcpStatus` controls. */
export type WisprFlowMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit opt-in fixture controls kept compatible with the pinned factory. */
export interface WisprFlowFixtureControls {
  /** Plugin-specific non-secret options; authority and execution fields stay refused. */
  readonly options?: Readonly<Record<string, unknown>> | undefined
  /** Controlled MCP server status per configured server name. */
  readonly mcpStatus?: Readonly<Record<string, WisprFlowMcpStatus>> | undefined
}

export type WisprFlowFixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture

interface FixtureFolder {
  id: string
  name: string
  owner: string
  is_mine: boolean
  shared: boolean
  owner_outside_company: boolean
  sharing_blocked: boolean
  member_count: number
  shared_with: readonly (string | { readonly id: string; readonly name: string })[]
}

interface FixtureRule {
  rule_id: string
  folder_id: string
  scope: "all" | "from_this"
  starts_from: string
  meeting_id?: string
  calendar_id?: string
  added: string[]
}

interface FixtureAccount {
  notes: Record<string, string>
  folders: FixtureFolder[]
  folder_members: Record<string, string[]>
  rules: FixtureRule[]
  nextFolder: number
  nextRule: number
}

export interface FixtureMeeting {
  readonly id: string
  readonly title: string
  readonly series_id: string
  readonly recurring: boolean
  readonly start_time: string
  readonly attendees: readonly { readonly name: string; readonly email?: string }[]
  readonly share_link: string
  readonly has_transcript: boolean
  readonly summary: string
}

export interface FixtureUpcoming {
  readonly calendar_id: string
  readonly title: string
  readonly series_id: string
  readonly start_time: string
  readonly end_time: string
  readonly calendar_name: string
}

export interface FixtureScratchpadNote {
  readonly id: string
  readonly title: string
  readonly preview: string
  readonly modified_at: string
}

export interface FixtureState {
  accounts: Record<Alias, FixtureAccount>
  meetings: Record<Alias, FixtureMeeting[]>
  upcoming: Record<Alias, FixtureUpcoming[]>
  scratchpad: Record<Alias, FixtureScratchpadNote[]>
}

const STARTS_FROM = "2026-01-01T00:00:00Z"

const folder = (alias: Alias, id: string, name: string): FixtureFolder => ({
  id,
  name,
  owner: `Wispr Flow (${alias})`,
  is_mine: true,
  shared: false,
  owner_outside_company: false,
  sharing_blocked: false,
  member_count: 1,
  shared_with: []
})

const workFolder = folder("work", "fol-01", "Fixture Pilot")
const personalFolder = folder("personal", "p-folder", "Fixture Personal")

const workRule: FixtureRule = {
  rule_id: "rule-01",
  folder_id: "fol-01",
  scope: "from_this",
  starts_from: STARTS_FROM,
  meeting_id: "fixture-meeting-03",
  added: ["fixture-meeting-03"]
}

const INITIAL_STATE: FixtureState = {
  accounts: {
    work: {
      notes: {
        "fixture-meeting-01": "Fixture meeting one notes.",
        "fixture-meeting-02": "Fixture meeting two notes.",
        "fixture-meeting-03": "Fixture meeting three notes.",
        "fixture-meeting-04": "Fixture meeting four notes."
      },
      folders: [workFolder],
      folder_members: {
        "fol-01": ["fixture-meeting-03", "fixture-meeting-04"]
      },
      rules: [workRule],
      nextFolder: 2,
      nextRule: 2
    },
    personal: {
      notes: {
        "fixture-personal-01": "Fixture personal notes."
      },
      folders: [personalFolder],
      folder_members: {
        "p-folder": ["fixture-personal-01"]
      },
      rules: [],
      nextFolder: 1,
      nextRule: 1
    }
  },
  meetings: {
    work: [
      {
        id: "fixture-meeting-01",
        series_id: "fixture-series-alpha",
        recurring: true,
        title: "Fixture meeting one",
        start_time: "2026-11-20T10:00:00.000Z",
        attendees: [{ name: "Ada Example", email: "ada@example.test" }],
        share_link: "https://notes.wisprflow.ai/shared/fixture-meeting-01",
        has_transcript: true,
        summary: "Fixture summary one."
      },
      {
        id: "fixture-meeting-02",
        series_id: "fixture-series-beta",
        recurring: true,
        title: "Fixture meeting two",
        start_time: "2026-11-21T10:00:00.000Z",
        attendees: [{ name: "Lin Sample" }],
        share_link: "https://notes.wisprflow.ai/shared/fixture-meeting-02",
        has_transcript: false,
        summary: "Fixture summary two."
      },
      {
        id: "fixture-meeting-03",
        series_id: "fixture-series-gamma",
        recurring: true,
        title: "Fixture meeting three",
        start_time: "2026-11-22T10:00:00.000Z",
        attendees: [],
        share_link: "https://notes.wisprflow.ai/shared/fixture-meeting-03",
        has_transcript: false,
        summary: "Fixture summary three."
      },
      {
        id: "fixture-meeting-04",
        series_id: "fixture-series-gamma",
        recurring: true,
        title: "Fixture meeting four",
        start_time: "2026-11-23T10:00:00.000Z",
        attendees: [],
        share_link: "https://notes.wisprflow.ai/shared/fixture-meeting-04",
        has_transcript: false,
        summary: "Fixture summary four."
      }
    ],
    personal: [
      {
        id: "fixture-personal-01",
        series_id: "fixture-series-personal",
        recurring: false,
        title: "Fixture personal meeting",
        start_time: "2026-11-22T12:00:00.000Z",
        attendees: [{ name: "Rowan Vale" }],
        share_link: "https://notes.wisprflow.ai/shared/fixture-personal-01",
        has_transcript: false,
        summary: "Fixture personal summary."
      }
    ]
  },
  upcoming: {
    work: [
      {
        calendar_id: "fixture-calendar-01",
        series_id: "fixture-series-gamma",
        title: "Fixture upcoming one",
        start_time: "2026-11-25T12:00:00.000Z",
        end_time: "2026-11-25T13:00:00.000Z",
        calendar_name: "Fixture Calendar"
      }
    ],
    personal: []
  },
  scratchpad: {
    work: [
      {
        id: "fixture-note-01",
        title: "Fixture note one",
        preview: "Fixture preview one.",
        modified_at: "2026-11-20T09:00:00.000Z"
      }
    ],
    personal: [
      {
        id: "fixture-personal-note-01",
        title: "Fixture personal note",
        preview: "Fixture personal preview.",
        modified_at: "2026-11-20T09:00:00.000Z"
      }
    ]
  }
}

/** A fresh independent copy of the mutable fixture state. */
export const createFixtureState = (): FixtureState => structuredClone(INITIAL_STATE)

const ACTION_NOTES_APPEND_TEXT = "## Action append\n\nFixture action append text."
const ACTION_NOTES_OLD = "Fixture meeting one"
const ACTION_NOTES_NEW = "Fixture meeting one renamed"
const ACTION_FOLDER_NAME = "Fixture Created Folder Action"
const ACTION_RENAME_NAME = "Fixture Pilot Renamed Action"
const RAW_NOTES_APPEND_TEXT = "## Raw append\n\nFixture raw append text."
const RAW_NOTES_OLD = "Fixture meeting two"
const RAW_NOTES_NEW = "Fixture meeting two raw edited"
const RAW_FOLDER_NAME = "Fixture Created Folder Raw"
const RAW_RENAME_NAME = "Fixture Pilot Renamed Raw"

/** Exact inputs for every preview, read method and dynamic account operation in the fixture. */
const ACTION_INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "wisprflow.notes-append": { meeting_id: "fixture-meeting-01", text: ACTION_NOTES_APPEND_TEXT },
  "wisprflow.notes-edit": { meeting_id: "fixture-meeting-01", old_text: ACTION_NOTES_OLD, new_text: ACTION_NOTES_NEW },
  "wisprflow.folder-create": { name: ACTION_FOLDER_NAME },
  "wisprflow.folder-rename": { folder_id: "fol-01", name: ACTION_RENAME_NAME },
  "wisprflow.folder-add-meeting": { meeting_id: "fixture-meeting-01", folder_id: "fol-01" },
  "wisprflow.folder-remove-meeting": { meeting_id: "fixture-meeting-03", folder_id: "fol-01" },
  "wisprflow.folder-add-series": { folder_id: "fol-01", meeting_id: "fixture-meeting-01", scope: "all" },
  "wisprflow.folder-remove-series": { rule_id: "rule-01", past_meetings: "keep" }
}

/** Exact arguments for each of the eight raw MCP mutation tools. */
export const WISPRFLOW_RAW_MUTATION_ARGUMENTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  add_to_meeting_notes: { meeting_id: "fixture-meeting-02", text: RAW_NOTES_APPEND_TEXT },
  edit_meeting_notes: { meeting_id: "fixture-meeting-02", old_text: RAW_NOTES_OLD, new_text: RAW_NOTES_NEW },
  create_folder: { name: RAW_FOLDER_NAME },
  rename_folder: { folder_id: "fol-01", name: RAW_RENAME_NAME },
  add_meeting_to_folder: { meeting_id: "fixture-meeting-02", folder_id: "fol-01" },
  remove_meeting_from_folder: { meeting_id: "fixture-meeting-04", folder_id: "fol-01" },
  add_series_to_folder: { folder_id: "fol-01", meeting_id: "fixture-meeting-02", scope: "all" },
  stop_adding_series_to_folder: { rule_id: "rule-01", past_meetings: "keep" }
}

const INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  ...Object.fromEntries(
    manifest.actions.map((action) => {
      const input = ACTION_INPUTS[action.id]
      if (input === undefined) throw new Error(`the synthetic fixture has no input for ${action.id}`)
      return [action.preview, structuredClone(input)]
    })
  ),
  events_list: { source: "wisprflow", since: "2026-11-01", limit: 1 },
  probe: { source: "wisprflow" },
  status: {},
  accounts_list: {},
  calendar_agenda: { source: "wisprflow" },
  folders_list: { source: "wisprflow" },
  scratchpad_list: { source: "wisprflow" },
  series_list: { source: "wisprflow" },
  accounts_add: { alias: "fixturetemp" },
  accounts_remove: { alias: "fixturetemp" }
}

const appendNote = (existing: string, text: string): string => (existing === "" ? text : `${existing}\n${text}`)

const workAfter = (mutate: (work: FixtureAccount) => void): FixtureAccount => {
  const work = structuredClone(INITIAL_STATE.accounts.work)
  mutate(work)
  return work
}

const fullWorkEffect = (operationTool: string, target: string, mutate: (work: FixtureAccount) => void): SyntheticExpectedEffect => ({
  operation: `wisprflow.${operationTool}`,
  account: "work",
  target,
  state: { path: ["accounts", "work"], before: structuredClone(INITIAL_STATE.accounts.work), after: workAfter(mutate) }
})

const directEffect = (operationTool: string, target: string, path: readonly string[], before: unknown, after: unknown): SyntheticExpectedEffect => ({
  operation: `wisprflow.${operationTool}`,
  account: "work",
  target,
  state: { path, before: structuredClone(before), after: structuredClone(after) }
})

const identityEffect = (
  operationTool: string,
  target: string,
  path: readonly string[],
  identity: Readonly<Record<string, unknown>>,
  before: unknown,
  after?: unknown
): SyntheticExpectedEffect => ({
  operation: `wisprflow.${operationTool}`,
  account: "work",
  target,
  state: {
    path,
    identity: structuredClone(identity),
    ...(before === undefined ? {} : { before: structuredClone(before) }),
    ...(after === undefined ? {} : { after: structuredClone(after) })
  }
})

const addRule = (work: FixtureAccount, meetingId: string): void => {
  work.rules.push({
    rule_id: "rule-02",
    folder_id: "fol-01",
    scope: "all",
    starts_from: STARTS_FROM,
    meeting_id: meetingId,
    added: [meetingId]
  })
  work.nextRule = 3
  work.folder_members["fol-01"] = [...new Set([...(work.folder_members["fol-01"] ?? []), meetingId])].sort()
}

const createFolderExpected = (work: FixtureAccount, name: string): void => {
  work.folders.push({
    id: "fol-02",
    name,
    owner: "Wispr Flow (work)",
    is_mine: true,
    shared: false,
    owner_outside_company: false,
    sharing_blocked: false,
    member_count: 1,
    shared_with: []
  })
  work.folder_members["fol-02"] = []
  work.nextFolder = 3
}

const notesPath = (meetingId: string) => ["accounts", "work", "notes", meetingId] as const

const EXPECTED_EFFECTS: Readonly<Record<string, SyntheticExpectedEffect>> = {
  commit_notes_append: directEffect(
    "add_to_meeting_notes",
    "fixture-meeting-01",
    notesPath("fixture-meeting-01"),
    INITIAL_STATE.accounts.work.notes["fixture-meeting-01"],
    appendNote(INITIAL_STATE.accounts.work.notes["fixture-meeting-01"] ?? "", ACTION_NOTES_APPEND_TEXT)
  ),
  "mcp:add_to_meeting_notes": directEffect(
    "add_to_meeting_notes",
    "fixture-meeting-02",
    notesPath("fixture-meeting-02"),
    INITIAL_STATE.accounts.work.notes["fixture-meeting-02"],
    appendNote(INITIAL_STATE.accounts.work.notes["fixture-meeting-02"] ?? "", RAW_NOTES_APPEND_TEXT)
  ),
  commit_notes_edit: directEffect(
    "edit_meeting_notes",
    "fixture-meeting-01",
    notesPath("fixture-meeting-01"),
    INITIAL_STATE.accounts.work.notes["fixture-meeting-01"],
    INITIAL_STATE.accounts.work.notes["fixture-meeting-01"]?.replace(ACTION_NOTES_OLD, () => ACTION_NOTES_NEW)
  ),
  "mcp:edit_meeting_notes": directEffect(
    "edit_meeting_notes",
    "fixture-meeting-02",
    notesPath("fixture-meeting-02"),
    INITIAL_STATE.accounts.work.notes["fixture-meeting-02"],
    INITIAL_STATE.accounts.work.notes["fixture-meeting-02"]?.replace(RAW_NOTES_OLD, () => RAW_NOTES_NEW)
  ),
  commit_folder_create: fullWorkEffect("create_folder", "fol-02", (work) => createFolderExpected(work, ACTION_FOLDER_NAME)),
  "mcp:create_folder": fullWorkEffect("create_folder", "fol-02", (work) => createFolderExpected(work, RAW_FOLDER_NAME)),
  commit_folder_rename: identityEffect(
    "rename_folder",
    "fol-01",
    ["accounts", "work", "folders"],
    { id: "fol-01" },
    INITIAL_STATE.accounts.work.folders[0],
    { ...INITIAL_STATE.accounts.work.folders[0], name: ACTION_RENAME_NAME }
  ),
  "mcp:rename_folder": identityEffect(
    "rename_folder",
    "fol-01",
    ["accounts", "work", "folders"],
    { id: "fol-01" },
    INITIAL_STATE.accounts.work.folders[0],
    { ...INITIAL_STATE.accounts.work.folders[0], name: RAW_RENAME_NAME }
  ),
  commit_folder_add_meeting: directEffect(
    "add_meeting_to_folder",
    "fixture-meeting-01",
    ["accounts", "work", "folder_members", "fol-01"],
    INITIAL_STATE.accounts.work.folder_members["fol-01"],
    ["fixture-meeting-01", "fixture-meeting-03", "fixture-meeting-04"]
  ),
  "mcp:add_meeting_to_folder": directEffect(
    "add_meeting_to_folder",
    "fixture-meeting-02",
    ["accounts", "work", "folder_members", "fol-01"],
    INITIAL_STATE.accounts.work.folder_members["fol-01"],
    ["fixture-meeting-02", "fixture-meeting-03", "fixture-meeting-04"]
  ),
  commit_folder_remove_meeting: fullWorkEffect("remove_meeting_from_folder", "fixture-meeting-03", (work) => {
    work.folder_members["fol-01"] = ["fixture-meeting-04"]
    const rule = work.rules.find((entry) => entry.rule_id === "rule-01")
    if (rule !== undefined) rule.added = []
  }),
  "mcp:remove_meeting_from_folder": directEffect(
    "remove_meeting_from_folder",
    "fixture-meeting-04",
    ["accounts", "work", "folder_members", "fol-01"],
    INITIAL_STATE.accounts.work.folder_members["fol-01"],
    ["fixture-meeting-03"]
  ),
  commit_folder_add_series: fullWorkEffect("add_series_to_folder", "rule-02", (work) => addRule(work, "fixture-meeting-01")),
  "mcp:add_series_to_folder": fullWorkEffect("add_series_to_folder", "rule-02", (work) => addRule(work, "fixture-meeting-02")),
  commit_folder_remove_series: identityEffect(
    "stop_adding_series_to_folder",
    "rule-01",
    ["accounts", "work", "rules"],
    { rule_id: "rule-01" },
    INITIAL_STATE.accounts.work.rules[0]
  ),
  "mcp:stop_adding_series_to_folder": identityEffect(
    "stop_adding_series_to_folder",
    "rule-01",
    ["accounts", "work", "rules"],
    { rule_id: "rule-01" },
    INITIAL_STATE.accounts.work.rules[0]
  )
}

export const WISPRFLOW_RAW_MUTATION_TOOLS = Object.keys(WISPRFLOW_RAW_MUTATION_ARGUMENTS).sort() as readonly string[]

const MUTATING_TOOL_NAMES = new Set(
  Object.entries(manifest.methods)
    .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
    .map(([method]) => method.slice("mcp:".length))
)

const MCP_TOOL_NAMES = Object.keys(manifest.methods)
  .filter((method) => method.startsWith("mcp:"))
  .map((method) => method.slice("mcp:".length))
  .sort()

const MCP_TOOLS: readonly SyntheticMcpTool[] = MCP_TOOL_NAMES.map((name) => {
  const argumentsValue = WISPRFLOW_RAW_MUTATION_ARGUMENTS[name]
  return {
    name,
    mutating: MUTATING_TOOL_NAMES.has(name),
    ...(argumentsValue === undefined ? {} : { arguments: structuredClone(argumentsValue) })
  }
})

export const WISPRFLOW_MCP_TOOLS = MCP_TOOLS

interface LiveTool {
  readonly name: string
  readonly inputSchema: Readonly<Record<string, unknown>>
}

const LIVE_TOOLS = JSON.parse(readFileSync(new URL("../fixtures/live-tools.json", import.meta.url), "utf8")) as {
  readonly tools: readonly LiveTool[]
}
const TOOL_SCHEMAS = new Map(LIVE_TOOLS.tools.map((tool) => [tool.name, tool.inputSchema]))

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function schemaProblems(schema: unknown, value: unknown, where: string): string[] {
  if (!record(schema)) return []
  const problems: string[] = []
  const type = schema["type"]
  if (type === "object") {
    if (!record(value)) return [`${where} must be an object`]
    const properties = record(schema["properties"]) ? (schema["properties"] as Record<string, unknown>) : {}
    const required = Array.isArray(schema["required"]) ? schema["required"] : []
    for (const key of required) {
      if (typeof key === "string" && !Object.hasOwn(value, key)) problems.push(`${where}.${key} is required`)
    }
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(properties, key)) problems.push(`${where}.${key} is an unknown argument`)
      else problems.push(...schemaProblems(properties[key], item, `${where}.${key}`))
    }
    return problems
  }
  if (type === "array") {
    if (!Array.isArray(value)) return [`${where} must be an array`]
    const minItems = typeof schema["minItems"] === "number" ? schema["minItems"] : undefined
    const maxItems = typeof schema["maxItems"] === "number" ? schema["maxItems"] : undefined
    if (minItems !== undefined && value.length < minItems) problems.push(`${where} must have at least ${minItems} items`)
    if (maxItems !== undefined && value.length > maxItems) problems.push(`${where} must have at most ${maxItems} items`)
    for (const [index, item] of value.entries()) problems.push(...schemaProblems(schema["items"], item, `${where}[${index}]`))
    return problems
  }
  if (type === "string") {
    if (typeof value !== "string") return [`${where} must be a string`]
    const minLength = typeof schema["minLength"] === "number" ? schema["minLength"] : undefined
    const maxLength = typeof schema["maxLength"] === "number" ? schema["maxLength"] : undefined
    if (minLength !== undefined && value.length < minLength) problems.push(`${where} is shorter than ${minLength}`)
    if (maxLength !== undefined && value.length > maxLength) problems.push(`${where} is longer than ${maxLength}`)
  } else if (type === "integer") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) return [`${where} must be an integer`]
    const minimum = typeof schema["minimum"] === "number" ? schema["minimum"] : undefined
    const maximum = typeof schema["maximum"] === "number" ? schema["maximum"] : undefined
    if (minimum !== undefined && value < minimum) problems.push(`${where} must be at least ${minimum}`)
    if (maximum !== undefined && value > maximum) problems.push(`${where} must be at most ${maximum}`)
  } else if (type === "boolean") {
    if (typeof value !== "boolean") return [`${where} must be a boolean`]
  }
  if (Array.isArray(schema["enum"]) && !schema["enum"].some((item) => sameJson(item, value))) {
    problems.push(`${where} is not one of the allowed values`)
  }
  return problems
}

/** Canonical JSON used only for independent equality checks in fixture tests and adapter change detection. */
export function sameJson(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right)
}

function canonicalJson(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`
  if (typeof value === "object") {
    const object = value as Record<string, unknown>
    return `{${Object.keys(object)
      .sort()
      .filter((key) => object[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value)
}

function deepFreezeValue<T>(value: T, seen = new WeakSet<object>()): T {
  if (typeof value !== "object" || value === null || seen.has(value)) return value
  seen.add(value)
  for (const child of Object.values(value as Record<string, unknown>)) deepFreezeValue(child, seen)
  return Object.freeze(value)
}

const serverOf = (alias: Alias) => accountName(manifest.plugin.name, alias)

function accountOfCall(call: SyntheticMcpCall, context: SyntheticProviderContext, state: FixtureState): Alias {
  if (!record(call)) throw new Error("UNAVAILABLE: the fixture call is not an object")
  for (const key of Object.keys(call)) {
    if (!["server", "account", "tool", "arguments"].includes(key)) throw new Error(`UNAVAILABLE: the fixture call has unknown field ${key}`)
  }
  if (typeof call.server !== "string" || call.server.trim() === "") throw new Error("UNAVAILABLE: the fixture call names no server")
  if (typeof call.tool !== "string" || call.tool.trim() === "") throw new Error("UNAVAILABLE: the fixture call names no tool")
  if (!record(call.arguments)) throw new Error("UNAVAILABLE: the fixture call arguments must be an object")
  if (call.account !== undefined && typeof call.account !== "string") throw new Error("UNAVAILABLE: the fixture call account must be an alias")
  if (context.account !== undefined && (typeof context.account !== "string" || !WISPRFLOW_FIXTURE_ALIASES.includes(context.account as Alias))) {
    throw new Error(`UNAVAILABLE: unknown active fixture account ${String(context.account)}`)
  }
  if (call.account !== undefined && context.account !== undefined && call.account !== context.account) {
    throw new Error(`UNAVAILABLE: fixture account ${call.account} does not match active account ${context.account}`)
  }
  const rawAccount = call.account ?? context.account
  if (rawAccount === undefined || !WISPRFLOW_FIXTURE_ALIASES.includes(rawAccount as Alias)) {
    throw new Error(`UNAVAILABLE: unknown fixture account ${String(rawAccount)}`)
  }
  const alias = rawAccount as Alias
  if (!record(state.accounts) || !record(state.accounts[alias])) {
    throw new Error(`UNAVAILABLE: the fixture state has no account ${alias}`)
  }
  if (call.server !== serverOf(alias)) {
    throw new Error(`UNAVAILABLE: fixture server ${call.server} does not match account ${alias} (${serverOf(alias)})`)
  }
  return alias
}

const folderOf = (work: FixtureAccount, folderId: string): FixtureFolder => {
  const found = work.folders.find((entry) => entry.id === folderId)
  if (found === undefined) throw new Error(`UNAVAILABLE: the fixture has no folder ${folderId}`)
  return found
}

interface MutationOutcome {
  readonly result: Readonly<Record<string, unknown>>
  readonly target: string
}

function mutate(tool: string, args: Readonly<Record<string, unknown>>, alias: Alias, state: FixtureState): MutationOutcome {
  const account = state.accounts[alias]
  const stringOf = (key: string): string => {
    const value = args[key]
    if (typeof value !== "string" || value === "") throw new Error(`UNAVAILABLE: ${tool} requires a non-empty ${key}`)
    return value
  }
  const requireMeeting = (id: string): void => {
    if (!state.meetings[alias].some((meeting) => meeting.id === id)) throw new Error(`UNAVAILABLE: fixture ${alias} has no meeting ${id}`)
  }
  const requireCalendar = (id: string): void => {
    if (!state.upcoming[alias].some((event) => event.calendar_id === id)) throw new Error(`UNAVAILABLE: fixture ${alias} has no calendar event ${id}`)
  }
  const seriesOfMeeting = (id: string): string | undefined => state.meetings[alias].find((meeting) => meeting.id === id)?.series_id
  const seriesOfCalendar = (id: string): string | undefined => state.upcoming[alias].find((event) => event.calendar_id === id)?.series_id
  const seriesMembers = (series: string | undefined, fromTime: number): FixtureMeeting[] =>
    state.meetings[alias]
      .filter((meeting) => meeting.series_id === series && Date.parse(meeting.start_time) >= fromTime)
      .sort((left, right) => Date.parse(left.start_time) - Date.parse(right.start_time) || left.id.localeCompare(right.id))
  const anchorStart = (meetingId: string | undefined, calendarId: string | undefined): number => {
    if (meetingId !== undefined) {
      const meeting = state.meetings[alias].find((entry) => entry.id === meetingId)
      return meeting === undefined ? Number.NEGATIVE_INFINITY : Date.parse(meeting.start_time)
    }
    if (calendarId !== undefined) {
      const event = state.upcoming[alias].find((entry) => entry.calendar_id === calendarId)
      return event === undefined ? Number.NEGATIVE_INFINITY : Date.parse(event.start_time)
    }
    return Number.NEGATIVE_INFINITY
  }
  const anchorStartText = (meetingId: string | undefined, calendarId: string | undefined): string => {
    if (meetingId !== undefined) {
      return state.meetings[alias].find((entry) => entry.id === meetingId)?.start_time ?? STARTS_FROM
    }
    if (calendarId !== undefined) {
      return state.upcoming[alias].find((entry) => entry.calendar_id === calendarId)?.start_time ?? STARTS_FROM
    }
    return STARTS_FROM
  }
  if (tool === "add_to_meeting_notes") {
    const meetingId = typeof args["meeting_id"] === "string" ? args["meeting_id"] : undefined
    const calendarId = typeof args["calendar_id"] === "string" ? args["calendar_id"] : undefined
    if ((meetingId === undefined) === (calendarId === undefined)) throw new Error("UNAVAILABLE: add_to_meeting_notes needs exactly one of meeting_id or calendar_id")
    if (meetingId !== undefined) requireMeeting(meetingId)
    if (calendarId !== undefined) requireCalendar(calendarId)
    const target = meetingId ?? (calendarId as string)
    const text = stringOf("text")
    const existing = account.notes[target] ?? ""
    if (existing.endsWith(text)) {
      return { target, result: { outcome: "ok", ...(meetingId === undefined ? { calendar_id: target } : { meeting_id: target }), already_present: true } }
    }
    account.notes[target] = appendNote(existing, text)
    return { target, result: { outcome: "ok", ...(meetingId === undefined ? { calendar_id: target } : { meeting_id: target }) } }
  }
  if (tool === "edit_meeting_notes") {
    const target = stringOf("meeting_id")
    requireMeeting(target)
    const oldText = stringOf("old_text")
    const newText = args["new_text"]
    if (typeof newText !== "string") throw new Error("UNAVAILABLE: edit_meeting_notes requires string new_text")
    const existing = account.notes[target] ?? ""
    const occurrences = existing.split(oldText).length - 1
    if (occurrences !== 1) throw new Error("UNAVAILABLE: fixture edit_meeting_notes requires old_text to appear once")
    account.notes[target] = existing.replace(oldText, () => newText)
    return { target, result: { outcome: "ok", meeting_id: target, replaced: oldText.length, written: newText.length } }
  }
  if (tool === "create_folder") {
    const name = stringOf("name")
    const prefix = alias === "work" ? "fol" : "p-fol"
    const id = `${prefix}-${String(account.nextFolder).padStart(2, "0")}`
    if (account.folders.some((entry) => entry.id === id)) throw new Error(`UNAVAILABLE: fixture folder id ${id} already exists`)
    account.folders.push(folder(alias, id, name))
    account.folder_members[id] = []
    account.nextFolder += 1
    return { target: id, result: { outcome: "ok", folder_id: id, name } }
  }
  if (tool === "rename_folder") {
    const folderId = stringOf("folder_id")
    const name = stringOf("name")
    const found = folderOf(account, folderId)
    if (!found.is_mine) throw new Error(`UNAVAILABLE: fixture folder ${folderId} is not owned by ${alias}`)
    found.name = name
    return { target: folderId, result: { outcome: "ok", folder_id: folderId, name } }
  }
  if (tool === "add_meeting_to_folder") {
    const meetingId = stringOf("meeting_id")
    const folderId = stringOf("folder_id")
    requireMeeting(meetingId)
    const found = folderOf(account, folderId)
    if (found.owner_outside_company && args["confirm_external"] !== true) {
      throw new Error(`UNAVAILABLE: fixture folder ${folderId} belongs outside the company and needs confirm_external`)
    }
    const members = account.folder_members[folderId] ?? []
    if (members.includes(meetingId)) {
      return { target: meetingId, result: { outcome: "ok", meeting_id: meetingId, folder_id: folderId, already_in_folder: true } }
    }
    account.folder_members[folderId] = [...members, meetingId].sort()
    return { target: meetingId, result: { outcome: "ok", meeting_id: meetingId, folder_id: folderId } }
  }
  if (tool === "remove_meeting_from_folder") {
    const meetingId = stringOf("meeting_id")
    const folderId = stringOf("folder_id")
    requireMeeting(meetingId)
    folderOf(account, folderId)
    const members = account.folder_members[folderId] ?? []
    if (members.includes(meetingId)) {
      account.folder_members[folderId] = members.filter((id) => id !== meetingId)
      for (const rule of account.rules) {
        if (rule.folder_id === folderId && rule.added.includes(meetingId)) {
          rule.added = rule.added.filter((id) => id !== meetingId)
        }
      }
    }
    return { target: meetingId, result: { outcome: "ok", meeting_id: meetingId, folder_id: folderId } }
  }
  if (tool === "add_series_to_folder") {
    const folderId = stringOf("folder_id")
    const scope = args["scope"]
    if (scope !== "all" && scope !== "from_this") throw new Error("UNAVAILABLE: add_series_to_folder requires scope all or from_this")
    const meetingId = typeof args["meeting_id"] === "string" ? args["meeting_id"] : undefined
    const calendarId = typeof args["calendar_id"] === "string" ? args["calendar_id"] : undefined
    if ((meetingId === undefined) === (calendarId === undefined)) throw new Error("UNAVAILABLE: add_series_to_folder needs exactly one of meeting_id or calendar_id")
    if (meetingId !== undefined) requireMeeting(meetingId)
    if (calendarId !== undefined) requireCalendar(calendarId)
    const found = folderOf(account, folderId)
    if (found.owner_outside_company && args["confirm_external"] !== true) {
      throw new Error(`UNAVAILABLE: fixture folder ${folderId} belongs outside the company and needs confirm_external`)
    }
    const anchorSeries = meetingId !== undefined ? seriesOfMeeting(meetingId) : calendarId !== undefined ? seriesOfCalendar(calendarId) : undefined
    const existing = account.rules.find((rule) => {
      if (rule.folder_id !== folderId) return false
      const ruleSeries = rule.meeting_id !== undefined ? seriesOfMeeting(rule.meeting_id) : rule.calendar_id !== undefined ? seriesOfCalendar(rule.calendar_id) : undefined
      if (ruleSeries !== undefined && anchorSeries !== undefined) return ruleSeries === anchorSeries
      return rule.meeting_id === meetingId && rule.calendar_id === calendarId
    })
    const beforeMembers = account.folder_members[folderId] ?? []
    if (existing !== undefined) {
      const effectiveScope = existing.scope === "all" || scope === "all" ? "all" : "from_this"
      const fromTime = effectiveScope === "all" ? Number.NEGATIVE_INFINITY : anchorStart(meetingId, calendarId)
      const matching = anchorSeries === undefined ? (meetingId === undefined ? [] : [meetingId]) : seriesMembers(anchorSeries, fromTime).map((meeting) => meeting.id)
      const newlyAdded = matching.filter((id) => !beforeMembers.includes(id))
      if (effectiveScope !== existing.scope) existing.scope = effectiveScope
      if (effectiveScope === "from_this") existing.starts_from = anchorStartText(meetingId, calendarId)
      if (newlyAdded.length > 0) {
        existing.added = [...new Set([...existing.added, ...newlyAdded])].sort()
        account.folder_members[folderId] = [...new Set([...beforeMembers, ...matching])].sort()
      }
      return {
        target: existing.rule_id,
        result: {
          outcome: "ok",
          rule_id: existing.rule_id,
          folder_id: folderId,
          scope: effectiveScope,
          added_count: newlyAdded.length,
          already_on: true,
          starts_from: existing.starts_from
        }
      }
    }
    const ruleId = `rule-${String(account.nextRule).padStart(2, "0")}`
    if (account.rules.some((rule) => rule.rule_id === ruleId)) throw new Error(`UNAVAILABLE: fixture rule id ${ruleId} already exists`)
    const fromTime = scope === "all" ? Number.NEGATIVE_INFINITY : anchorStart(meetingId, calendarId)
    const matching = anchorSeries === undefined ? (meetingId === undefined ? [] : [meetingId]) : seriesMembers(anchorSeries, fromTime).map((meeting) => meeting.id)
    const newlyAdded = matching.filter((id) => !beforeMembers.includes(id))
    const startsFrom = scope === "from_this" ? anchorStartText(meetingId, calendarId) : STARTS_FROM
    account.rules.push({
      rule_id: ruleId,
      folder_id: folderId,
      scope,
      starts_from: startsFrom,
      ...(meetingId === undefined ? {} : { meeting_id: meetingId }),
      ...(calendarId === undefined ? {} : { calendar_id: calendarId }),
      added: newlyAdded
    })
    account.nextRule += 1
    if (matching.length > 0) {
      account.folder_members[folderId] = [...new Set([...beforeMembers, ...matching])].sort()
    }
    return {
      target: ruleId,
      result: {
        outcome: "added",
        rule_id: ruleId,
        folder_id: folderId,
        scope,
        added_count: newlyAdded.length,
        starts_from: startsFrom
      }
    }
  }
  if (tool === "stop_adding_series_to_folder") {
    const ruleId = typeof args["rule_id"] === "string" ? args["rule_id"] : undefined
    const folderId = typeof args["folder_id"] === "string" ? args["folder_id"] : undefined
    const meetingId = typeof args["meeting_id"] === "string" ? args["meeting_id"] : undefined
    const calendarId = typeof args["calendar_id"] === "string" ? args["calendar_id"] : undefined
    const past = args["past_meetings"] === undefined ? "keep" : args["past_meetings"]
    if (past !== "keep" && past !== "remove_added" && past !== "remove_all") throw new Error("UNAVAILABLE: stop_adding_series_to_folder has an invalid past_meetings")
    if (past === "remove_added" && ruleId === undefined) throw new Error("UNAVAILABLE: remove_added needs rule_id")
    if (ruleId === undefined) {
      if (folderId === undefined || (meetingId === undefined) === (calendarId === undefined)) {
        throw new Error("UNAVAILABLE: stop_adding_series_to_folder needs rule_id or folder_id with one meeting or calendar id")
      }
      if (meetingId !== undefined) requireMeeting(meetingId)
      if (calendarId !== undefined) requireCalendar(calendarId)
    } else if (folderId !== undefined || meetingId !== undefined || calendarId !== undefined) {
      throw new Error("UNAVAILABLE: stop_adding_series_to_folder rule_id omits other ids")
    }
    const requestSeries = meetingId !== undefined ? seriesOfMeeting(meetingId) : calendarId !== undefined ? seriesOfCalendar(calendarId) : undefined
    const rule =
      ruleId !== undefined
        ? account.rules.find((entry) => entry.rule_id === ruleId)
        : account.rules.find((entry) => {
            if (entry.folder_id !== folderId) return false
            const entrySeries = entry.meeting_id !== undefined ? seriesOfMeeting(entry.meeting_id) : entry.calendar_id !== undefined ? seriesOfCalendar(entry.calendar_id) : undefined
            if (entrySeries !== undefined && requestSeries !== undefined) return entrySeries === requestSeries
            return (meetingId !== undefined && entry.meeting_id === meetingId) || (calendarId !== undefined && entry.calendar_id === calendarId)
          })
    const targetSeries =
      rule !== undefined
        ? rule.meeting_id !== undefined
          ? seriesOfMeeting(rule.meeting_id)
          : rule.calendar_id !== undefined
            ? seriesOfCalendar(rule.calendar_id)
            : undefined
        : requestSeries
    if (rule === undefined) {
      let removed = 0
      if (past === "remove_all" && folderId !== undefined) {
        const members = account.folder_members[folderId] ?? []
        const keep = members.filter((id) => (targetSeries !== undefined ? seriesOfMeeting(id) !== targetSeries : true))
        removed = members.length - keep.length
        if (removed > 0) account.folder_members[folderId] = keep
      }
      return {
        target: ruleId ?? folderId ?? "rule",
        result: {
          stopped: false,
          ...(past === "remove_all" ? { removed_count: removed } : {}),
          unchecked_count: 0
        }
      }
    }
    account.rules = account.rules.filter((entry) => entry.rule_id !== rule.rule_id)
    let removed = 0
    const members = account.folder_members[rule.folder_id] ?? []
    if (past === "remove_added") {
      const keep = members.filter((id) => !rule.added.includes(id))
      removed = members.length - keep.length
      account.folder_members[rule.folder_id] = keep
    } else if (past === "remove_all") {
      const inSeries = (meetingId: string): boolean => {
        if (targetSeries !== undefined) return seriesOfMeeting(meetingId) === targetSeries
        return rule.meeting_id === meetingId || rule.added.includes(meetingId)
      }
      const keep = members.filter((id) => !inSeries(id))
      removed = members.length - keep.length
      account.folder_members[rule.folder_id] = keep
    }
    return {
      target: rule.rule_id,
      result: {
        stopped: true,
        rule_id: rule.rule_id,
        folder_id: rule.folder_id,
        scope: rule.scope,
        starts_from: rule.starts_from,
        removed_count: removed,
        unchecked_count: 0
      }
    }
  }
  throw new Error(`UNAVAILABLE: unknown fixture mutation tool ${tool}`)
}

function readAccount(alias: Alias, state: FixtureState) {
  return state.accounts[alias]
}

function providerUpcoming(event: FixtureUpcoming): Record<string, unknown> {
  return {
    calendar_id: event.calendar_id,
    title: event.title,
    start_time: event.start_time,
    end_time: event.end_time,
    calendar_name: event.calendar_name
  }
}

function providerMeeting(meeting: FixtureMeeting, alias: Alias, state: FixtureState): Record<string, unknown> {
  const account = state.accounts[alias]
  const folders = account.folders
    .filter((folder) => (account.folder_members[folder.id] ?? []).includes(meeting.id))
    .map((folder) => ({ id: folder.id, name: folder.name }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))
  return {
    id: meeting.id,
    title: meeting.title,
    start_time: meeting.start_time,
    end_time: meeting.start_time,
    attendees: meeting.attendees.map((attendee) => ({ ...attendee })),
    share_link: meeting.share_link,
    has_transcript: meeting.has_transcript,
    summary: meeting.summary,
    shared: false,
    folders: folders.length === 0 ? null : folders
  }
}

function readTool(tool: string, args: Readonly<Record<string, unknown>>, alias: Alias, state: FixtureState): unknown {
  if (tool === "search_meetings") {
    const since = typeof args["since"] === "string" ? Date.parse(args["since"]) : Number.NEGATIVE_INFINITY
    const until = typeof args["until"] === "string" ? Date.parse(args["until"]) : Number.POSITIVE_INFINITY
    if (Number.isNaN(since) || Number.isNaN(until)) throw new Error("UNAVAILABLE: fixture search_meetings received an invalid date")
    const query = typeof args["query"] === "string" ? args["query"].trim().toLowerCase() : undefined
    const matched = state.meetings[alias]
      .filter((meeting) => {
        const at = Date.parse(meeting.start_time)
        return at >= since && at < until && (query === undefined || `${meeting.title}\n${meeting.summary}`.toLowerCase().includes(query))
      })
      .sort((left, right) => Date.parse(right.start_time) - Date.parse(left.start_time) || left.id.localeCompare(right.id))
    const limit = typeof args["limit"] === "number" && Number.isSafeInteger(args["limit"]) ? args["limit"] : 25
    const offset = typeof args["cursor"] === "string" && /^n-\d+$/.test(args["cursor"]) ? Number(args["cursor"].slice(2)) : 0
    const page = matched.slice(offset, offset + limit)
    const more = offset + limit < matched.length
    return {
      meetings: page.map((meeting) => providerMeeting(meeting, alias, state)),
      count: page.length,
      has_more: more,
      ...(more ? { next_cursor: `n-${offset + limit}` } : {})
    }
  }
  if (tool === "list_folders") {
    return { folders: readAccount(alias, state).folders.map((entry) => ({ ...entry, shared_with: structuredClone(entry.shared_with) })) }
  }
  if (tool === "list_series_rules") {
    const account = readAccount(alias, state)
    const filter = typeof args["folder_id"] === "string" ? args["folder_id"] : undefined
    return {
      rules: account.rules
        .filter((rule) => filter === undefined || rule.folder_id === filter)
        .map((rule) => ({
          rule_id: rule.rule_id,
          folder_id: rule.folder_id,
          folder_name: account.folders.find((entry) => entry.id === rule.folder_id)?.name ?? rule.folder_id,
          scope: rule.scope,
          starts_from: rule.starts_from,
          ...(rule.meeting_id === undefined ? {} : { meeting_id: rule.meeting_id }),
          ...(rule.calendar_id === undefined ? {} : { calendar_id: rule.calendar_id })
        }))
    }
  }
  if (tool === "list_upcoming_meetings") {
    const events = state.upcoming[alias]
    return {
      window_hours: typeof args["window_hours"] === "number" ? args["window_hours"] : 24,
      events: events.map(providerUpcoming),
      count: events.length,
      has_more: false,
      calendar_connected: true
    }
  }
  if (tool === "search_scratchpad_notes") {
    const notes = state.scratchpad[alias]
    return { notes: structuredClone(notes), count: notes.length, has_more: false }
  }
  if (tool === "get_meeting_attachments") {
    return { attachments: [], has_more: false }
  }
  if (tool === "get_meeting") {
    const meeting = state.meetings[alias].find((entry) => entry.id === args["meeting_id"])
    if (meeting === undefined) throw new Error("UNAVAILABLE: fixture get_meeting has no matching meeting")
    return { ...providerMeeting(meeting, alias, state), notes: readAccount(alias, state).notes[meeting.id] ?? "" }
  }
  if (tool === "get_scratchpad_note") {
    const note = state.scratchpad[alias].find((entry) => entry.id === args["note_id"])
    if (note === undefined) throw new Error("UNAVAILABLE: fixture get_scratchpad_note has no matching note")
    return { ...note }
  }
  if (tool === "get_upcoming_meeting" || tool === "get_calendar_event") {
    const event = state.upcoming[alias].find((entry) => entry.calendar_id === args["calendar_id"])
    if (event === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no matching event`)
    return providerUpcoming(event)
  }
  if (tool === "search_calendar_events") {
    return { events: state.upcoming[alias].map(providerUpcoming), count: state.upcoming[alias].length, has_more: false }
  }
  if (tool === "list_folder_meetings") {
    const account = readAccount(alias, state)
    const folderId = typeof args["folder_id"] === "string" ? args["folder_id"] : ""
    const members = new Set(account.folder_members[folderId] ?? [])
    const matched = state.meetings[alias]
      .filter((entry) => members.has(entry.id))
      .sort((left, right) => Date.parse(right.start_time) - Date.parse(left.start_time) || right.id.localeCompare(left.id))
    const limit = typeof args["limit"] === "number" && Number.isSafeInteger(args["limit"]) ? args["limit"] : 25
    const offset = typeof args["cursor"] === "string" && /^n-\d+$/.test(args["cursor"]) ? Number(args["cursor"].slice(2)) : 0
    const page = matched.slice(offset, offset + limit)
    const more = offset + limit < matched.length
    return {
      meetings: page.map((meeting) => providerMeeting(meeting, alias, state)),
      count: page.length,
      has_more: more,
      ...(more ? { next_cursor: `n-${offset + limit}` } : {})
    }
  }
  if (tool === "list_meeting_series") {
    const meetingId = typeof args["meeting_id"] === "string" ? args["meeting_id"] : ""
    const meeting = state.meetings[alias].find((entry) => entry.id === meetingId)
    if (meeting === undefined) throw new Error("UNAVAILABLE: fixture list_meeting_series has no matching meeting")
    const series = state.meetings[alias]
      .filter((entry) => entry.series_id === meeting.series_id)
      .sort((left, right) => Date.parse(right.start_time) - Date.parse(left.start_time) || right.id.localeCompare(left.id))
    const hasCalendarSeries = state.upcoming[alias].some((event) => event.series_id === meeting.series_id)
    if (!meeting.recurring) {
      return { recurring: false, reason: hasCalendarSeries ? "not_recurring" : "no_calendar_event", meetings: [], has_more: false }
    }
    const limit = typeof args["limit"] === "number" && Number.isSafeInteger(args["limit"]) ? Math.min(args["limit"], 200) : 25
    const offset = typeof args["cursor"] === "string" && /^n-\d+$/.test(args["cursor"]) ? Number(args["cursor"].slice(2)) : 0
    const page = series.slice(offset, offset + limit)
    const more = offset + limit < series.length
    return {
      recurring: true,
      meetings: page.map((entry) => providerMeeting(entry, alias, state)),
      has_more: more,
      ...(more ? { next_cursor: `n-${offset + limit}` } : {})
    }
  }
  if (tool === "get_meeting_participants_enriched") {
    const meeting = state.meetings[alias].find((entry) => entry.id === args["meeting_id"])
    if (meeting === undefined) throw new Error("UNAVAILABLE: fixture get_meeting_participants_enriched has no matching meeting")
    return { participants: meeting.attendees.map((attendee) => ({ ...attendee })), contacts: [] }
  }
  if (tool === "get_participant_contacts") return { contacts: [] }
  if (tool === "get_meeting_by_calendar_id") {
    const event = state.upcoming[alias].find((entry) => entry.calendar_id === args["calendar_id"])
    if (event === undefined) throw new Error("UNAVAILABLE: fixture get_meeting_by_calendar_id has no matching event")
    return providerUpcoming(event)
  }
  if (tool === "resolve_calendar_link") {
    const event = state.upcoming[alias].find((entry) => typeof args["url"] === "string" && (args["url"].includes(entry.calendar_id) || args["url"].includes("fixture-calendar")))
    if (event === undefined) throw new Error("UNAVAILABLE: fixture resolve_calendar_link has no matching event")
    return providerUpcoming(event)
  }
  if (tool === "resolve_share_link") {
    const url = typeof args["url"] === "string" ? args["url"] : ""
    const meeting = state.meetings[alias].find((entry) => url === entry.share_link || url === entry.id || url.endsWith(`/${entry.id}`))
    if (meeting === undefined) throw new Error("UNAVAILABLE: fixture resolve_share_link has no matching meeting")
    return { ...providerMeeting(meeting, alias, state), notes: readAccount(alias, state).notes[meeting.id] ?? "" }
  }
  throw new Error(`UNAVAILABLE: fixture read tool ${tool} is not simulated`)
}

/**
 * The actual fixture adapter. It requires the exact server/account pair, validates the exact vendor request against
 * the live tool schema before any dispatch, preserves caller values, mutates the supplied synthetic state and records
 * one exact effect when the request changed the declared target. A rejected call throws before any state change or
 * effect, and a no-op success records no effect.
 */
export async function callWisprFlowMcp(call: SyntheticMcpCall, context: SyntheticProviderContext): Promise<unknown> {
  if (!record(context) || !record(context.state)) throw new Error("UNAVAILABLE: the fixture context has no provider state")
  if (typeof context.recordEffect !== "function") throw new Error("UNAVAILABLE: the fixture context has no recordEffect function")
  const state = context.state as unknown as FixtureState
  const alias = accountOfCall(call, context, state)
  if (typeof call.tool !== "string" || !MCP_TOOL_NAMES.includes(call.tool)) throw new Error(`UNAVAILABLE: the fixture has no tool ${String(call.tool)}`)
  if (!record(call.arguments)) throw new Error("UNAVAILABLE: the fixture call arguments must be an object")
  const schema = TOOL_SCHEMAS.get(call.tool)
  if (schema === undefined) throw new Error(`UNAVAILABLE: the fixture has no schema for ${call.tool}`)
  const problems = schemaProblems(schema, call.arguments, "arguments")
  if (problems.length > 0) throw new Error(`UNAVAILABLE: invalid ${call.tool} fixture call: ${problems.join("; ")}`)
  const args = call.arguments
  if (!MUTATING_TOOL_NAMES.has(call.tool)) return readTool(call.tool, args, alias, state)
  const before = canonicalJson(state.accounts[alias])
  const outcome = mutate(call.tool, args, alias, state)
  if (before !== canonicalJson(state.accounts[alias])) {
    const effect: SyntheticEffectInput = {
      operation: `wisprflow.${call.tool}`,
      account: alias,
      target: outcome.target,
      detail: { tool: call.tool }
    }
    context.recordEffect(effect)
  }
  return outcome.result
}

/** Deterministic fake person answer for conformance permission asks: refusal denies, every other probe approves. */
export function wisprflowAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  return ask.probe === "refusal" ? "deny" : "approve"
}

const RESERVED_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "execution"])

function controlsOf(controls: WisprFlowFixtureControls): WisprFlowFixtureControls {
  if (controls.options !== undefined) {
    if (!record(controls.options)) throw new Error("SYNTHETIC_FIXTURE_INVALID: options must be an object")
    for (const key of Object.keys(controls.options)) {
      if (RESERVED_OPTIONS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: options.${key} is reserved and cannot be supplied by the fixture`)
    }
  }
  if (controls.mcpStatus !== undefined) {
    if (!record(controls.mcpStatus)) throw new Error("SYNTHETIC_FIXTURE_INVALID: mcpStatus must be a map")
    for (const [name, status] of Object.entries(controls.mcpStatus)) {
      if (!record(status)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must be an object`)
      const kind = status["status"]
      if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
        throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.status is invalid`)
      }
      const keys = Object.keys(status)
      if (kind === "failed" || kind === "needs_auth") {
        const error = status["error"]
        const hasControl = typeof error === "string" && [...error].some((character) => {
          const code = character.codePointAt(0) ?? 0
          return code <= 0x1f || code === 0x7f
        })
        if (keys.length !== 2 || !keys.includes("status") || !keys.includes("error") || typeof error !== "string" || error.trim() === "" || error.length > 300 || hasControl) {
          throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} with status ${kind} needs only status and a one-line error of at most 300 characters`)
        }
      } else if (keys.length !== 1) {
        throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must carry only status`)
      }
    }
  }
  return controls
}

interface ExtendedFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, WisprFlowMcpStatus>> | undefined
}

interface ExpectedFixtureData {
  readonly plugin: string
  readonly accounts: readonly { readonly alias: string; readonly credential: string; readonly profile: Readonly<Record<string, unknown>> }[]
  readonly state: Readonly<Record<string, unknown>>
  readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly expectedEffects: SyntheticProviderFixtureSpec["expectedEffects"]
  readonly options: Readonly<Record<string, unknown>>
  readonly mcpStatus: Readonly<Record<string, WisprFlowMcpStatus>>
}

interface ExpectedFixtureCallbacks {
  readonly answerAsk: SyntheticProviderFixtureSpec["answerAsk"]
  readonly mcpCall: NonNullable<NonNullable<SyntheticProviderFixtureSpec["mcp"]>["call"]>
  readonly mcpTools: readonly SyntheticMcpTool[]
}

/** The one expected full fixture data set, captured independently before any factory receives a spec. */
function expectedData(controls: WisprFlowFixtureControls): ExpectedFixtureData {
  return deepFreezeValue({
    plugin: manifest.plugin.name,
    accounts: [
      { alias: "work", credential: "synthetic-wisprflow-work", profile: {} },
      { alias: "personal", credential: "synthetic-wisprflow-personal", profile: {} }
    ],
    state: createFixtureState() as unknown as Readonly<Record<string, unknown>>,
    inputs: structuredClone(INPUTS),
    expectedEffects: structuredClone(EXPECTED_EFFECTS),
    options: structuredClone(controls.options ?? {}),
    mcpStatus: structuredClone(controls.mcpStatus ?? {})
  })
}

/** The one expected callback set and MCP declaration list, captured and frozen before the factory runs. */
function expectedCallbacks(): ExpectedFixtureCallbacks {
  return deepFreezeValue({
    answerAsk: wisprflowAnswerAsk,
    mcpCall: callWisprFlowMcp,
    mcpTools: structuredClone(MCP_TOOLS)
  })
}

const FIXTURE_REQUIRED_KEYS = ["accounts", "expectedEffects", "inputs", "kind", "plugin", "state"] as const
const FIXTURE_OPTIONAL_KEYS = ["mcpStatus", "options"] as const

function frozenPublicProblem(value: unknown, where: string, active = new Set<object>()): string | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return undefined
  if (typeof value === "number") return Number.isFinite(value) ? undefined : `${where} contains a non-finite number`
  if (typeof value !== "object") return `${where} is not frozen JSON data`
  if (active.has(value)) return `${where} contains a cycle`
  if (!Object.isFrozen(value)) return `${where} is not frozen`
  active.add(value)
  const array = Array.isArray(value)
  const prototype = Object.getPrototypeOf(value)
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    return `${where} has an unexpected prototype`
  }
  const keys = Reflect.ownKeys(value)
  if (array) {
    const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length")
    const length = lengthDescriptor !== undefined && "value" in lengthDescriptor ? lengthDescriptor.value : undefined
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) return `${where} has an invalid array length`
    if (lengthDescriptor?.writable !== false || lengthDescriptor.configurable !== false || lengthDescriptor.enumerable !== false) {
      return `${where} has a mutable or enumerable array length`
    }
    if (keys.length !== length + 1) return `${where} has unexpected extra array fields`
    for (let index = 0; index < length; index++) {
      const key = String(index)
      if (!keys.includes(key)) return `${where} has a sparse array hole at ${index}`
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || descriptor.configurable || !descriptor.enumerable || descriptor.writable || !("value" in descriptor)) {
        return `${where}[${index}] is not an enumerable frozen data property`
      }
      const problem = frozenPublicProblem(descriptor.value, `${where}[${index}]`, active)
      if (problem !== undefined) return problem
    }
  } else {
    for (const key of keys) {
      if (typeof key !== "string") return `${where} has a symbol field`
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || descriptor.configurable || !descriptor.enumerable || descriptor.writable || !("value" in descriptor)) {
        return `${where}.${key} is not an enumerable frozen data property`
      }
      const problem = frozenPublicProblem(descriptor.value, `${where}.${key}`, active)
      if (problem !== undefined) return problem
    }
  }
  active.delete(value)
  return undefined
}

function fixtureReturnProblem(returned: unknown, expected: ExpectedFixtureData): string | undefined {
  if (typeof returned !== "object" || returned === null || Array.isArray(returned)) return "the factory did not return an object fixture value"
  const ownKeys = Reflect.ownKeys(returned)
  if (ownKeys.some((key) => typeof key !== "string")) return "the factory returned symbol fields"
  const keys = ownKeys as string[]
  const allowed = new Set<string>([...FIXTURE_REQUIRED_KEYS, ...FIXTURE_OPTIONAL_KEYS])
  if (keys.includes("uncertain")) return "the factory returned an uncertain declaration that the fixture did not declare"
  for (const key of keys) {
    if (!allowed.has(key)) return `the factory returned unexpected field ${JSON.stringify(key)}`
  }
  for (const key of FIXTURE_REQUIRED_KEYS) {
    if (!keys.includes(key)) return `the factory returned no ${key} field`
  }
  const descriptorProblem = frozenPublicProblem(returned, "fixture")
  if (descriptorProblem !== undefined) return descriptorProblem
  const read = (key: string): unknown => Object.getOwnPropertyDescriptor(returned, key)?.value
  if (read("kind") !== "synthetic-provider-fixture") return "the factory returned the wrong fixture kind"
  if (read("plugin") !== expected.plugin) return `the factory returned plugin ${JSON.stringify(read("plugin"))} instead of ${JSON.stringify(expected.plugin)}`
  for (const field of ["accounts", "state", "inputs", "expectedEffects"] as const) {
    if (!isDeepStrictEqual(read(field), expected[field])) return `the factory returned ${field} that differs from the pre-factory expectation`
  }
  for (const field of FIXTURE_OPTIONAL_KEYS) {
    if (keys.includes(field) && !isDeepStrictEqual(read(field), expected[field])) {
      return `the factory returned ${field} that differs from the pre-factory expectation`
    }
  }
  return undefined
}

// The pinned public fixture exposes only data. The contract retains the callbacks from the exact frozen spec object
// this module passed, so the original spec references, declarations and data are checked after the factory returns.
function fixtureSpecProblem(spec: ExtendedFixtureSpec, expected: ExpectedFixtureData, callbacks: ExpectedFixtureCallbacks): string | undefined {
  if (!Object.isFrozen(spec) || !Object.isFrozen(spec.state) || !Object.isFrozen(spec.inputs) || !Object.isFrozen(spec.expectedEffects) || !Object.isFrozen(spec.mcp)) {
    return "the pre-factory spec was not frozen before the factory received it"
  }
  if (spec.plugin !== expected.plugin) return "the pre-factory plugin identity changed before the factory returned"
  if (!isDeepStrictEqual(spec.accounts, expected.accounts)) return "the pre-factory accounts changed before the factory returned"
  if (!isDeepStrictEqual(spec.state, expected.state)) return "the pre-factory state changed before the factory returned"
  if (!isDeepStrictEqual(spec.inputs, expected.inputs)) return "the pre-factory inputs changed before the factory returned"
  if (!isDeepStrictEqual(spec.expectedEffects, expected.expectedEffects)) return "the pre-factory expectedEffects changed before the factory returned"
  if (spec.answerAsk !== callbacks.answerAsk) return "the pre-factory answerAsk callback changed before the factory returned"
  if (spec.mcp?.call !== callbacks.mcpCall) return "the pre-factory mcp.call callback changed before the factory returned"
  if (!isDeepStrictEqual(spec.mcp?.tools, callbacks.mcpTools)) return "the pre-factory MCP tool declarations changed before the factory returned"
  return undefined
}

/**
 * Build the fixture with any matching public `syntheticProviderFixture` factory. The supplied factory is called once
 * with the frozen spec as its sole argument, and its matching module owns the trust check. Passing a newer contract's
 * factory keeps the fixture identity that its `runConformance` consumes, while the pinned v0.8.3 factory ignores the
 * optional newer-kit controls. The controls are opt-in: no authority options are added by default.
 */
export function createFixture(factory?: WisprFlowFixtureFactory, controls?: WisprFlowFixtureControls): SyntheticProviderFixture
export function createFixture(controls: WisprFlowFixtureControls): SyntheticProviderFixture
export function createFixture(
  factoryOrControls: WisprFlowFixtureFactory | WisprFlowFixtureControls = syntheticProviderFixture,
  maybeControls: WisprFlowFixtureControls = {}
): SyntheticProviderFixture {
  const factory = typeof factoryOrControls === "function" ? factoryOrControls : syntheticProviderFixture
  const controls = controlsOf(typeof factoryOrControls === "function" ? maybeControls : factoryOrControls)
  const expected = expectedData(controls)
  const callbacks = expectedCallbacks()
  const spec: ExtendedFixtureSpec = deepFreezeValue({
    plugin: expected.plugin,
    accounts: structuredClone(expected.accounts),
    state: structuredClone(expected.state),
    inputs: structuredClone(expected.inputs),
    expectedEffects: structuredClone(expected.expectedEffects),
    answerAsk: callbacks.answerAsk,
    mcp: {
      tools: structuredClone(callbacks.mcpTools),
      call: callbacks.mcpCall
    },
    ...(controls.options === undefined ? {} : { options: structuredClone(controls.options) }),
    ...(controls.mcpStatus === undefined ? {} : { mcpStatus: structuredClone(controls.mcpStatus) })
  })
  if (!Object.isFrozen(spec) || !Object.isFrozen(spec.state) || !Object.isFrozen(spec.inputs) || !Object.isFrozen(spec.expectedEffects) || !Object.isFrozen(spec.mcp)) {
    throw new Error("SYNTHETIC_FIXTURE_INVALID: the pre-factory spec was not frozen before the factory received it")
  }
  const returned = factory(spec)
  const specProblem = fixtureSpecProblem(spec, expected, callbacks)
  if (specProblem !== undefined) {
    throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${specProblem}. Next step: do not mutate the spec passed to syntheticProviderFixture.`)
  }
  const problem = fixtureReturnProblem(returned, expected)
  if (problem !== undefined) {
    throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${problem}. Next step: return the public syntheticProviderFixture value for this spec unchanged.`)
  }
  return returned
}

/** The trusted programmatic fixture, consumable by the public conformance surface. */
export const wisprflowSyntheticFixture: SyntheticProviderFixture = createFixture()
