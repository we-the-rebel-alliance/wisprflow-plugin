// The eight preview-then-commit writes, driven through their handlers: the preview writes nothing and calls the vendor
// not at all, the commit runs the one tool the plan names with the input the plan kept, a forged or stale plan is
// refused, every field is checked twice, and each commit nudges the bus exactly once.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { manifest, packageName } from "../../src/manifest.ts"
import { createProvider, type Host } from "../../src/provider/client.ts"
import { callFor, fakeHost, runtimeFor } from "../support/handlers.ts"

/** One bus nudge a commit sent. */
interface Event {
  readonly event: string
  readonly data: Readonly<Record<string, unknown>>
}

/** The vendor tools that are reads made by a preview to resolve folder target and audience. */
const PREVIEW_READS = new Set(["list_folders", "list_series_rules"])

/** The vendor tool calls that changed or attempted to change state. */
function writeCalls(fake: ReturnType<typeof fakeHost>) {
  return fake.calls.filter((call) => !PREVIEW_READS.has(call.tool))
}

/** A stable snapshot of the fake provider's folder membership and series-rule state. */
function providerState(fake: ReturnType<typeof fakeHost>): string {
  const memberships = Object.fromEntries(
    Object.entries(fake.state.memberships).map(([alias, folders]) => [
      alias,
      Object.fromEntries([...folders.entries()].map(([folderID, meetings]) => [folderID, [...meetings].sort()])),
    ]),
  )
  const rules = Object.fromEntries(
    Object.entries(fake.state.rules).map(([alias, held]) => [
      alias,
      [...held.values()]
        .map((rule) => ({ id: rule.id, folderID: rule.folderID, scope: rule.scope, added: [...rule.added].sort() }))
        .sort((left, right) => left.id.localeCompare(right.id)),
    ]),
  )
  const notes = Object.fromEntries(Object.entries(fake.state.notes).map(([alias, held]) => [alias, Object.fromEntries([...held.entries()].sort())]))
  return JSON.stringify({ memberships, rules, notes })
}

/** A call context with a bus that records every nudge, and the events it recorded. */
function recordingCall(account = "work"): { readonly call: MethodCall; readonly events: Event[] } {
  const events: Event[] = []
  const base = callFor(account)
  const call = {
    ...base,
    bus: { emit: async (event: string, data: Readonly<Record<string, unknown>>) => void events.push({ event, data }) },
  } as unknown as MethodCall
  return { call, events }
}

/** The plan a preview answered, as the register keeps it and hands it to the commit. */
interface PlanAnswer {
  readonly method: string
  readonly account: string
  readonly output: Record<string, unknown>
  readonly changes: readonly string[]
  readonly trust: string
  readonly request: Record<string, unknown>
  readonly recheck?: Record<string, unknown>
}

/** Run a preview and return its answer, with the call it saw. */
async function preview(runtime: HandlerRuntime, method: string, input: Record<string, unknown>, account = "work"): Promise<{ plan: PlanAnswer; events: Event[] }> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  const { call, events } = recordingCall(account)
  const answer = (await handler.run(input, call)) as PlanAnswer
  return { plan: answer, events }
}

/** Run a commit over a plan, as `register` does: the plan is `call.plan`, and the input is only the planId. */
async function commit(runtime: HandlerRuntime, method: string, plan: unknown, account = "work"): Promise<{ output: Record<string, unknown>; events: Event[] }> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  const { call, events } = recordingCall(account)
  const answer = (await handler.run({ planId: "plan_test" }, { ...call, plan } as unknown as MethodCall)) as { output: Record<string, unknown> }
  return { output: answer.output, events }
}

/** The code a refused preview or commit answers. */
function codeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  return action().then(
    () => undefined,
    (error: unknown) => (error instanceof SourceError ? error.code : undefined),
  )
}

/** One write: its preview and commit methods, the tool the commit runs, and the input the preview takes. */
interface Write {
  readonly action: string
  readonly preview: string
  readonly commit: string
  readonly tool: string
  readonly input: Record<string, unknown>
}

/** The eight writes, with an input each preview accepts. */
const WRITES: readonly Write[] = [
  { action: "wisprflow.notes-append", preview: "plan_notes_append", commit: "commit_notes_append", tool: "add_to_meeting_notes", input: { meeting_id: "w-01", text: "## Prep\n\nRead the summary." } },
  { action: "wisprflow.notes-edit", preview: "plan_notes_edit", commit: "commit_notes_edit", tool: "edit_meeting_notes", input: { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" } },
  { action: "wisprflow.folder-create", preview: "plan_folder_create", commit: "commit_folder_create", tool: "create_folder", input: { name: "Pilot" } },
  { action: "wisprflow.folder-rename", preview: "plan_folder_rename", commit: "commit_folder_rename", tool: "rename_folder", input: { folder_id: "fol-01", name: "Pilot, renamed" } },
  { action: "wisprflow.folder-add-meeting", preview: "plan_folder_add_meeting", commit: "commit_folder_add_meeting", tool: "add_meeting_to_folder", input: { meeting_id: "w-01", folder_id: "fol-01" } },
  { action: "wisprflow.folder-remove-meeting", preview: "plan_folder_remove_meeting", commit: "commit_folder_remove_meeting", tool: "remove_meeting_from_folder", input: { meeting_id: "w-01", folder_id: "fol-01" } },
  { action: "wisprflow.folder-add-series", preview: "plan_folder_add_series", commit: "commit_folder_add_series", tool: "add_series_to_folder", input: { folder_id: "fol-01", meeting_id: "w-01", scope: "all" } },
  { action: "wisprflow.folder-remove-series", preview: "plan_folder_remove_series", commit: "commit_folder_remove_series", tool: "stop_adding_series_to_folder", input: { rule_id: "rule-01", past_meetings: "keep" } },
]

test("the eight writes are the eight actions the manifest declares", () => {
  assert.deepEqual(manifest.actions.map((action) => action.id), WRITES.map((write) => write.action))
  for (const write of WRITES) {
    const action = manifest.actions.find((entry) => entry.id === write.action)
    assert.ok(action !== undefined)
    assert.equal(action.preview, write.preview)
    assert.equal(action.commit, write.commit)
    assert.equal(manifest.methods[write.commit]?.operations?.[0], write.tool)
  }
})

test("every preview writes nothing, changes no provider state and answers the commit it plans for", async () => {
  for (const write of WRITES) {
    const fake = fakeHost()
    const before = providerState(fake)
    const { plan, events } = await preview(runtimeFor(fake), write.preview, write.input)
    assert.equal(writeCalls(fake).length, 0, `${write.preview} called a write tool`)
    assert.ok(fake.calls.every((call) => PREVIEW_READS.has(call.tool)), `${write.preview} only read folder metadata`)
    assert.equal(providerState(fake), before, `${write.preview} changed provider state`)
    assert.equal(events.length, 0, `${write.preview} nudged the bus`)
    assert.equal(plan.method, write.commit, `${write.preview} names ${write.commit}`)
    assert.equal(plan.account, "work")
    assert.equal(plan.trust, "untrusted")
    assert.deepEqual(plan.request, write.input, `${write.preview} keeps the request the commit runs`)
    assert.ok(plan.changes.length > 0, `${write.preview} says what will change`)
    for (const change of plan.changes) {
      assert.ok(change.length > 0 && change.length <= 500, `${write.preview}'s change is 1 to 500 characters`)
      assert.ok(!change.includes("\n"), `${write.preview}'s change is one line`)
    }
    assert.ok(plan.changes.length <= 20, `${write.preview} names at most 20 changes`)
  }
})

test("every commit runs the one tool its plan names, with the input the plan kept, and nudges the bus once", async () => {
  for (const write of WRITES) {
    const fake = fakeHost()
    const runtime = runtimeFor(fake)
    const { plan } = await preview(runtime, write.preview, write.input)
    const { output, events } = await commit(runtime, write.commit, plan)
    const writes = writeCalls(fake)
    assert.equal(writes.length, 1, `${write.commit} ran one vendor tool`)
    assert.equal(writes[0]?.tool, write.tool, `${write.commit} ran ${write.tool}`)
    const expected = { ...write.input }
    // A preview never sends the fields a caller leaves out, so the plan holds exactly what the two checks accepted.
    assert.deepEqual(writes[0]?.input, expected, `${write.commit} sent the plan's request`)
    assert.equal(output.account, "work")
    assert.equal(output.trust, "untrusted")
    assert.deepEqual(events, [{ event: "changed", data: { capability: "wisprflow.meetings", account: "work", reason: write.commit.replace(/^commit_/, "").replaceAll("_", "-") } }])
    // The answer the commit gives fits the action's own output schema, which is the commit's inner answer shape.
    const declared = manifest.actions.find((entry) => entry.id === write.action)
    assert.ok(declared !== undefined)
    const checked = inlineOutputSchema(declared.output)
    assert.equal(checked.problem, undefined)
    assert.equal(checked.check?.(output).ok, true, `${write.commit}'s output fits its action's schema`)
  }
})

test("a commit refuses a plan another method answered, and a plan that holds no request", async () => {
  const runtime = runtimeFor()
  const other = WRITES[0]
  const own = WRITES[1]
  assert.ok(other !== undefined && own !== undefined)
  const { plan } = await preview(runtime, other.preview, other.input)
  assert.equal(await codeOf(() => commit(runtime, own.commit, plan)), "PLAN_INVALID", "another method's plan is refused")
  const forged = { ...plan, method: own.commit, request: undefined }
  assert.equal(await codeOf(() => commit(runtime, own.commit, forged)), "PLAN_INVALID", "a plan with no request is refused")
  assert.equal(await codeOf(() => commit(runtime, own.commit, { ...plan, method: own.commit, request: "not an object" })), "PLAN_INVALID")
  assert.equal(await codeOf(() => commit(runtime, own.commit, undefined)), "PLAN_INVALID", "a commit with no plan is refused")
})

test("a plan re-validated at commit refuses a request its own schema would not accept", async () => {
  const runtime = runtimeFor()
  for (const write of WRITES) {
    const { plan } = await preview(runtime, write.preview, write.input)
    // Every request is checked again, so a forged plan carrying an unknown field or a bad type is refused.
    const extra = { ...plan, request: { ...(plan.request as Record<string, unknown>), rogue: "x" } }
    assert.equal(await codeOf(() => commit(runtime, write.commit, extra)), "INPUT_INVALID", `${write.commit} checks the plan's fields again`)
  }
})

test("a passed field is checked again, so a plan carrying one is refused whatever its type", async () => {
  const runtime = runtimeFor()
  const { plan: base } = await preview(runtime, "plan_folder_create", { name: "Pilot" })
  for (const name of ["", "   ", "n".repeat(201)]) {
    const plan = { ...base, request: { name } }
    assert.equal(await codeOf(() => commit(runtime, "commit_folder_create", plan)), "INPUT_INVALID", JSON.stringify(name.slice(0, 10)))
  }
  const plan = { ...base, request: { name: 42 } }
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_create", plan)), "INPUT_INVALID")
})

test("a preview refuses the fields, types and combinations its method does not take", async () => {
  const runtime = runtimeFor()
  const cases: readonly (readonly [string, Record<string, unknown>])[] = [
    ["plan_notes_append", { text: "## Prep" }],
    ["plan_notes_append", { meeting_id: "w-01", calendar_id: "ev-01", text: "## Prep" }],
    ["plan_notes_append", { meeting_id: "w-01", text: "" }],
    ["plan_notes_append", { meeting_id: "w-01", text: "t".repeat(16_385) }],
    ["plan_notes_append", { meeting_id: "w-01", text: "## Prep", rogue: "x" }],
    ["plan_notes_edit", { meeting_id: "w-01", old_text: "x" }],
    ["plan_notes_edit", { meeting_id: "w-01", old_text: "", new_text: "y" }],
    ["plan_folder_create", { name: "" }],
    ["plan_folder_rename", { folder_id: "fol-01" }],
    ["plan_folder_add_meeting", { folder_id: "fol-01" }],
    ["plan_folder_remove_meeting", { meeting_id: "w-01" }],
    ["plan_folder_add_series", { folder_id: "fol-01", scope: "all" }],
    ["plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "some" }],
    ["plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", calendar_id: "ev-01", scope: "all" }],
    ["plan_folder_remove_series", { past_meetings: "keep" }],
    ["plan_folder_remove_series", { rule_id: "rule-01", folder_id: "fol-01" }],
    ["plan_folder_remove_series", { folder_id: "fol-01" }],
    ["plan_folder_remove_series", { folder_id: "fol-01", past_meetings: "everything" }],
  ]
  for (const [method, input] of cases) {
    assert.equal(await codeOf(() => preview(runtime, method, input)), "INPUT_INVALID", `${method} ${JSON.stringify(input).slice(0, 80)}`)
  }
})

test("a reference that is whitespace, too long or not a string is refused", async () => {
  const runtime = runtimeFor()
  for (const meeting_id of ["", "  ", "a b", "x".repeat(201), 42, null]) {
    assert.equal(await codeOf(() => preview(runtime, "plan_notes_append", { meeting_id, text: "## Prep" })), "INPUT_INVALID", JSON.stringify(meeting_id))
  }
})

test("an empty replacement deletes a passage, so the edit preview accepts it and says so", async () => {
  const runtime = runtimeFor()
  const { plan } = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "" })
  assert.equal(plan.request["new_text"], "")
  assert.match(plan.changes[0] ?? "", /Delete 7 characters/)
  const { output } = await commit(runtime, "commit_notes_edit", plan)
  assert.equal(output.replaced, 7)
  assert.equal(output.written, 0)
})

test("cancel and rejection: a write the server refuses is UNAVAILABLE with a next step, and nudges nothing", async () => {
  const runtime = runtimeFor(fakeHost({ writeFail: { work: "the folder is not the user's" } }))
  const { plan } = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  const error = await commit(runtime, "commit_folder_add_meeting", plan).then(
    () => undefined,
    (caught: unknown) => caught,
  )
  assert.ok(error instanceof SourceError)
  assert.equal(error.code, "UNAVAILABLE")
  assert.match(error.message, /add_meeting_to_folder failed/)
  assert.match(error.message, /Next step: /)
})

test("a preview keeps a request inside the plan's own budget, so the register never refuses it", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  // The two note writes take 16 KB fields, so the largest request they accept is far under the 64 KB one plan holds.
  const text = "t".repeat(16_384)
  const { plan } = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: text, new_text: text })
  assert.equal(plan.request["old_text"], text)
  assert.ok(Buffer.byteLength(JSON.stringify(plan.request)) < 65_536)
  // A field over the method's own bound is refused before any budget matters.
  assert.equal(await codeOf(() => preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "t".repeat(16_385), new_text: "" })), "INPUT_INVALID")
  assert.equal(fake.calls.length, 0)
})

test("every preview discloses the exact notes text, folder target and audience, and the series consequences", async () => {
  const runtime = runtimeFor()
  const text = "## Prep\n\nRead the summary."
  const append = await preview(runtime, "plan_notes_append", { meeting_id: "w-01", text })
  assert.equal(append.plan.output["added_text"], text)
  assert.match(append.plan.changes.join(" "), /Read the summary/)

  const edit = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" })
  assert.equal(edit.plan.output["old_text"], "Kickoff")
  assert.equal(edit.plan.output["new_text"], "Kickoff, renamed")
  assert.match(edit.plan.changes.join(" "), /Kickoff/)
  assert.match(edit.plan.changes.join(" "), /Kickoff, renamed/)

  const removeText = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "" })
  assert.equal(removeText.plan.output["new_text"], "")
  assert.match(removeText.plan.changes.join(" "), /Delete 7 characters/)

  for (const [method, input] of [
    ["plan_folder_rename", { folder_id: "folder-shared", name: "Pilot, renamed" }],
    ["plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-shared" }],
    ["plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "folder-shared" }],
    ["plan_folder_add_series", { folder_id: "folder-shared", meeting_id: "w-01", scope: "from_this" }],
    ["plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" }],
  ] as const) {
    const { plan } = await preview(runtime, method, input)
    assert.equal(plan.output["folder_name"], "Customer Onboarding", `${method} names the target folder`)
    const audience = String(plan.output["audience"])
    assert.match(audience, /Customer Onboarding/)
    assert.match(audience, /3 people/)
    assert.match(audience, /Ada Example/)
    assert.match(plan.changes.join(" "), /Customer Onboarding/, `${method} changes name the folder`)
    assert.match(plan.changes.join(" "), /3 people|Ada Example/, `${method} changes state the audience`)
  }

  const addSeries = await preview(runtime, "plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" })
  const addConsequences = addSeries.plan.changes.join(" ")
  assert.match(addConsequences, /all/)
  assert.match(addConsequences, /every past and future meeting/)
  assert.match(addConsequences, /automatic/)
  assert.match(addConsequences, /irreversible/)
  assert.match(addConsequences, /cannot restore/)
  assert.doesNotMatch(addConsequences, /undoes this/)

  const removeSeries = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" })
  const removeConsequences = removeSeries.plan.changes.join(" ")
  assert.match(removeConsequences, /Customer Onboarding/)
  assert.match(removeConsequences, /remove_added|filed since the rule's start/)
  assert.match(removeConsequences, /irreversible/)
  assert.match(removeConsequences, /cannot restore/)
  assert.doesNotMatch(removeConsequences, /can file the series in the folder again/)
})

test("each commit answers the facts its write names and nothing from the write's text", async () => {
  const cases: readonly (readonly [string, string, Record<string, unknown>, Record<string, unknown>, Record<string, unknown>])[] = [
    ["plan_folder_create", "commit_folder_create", { name: "Pilot" }, { folder_id: "fol-new", outcome: "created" }, { folder_id: "fol-new", name: "Pilot", outcome: "created" }],
    ["plan_folder_add_meeting", "commit_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" }, { already_in_folder: true }, { already_in_folder: true }],
    ["plan_notes_append", "commit_notes_append", { meeting_id: "w-01", text: "## Prep" }, { already_present: true }, { already_present: true }],
    ["plan_folder_add_series", "commit_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" }, { rule_id: "rule-01", added_count: 4, incomplete: true }, { rule_id: "rule-01", added_count: 4, incomplete: true }],
    ["plan_folder_remove_series", "commit_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" }, { stopped: true, removed_count: 2, unchecked_count: 1 }, { stopped: true, removed_count: 2, unchecked_count: 1 }],
  ]
  for (const [planMethod, commitMethod, input, answer, expected] of cases) {
    const runtime = runtimeFor(fakeHost({ answers: { [String(manifest.methods[commitMethod]?.operations?.[0])]: { ...answer } } }))
    const { plan } = await preview(runtime, planMethod, input)
    const { output } = await commit(runtime, commitMethod, plan)
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(output[key], value, `${commitMethod}.${key}`)
  }
})

test("a series rule removal reports stopped: false when the server had no rule, rather than claiming a change", async () => {
  const runtime = runtimeFor(fakeHost({ answers: { stop_adding_series_to_folder: { stopped: false } } }))
  const { plan } = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" })
  const { output } = await commit(runtime, "commit_folder_remove_series", plan)
  assert.equal(output.stopped, false)
})

test("a series add never copies folder_id into rule_id, and takes id when the answer carries it beside the folder", async () => {
  const { plan } = await preview(runtimeFor(), "plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" })
  // A rule the answer names as `rule_id` is the rule, and the folder it filed into stays the folder.
  const named = await commit(runtimeFor(fakeHost({ answers: { add_series_to_folder: { outcome: "added", rule_id: "rule-09", folder_id: "fol-77" } } })), "commit_folder_add_series", plan)
  assert.equal(named.output["rule_id"], "rule-09")
  assert.equal(named.output["folder_id"], "fol-77")
  // A fresh id under `id` beside `folder_id` is the rule: the folder's own id never names it.
  const fresh = await commit(runtimeFor(fakeHost({ answers: { add_series_to_folder: { outcome: "added", id: "rule-10", folder_id: "fol-77" } } })), "commit_folder_add_series", plan)
  assert.equal(fresh.output["rule_id"], "rule-10")
  assert.equal(fresh.output["folder_id"], "fol-77")
  // With no rule id at all, the answer carries none: the folder's id is not a rule, and inventing one would name it.
  const silent = await commit(runtimeFor(fakeHost({ answers: { add_series_to_folder: { outcome: "added" } } })), "commit_folder_add_series", plan)
  assert.equal(silent.output["rule_id"], undefined, "a folder id is never the rule")
  assert.equal(silent.output["folder_id"], "fol-01")
  // The fake's own stateful series answer uses the next fresh rule id beside the folder id.
  const judged = await commit(runtimeFor(), "commit_folder_add_series", plan)
  assert.equal(judged.output["rule_id"], "rule-02")
  assert.equal(judged.output["folder_id"], "fol-01")
})

test("the provider's applied scope, incomplete reason, counts, notes and partial outcomes are preserved", async () => {
  const addRuntime = runtimeFor(
    fakeHost({
      answers: {
        add_series_to_folder: {
          outcome: "partially_added",
          rule_id: "rule-09",
          folder_id: "fol-01",
          scope: "all",
          added_count: 0,
          incomplete: true,
          incomplete_reason: "Two meetings had no readable calendar",
          note: "The rule was widened to all meetings.",
        },
      },
    }),
  )
  const addPlan = await preview(addRuntime, "plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "from_this" })
  assert.equal(addPlan.plan.output["scope"], "from_this", "the preview shows the requested scope")
  const added = await commit(addRuntime, "commit_folder_add_series", addPlan.plan)
  assert.equal(added.output["scope"], "all", "the commit preserves the wider scope the provider applied")
  assert.equal(added.output["added_count"], 0, "a zero added count is preserved")
  assert.equal(added.output["incomplete"], true)
  assert.equal(added.output["incomplete_reason"], "Two meetings had no readable calendar")
  assert.equal(added.output["note"], "The rule was widened to all meetings.")
  assert.equal(added.output["outcome"], "partially_added")

  const removeRuntime = runtimeFor(
    fakeHost({
      answers: {
        stop_adding_series_to_folder: {
          stopped: true,
          rule_id: "rule-09",
          folder_id: "fol-01",
          scope: "from_this",
          removed_count: 0,
          unchecked_count: 2,
          incomplete: true,
          incomplete_reason: "Two meetings could not be checked",
          note: "Calendar access is limited.",
        },
      },
    }),
  )
  const removePlan = await preview(removeRuntime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" })
  const removed = await commit(removeRuntime, "commit_folder_remove_series", removePlan.plan)
  assert.equal(removed.output["stopped"], true)
  assert.equal(removed.output["scope"], "from_this")
  assert.equal(removed.output["removed_count"], 0)
  assert.equal(removed.output["unchecked_count"], 2)
  assert.equal(removed.output["incomplete"], true)
  assert.equal(removed.output["incomplete_reason"], "Two meetings could not be checked")
  assert.equal(removed.output["note"], "Calendar access is limited.")
})

test("long recipient lists keep every stable id and disclosure, and detect same-count swaps beyond the display prefix", async () => {
  const recipients = Array.from({ length: 40 }, (_, index) => ({
    id: `member-${String(index + 1).padStart(2, "0")}`,
    name: `Recipient ${String(index + 1).padStart(2, "0")} <recipient.${String(index + 1).padStart(2, "0")}@example.test>`,
  }))
  const many = {
    id: "folder-many",
    name: "Many Members",
    owner: "Ada Example",
    is_mine: true,
    shared: true,
    owner_outside_company: false,
    sharing_blocked: false,
    member_count: 41,
    shared_with: recipients,
  }
  const fake = fakeHost({ folders: { work: [many], personal: [] } })
  const runtime = runtimeFor(fake)
  const { plan } = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-many" })
  const audience = String(plan.output["audience"])
  assert.ok(audience.length > 500, "the audience exceeds the old per-line truncation point")
  assert.match(audience, /Recipient 01/)
  assert.match(audience, /Recipient 40/, "the last recipient is disclosed in full")
  assert.ok(plan.changes.every((change) => change.length <= 500))
  assert.match(plan.changes.join(" "), /Recipient 40/, "the confirmation discloses the whole list across lines")
  assert.deepEqual(plan.recheck?.["members"], recipients.map((entry) => entry.id), "all stable recipient ids are preserved")
  assert.deepEqual(plan.recheck?.["member_labels"], recipients.map((entry) => entry.name), "all labels are preserved")
  const held = fake.state.folders.work?.get("folder-many")
  assert.ok(held !== undefined)
  held.shared_with = recipients.map((entry, index) => (index === 39 ? { id: "member-replacement", name: entry.name } : entry))
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_add_meeting", plan)), "PLAN_INVALID")
  assert.equal(writeCalls(fake).length, 0, "a same-count membership swap writes nothing")
})

test("duplicate display names keep distinct stable ids, a bare non-email recipient is refused, a name-only object falls back to name, and an overlong audience is refused", async () => {
  const duplicateNames = {
    id: "folder-duplicate-names",
    name: "Duplicate Names",
    owner: "Ada Example",
    is_mine: true,
    shared: true,
    owner_outside_company: false,
    sharing_blocked: false,
    member_count: 3,
    shared_with: [
      { id: "user-a", name: "Same Name" },
      { id: "user-b", name: "Same Name" },
    ],
  }
  const duplicateFake = fakeHost({ folders: { work: [duplicateNames], personal: [] } })
  const duplicateRuntime = runtimeFor(duplicateFake)
  const { plan } = await preview(duplicateRuntime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-duplicate-names" })
  assert.deepEqual(plan.recheck?.["members"], ["user-a", "user-b"])
  assert.match(String(plan.output["audience"]), /Same Name \(user-a\)/)
  assert.match(String(plan.output["audience"]), /Same Name \(user-b\)/)
  const duplicateFolder = duplicateFake.state.folders.work?.get("folder-duplicate-names")
  assert.ok(duplicateFolder !== undefined)
  duplicateFolder.shared_with = [
    { id: "user-a", name: "Same Name" },
    { id: "user-c", name: "Same Name" },
  ]
  assert.equal(await codeOf(() => commit(duplicateRuntime, "commit_folder_add_meeting", plan)), "PLAN_INVALID", "a same-name swap changes the stable id and is refused")
  assert.equal(writeCalls(duplicateFake).length, 0)

  const nameOnlyObject = {
    ...duplicateNames,
    id: "folder-name-only-obj",
    shared_with: [{ name: "Example Dept" }],
  }
  const nameOnlyObjFake = fakeHost({ folders: { work: [nameOnlyObject], personal: [] } })
  const objPlan = await preview(runtimeFor(nameOnlyObjFake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-name-only-obj" })
  assert.deepEqual(objPlan.plan.recheck?.["members"], ["Example Dept"])

  const bareName = {
    ...duplicateNames,
    id: "folder-name-only",
    shared_with: ["Name Only"],
  } as never
  const bareNameFake = fakeHost({ folders: { work: [bareName], personal: [] } })
  assert.equal(
    await codeOf(() => preview(runtimeFor(bareNameFake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-name-only" })),
    "SCHEMA_VIOLATION",
  )
  assert.equal(writeCalls(bareNameFake).length, 0)

  const huge = {
    ...duplicateNames,
    id: "folder-huge",
    member_count: 150,
    shared_with: Array.from({ length: 150 }, (_, index) => ({ id: `user-${String(index).padStart(3, "0")}`, name: `Recipient ${String(index).padStart(3, "0")} with a long display name` })),
  }
  const hugeFake = fakeHost({ folders: { work: [huge], personal: [] } })
  assert.equal(
    await codeOf(() => preview(runtimeFor(hugeFake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-huge" })),
    "TOO_LARGE",
  )
  assert.equal(writeCalls(hugeFake).length, 0)
})

test("shared folder with member_count > 0 works without shared_with; member_count 0 without shared_with is refused", async () => {
  const peopleOnly = {
    id: "folder-people-only",
    name: "People Only",
    owner: "Ada Example",
    is_mine: true,
    shared: true,
    owner_outside_company: false,
    sharing_blocked: false,
    member_count: 2,
  }
  const peopleFake = fakeHost({ folders: { work: [peopleOnly], personal: [] } } as unknown as Parameters<typeof fakeHost>[0])
  const peoplePlan = await preview(runtimeFor(peopleFake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-people-only" })
  assert.match(String(peoplePlan.plan.output["audience"]), /Shared with 2 people added one by one\./)

  const emptyShared = { ...peopleOnly, id: "folder-unknown", member_count: 0 }
  const fake = fakeHost({ folders: { work: [emptyShared], personal: [] } } as unknown as Parameters<typeof fakeHost>[0])
  assert.equal(
    await codeOf(() => preview(runtimeFor(fake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-unknown" })),
    "SCHEMA_VIOLATION",
  )
  assert.equal(writeCalls(fake).length, 0)
})

test("preview and commit refuse credential or shared sign-in re-sign drift for every mutation including create and notes", async () => {
  const cases: readonly (readonly [string, string, Record<string, unknown>, (fake: ReturnType<typeof fakeHost>) => void])[] = [
    [
      "plan_notes_append",
      "commit_notes_append",
      { meeting_id: "w-01", text: "## Prep" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.id = "cred-work-re-signed"
      },
    ],
    [
      "plan_notes_edit",
      "commit_notes_edit",
      { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, edited" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.sharedIdentity = "shared-sign-in-other"
      },
    ],
    [
      "plan_folder_create",
      "commit_folder_create",
      { name: "Pilot" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.id = "cred-work-re-signed"
      },
    ],
    [
      "plan_folder_create",
      "commit_folder_create",
      { name: "Pilot" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.sharedIdentity = "shared-sign-in-other"
      },
    ],
    [
      "plan_folder_add_meeting",
      "commit_folder_add_meeting",
      { meeting_id: "w-01", folder_id: "fol-01" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.id = "cred-work-re-signed"
      },
    ],
    [
      "plan_folder_remove_series",
      "commit_folder_remove_series",
      { rule_id: "rule-01", past_meetings: "keep" },
      (fake) => {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.method = "key"
      },
    ],
  ]
  for (const [planMethod, commitMethod, input, reSign] of cases) {
    const fake = fakeHost()
    const runtime = runtimeFor(fake)
    const { plan } = await preview(runtime, planMethod, input)
    reSign(fake)
    assert.equal(await codeOf(() => commit(runtime, commitMethod, plan)), "PLAN_INVALID", `${commitMethod} refuses re-sign drift`)
    assert.equal(writeCalls(fake).length, 0, `${commitMethod} writes nothing after re-sign drift`)
  }
})

test("a credential display-label rename is display-only and does not invalidate a bound plan", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { plan } = await preview(runtime, "plan_notes_append", { meeting_id: "w-01", text: "## Prep" })
  assert.equal(plan.recheck?.["tenant"], null)
  assert.equal(plan.recheck?.["credential_method"], "oauth")
  assert.equal(Object.hasOwn(plan.recheck ?? {}, "credential_label"), false)
  assert.equal(Object.hasOwn(plan.recheck ?? {}, "owner_verified"), false)
  const credential = fake.state.credentials.work
  assert.ok(credential !== undefined)
  credential.label = "Renamed Display Label"
  const { output } = await commit(runtime, "commit_notes_append", plan)
  assert.equal(output["account"], "work")
  assert.equal(writeCalls(fake).length, 1, "the same stable credential and method still commit")
})

test("a recipient rename changes the disclosed audience and is refused stale before any write", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { plan } = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-shared" })
  const folder = fake.state.folders.work?.get("folder-shared")
  assert.ok(folder !== undefined)
  folder.shared_with = [
    { id: "user-ada", name: "Ada Renamed" },
    { id: "user-lin", name: "Lin Sample" },
  ]
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_add_meeting", plan)), "PLAN_INVALID")
  assert.equal(writeCalls(fake).length, 0)
})

test("credential drift during an awaited folder or rule read refuses the commit before any write", async () => {
  let drift = false
  const fake = fakeHost({
    afterRead: (tool) => {
      if (!drift || (tool !== "list_folders" && tool !== "list_series_rules")) return
      const credential = fake.state.credentials.work
      if (credential !== undefined) credential.id = "cred-work-during-read"
    },
  })
  const runtime = runtimeFor(fake)
  const folderPlan = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  drift = true
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_add_meeting", folderPlan.plan)), "PLAN_INVALID")
  assert.equal(writeCalls(fake).length, 0)

  let seriesDrift = false
  const seriesFake = fakeHost({
    afterRead: (tool) => {
      if (!seriesDrift || tool !== "list_series_rules") return
      const credential = seriesFake.state.credentials.work
      if (credential !== undefined) credential.id = "cred-work-during-read"
    },
  })
  const seriesRuntime = runtimeFor(seriesFake)
  const seriesPlan = await preview(seriesRuntime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" })
  seriesDrift = true
  assert.equal(await codeOf(() => commit(seriesRuntime, "commit_folder_remove_series", seriesPlan.plan)), "PLAN_INVALID")
  assert.equal(writeCalls(seriesFake).length, 0)
})

test("remove_added requires the exact series rule id so starts_from is disclosed, bound and rechecked", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  for (const input of [
    { folder_id: "folder-shared", meeting_id: "w-01", past_meetings: "remove_added" },
    { folder_id: "folder-shared", calendar_id: "ev-01", past_meetings: "remove_added" },
  ]) {
    assert.equal(await codeOf(() => preview(runtime, "plan_folder_remove_series", input)), "INPUT_INVALID")
  }
  const kept = await preview(runtime, "plan_folder_remove_series", { folder_id: "folder-shared", meeting_id: "w-01", past_meetings: "keep" })
  assert.equal(kept.plan.output["rule_id"], undefined)
  const { plan } = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" })
  assert.equal(plan.recheck?.["starts_from"], "2026-01-01T00:00:00Z")
  const rule = fake.state.rules.work?.get("rule-01")
  assert.ok(rule !== undefined)
  fake.state.rules.work?.set("rule-01", { ...rule, startsFrom: "2026-03-01T00:00:00Z" })
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_remove_series", plan)), "PLAN_INVALID")
  assert.equal(writeCalls(fake).length, 0)
})

test("a commit rechecks the binding after host server and tool resolution and before sending the write", async () => {
  const fake = fakeHost()
  const baseHost = fake.host
  let armed = false
  let toolLookups = 0
  const host: Host = {
    tools: async () => {
      toolLookups += 1
      if (armed && toolLookups === 2) {
        const credential = fake.state.credentials.work
        assert.ok(credential !== undefined)
        credential.id = "cred-work-during-tool-resolution"
      }
      return baseHost.tools()
    },
    servers: async () => baseHost.servers(),
    activeConnection: async (integrationID) => baseHost.activeConnection(integrationID),
  }
  const runtime = runtimeFor(fake, {
    provider: createProvider({ plugin: manifest.plugin.name, packageName, host }),
  })
  const { plan } = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  armed = true
  toolLookups = 0
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_add_meeting", plan)), "PLAN_INVALID")
  assert.equal(toolLookups >= 2, true, "the write's own host tool resolution ran before the final check")
  assert.equal(writeCalls(fake).length, 0, "the write was not sent after drift during host resolution")
})

test("series starts_from is captured, disclosed for remove_added, and stale when it changes", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { plan } = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_added" })
  assert.equal(plan.output["starts_from"], "2026-01-01T00:00:00Z")
  assert.equal(plan.recheck?.["starts_from"], "2026-01-01T00:00:00Z")
  assert.match(plan.changes.join(" "), /starts_from 2026-01-01T00:00:00Z/)
  const rule = fake.state.rules.work?.get("rule-01")
  assert.ok(rule !== undefined)
  fake.state.rules.work?.set("rule-01", { ...rule, startsFrom: "2026-02-01T00:00:00Z" })
  assert.equal(await codeOf(() => commit(runtime, "commit_folder_remove_series", plan)), "PLAN_INVALID")
  assert.equal(writeCalls(fake).length, 0)
})

test("a folder preview refuses when list_folders or list_series_rules is unavailable and never invents a target", async () => {
  const signedOut = fakeHost({ signedIn: ["work"] })
  const signedOutRuntime = runtimeFor(signedOut)
  assert.equal(
    await codeOf(() => preview(signedOutRuntime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" }, "personal")),
    "NEEDS_SIGN_IN",
  )
  assert.equal(writeCalls(signedOut).length, 0)

  const missingFolders = fakeHost({ missing: ["list_folders"] })
  const missingFoldersRuntime = runtimeFor(missingFolders)
  assert.equal(await codeOf(() => preview(missingFoldersRuntime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })), "UNAVAILABLE")
  assert.equal(writeCalls(missingFolders).length, 0)

  const missingRules = fakeHost({ missing: ["list_series_rules"] })
  const missingRulesRuntime = runtimeFor(missingRules)
  assert.equal(await codeOf(() => preview(missingRulesRuntime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" })), "UNAVAILABLE")
  assert.equal(writeCalls(missingRules).length, 0)
})

test("a folder preview refuses missing folder facts instead of defaulting them", async () => {
  const base = {
    id: "bad-folder",
    name: "Bad Folder",
    owner: "Ada Example",
    is_mine: true,
    shared: false,
    owner_outside_company: false,
    sharing_blocked: false,
    member_count: 1,
    shared_with: [],
  }
  for (const key of ["is_mine", "shared", "owner_outside_company", "sharing_blocked", "owner"]) {
    const folder = { ...base } as Record<string, unknown>
    delete folder[key]
    const fake = fakeHost({
      folders: { work: [folder], personal: [] },
    } as unknown as Parameters<typeof fakeHost>[0])
    const runtime = runtimeFor(fake)
    assert.equal(
      await codeOf(() => preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "bad-folder" })),
      "SCHEMA_VIOLATION",
      `missing ${key} refuses the preview`,
    )
    assert.equal(writeCalls(fake).length, 0)
  }
})

test("every folder commit rechecks the same account, name, owner and audience and refuses stale targets", async () => {
  const stale = async (
    prepare: () => Promise<{ plan: PlanAnswer; fake: ReturnType<typeof fakeHost> }>,
    mutate: (fake: ReturnType<typeof fakeHost>) => void,
    commitMethod: string,
    account = "work",
  ) => {
    const { plan, fake } = await prepare()
    mutate(fake)
    const error = await codeOf(() => commit(runtimeFor(fake), commitMethod, plan, account))
    assert.equal(error, "PLAN_INVALID")
    assert.equal(writeCalls(fake).length, 0, `${commitMethod} did not call a write tool after stale refusal`)
  }

  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_rename", { folder_id: "fol-01", name: "Renamed" })
      return { plan, fake }
    },
    (fake) => {
      const folder = fake.state.folders.work?.get("fol-01")
      assert.ok(folder !== undefined)
      folder.name = "Changed Elsewhere"
    },
    "commit_folder_rename",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
      return { plan, fake }
    },
    (fake) => {
      const folder = fake.state.folders.work?.get("fol-01")
      assert.ok(folder !== undefined)
      folder.owner = "Another Owner"
    },
    "commit_folder_add_meeting",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
      return { plan, fake }
    },
    (fake) => {
      const folder = fake.state.folders.work?.get("fol-01")
      assert.ok(folder !== undefined)
      folder.shared = true
      folder.member_count = 2
      folder.shared_with = [{ id: "user-ada", name: "Ada Example" }]
    },
    "commit_folder_remove_meeting",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" })
      return { plan, fake }
    },
    (fake) => {
      const folder = fake.state.folders.work?.get("fol-01")
      assert.ok(folder !== undefined)
      folder.sharing_blocked = true
    },
    "commit_folder_add_series",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" })
      return { plan, fake }
    },
    (fake) => {
      fake.state.rules.work?.set("rule-01", {
        id: "rule-01",
        folderID: "folder-shared",
        scope: "from_this",
        startsFrom: "2026-01-01T00:00:00Z",
        added: new Set(),
      })
    },
    "commit_folder_remove_series",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_remove_series", { folder_id: "fol-01", meeting_id: "w-01", past_meetings: "keep" })
      return { plan, fake }
    },
    (fake) => {
      fake.state.rules.work?.delete("rule-01")
      const folder = fake.state.folders.work?.get("fol-01")
      assert.ok(folder !== undefined)
      folder.name = "Changed Elsewhere"
    },
    "commit_folder_remove_series",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
      return { plan, fake }
    },
    () => undefined,
    "commit_folder_add_meeting",
    "personal",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
      const withoutRecheck = { ...plan }
      delete withoutRecheck.recheck
      return { plan: withoutRecheck, fake }
    },
    () => undefined,
    "commit_folder_add_meeting",
  )
  await stale(
    async () => {
      const fake = fakeHost()
      const { plan } = await preview(runtimeFor(fake), "plan_folder_create", { name: "Pilot" })
      return { plan: { ...plan, request: { name: "Different" } }, fake }
    },
    () => undefined,
    "commit_folder_create",
  )
})

test("an external-company folder requires confirm_external for adds, sends it on commit, and allows removal", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  // Without confirm_external, add previews refuse and name the owner.
  const addErr = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-external" }).then(
    () => undefined,
    (caught: unknown) => caught,
  )
  assert.ok(addErr instanceof SourceError)
  assert.equal(addErr.code, "INPUT_INVALID")
  assert.match(addErr.message, /outside the person's company/)

  const seriesErr = await preview(runtime, "plan_folder_add_series", { folder_id: "folder-external", meeting_id: "w-01", scope: "all" }).then(
    () => undefined,
    (caught: unknown) => caught,
  )
  assert.ok(seriesErr instanceof SourceError)
  assert.equal(seriesErr.code, "INPUT_INVALID")

  // With confirm_external: true, both adds preview with the owner disclosure and send confirm_external: true on commit.
  const addPlan = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-external", confirm_external: true })
  assert.equal(addPlan.plan.output["folder_name"], "Partner Briefings")
  assert.match(String(addPlan.plan.output["audience"]), /outside the person's company/)
  assert.match(addPlan.plan.changes.join(" "), /confirm_external: true/)
  assert.equal(addPlan.plan.request["confirm_external"], true)
  await commit(runtime, "commit_folder_add_meeting", addPlan.plan)
  assert.equal(writeCalls(fake).at(-1)?.input["confirm_external"], true)

  const addSeries = await preview(runtime, "plan_folder_add_series", { folder_id: "folder-external", meeting_id: "w-01", scope: "all", confirm_external: true })
  assert.match(addSeries.plan.changes.join(" "), /confirm_external: true/)
  await commit(runtime, "commit_folder_add_series", addSeries.plan)
  assert.equal(writeCalls(fake).at(-1)?.input["confirm_external"], true)

  // Removal from an external-company folder works without confirm_external.
  const removePlan = await preview(runtime, "plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "folder-external" })
  await commit(runtime, "commit_folder_remove_meeting", removePlan.plan)
  assert.equal(writeCalls(fake).at(-1)?.tool, "remove_meeting_from_folder")
})

test("shared folder preview names both individual members and whole departments/companies, and add does not claim undo", async () => {
  const fake = fakeHost({
    folders: {
      work: [
        {
          id: "folder-combo",
          name: "All Hands",
          owner: "Synthetic Owner",
          is_mine: true,
          shared: true,
          owner_outside_company: false,
          sharing_blocked: false,
          member_count: 2,
          shared_with: [{ id: "org-1", name: "Example Ltd" }],
        },
        {
          id: "folder-bad",
          name: "Broken",
          owner: "Synthetic Owner",
          is_mine: true,
          shared: true,
          owner_outside_company: false,
          sharing_blocked: false,
          member_count: 0,
          shared_with: [],
        },
      ],
    },
  })
  const runtime = runtimeFor(fake)
  const { plan } = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-combo" })
  const text = [String(plan.output["audience"]), ...plan.changes].join(" ")
  assert.match(text, /Shared with 2 people added one by one, and with everyone in: Example Ltd\./)
  assert.match(text, /takes it out again; who has read it has read it/i)
  assert.doesNotMatch(text, /undoes it/i)
})

test("an unchecked count below zero is left out, so it never breaks the commit's own schema", async () => {
  const { plan } = await preview(runtimeFor(), "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" })
  const { output } = await commit(runtimeFor(fakeHost({ answers: { stop_adding_series_to_folder: { stopped: true, unchecked_count: -1 } } })), "commit_folder_remove_series", plan)
  assert.equal(output["unchecked_count"], undefined, "a negative count is refused rather than written")
  const declared = manifest.actions.find((entry) => entry.id === "wisprflow.folder-remove-series")
  assert.ok(declared !== undefined)
  const checked = inlineOutputSchema(declared.output)
  assert.equal(checked.problem, undefined)
  assert.equal(checked.check?.(output).ok, true, "the answer still fits the action's schema")
})

test("a series removal defaults to keeping the meetings already filed, and remove_all only when asked", async () => {
  const runtime = runtimeFor()
  const kept = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01" })
  assert.equal(kept.plan.request["past_meetings"], "keep")
  assert.match(kept.plan.changes.join(" "), /stay/)
  const all = await preview(runtime, "plan_folder_remove_series", { rule_id: "rule-01", past_meetings: "remove_all" })
  assert.match(all.plan.changes.join(" "), /ones filed by hand included/)
})

test("the shared-folder caution is in the change list where a write reaches other people", async () => {
  const runtime = runtimeFor()
  for (const [method, input] of [
    ["plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-shared" }],
    ["plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "folder-shared" }],
    ["plan_folder_add_series", { folder_id: "folder-shared", meeting_id: "w-01", scope: "all" }],
    ["plan_folder_rename", { folder_id: "folder-shared", name: "Pilot" }],
  ] as const) {
    const { plan } = await preview(runtime, method, input)
    assert.match(plan.changes.join(" "), /shared|everyone|anyone/i, `${method} says who is reached`)
  }
})

test("notes appends and edits change the independent notes store, and a repeat append is a no-op", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const seed = fake.state.notes.work?.get("w-01") ?? ""
  assert.match(seed, /Kickoff/)
  const appendText = "## Prep\n\nSynthetic follow-up."
  const first = await preview(runtime, "plan_notes_append", { meeting_id: "w-01", text: appendText })
  assert.equal(fake.state.notes.work?.get("w-01"), seed, "the preview writes nothing to the notes store")
  const firstCommit = await commit(runtime, "commit_notes_append", first.plan)
  assert.equal(firstCommit.output["already_present"], undefined)
  const once = fake.state.notes.work?.get("w-01") ?? ""
  assert.equal(once.split(appendText).length - 1, 1, "the passage appears once")
  const repeat = await preview(runtime, "plan_notes_append", { meeting_id: "w-01", text: appendText })
  const repeatCommit = await commit(runtime, "commit_notes_append", repeat.plan)
  assert.equal(repeatCommit.output["already_present"], true)
  assert.equal(fake.state.notes.work?.get("w-01"), once, "a repeated append changes no notes state")
  const secondText = "## Next\n\nA deliberately new append."
  const second = await preview(runtime, "plan_notes_append", { meeting_id: "w-01", text: secondText })
  await commit(runtime, "commit_notes_append", second.plan)
  const twice = fake.state.notes.work?.get("w-01") ?? ""
  assert.equal(twice.split(appendText).length - 1, 1, "the first passage stays once")
  assert.equal(twice.split(secondText).length - 1, 1, "the deliberate new append is a separate passage")
  const edit = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" })
  await commit(runtime, "commit_notes_edit", edit.plan)
  assert.match(fake.state.notes.work?.get("w-01") ?? "", /^Kickoff, renamed notes\./)
})

test("an approved note edit commits only its own tool, while a shared-folder filing is notify and refused when declined", async () => {
  const edit = manifest.actions.find((entry) => entry.id === "wisprflow.notes-edit")
  const share = manifest.actions.find((entry) => entry.id === "wisprflow.folder-add-meeting")
  assert.deepEqual(edit?.effects, ["local"])
  assert.deepEqual(share?.effects, ["notify"])
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { plan, events: previewEvents } = await preview(runtime, "plan_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, edited" })
  assert.equal(fake.calls.length, 0)
  assert.equal(previewEvents.length, 0)
  const { output, events } = await commit(runtime, "commit_notes_edit", plan)
  assert.equal(fake.calls.length, 1)
  assert.equal(fake.calls[0]?.tool, "edit_meeting_notes")
  assert.equal(output["written"], 15)
  assert.deepEqual(events, [{ event: "changed", data: { capability: "wisprflow.meetings", account: "work", reason: "notes-edit" } }])

  const shared = fakeHost({ writeFail: { work: "external folder requires explicit confirmation" } })
  const sharedRuntime = runtimeFor(shared)
  const planned = await preview(sharedRuntime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "folder-shared" })
  assert.match(planned.plan.changes.join(" "), /shared folder|visible to/i)
  assert.equal(writeCalls(shared).length, 0, "the preview of a shared-folder filing calls no write tool")
  assert.ok(shared.calls.every((call) => PREVIEW_READS.has(call.tool)), "the preview only reads folder metadata")
  const denied = await commit(sharedRuntime, "commit_folder_add_meeting", planned.plan).then(
    () => undefined,
    (error: unknown) => error,
  )
  assert.ok(denied instanceof SourceError)
  assert.equal(denied.code, "UNAVAILABLE")
  assert.match(denied.message, /requires explicit confirmation/)
  assert.equal(writeCalls(shared).length, 1)
})

test("every action's input and output are the preview's and the commit's own schemas", () => {
  for (const write of WRITES) {
    const action = manifest.actions.find((entry) => entry.id === write.action)
    const plan = handlersFor(runtimeFor())[write.preview]
    const committer = handlersFor(runtimeFor())[write.commit]
    assert.ok(action !== undefined && plan !== undefined && committer !== undefined)
    assert.deepEqual(action.input, plan.input, `${write.action}'s input is the preview's`)
    // The action's output is the answer inside the commit's envelope, which is what `output` holds there.
    const inner = (committer.output as { readonly properties?: Readonly<Record<string, unknown>> }).properties
    assert.deepEqual(action.output, inner?.["output"], `${write.action}'s output is the answer the commit answers`)
    for (const schema of [action.input, action.output] as JsonSchema[]) assert.equal(inlineOutputSchema(schema).problem, undefined)
  }
})
