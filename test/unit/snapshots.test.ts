// The list snapshots: Wispr Flow folders, Scratchpad notes and folder series rules, through their provider readers and
// handlers, with the contract's own consumer check, secret refusal, malformed-answer refusal and input bounds.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { OUTPUTS } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest } from "../../src/manifest.ts"
import { foldersSnapshot, scratchpadSnapshot, seriesSnapshot } from "../../src/provider/lists.ts"
import { SOURCE } from "../../src/provider/meetings.ts"
import { NOW, SECRET_TITLE } from "../support/fake.ts"
import { fakeHost, run, runtimeFor } from "../support/handlers.ts"

const FOLDERS = findSource(manifest, "wisprflow.folders")
const SCRATCHPAD = findSource(manifest, "wisprflow.scratchpad")
const SERIES = findSource(manifest, "wisprflow.series")
if (FOLDERS === undefined || SCRATCHPAD === undefined || SERIES === undefined) throw new Error("the manifest declares no list snapshot sources")

const search = (answer: unknown, calls: Record<string, unknown>[] = []) => async (input: Record<string, unknown>) => {
  calls.push(input)
  return answer
}

function codeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  return action().then(
    () => undefined,
    (error: unknown) => (error instanceof SourceError ? error.code : undefined),
  )
}

const FOLDER_BASE = {
  id: "fol-01",
  name: "Pilot",
  owner: "Synthetic Owner",
  is_mine: true,
  shared: false,
  owner_outside_company: false,
  sharing_blocked: false,
  member_count: 1,
  shared_with: [],
}

test("foldersSnapshot lists folders with name and owner note, in provider order, as the contract's list", async () => {
  const answer = await foldersSnapshot(
    search({
      folders: [
        FOLDER_BASE,
        { ...FOLDER_BASE, id: "folder-shared", name: "Customer Onboarding", shared: true, member_count: 3, shared_with: [{ id: "user-ada", name: "Ada Example" }] },
      ],
    }),
    "work",
    NOW,
  )
  assert.equal(answer.source, SOURCE)
  assert.equal(answer.account, "work")
  assert.equal(answer.asOf, new Date(NOW).toISOString())
  assert.equal(answer.trust, "untrusted")
  assert.deepEqual(answer.data.items, [
    { id: "fol-01", text: "Pilot", note: "Private · owner Synthetic Owner" },
    { id: "folder-shared", text: "Customer Onboarding", note: "Shared with 3 · owner Synthetic Owner" },
  ])
  assert.equal(answer.data.editable, false)
  const checked = OUTPUTS.list.check(answer.data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("foldersSnapshot screens a secret in the name or owner and skips an invalid or duplicate id", async () => {
  const answer = await foldersSnapshot(
    search({
      folders: [
        { ...FOLDER_BASE, id: "fol-secret", name: SECRET_TITLE },
        { ...FOLDER_BASE, id: "fol-owner-secret", owner: SECRET_TITLE },
        { ...FOLDER_BASE, id: "fol-01", name: "Pilot" },
        { ...FOLDER_BASE, id: "fol-01", name: "Duplicate" },
      ],
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items.map((item) => item.id), ["fol-01"])
})

test("scratchpadSnapshot lists recent note ids and titles, newest first, screening secrets and naming an untitled note", async () => {
  const calls: Record<string, unknown>[] = []
  const answer = await scratchpadSnapshot(
    search(
      {
        notes: [
          { id: "note-01", title: "Launch checklist", preview: "Ship it", modified_at: "2026-11-20T10:00:00Z" },
          { note_id: "note-02", name: "Interview notes", modified_at: "2026-11-18T09:30:00Z" },
          { id: "note-03", modified_at: "2026-11-17T08:00:00Z" },
          { id: "note-04", title: SECRET_TITLE, modified_at: "2026-11-16T08:00:00Z" },
        ],
        has_more: false,
      },
      calls,
    ),
    "work",
    NOW,
  )
  assert.deepEqual(calls, [{ limit: 50 }])
  assert.deepEqual(answer.data.items, [
    { id: "note-01", text: "Launch checklist" },
    { id: "note-02", text: "Interview notes" },
    { id: "note-03", text: "Untitled note" },
  ])
  assert.equal(answer.data.editable, false)
  const checked = OUTPUTS.list.check(answer.data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("scratchpadSnapshot refuses a page with no notes list or a non-object note", async () => {
  await assert.rejects(() => scratchpadSnapshot(search({ count: 0 }), "work", NOW), (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION")
  await assert.rejects(() => scratchpadSnapshot(search("not a page"), "work", NOW), (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION")
  await assert.rejects(() => scratchpadSnapshot(search({ notes: ["not an object"] }), "work", NOW), (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION")
})

test("seriesSnapshot lists folder series rules with scope and starts_from, screening secrets", async () => {
  const answer = await seriesSnapshot(
    search({
      rules: [
        { rule_id: "rule-01", folder_id: "folder-shared", folder_name: "Customer Onboarding", scope: "from_this", starts_from: "2026-01-01T00:00:00Z" },
        { rule_id: "rule-secret", folder_id: "folder-x", folder_name: SECRET_TITLE, scope: "all", starts_from: "2026-01-01T00:00:00Z" },
      ],
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items, [
    { id: "rule-01", text: "Customer Onboarding", note: "Scope from_this · starts 2026-01-01T00:00:00Z" },
  ])
  const checked = OUTPUTS.list.check(answer.data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("seriesSnapshot refuses a malformed series rule rather than defaulting it", async () => {
  await assert.rejects(
    () => seriesSnapshot(search({ rules: [{ rule_id: "rule-01", folder_id: "folder-x", scope: "all" }] }), "work", NOW),
    (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION",
  )
})

test("the three list handlers answer snapshots the consumer's own check accepts", async () => {
  for (const [method, source] of [
    ["folders_list", FOLDERS],
    ["scratchpad_list", SCRATCHPAD],
    ["series_list", SERIES],
  ] as const) {
    const answer = await run(runtimeFor(), method, { source: SOURCE })
    const accepted = acceptAnswer(source, "work", answer)
    if (!accepted.ok) throw new Error(accepted.failure.message)
    assert.equal(accepted.kind, "snapshot")
    const data = accepted.snapshot.data as { items: { id: string }[]; editable: boolean }
    assert.equal(data.editable, false)
    assert.ok(data.items.length > 0)
  }
})

test("the list handlers read their own vendor tool for the resolved alias", async () => {
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  await run(runtime, "folders_list", { source: SOURCE }, "personal")
  await run(runtime, "scratchpad_list", { source: SOURCE }, "work")
  await run(runtime, "series_list", { source: SOURCE }, "personal")
  const folders = fake.calls.filter((call) => call.tool === "list_folders")
  const scratchpad = fake.calls.filter((call) => call.tool === "search_scratchpad_notes")
  const series = fake.calls.filter((call) => call.tool === "list_series_rules")
  assert.equal(folders.length, 1)
  assert.equal(folders[0]?.alias, "personal")
  assert.equal(scratchpad.length, 1)
  assert.equal(scratchpad[0]?.alias, "work")
  assert.equal(series.length, 1)
  assert.equal(series[0]?.alias, "personal")
})

test("the list handlers refuse an unknown source and any input beyond source", async () => {
  for (const method of ["folders_list", "scratchpad_list", "series_list"] as const) {
    assert.equal(await codeOf(() => run(runtimeFor(), method, { source: "other" })), "SOURCE_UNKNOWN")
    assert.equal(await codeOf(() => run(runtimeFor(), method, { source: SOURCE, cursor: "x" })), "INPUT_INVALID")
    assert.equal(await codeOf(() => run(runtimeFor(), method, { source: SOURCE, limit: 5 })), "INPUT_INVALID")
    assert.equal(await codeOf(() => run(runtimeFor(), method, { source: SOURCE, query: "x" })), "INPUT_INVALID")
  }
})

test("the list handlers refuse a signed-out account before any read", async () => {
  const fake = fakeHost({ signedIn: ["work"] })
  for (const method of ["folders_list", "scratchpad_list", "series_list"] as const) {
    assert.equal(await codeOf(() => run(runtimeFor(fake), method, { source: SOURCE }, "personal")), "NEEDS_SIGN_IN")
  }
  assert.deepEqual(fake.calls, [])
})

test("a missing list tool is UNAVAILABLE with a next step and names the missing tool", async () => {
  for (const [method, tool] of [
    ["folders_list", "list_folders"],
    ["scratchpad_list", "search_scratchpad_notes"],
    ["series_list", "list_series_rules"],
  ] as const) {
    const runtime = runtimeFor(fakeHost({ missing: [tool] }))
    const error = await run(runtime, method, { source: SOURCE }).then(
      () => undefined,
      (caught: unknown) => caught,
    )
    assert.ok(error instanceof SourceError)
    assert.equal(error.code, "UNAVAILABLE")
    assert.match(error.message, new RegExp(`lists no ${tool}`))
    assert.match(error.message, /Next step: /)
  }
})
