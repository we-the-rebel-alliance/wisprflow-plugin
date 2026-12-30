// The manifest and the handler table: names, every method and its class, the six sources, the eight actions and the
// bus event, and no handler for a pass-through MCP tool.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { accountName, accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest, manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { methodEntries } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { runtimeFor } from "../support/handlers.ts"

/** The 26 pass-through tool names from the recorded live captures of the vendor's tools/list. */
const LIVE = JSON.parse(readFileSync(new URL("../fixtures/live-tools.json", import.meta.url), "utf8")) as {
  count: number
  annotationsObserved: number
  readOnlyHints: number
  tools: { name: string; readOnlyHint: boolean | null }[]
}
const MCP_TOOLS = LIVE.tools.map((tool) => tool.name)

/** The plugin's own methods, which have a handler and are not the vendor's tools. */
const OWN = ["accounts_add", "accounts_list", "accounts_remove", "calendar_agenda", "events_list", "folders_list", "probe", "scratchpad_list", "series_list", "status"]

/** The eight preview and commit pairs, by the write each commits. */
const PAIRS: readonly (readonly [string, string, string])[] = [
  ["plan_notes_append", "commit_notes_append", "add_to_meeting_notes"],
  ["plan_notes_edit", "commit_notes_edit", "edit_meeting_notes"],
  ["plan_folder_create", "commit_folder_create", "create_folder"],
  ["plan_folder_rename", "commit_folder_rename", "rename_folder"],
  ["plan_folder_add_meeting", "commit_folder_add_meeting", "add_meeting_to_folder"],
  ["plan_folder_remove_meeting", "commit_folder_remove_meeting", "remove_meeting_from_folder"],
  ["plan_folder_add_series", "commit_folder_add_series", "add_series_to_folder"],
  ["plan_folder_remove_series", "commit_folder_remove_series", "stop_adding_series_to_folder"],
]

const PLAN_METHODS = PAIRS.map(([plan]) => plan)
const COMMIT_METHODS = PAIRS.map(([, commit]) => commit)

test("the package and the manifest share one name", () => {
  assert.equal(manifest.plugin.name, "wisprflow")
  assert.equal(packageName, "@we-the-rebel-alliance/wisprflow-plugin")
  assert.equal(version, "0.0.17")
  assert.equal(manifest.version, 2)
  assert.deepEqual(manifest.plugin.host, { opencode: "2.6.7", tested: [] })
  assert.equal(checkManifest(manifest).ok, true)
  assert.match(manifestHash(manifest), /^sha256:[0-9a-f]{64}$/)
})

test("the live capture holds all 26 tools, and every declared pass-through tool is one of them", () => {
  assert.equal(LIVE.count, 26)
  assert.equal(LIVE.tools.length, 26)
  assert.equal(new Set(MCP_TOOLS).size, 26)
  assert.equal(LIVE.annotationsObserved, 16, "the 2026-11-14 listing observed annotation hints for 16 tools")
  assert.equal(LIVE.readOnlyHints, 16, "every tool that listed a read-only hint is read-only")
  const declared = Object.keys(manifest.methods)
    .filter((name) => name.startsWith("mcp:"))
    .map((name) => name.slice("mcp:".length))
    .sort()
  assert.deepEqual(declared, [...MCP_TOOLS].sort(), "every pass-through tool the manifest declares is one the server lists")
})

test("the methods table classifies all 52 callables, including every pass-through tool", () => {
  const names = Object.keys(manifest.methods)
  assert.equal(names.length, 52)
  assert.deepEqual(
    names.filter((name) => !name.startsWith("mcp:") && !PLAN_METHODS.includes(name) && !COMMIT_METHODS.includes(name)).sort(),
    [...OWN].sort(),
  )
  assert.deepEqual(
    names.filter((name) => name.startsWith("mcp:")).map((name) => name.slice("mcp:".length)).sort(),
    [...MCP_TOOLS].sort(),
  )

  // The ten tools added on 2026-12-21 carry the class the contract's own rule and the tool's own text give them.
  const WRITES: Readonly<Record<string, string>> = {
    "mcp:add_to_meeting_notes": "write",
    "mcp:edit_meeting_notes": "write",
    "mcp:create_folder": "write",
    "mcp:rename_folder": "write",
    // Filing into a shared folder widens access, so these are class share, not write.
    "mcp:add_meeting_to_folder": "share",
    // The contract refuses any class but delete for a remove_* method, and the tool takes a meeting out of a folder.
    "mcp:remove_meeting_from_folder": "delete",
    "mcp:add_series_to_folder": "share",
    // Stopping a rule can take meetings out of a folder, so it carries the stricter delete class.
    "mcp:stop_adding_series_to_folder": "delete",
    "mcp:get_meeting_attachments": "read",
    "mcp:list_series_rules": "read",
  }
  for (const [name, cls] of Object.entries(WRITES)) assert.equal(manifest.methods[name]?.class, cls, name)

  const COMMIT_CLASSES: Readonly<Record<string, string>> = {
    commit_notes_append: "write",
    commit_notes_edit: "write",
    commit_folder_create: "write",
    commit_folder_rename: "write",
    commit_folder_add_meeting: "share",
    commit_folder_remove_meeting: "delete",
    commit_folder_add_series: "share",
    commit_folder_remove_series: "delete",
  }
  for (const [name, cls] of Object.entries(COMMIT_CLASSES)) assert.equal(manifest.methods[name]?.class, cls, `${name} is class ${cls}`)

  for (const [name, method] of Object.entries(manifest.methods)) {
    if (name === "events_list" || name === "probe" || name === "calendar_agenda" || name === "folders_list" || name === "scratchpad_list" || name === "series_list" || PLAN_METHODS.includes(name)) assert.equal(method.accounts, "optional", name)
    else assert.ok(method.accounts === undefined || method.accounts === "none", name)
    if (name.startsWith("mcp:")) assert.equal(method.class, WRITES[name] ?? "read", `${name}'s class is stated`)
    else if (name === "accounts_add" || name === "accounts_remove") assert.equal(method.class, "admin", name)
    else if (!COMMIT_METHODS.includes(name)) assert.equal(method.class, "read", name)
  }

  assert.deepEqual(
    Object.entries(manifest.methods)
      .filter(([, method]) => method.effect === "ask")
      .map(([name]) => name),
    [],
    "allow-by-default permissions leave no stale effect ask",
  )
  assert.deepEqual(
    Object.entries(manifest.methods)
      .filter(([, method]) => method.effect === "deny")
      .map(([name]) => name),
    [],
  )
  assert.equal(manifest.methods.events_list?.operations?.[0], "search_meetings")
  assert.equal(manifest.methods.calendar_agenda?.operations?.[0], "list_upcoming_meetings")
  for (const [method, operations] of [
    ["folders_list", ["list_folders"]],
    ["scratchpad_list", ["search_scratchpad_notes"]],
    ["series_list", ["list_series_rules"]],
  ] as const) {
    assert.deepEqual(manifest.methods[method]?.operations, operations, `${method} declares the read operation it runs`)
  }
  for (const [method, operations] of [
    ["plan_folder_rename", ["list_folders"]],
    ["plan_folder_add_meeting", ["list_folders"]],
    ["plan_folder_remove_meeting", ["list_folders"]],
    ["plan_folder_add_series", ["list_folders"]],
    ["plan_folder_remove_series", ["list_series_rules", "list_folders"]],
  ] as const) {
    assert.deepEqual(manifest.methods[method]?.operations, operations, `${method} declares the reads its preview makes`)
  }
})

test("the generated access rules are allow-by-default under all, ask under ask-changes and deny under read-only", () => {
  const rawWriteTools = [
    "add_to_meeting_notes",
    "edit_meeting_notes",
    "create_folder",
    "rename_folder",
    "add_meeting_to_folder",
    "remove_meeting_from_folder",
    "add_series_to_folder",
    "stop_adding_series_to_folder",
  ] as const
  const mutatingMethods = [
    "accounts_add",
    "accounts_remove",
    "commit_notes_append",
    "commit_notes_edit",
    "commit_folder_create",
    "commit_folder_rename",
    "commit_folder_add_meeting",
    "commit_folder_remove_meeting",
    "commit_folder_add_series",
    "commit_folder_remove_series",
  ] as const
  for (const level of ["all", "ask-changes", "read-only"] as const) {
    const rules = rulesFor(manifest, level, ["work", "personal"])
    const mutatingExpected = level === "all" ? "allow" : level === "ask-changes" ? "ask" : "deny"
    for (const tool of rawWriteTools) {
      assert.equal(evaluate(rules, `wisprflow-work_${tool}`, "*"), mutatingExpected, `${tool} at ${level}`)
      assert.equal(evaluate(rules, `wisprflow-personal_${tool}`, "*"), mutatingExpected, `${tool} for personal at ${level}`)
    }
    for (const tool of ["get_participant_contacts", "get_meeting_participants_enriched", "search_meetings", "list_folders", "search_scratchpad_notes"]) {
      assert.equal(evaluate(rules, `wisprflow-work_${tool}`, "*"), "allow", `${tool} is allow-by-default at ${level}`)
    }
    for (const method of mutatingMethods) assert.equal(evaluate(rules, `wisprflow.${method}`, "*"), mutatingExpected, `${method} at ${level}`)
    for (const method of [...PLAN_METHODS, "status", "accounts_list", "probe", "events_list", "calendar_agenda", "folders_list", "scratchpad_list", "series_list"]) {
      assert.equal(evaluate(rules, `wisprflow.${method}`, "*"), "allow", `${method} is a read at ${level}`)
    }
  }
})

test("the eight writes are a plan that writes nothing and a commit that runs one vendor tool", () => {
  const COMMIT_OPERATIONS: Readonly<Record<string, readonly string[]>> = {
    plan_notes_append: ["add_to_meeting_notes"],
    plan_notes_edit: ["edit_meeting_notes"],
    plan_folder_create: ["create_folder"],
    plan_folder_rename: ["rename_folder", "list_folders"],
    plan_folder_add_meeting: ["add_meeting_to_folder", "list_folders"],
    plan_folder_remove_meeting: ["remove_meeting_from_folder", "list_folders"],
    plan_folder_add_series: ["add_series_to_folder", "list_folders"],
    plan_folder_remove_series: ["stop_adding_series_to_folder", "list_series_rules", "list_folders"],
  }
  for (const [plan, commit, tool] of PAIRS) {
    const planner = manifest.methods[plan]
    const committer = manifest.methods[commit]
    assert.ok(planner !== undefined && committer !== undefined, `${plan} and ${commit} are declared`)
    assert.equal(planner.class, "read", `${plan} writes nothing, so it is a read`)
    assert.equal(planner.plans, true, `${plan} plans`)
    assert.equal(planner.accounts, "optional", `${plan} resolves the account a person is choosing for`)
    assert.notEqual(committer.class, "read", `${commit} changes something`)
    assert.equal(committer.commits, plan, `${commit} commits ${plan}`)
    assert.equal(committer.accounts, "none", `${commit} takes only the planId, and the grant names the account`)
    assert.deepEqual(committer.operations, COMMIT_OPERATIONS[plan], `${commit} declares its write and target recheck reads`)
    assert.equal(committer.operations?.[0], tool, `${commit} runs ${tool}`)
    // The pass-through row for the same tool is its own declaration, and its class is the contract's own.
    assert.ok(manifest.methods[`mcp:${tool}`] !== undefined, `${tool} is still declared as a pass-through tool`)
  }
})

test("the six sources name their method, category, privacy, service, size and signals", () => {
  const [events, list, calendar, folders, scratchpad, series] = manifest.sources
  assert.equal(manifest.sources.length, 6)
  assert.equal(events?.id, "wisprflow.meetings")
  assert.equal(events?.kind, "events")
  assert.equal(events?.category, "meeting")
  assert.equal(events?.reads, "meeting")
  assert.equal(list?.id, "wisprflow.meetings.list")
  assert.equal(list?.kind, "snapshot")
  assert.equal(list?.category, "meeting")
  assert.equal(list?.output, "list")
  for (const source of [events, list]) {
    assert.equal(source?.method, "events_list")
    assert.equal(typeof source?.service === "object" ? source.service.id : source?.service, "wisprflow.meetings")
    if (typeof source?.service === "object" && source.service !== null) assert.equal(source.service.label, "Meetings")
    assert.equal(source?.cadence?.suggestMinutes, 5)
    assert.equal(source?.private, true)
    assert.equal(source?.cost?.class, "free")
    assert.equal(source?.maxBytes, source === events ? 262_144 : 65_536)
    assert.deepEqual(source?.operations, ["search_meetings"])
    // The eight writes nudge the meetings source after their change, so the meetings sources carry the signal.
    assert.deepEqual(source?.signals, ["bus"])
    // Whole-source consent only: there is no provider filter to restrict, and no verified provider subject mapping.
    assert.equal(source?.scope, undefined)
    assert.equal(source?.identityService, undefined)
  }
  assert.deepEqual(events?.input, { source: "wisprflow" })
  assert.deepEqual(list?.input, { source: "wisprflow", list: "meetings" })

  assert.equal(calendar?.id, "wisprflow.calendar")
  assert.equal(calendar?.kind, "snapshot")
  assert.equal(calendar?.category, "calendar")
  assert.equal(calendar?.output, "agenda")
  assert.equal(calendar?.method, "calendar_agenda")
  assert.deepEqual(calendar?.input, { source: "wisprflow" })
  assert.equal(typeof calendar?.service === "object" ? calendar.service.id : calendar?.service, "wisprflow.calendar")
  if (typeof calendar?.service === "object" && calendar.service !== null) assert.equal(calendar.service.label, "Calendar")
  assert.deepEqual(calendar?.operations, ["list_upcoming_meetings"])
  // The calendar is read only, so it declares no signal: nothing in it is ever announced.
  assert.equal(calendar?.signals, undefined)
  assert.equal(calendar?.scope, undefined)
  assert.equal(calendar?.identityService, undefined)
  assert.equal(calendar?.private, true)
  assert.equal(calendar?.cost?.class, "free")
  assert.equal(calendar?.maxBytes, 65_536)

  const listSources = [
    [folders, "wisprflow.folders", "folders_list", "meeting", "wisprflow.meetings", "Meetings", ["list_folders"], ["bus"]],
    [scratchpad, "wisprflow.scratchpad", "scratchpad_list", "document", "wisprflow.scratchpad", "Scratchpad", ["search_scratchpad_notes"], undefined],
    [series, "wisprflow.series", "series_list", "meeting", "wisprflow.meetings", "Meetings", ["list_series_rules"], ["bus"]],
  ] as const
  for (const [source, id, method, category, serviceID, label, operations, signals] of listSources) {
    assert.equal(source?.id, id)
    assert.equal(source?.kind, "snapshot")
    assert.equal(source?.category, category)
    assert.equal(source?.output, "list")
    assert.equal(source?.method, method)
    assert.deepEqual(source?.input, { source: "wisprflow" })
    assert.equal(typeof source?.service === "object" ? source.service.id : source?.service, serviceID)
    if (typeof source?.service === "object" && source.service !== null) assert.equal(source.service.label, label)
    assert.deepEqual(source?.operations, operations)
    assert.deepEqual(source?.signals, signals)
    assert.equal(source?.cadence?.suggestMinutes, 5)
    assert.equal(source?.private, true)
    assert.equal(source?.cost?.class, "free")
    assert.equal(source?.maxBytes, 65_536)
    assert.equal(source?.scope, undefined)
    assert.equal(source?.identityService, undefined)
  }
})

test("the eight actions name a plan, a commit, effects, reversibility and what they act on", () => {
  assert.equal(manifest.actions.length, 8)
  for (const [index, [plan, commit]] of PAIRS.entries()) {
    const action = manifest.actions[index]
    assert.ok(action !== undefined)
    assert.equal(action.preview, plan)
    assert.equal(action.commit, commit)
    assert.ok(action.title.length > 0 && action.title.length <= 80, `${action.id} has a title`)
    assert.ok(action.description.length > 0 && action.description.length <= 500, `${action.id} has a description`)
    assert.equal(typeof action.reversible, "boolean", `${action.id} states reversibility`)
    assert.ok(Array.isArray(action.effects) && action.effects.length > 0, `${action.id} states its effects`)
  }
  const byID = new Map(manifest.actions.map((action) => [action.id, action]))
  assert.deepEqual([...byID.keys()], [
    "wisprflow.notes-append",
    "wisprflow.notes-edit",
    "wisprflow.folder-create",
    "wisprflow.folder-rename",
    "wisprflow.folder-add-meeting",
    "wisprflow.folder-remove-meeting",
    "wisprflow.folder-add-series",
    "wisprflow.folder-remove-series",
  ])
  // Notes and a new private folder stay local; folder renames and shared-folder filing reach other people.
  for (const id of ["wisprflow.notes-append", "wisprflow.notes-edit", "wisprflow.folder-create"]) {
    assert.deepEqual(byID.get(id)?.effects, ["local"], id)
    assert.equal(byID.get(id)?.reversible, false, `${id} states no unsupported undo`)
    assert.equal(byID.get(id)?.undo, undefined, `${id} has no undo action`)
  }
  for (const id of ["wisprflow.folder-rename", "wisprflow.folder-add-meeting", "wisprflow.folder-remove-meeting"]) {
    assert.deepEqual(byID.get(id)?.effects, ["notify"], `${id} can reach the members of a shared folder`)
  }
  // Series add and remove cannot restore the previous rule or meetings, so they state irreversibility truthfully.
  for (const id of ["wisprflow.folder-add-series", "wisprflow.folder-remove-series"]) {
    assert.deepEqual(byID.get(id)?.effects, ["notify", "irreversible"], `${id} reaches others and cannot be undone`)
    assert.equal(byID.get(id)?.reversible, false, `${id} cannot be undone`)
    assert.equal(byID.get(id)?.undo, undefined, `${id} has no undo action`)
  }
  // Removal from a folder has no plugin undo claim (whoever already read a shared meeting has read it).
  assert.equal(byID.get("wisprflow.folder-remove-meeting")?.reversible, false, "a folder removal has no universal undo")
  assert.equal(byID.get("wisprflow.folder-remove-meeting")?.undo, undefined)
  assert.equal(byID.get("wisprflow.folder-rename")?.reversible, false, "a folder rename has no distinct undo action")
  assert.equal(byID.get("wisprflow.folder-rename")?.undo, undefined)
  // The six meeting actions act on a meeting the events or list source lists, and bind the event's meetingId.
  const meetingActions: Readonly<Record<string, { readonly promptField?: string }>> = {
    "wisprflow.notes-append": { promptField: "text" },
    "wisprflow.notes-edit": { promptField: "new_text" },
    "wisprflow.folder-add-meeting": {},
    "wisprflow.folder-remove-meeting": {},
    "wisprflow.folder-add-series": {},
    "wisprflow.folder-remove-series": {},
  }
  for (const [id, extra] of Object.entries(meetingActions)) {
    const applies = byID.get(id)?.appliesTo
    assert.deepEqual(applies?.sources, ["wisprflow.meetings", "wisprflow.meetings.list"], id)
    assert.deepEqual(
      applies?.events,
      [{ kind: "meeting", input: { meeting_id: "ids.meetingId" }, ...extra }],
      id,
    )
  }
  for (const id of ["wisprflow.folder-create", "wisprflow.folder-rename"]) {
    assert.equal(byID.get(id)?.appliesTo, undefined, `${id} acts on no listed item`)
  }
  // For this beta, folder-add-meeting is declared non-reversible (no non-MCP folder-membership read exists, and shared-folder notification cannot be undone); folder-remove-meeting remains the separate removal action.
  assert.equal(byID.get("wisprflow.folder-add-meeting")?.reversible, false, "folder-add-meeting declares reversible: false for this beta")
  assert.equal(byID.get("wisprflow.folder-add-meeting")?.undo, undefined, "folder-add-meeting omits undo for this beta")
  assert.ok(byID.get("wisprflow.folder-remove-meeting")?.preview !== undefined && byID.get("wisprflow.folder-remove-meeting")?.commit !== undefined, "folder-remove-meeting remains a separate declared action")
})

test("the plugin declares one honest bus event, and only the one it emits", () => {
  assert.deepEqual(manifest.events, { changed: {} })
})

test("the handler table matches the manifest's own methods, and no pass-through tool has a handler", () => {
  const runtime = runtimeFor()
  const entries = methodEntries(manifest, handlersFor(runtime))
  assert.deepEqual(entries.map((entry) => entry.name).sort(), [...OWN, ...PLAN_METHODS, ...COMMIT_METHODS].sort())
  for (const [name, handler] of Object.entries(handlersFor(runtime))) {
    assert.ok(Object.hasOwn(manifest.methods, name))
    assert.equal(typeof handler.run, "function")
    assert.ok(handler.description.length > 0, `${name} describes itself for the agent tool`)
  }
})

test("two aliases are two servers, and the default is the plugin's own name", () => {
  const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  assert.deepEqual(plan.value.accounts.map((account) => account.alias), ["work", "personal"])
  assert.equal(accountName(manifest.plugin.name, "work"), "wisprflow-work")
  assert.equal(accountName(manifest.plugin.name, "personal"), "wisprflow-personal")
  assert.equal(accountName(manifest.plugin.name, "default"), "wisprflow")
})

test("every tool description and the namespace line are inside their budgets and on one line", () => {
  for (const [name, handler] of Object.entries(handlersFor(runtimeFor()))) {
    assert.ok(handler.description.length > 0 && handler.description.length <= 300, `${name} description is ${handler.description.length} characters`)
    assert.ok(!/[\r\n]/.test(handler.description), `${name} description is one line`)
  }
  assert.ok(manifest.plugin.summary.length <= 400)
  assert.ok(!/[\r\n]/.test(manifest.plugin.summary))
})
