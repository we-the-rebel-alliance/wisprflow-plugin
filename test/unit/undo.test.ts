// Stateful undo proofs against the fake provider: filing a meeting and taking it out again restore the exact folder
// membership, while series add/remove create and destroy rule state that a later add cannot restore.
import assert from "node:assert/strict"
import { test } from "node:test"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { callFor, fakeHost, runtimeFor } from "../support/handlers.ts"

interface Plan {
  readonly method: string
  readonly account: string
  readonly output: Record<string, unknown>
  readonly changes: readonly string[]
  readonly trust: string
  readonly request: Record<string, unknown>
}

const bus = { emit: async () => undefined }

async function preview(runtime: HandlerRuntime, method: string, input: Record<string, unknown>): Promise<Plan> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  return (await handler.run(input, { ...callFor("work"), bus } as never)) as Plan
}

async function commit(runtime: HandlerRuntime, method: string, plan: Plan): Promise<Record<string, unknown>> {
  const handler = handlersFor(runtime)[method]
  if (handler === undefined) throw new Error(`no handler for ${method}`)
  const answer = (await handler.run({ planId: "plan_test" }, { ...callFor("work"), bus, plan } as never)) as { output: Record<string, unknown> }
  return answer.output
}

function members(fake: ReturnType<typeof fakeHost>, folderID: string, alias = "work"): string[] {
  return [...(fake.state.memberships[alias]?.get(folderID) ?? new Set<string>())].sort()
}

test("folder-add-meeting followed by its undo folder-remove-meeting restores the previous membership", async () => {
  // The add action's undo is removal; removal itself makes no universal reversibility claim because external folders
  // cannot be re-filed.
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const before = members(fake, "fol-01")
  assert.deepEqual(before, [])

  const add = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  await commit(runtime, "commit_folder_add_meeting", add)
  assert.deepEqual(members(fake, "fol-01"), ["w-01"], "the add filed the meeting")

  const undo = await preview(runtime, "plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  await commit(runtime, "commit_folder_remove_meeting", undo)
  assert.deepEqual(members(fake, "fol-01"), before, "the opposing action restores the exact membership")
})

test("folder-remove-meeting followed by folder-add-meeting restores membership in an ordinary folder", async () => {
  const fake = fakeHost()
  fake.state.memberships.work?.get("fol-01")?.add("w-01")
  const runtime = runtimeFor(fake)
  const before = members(fake, "fol-01")
  assert.deepEqual(before, ["w-01"])

  const remove = await preview(runtime, "plan_folder_remove_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  await commit(runtime, "commit_folder_remove_meeting", remove)
  assert.deepEqual(members(fake, "fol-01"), [], "the remove took the meeting out")

  const undo = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  await commit(runtime, "commit_folder_add_meeting", undo)
  assert.deepEqual(members(fake, "fol-01"), before, "the opposing action restores the exact membership")
})

test("adding a meeting already in the folder reports the no-op rather than changing state", async () => {
  const fake = fakeHost()
  fake.state.memberships.work?.get("fol-01")?.add("w-01")
  const runtime = runtimeFor(fake)
  const before = members(fake, "fol-01")
  const plan = await preview(runtime, "plan_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" })
  const output = await commit(runtime, "commit_folder_add_meeting", plan)
  assert.equal(output.already_in_folder, true)
  assert.deepEqual(members(fake, "fol-01"), before)
})

test("series add and remove cannot restore the previous rule, and the previews say so", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const add = await preview(runtime, "plan_folder_add_series", { folder_id: "folder-shared", meeting_id: "w-01", scope: "from_this" })
  assert.match(add.changes.join(" "), /irreversible/)
  assert.match(add.changes.join(" "), /cannot restore/)
  const added = await commit(runtime, "commit_folder_add_series", add)
  const firstRule = String(added.rule_id)
  assert.deepEqual(members(fake, "folder-shared"), ["w-01"])
  assert.ok(fake.state.rules.work?.has(firstRule))

  const remove = await preview(runtime, "plan_folder_remove_series", { rule_id: firstRule, past_meetings: "remove_added" })
  assert.match(remove.changes.join(" "), /irreversible/)
  assert.match(remove.changes.join(" "), /cannot restore/)
  const removed = await commit(runtime, "commit_folder_remove_series", remove)
  assert.equal(removed.removed_count, 1)
  assert.deepEqual(members(fake, "folder-shared"), [], "the removed meeting is no longer in the folder")
  assert.equal(fake.state.rules.work?.has(firstRule), false, "the old rule is gone")

  const again = await preview(runtime, "plan_folder_add_series", { folder_id: "folder-shared", meeting_id: "w-01", scope: "from_this" })
  const readded = await commit(runtime, "commit_folder_add_series", again)
  const newRule = String(readded.rule_id)
  assert.notEqual(newRule, firstRule, "adding again creates a new rule, never the removed one")
  assert.equal(fake.state.rules.work?.has(firstRule), false)
  assert.ok(fake.state.rules.work?.has(newRule))
})
