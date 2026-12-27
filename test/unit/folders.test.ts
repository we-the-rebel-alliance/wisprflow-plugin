// The strict folder and series-rule metadata reader: every fact a preview discloses or a commit rechecks must be
// present; a missing boolean, owner, name or scope is a SCHEMA_VIOLATION, never a default private folder.
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { readFolders, readSeriesRules } from "../../src/provider/folders.ts"

const BASE = {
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

function schemaError(action: () => unknown): void {
  assert.throws(
    action,
    (error: unknown) =>
      error instanceof SourceError && error.code === "SCHEMA_VIOLATION" && /Next step: /.test(error.message),
  )
}

test("a complete folder keeps its explicit facts, including false booleans and no shared list", () => {
  assert.deepEqual(readFolders({ folders: [BASE] }), [
    {
      id: "fol-01",
      name: "Pilot",
      owner: "Synthetic Owner",
      isMine: true,
      shared: false,
      ownerOutsideCompany: false,
      sharingBlocked: false,
      memberCount: 1,
      sharedWith: [],
      members: [],
    },
  ])
})

test("no boolean folder field defaults: missing or non-boolean shared facts are refused", () => {
  for (const key of ["is_mine", "shared", "owner_outside_company", "sharing_blocked"]) {
    const missing = { ...BASE }
    delete (missing as Record<string, unknown>)[key]
    schemaError(() => readFolders({ folders: [missing] }))
    schemaError(() => readFolders({ folders: [{ ...BASE, [key]: "yes" }] }))
  }
})

test("a folder without an id, name or owner is refused rather than invented", () => {
  for (const key of ["id", "name", "owner"]) {
    const missing = { ...BASE }
    delete (missing as Record<string, unknown>)[key]
    schemaError(() => readFolders({ folders: [missing] }))
  }
  schemaError(() => readFolders({ folders: [{ ...BASE, owner: "   " }] }))
})

test("a shared folder must state member_count, accepts empty shared_with when member_count > 0, and uses name as fallback key on objects", () => {
  schemaError(() => readFolders({ folders: [{ ...BASE, shared: true, member_count: undefined, shared_with: ["Ada Example"] }] }))
  // Shared with single people added one by one has member_count > 0 and an empty/absent shared_with list.
  const peopleOnly = readFolders({ folders: [{ ...BASE, shared: true, member_count: 2, shared_with: [] }] })
  assert.equal(peopleOnly[0]?.memberCount, 2)
  assert.deepEqual(peopleOnly[0]?.sharedWith, [])
  const peopleOnlyOmitted = readFolders({ folders: [{ ...BASE, shared: true, member_count: 2 }] })
  assert.equal(peopleOnlyOmitted[0]?.memberCount, 2)
  // A shared folder with neither individual members nor shared_with recipients is still refused.
  schemaError(() => readFolders({ folders: [{ ...BASE, shared: true, member_count: 0, shared_with: [] }] }))
  // Inactive departments/companies are kept and marked inactive.
  const withNames = readFolders({
    folders: [
      {
        ...BASE,
        shared: true,
        member_count: 3,
        shared_with: [
          { id: "user-b", name: "Lin Sample" },
          { email: "ada@example.test", display_name: "Ada Example" },
          { name: "Example Ltd", active: false },
        ],
      },
    ],
  })
  assert.equal(withNames[0]?.shared, true)
  assert.deepEqual(withNames[0]?.members, ["ada@example.test", "Example Ltd", "user-b"])
  assert.deepEqual(withNames[0]?.sharedWith, ["Ada Example <ada@example.test>", "Example Ltd (inactive)", "Lin Sample"])
  schemaError(() => readFolders({ folders: [{ ...BASE, shared: true, member_count: 2, shared_with: [{}] }] }))
  schemaError(() => readFolders({ folders: [{ ...BASE, member_count: -1 }] }))
  schemaError(() => readFolders({ folders: [{ ...BASE, shared_with: { bad: true } }] }))
})

test("bare non-email strings are refused, while object entries without an id fall back to name", () => {
  schemaError(() => readFolders({ folders: [{ ...BASE, shared: true, member_count: 1, shared_with: ["Ada Example"] }] }))
  const byName = readFolders({ folders: [{ ...BASE, shared: true, member_count: 1, shared_with: [{ name: "Example Dept" }] }] })
  assert.deepEqual(byName[0]?.members, ["Example Dept"])
  assert.deepEqual(byName[0]?.sharedWith, ["Example Dept"])
  const byDisplayName = readFolders({ folders: [{ ...BASE, shared: true, member_count: 1, shared_with: [{ display_name: "Example Ltd" }] }] })
  assert.deepEqual(byDisplayName[0]?.members, ["Example Ltd"])
  assert.deepEqual(byDisplayName[0]?.sharedWith, ["Example Ltd"])
})

test("readFolders with onlyFolderID ignores unrelated odd folders", () => {
  const valid = { ...BASE, id: "fol-private", name: "Private" }
  const odd = { id: "fol-odd", name: "Odd", shared: true, member_count: 0, shared_with: [] }
  const parsed = readFolders({ folders: [odd, valid] }, "fol-private")
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0]?.id, "fol-private")
})

test("complete long recipient labels and lists are preserved without truncation, duplicates are canonical and ambiguous labels include stable ids", () => {
  const longName = `Ada ${"Long ".repeat(35)}Example`.trim()
  const many = Array.from({ length: 12 }, (_, index) => ({ id: `member-${String(index + 1).padStart(2, "0")}`, name: `Recipient ${String(index + 1).padStart(2, "0")}` }))
  const read = readFolders({
    folders: [
      {
        ...BASE,
        shared: true,
        member_count: 14,
        shared_with: [
          ...many,
          { id: "member-long", name: longName },
          { id: "member-long", name: longName },
          { id: "same-name-a", name: "Same Name" },
          { id: "same-name-b", name: "Same Name" },
        ],
      },
    ],
  })
  const folder = read[0]
  assert.ok(folder !== undefined)
  assert.equal(folder.members.length, 15)
  assert.ok(folder.members.includes("member-long"))
  assert.ok(folder.sharedWith.includes(longName), "a long recipient label is disclosed in full")
  assert.ok(folder.sharedWith.includes("Same Name (same-name-a)"))
  assert.ok(folder.sharedWith.includes("Same Name (same-name-b)"))
  for (const entry of many) assert.ok(folder.members.includes(entry.id), `${entry.id} is preserved in the canonical membership`)
  schemaError(() =>
    readFolders({
      folders: [
        {
          ...BASE,
          shared: true,
          member_count: 2,
          shared_with: [
            { id: "member-long", name: "First Label" },
            { id: "member-long", name: "Second Label" },
          ],
        },
      ],
    }),
  )
})

test("a series rule must state its id, folder_id, scope and starts_from", () => {
  const rule = { rule_id: "rule-01", folder_id: "folder-shared", scope: "from_this", starts_from: "2026-01-01T00:00:00Z" }
  assert.deepEqual(readSeriesRules({ rules: [rule] }), [
    { id: "rule-01", folderID: "folder-shared", scope: "from_this", startsFrom: "2026-01-01T00:00:00Z" },
  ])
  for (const key of ["rule_id", "folder_id", "scope", "starts_from"]) {
    const missing = { ...rule }
    delete (missing as Record<string, unknown>)[key]
    schemaError(() => readSeriesRules({ rules: [missing] }))
  }
  schemaError(() => readSeriesRules({ rules: [{ ...rule, scope: "some" }] }))
})
