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
import { manifest } from "../../src/manifest.ts"
import { callFor, fakeHost, runtimeFor } from "../support/handlers.ts"

/** One bus nudge a commit sent. */
interface Event {
  readonly event: string
  readonly data: Readonly<Record<string, unknown>>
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

test("every preview writes nothing, calls the vendor not at all, and answers the commit it plans for", async () => {
  for (const write of WRITES) {
    const fake = fakeHost()
    const { plan, events } = await preview(runtimeFor(fake), write.preview, write.input)
    assert.equal(fake.calls.length, 0, `${write.preview} called the vendor`)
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
    assert.equal(fake.calls.length, 1, `${write.commit} ran one vendor tool`)
    assert.equal(fake.calls[0]?.tool, write.tool, `${write.commit} ran ${write.tool}`)
    const expected = { ...write.input }
    // A preview never sends the fields a caller leaves out, so the plan holds exactly what the two checks accepted.
    assert.deepEqual(fake.calls[0]?.input, expected, `${write.commit} sent the plan's request`)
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
  // The fake's own series answer names its rule, so a commit that mistook the folder for the rule fails the suite.
  const judged = await commit(runtimeFor(), "commit_folder_add_series", plan)
  assert.equal(judged.output["rule_id"], "rule-01")
  assert.equal(judged.output["folder_id"], "fol-01")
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
    ["plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" }],
    ["plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "fol-01" }],
    ["plan_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" }],
    ["plan_folder_rename", { folder_id: "fol-01", name: "Pilot" }],
  ] as const) {
    const { plan } = await preview(runtime, method, input)
    assert.match(plan.changes.join(" "), /shared|everyone|anyone/i, `${method} says who is reached`)
  }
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
