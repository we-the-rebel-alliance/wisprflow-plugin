// The manifest and the handler table: names, every method and its class, the three sources, the eight actions and the
// bus event, and no handler for a pass-through MCP tool.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { accountName, accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { checkManifest, manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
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
const OWN = ["accounts_list", "calendar_agenda", "events_list", "probe", "status"]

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
  assert.equal(version, "0.0.13")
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

test("the methods table classifies all 47 callables, including every pass-through tool", () => {
  const names = Object.keys(manifest.methods)
  assert.equal(names.length, 47)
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
    "mcp:add_meeting_to_folder": "write",
    // The contract refuses any class but delete for a remove_* method, and the tool takes a meeting out of a folder.
    "mcp:remove_meeting_from_folder": "delete",
    "mcp:add_series_to_folder": "write",
    "mcp:stop_adding_series_to_folder": "write",
    "mcp:get_meeting_attachments": "read",
    "mcp:list_series_rules": "read",
  }
  for (const [name, cls] of Object.entries(WRITES)) assert.equal(manifest.methods[name]?.class, cls, name)

  for (const [name, method] of Object.entries(manifest.methods)) {
    if (name === "events_list" || name === "probe" || name === "calendar_agenda" || PLAN_METHODS.includes(name)) assert.equal(method.accounts, "optional", name)
    else assert.ok(method.accounts === undefined || method.accounts === "none", name)
    if (name.startsWith("mcp:")) assert.equal(method.class, WRITES[name] ?? "read", `${name}'s class is stated`)
    else if (!COMMIT_METHODS.includes(name)) assert.equal(method.class, "read", name)
  }

  const asking = Object.entries(manifest.methods)
    .filter(([, method]) => method.effect === "ask")
    .map(([name]) => name)
    .sort()
  assert.deepEqual(asking, ["mcp:get_meeting_participants_enriched", "mcp:get_participant_contacts"])
  assert.equal(manifest.methods.events_list?.operations?.[0], "search_meetings")
  assert.equal(manifest.methods.calendar_agenda?.operations?.[0], "list_upcoming_meetings")
})

test("the eight writes are a plan that writes nothing and a commit that runs one vendor tool", () => {
  for (const [plan, commit, tool] of PAIRS) {
    const planner = manifest.methods[plan]
    const committer = manifest.methods[commit]
    assert.ok(planner !== undefined && committer !== undefined, `${plan} and ${commit} are declared`)
    assert.equal(planner.class, "read", `${plan} writes nothing, so it is a read`)
    assert.equal(planner.plans, true, `${plan} plans`)
    assert.equal(planner.accounts, "optional", `${plan} resolves the account a person is choosing for`)
    assert.equal(committer.class, "write", `${commit} changes something`)
    assert.equal(committer.commits, plan, `${commit} commits ${plan}`)
    assert.equal(committer.accounts, "none", `${commit} takes only the planId, and the grant names the account`)
    assert.deepEqual(committer.operations, [tool], `${commit} runs ${tool}`)
    // The pass-through row for the same tool is its own declaration, and its class is the contract's own.
    assert.ok(manifest.methods[`mcp:${tool}`] !== undefined, `${tool} is still declared as a pass-through tool`)
  }
})

test("the three sources name their method, service, size and signals", () => {
  const [events, list, calendar] = manifest.sources
  assert.equal(manifest.sources.length, 3)
  assert.equal(events?.id, "wisprflow.meetings")
  assert.equal(events?.kind, "events")
  assert.equal(events?.reads, "meeting")
  assert.equal(list?.id, "wisprflow.meetings.list")
  assert.equal(list?.kind, "snapshot")
  assert.equal(list?.output, "list")
  for (const source of [events, list]) {
    assert.equal(source?.method, "events_list")
    assert.equal(typeof source?.service === "object" ? source.service.id : source?.service, "wisprflow.meetings")
    if (typeof source?.service === "object" && source.service !== null) assert.equal(source.service.label, "Meetings")
    assert.equal(source?.cadence?.suggestMinutes, 5)
    assert.equal(source?.private, true)
    assert.equal(source?.cost?.class, "free")
    assert.equal(source?.maxBytes, 65_536)
    assert.deepEqual(source?.operations, ["search_meetings"])
    // The eight writes nudge the meetings source after their change, so the meetings sources carry the signal.
    assert.deepEqual(source?.signals, ["bus"])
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
  assert.equal(calendar?.private, true)
  assert.equal(calendar?.cost?.class, "free")
  assert.equal(calendar?.maxBytes, 65_536)
})

test("the eight actions name a plan, a commit, an effect and what they act on", () => {
  assert.equal(manifest.actions.length, 8)
  for (const [index, [plan, commit]] of PAIRS.entries()) {
    const action = manifest.actions[index]
    assert.ok(action !== undefined)
    assert.equal(action.preview, plan)
    assert.equal(action.commit, commit)
    assert.equal(action.effect, "local", `${action.id} keeps to the person's own workspace`)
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
  // The two note writes act on a meeting the events or list source lists; the folder writes act on no listed item.
  for (const id of ["wisprflow.notes-append", "wisprflow.notes-edit"]) {
    assert.deepEqual(byID.get(id)?.appliesTo?.sources, ["wisprflow.meetings", "wisprflow.meetings.list"], id)
  }
  for (const id of ["wisprflow.folder-create", "wisprflow.folder-rename"]) {
    assert.equal(byID.get(id)?.appliesTo, undefined, `${id} acts on no listed item`)
    assert.equal(byID.get(id)?.reversible, undefined, `${id} states no undo`)
  }
  for (const id of ["wisprflow.folder-add-meeting", "wisprflow.folder-remove-meeting", "wisprflow.folder-add-series", "wisprflow.folder-remove-series"]) {
    assert.equal(byID.get(id)?.reversible, true, `${id} can be undone`)
  }
  // A folder rename cannot be undone by another call, and a folder create is undone only by a delete the plugin has none of.
  assert.notEqual(byID.get("wisprflow.folder-rename")?.reversible, true)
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

test("the namespace line is inside the fixed-context budget", () => {
  assert.ok(manifest.plugin.summary.length <= 400)
  assert.ok(!manifest.plugin.summary.includes("\n"))
})
