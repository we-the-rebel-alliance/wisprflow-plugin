// The byte-checked packed entry in OpenCode 2.6.7's embedded host, over the programmatic Wispr Flow fixture. It drives
// every action pair through the real SDK RPC and permission doors, the eight raw MCP mutation wrappers through the
// contract's registered guard and real host permission asks, dynamic account add/remove through actual host storage,
// and durable meeting cursor continuation across fresh host activations.
import "../support/data-home.ts"
import { ROOT } from "./isolate.ts"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import { after, test } from "node:test"
import { decodeBoundCursor } from "@we-the-rebel-alliance/plugin-contract/cursor"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { canonicalJson, effectProblems } from "../conformance/fixture-checks.ts"
import { createFixtureHost, type FixtureAttempt, type FixtureHost } from "../conformance/fixture-host.ts"
import {
  WISPRFLOW_FIXTURE_NOW,
  WISPRFLOW_RAW_MUTATION_ARGUMENTS,
  createFixtureState,
  WISPRFLOW_RAW_MUTATION_TOOLS,
  wisprflowSyntheticFixture
} from "../conformance/synthetic-fixture.ts"
import { HOST_VERSION, rpcRefusal, startWisprFlowHost } from "../support/opencode-host.ts"
import { until } from "../support/until.ts"

const entry = fileURLToPath(new URL("../../dist/index.js", import.meta.url))
const answerEntry = fileURLToPath(new URL("../../dist/answer.js", import.meta.url))
const ENTRY_SHA256 = "3e38ee98591db9e9e512694be6856379fb385f528d84371e06eadc3a0dcabafe"
const ANSWER_SHA256 = "ae31a8f778b1fc0f01e5b67525d6a8c3e0445db75db1f6b3edd9a4337278db69"
const OPEN = [{ action: "*", resource: "*", effect: "allow" }] as const

after(() => rmSync(ROOT, { recursive: true, force: true }))

type Host = Awaited<ReturnType<typeof startWisprFlowHost>>
type PermissionDecision = "once" | "reject"
interface PermissionRow {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly save?: readonly string[]
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly source?: Readonly<Record<string, unknown>>
  readonly message?: string
}
interface ExpectedPermission {
  readonly action: string
  readonly resources: readonly string[]
  readonly decision: PermissionDecision
  readonly metadataKeys: readonly string[]
  readonly input: Readonly<Record<string, unknown>> | ((input: Readonly<Record<string, unknown>>) => void)
  readonly alias?: string
  readonly metadataCheck?: (metadata: Readonly<Record<string, unknown>>) => void
}

const rpc = (host: Host, method: string, sessionID: string, input: Readonly<Record<string, unknown>>) =>
  host.client.rpc.call({ rpcID: "wisprflow", method, input: { sessionID, input }, location: { directory: host.directory } })

async function allowSession(host: Host, permissions: readonly Record<string, unknown>[] = [...OPEN]): Promise<string> {
  const session = await host.client.session.create({ location: { directory: host.directory }, agent: "build", permissions })
  return session.id
}

function assertPermissionRow(row: PermissionRow, expected: ExpectedPermission, sessionID: string): void {
  assert.equal(row.sessionID, sessionID, "the permission row belongs to another session")
  assert.equal(row.action, expected.action, "the permission action differs from the expected method")
  assert.deepEqual(row.resources, expected.resources, "the permission resources differ from the expected resources")
  assert.equal(row.message, undefined, "the permission row carries an unexpected message")
  assert.equal(row.save, undefined, "the permission request offered an unexpected saved answer")
  assert.equal(row.source?.["type"], "tool", "the permission source is not the tool door")
  const metadata = row.metadata
  assert.ok(typeof metadata === "object" && metadata !== null && !Array.isArray(metadata), "the permission row lacks metadata")
  const metadataRecord = metadata as Record<string, unknown>
  assert.deepEqual(Object.keys(metadataRecord).sort(), [...expected.metadataKeys].sort(), "the permission metadata keys differ")
  expected.metadataCheck?.(metadataRecord)
  const input = metadataRecord["input"]
  assert.ok(typeof input === "object" && input !== null && !Array.isArray(input), "the permission metadata input is not an object")
  const inputRecord = input as Record<string, unknown>
  if (typeof expected.input === "function") expected.input(inputRecord)
  else assert.deepEqual(inputRecord, expected.input, "the permission input differs from the expected arguments")
  if (expected.alias !== undefined) {
    for (const resource of expected.resources) {
      if (resource !== "*") assert.ok(resource.startsWith(`${expected.alias}:`), `resource ${resource} names another account than ${expected.alias}`)
    }
  }
}

/** Answer exactly the expected permission asks on one session, refusing unknown rows and propagating every error. */
function answerPermissions(
  host: Pick<Host, "client">,
  sessionID: string,
  expectations: readonly ExpectedPermission[],
  beforeReply?: (expectation: ExpectedPermission, row: PermissionRow, index: number) => void | Promise<void>
): { readonly replied: () => number; stop(): Promise<void> } {
  let done = false
  let failure: Error | undefined
  let replied = 0
  let next = 0
  const seen = new Set<string>()
  const loop = (async () => {
    while (!done) {
      let rows: readonly PermissionRow[]
      try {
        rows = await host.client.permission.list({ sessionID })
      } catch (error) {
        failure ??= error instanceof Error ? error : new Error(`the permission list failed: ${String(error)}`)
        done = true
        break
      }
      for (const row of rows) {
        if (seen.has(row.id)) continue
        try {
          const expected = expectations[next]
          if (expected === undefined) throw new Error(`${sessionID}: unexpected permission ask ${JSON.stringify(row)}`)
          assertPermissionRow(row, expected, sessionID)
          await beforeReply?.(expected, row, next)
          await host.client.permission.reply({
            sessionID,
            requestID: row.id,
            decision: expected.decision,
            ...(expected.decision === "reject" ? { message: "Synthetic person declined." } : {})
          })
          seen.add(row.id)
          next += 1
          replied += 1
        } catch (error) {
          failure ??= error instanceof Error ? error : new Error(`the permission reply failed: ${String(error)}`)
          // Refuse the pending ask so the blocked call ends; the original assertion error is still thrown by stop().
          try {
            await host.client.permission.reply({ sessionID, requestID: row.id, decision: "reject", message: "Permission fixture error." })
          } catch {
            // Keep the first error.
          }
          done = true
          break
        }
      }
      if (!done) await sleep(5)
    }
  })()
  return {
    replied: () => replied,
    async stop() {
      done = true
      await loop
      if (failure !== undefined) throw failure
      if (next !== expectations.length) throw new Error(`${sessionID}: expected ${expectations.length} permission asks, saw ${next}`)
      if (replied !== expectations.length) throw new Error(`${sessionID}: answered ${replied} permission asks, expected ${expectations.length}`)
      const leftover = await host.client.permission.list({ sessionID })
      if (leftover.length > 0) throw new Error(`${sessionID}: permission asks remain pending: ${JSON.stringify(leftover)}`)
    }
  }
}

function resetFixture(fixture: FixtureHost): void {
  fixture.resetState()
  fixture.resetEvidence()
}

function assertByteCheckedEntry(): void {
  const packageFile = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    readonly name?: string
    readonly version?: string
    readonly exports?: Readonly<Record<string, string>>
    readonly files?: readonly string[]
  }
  assert.equal(packageFile.name, packageName)
  assert.equal(packageFile.version, version)
  assert.equal(packageFile.exports?.["./server"], "./dist/index.js")
  assert.equal(packageFile.exports?.["./answer"], "./dist/answer.js")
  assert.ok(packageFile.files?.includes("dist"))
  assert.equal(HOST_VERSION, "2.6.7")
  const digest = createHash("sha256").update(readFileSync(entry)).digest("hex")
  assert.equal(digest, ENTRY_SHA256, "the host loads only the byte-checked packed server entry")
  assert.equal(createHash("sha256").update(readFileSync(answerEntry)).digest("hex"), ANSWER_SHA256)
}

const toolForCommit = (commit: string): string => manifest.methods[commit]?.operations?.[0] ?? ""

function fixtureInput(method: string): Readonly<Record<string, unknown>> {
  const input = wisprflowSyntheticFixture.inputs[method]
  if (input === undefined) throw new Error(`the fixture has no input for ${method}`)
  return input
}

function fixtureExpected(method: string) {
  const expected = wisprflowSyntheticFixture.expectedEffects[method]
  if (expected === undefined) throw new Error(`the fixture has no expected effect for ${method}`)
  return expected
}

const AUDIENCE_FIXTURE_PILOT = "Private folder \"Fixture Pilot\" (id fol-01), owned by Wispr Flow (work); only the account owner can see it."
const AUDIENCE_NEW_FOLDER = "Only the account owner can see a new folder until the person adds a meeting to it or shares it."

interface ExpectedPreview {
  readonly method: string
  readonly output: Readonly<Record<string, unknown>>
  readonly changes: readonly string[]
  readonly trust: "untrusted"
}

const EXPECTED_PREVIEWS: Readonly<Record<string, ExpectedPreview>> = {
  "wisprflow.notes-append": {
    method: "commit_notes_append",
    output: {
      account: "work",
      meeting_id: "fixture-meeting-01",
      text: 45,
      added_text: "## Action append\n\nFixture action append text.",
      trust: "untrusted"
    },
    changes: [
      "Append 45 characters to the end of the notes of the meeting fixture-meeting-01.",
      "The exact text being added: \"## Action append Fixture action append text.\" (also in output.added_text).",
      "Existing text is not changed; resending the same text is a no-op (already_present: true), and the text appears on the person's devices after sync.",
      "This change is local to the account and has no undo action in this plugin."
    ],
    trust: "untrusted"
  },
  "wisprflow.notes-edit": {
    method: "commit_notes_edit",
    output: {
      account: "work",
      meeting_id: "fixture-meeting-01",
      replaced: 19,
      written: 27,
      old_text: "Fixture meeting one",
      new_text: "Fixture meeting one renamed",
      trust: "untrusted"
    },
    changes: [
      "Replace 19 characters with 27 in the notes of the meeting fixture-meeting-01.",
      "The exact old text: \"Fixture meeting one\" (also in output.old_text).",
      "The exact new text: \"Fixture meeting one renamed\" (also in output.new_text).",
      "The old passage is expected to appear only once in the notes; a simultaneous edit in the app keeps the last save.",
      "This change is local to the account and has no undo action in this plugin."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-create": {
    method: "commit_folder_create",
    output: {
      account: "work",
      name: "Fixture Created Folder Action",
      audience: AUDIENCE_NEW_FOLDER,
      trust: "untrusted"
    },
    changes: [
      "Create a new folder named \"Fixture Created Folder Action\".",
      `Audience: ${AUDIENCE_NEW_FOLDER}`,
      "The folder stays private to the account owner; the plugin cannot share it or invite anyone.",
      "This change is local and has no undo action in this plugin."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-rename": {
    method: "commit_folder_rename",
    output: {
      account: "work",
      folder_id: "fol-01",
      folder_name: "Fixture Pilot",
      audience: AUDIENCE_FIXTURE_PILOT,
      name: "Fixture Pilot Renamed Action",
      trust: "untrusted"
    },
    changes: [
      "Rename the folder \"Fixture Pilot\" (id fol-01) to \"Fixture Pilot Renamed Action\".",
      `Audience: ${AUDIENCE_FIXTURE_PILOT}`,
      "The folder keeps its meetings, its description and its people.",
      "This action has no undo action in this plugin; the folder can be renamed back manually in Wispr Flow if needed."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-add-meeting": {
    method: "commit_folder_add_meeting",
    output: {
      account: "work",
      meeting_id: "fixture-meeting-01",
      folder_id: "fol-01",
      folder_name: "Fixture Pilot",
      audience: AUDIENCE_FIXTURE_PILOT,
      trust: "untrusted"
    },
    changes: [
      "Add the meeting fixture-meeting-01 to the folder \"Fixture Pilot\" (id fol-01).",
      `Audience: ${AUDIENCE_FIXTURE_PILOT}`,
      "Only the account owner can see this folder, so adding the meeting does not share it.",
      "The meeting stays in every other folder it is already in; adding it again is a no-op (already_in_folder: true).",
      "This action is not reversible: wisprflow.folder-remove-meeting takes it out again; who has read it has read it."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-remove-meeting": {
    method: "commit_folder_remove_meeting",
    output: {
      account: "work",
      meeting_id: "fixture-meeting-03",
      folder_id: "fol-01",
      folder_name: "Fixture Pilot",
      audience: AUDIENCE_FIXTURE_PILOT,
      trust: "untrusted"
    },
    changes: [
      "Take the meeting fixture-meeting-03 out of the folder \"Fixture Pilot\" (id fol-01).",
      `Audience: ${AUDIENCE_FIXTURE_PILOT}`,
      "The meeting and its notes are kept, along with every other folder it is in; only its place in this private folder is removed.",
      "This removal has no undo action claim in this plugin; if the folder still allows filing, wisprflow.folder-add-meeting can file the meeting there again when the person asks."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-add-series": {
    method: "commit_folder_add_series",
    output: {
      account: "work",
      folder_id: "fol-01",
      folder_name: "Fixture Pilot",
      audience: AUDIENCE_FIXTURE_PILOT,
      scope: "all",
      meeting_id: "fixture-meeting-01",
      trust: "untrusted"
    },
    changes: [
      "File the series of the meeting fixture-meeting-01 in the folder \"Fixture Pilot\" (id fol-01) with scope all: every past and future meeting in the series.",
      `Audience: ${AUDIENCE_FIXTURE_PILOT}`,
      "Only the account owner can see this folder, so this rule does not share the meetings.",
      "It files the matching existing meetings now and keeps filing each new recording of the series there automatically; Wispr Flow can widen the scope in its result, and the commit reports the actual scope, added_count, incomplete and incomplete_reason.",
      "This action is irreversible: it has no undo action in this plugin, and stopping the series later cannot restore the previous rule or the meetings it filed."
    ],
    trust: "untrusted"
  },
  "wisprflow.folder-remove-series": {
    method: "commit_folder_remove_series",
    output: {
      account: "work",
      stopped: true,
      past_meetings: "keep",
      rule_id: "rule-01",
      folder_id: "fol-01",
      folder_name: "Fixture Pilot",
      audience: AUDIENCE_FIXTURE_PILOT,
      scope: "from_this",
      starts_from: "2026-01-01T00:00:00Z",
      trust: "untrusted"
    },
    changes: [
      "Stop adding new meetings of the series rule rule-01 for the folder \"Fixture Pilot\" (id fol-01) (scope from_this, starts_from 2026-01-01T00:00:00Z).",
      `Audience: ${AUDIENCE_FIXTURE_PILOT}`,
      "Meetings already in the folder stay and keep their current audience.",
      "Only the user's own rule ends: other people's rules and their meetings stay; if Wispr Flow has no such rule the commit answers stopped: false, and meetings whose calendar cannot be read are left as unchecked_count.",
      "This action is irreversible: it has no undo action in this plugin, and filing the series again later creates a new rule that cannot restore the previous rule or the meetings it removed."
    ],
    trust: "untrusted"
  }
}

const EXPECTED_COMMIT_OUTPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "wisprflow.notes-append": { account: "work", meeting_id: "fixture-meeting-01", text: 45, outcome: "ok", trust: "untrusted" },
  "wisprflow.notes-edit": {
    account: "work",
    meeting_id: "fixture-meeting-01",
    replaced: 19,
    written: 27,
    outcome: "ok",
    trust: "untrusted"
  },
  "wisprflow.folder-create": { account: "work", folder_id: "fol-02", name: "Fixture Created Folder Action", outcome: "ok", trust: "untrusted" },
  "wisprflow.folder-rename": {
    account: "work",
    folder_id: "fol-01",
    name: "Fixture Pilot Renamed Action",
    outcome: "ok",
    trust: "untrusted"
  },
  "wisprflow.folder-add-meeting": {
    account: "work",
    meeting_id: "fixture-meeting-01",
    folder_id: "fol-01",
    outcome: "ok",
    trust: "untrusted"
  },
  "wisprflow.folder-remove-meeting": {
    account: "work",
    meeting_id: "fixture-meeting-03",
    folder_id: "fol-01",
    outcome: "ok",
    trust: "untrusted"
  },
  "wisprflow.folder-add-series": {
    account: "work",
    folder_id: "fol-01",
    rule_id: "rule-02",
    meeting_id: "fixture-meeting-01",
    scope: "all",
    added_count: 1,
    outcome: "added",
    trust: "untrusted"
  },
  "wisprflow.folder-remove-series": {
    account: "work",
    rule_id: "rule-01",
    starts_from: "2026-01-01T00:00:00Z",
    folder_id: "fol-01",
    scope: "from_this",
    stopped: true,
    removed_count: 0,
    unchecked_count: 0,
    past_meetings: "keep",
    trust: "untrusted"
  }
}

const EXPECTED_RAW_RESULTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  add_to_meeting_notes: { output: { outcome: "ok", meeting_id: "fixture-meeting-02" } },
  edit_meeting_notes: { output: { outcome: "ok", meeting_id: "fixture-meeting-02", replaced: 19, written: 30 } },
  create_folder: { output: { outcome: "ok", folder_id: "fol-02", name: "Fixture Created Folder Raw" } },
  rename_folder: { output: { outcome: "ok", folder_id: "fol-01", name: "Fixture Pilot Renamed Raw" } },
  add_meeting_to_folder: { output: { outcome: "ok", meeting_id: "fixture-meeting-02", folder_id: "fol-01" } },
  remove_meeting_from_folder: { output: { outcome: "ok", meeting_id: "fixture-meeting-04", folder_id: "fol-01" } },
  add_series_to_folder: {
    output: {
      outcome: "added",
      rule_id: "rule-02",
      folder_id: "fol-01",
      scope: "all",
      added_count: 1,
      starts_from: "2026-01-01T00:00:00Z"
    }
  },
  stop_adding_series_to_folder: {
    output: {
      stopped: true,
      rule_id: "rule-01",
      folder_id: "fol-01",
      scope: "from_this",
      starts_from: "2026-01-01T00:00:00Z",
      removed_count: 0,
      unchecked_count: 0
    }
  }
}

const EXPECTED_COMMIT_RESOURCES: Readonly<Record<string, readonly string[]>> = {
  "wisprflow.notes-append": ["work:add_to_meeting_notes"],
  "wisprflow.notes-edit": ["work:edit_meeting_notes"],
  "wisprflow.folder-create": ["work:create_folder"],
  "wisprflow.folder-rename": ["work:rename_folder", "work:list_folders"],
  "wisprflow.folder-add-meeting": ["work:add_meeting_to_folder", "work:list_folders"],
  "wisprflow.folder-remove-meeting": ["work:remove_meeting_from_folder", "work:list_folders"],
  "wisprflow.folder-add-series": ["work:add_series_to_folder", "work:list_folders"],
  "wisprflow.folder-remove-series": ["work:stop_adding_series_to_folder", "work:list_series_rules", "work:list_folders"]
}

const EXPECTED_READ_CALLS: Readonly<Record<string, readonly (readonly [string, Readonly<Record<string, unknown>>])[]>> = {
  "wisprflow.notes-append": [],
  "wisprflow.notes-edit": [],
  "wisprflow.folder-create": [],
  "wisprflow.folder-rename": [["list_folders", {}]],
  "wisprflow.folder-add-meeting": [["list_folders", {}]],
  "wisprflow.folder-remove-meeting": [["list_folders", {}]],
  "wisprflow.folder-add-series": [["list_folders", {}]],
  "wisprflow.folder-remove-series": [
    ["list_series_rules", {}],
    ["list_folders", {}]
  ]
}

const EXPECTED_CHANGED_REASONS: Readonly<Record<string, string>> = {
  "wisprflow.notes-append": "notes-append",
  "wisprflow.notes-edit": "notes-edit",
  "wisprflow.folder-create": "folder-create",
  "wisprflow.folder-rename": "folder-rename",
  "wisprflow.folder-add-meeting": "folder-add-meeting",
  "wisprflow.folder-remove-meeting": "folder-remove-meeting",
  "wisprflow.folder-add-series": "folder-add-series",
  "wisprflow.folder-remove-series": "folder-remove-series"
}

function exactProblems(label: string, actual: unknown, expected: unknown): string[] {
  if (canonicalJson(actual) === canonicalJson(expected)) return []
  return [`${label} differs from the independent expected answer: expected ${canonicalJson(expected)}, got ${canonicalJson(actual)}`]
}

function previewProblems(actionId: string, plan: unknown): string[] {
  const expected = EXPECTED_PREVIEWS[actionId]
  if (expected === undefined) return [`no expected preview was declared for ${actionId}`]
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) return [`the ${actionId} preview is not an object`]
  const record = plan as Record<string, unknown>
  const problems: string[] = []
  if (canonicalJson(Object.keys(record).sort()) !== canonicalJson(["changes", "method", "output", "planId", "trust"])) {
    problems.push(`the ${actionId} preview has unexpected keys ${Object.keys(record).sort().join(", ")}`)
  }
  if (typeof record["planId"] !== "string" || record["planId"].length === 0) problems.push(`the ${actionId} preview has no planId`)
  problems.push(
    ...exactProblems(
      `the ${actionId} preview`,
      { method: record["method"], output: record["output"], changes: record["changes"], trust: record["trust"] },
      expected
    )
  )
  return problems
}

function hostOutputProblems(actionId: string, output: Readonly<Record<string, unknown>>): string[] {
  const expected = EXPECTED_COMMIT_OUTPUTS[actionId]
  if (expected === undefined) return [`no expected commit output was declared for ${actionId}`]
  const problems = exactProblems(`the ${actionId} commit output`, output, expected)
  const action = manifest.actions.find((entry) => entry.id === actionId)
  if (action === undefined) return [...problems, `the manifest has no action ${actionId}`]
  const checked = inlineOutputSchema(action.output)
  if (checked.problem !== undefined) problems.push(`${actionId} output schema problem: ${checked.problem}`)
  const verdict = checked.check?.(output)
  if (verdict?.ok !== true) problems.push(`${actionId} output does not fit its schema`)
  return problems
}

function rawResultProblems(tool: string, result: unknown): string[] {
  const expected = EXPECTED_RAW_RESULTS[tool]
  if (expected === undefined) return [`no expected raw result was declared for ${tool}`]
  return exactProblems(`the ${tool} raw result`, result, expected)
}

function expectedAttempts(calls: readonly (readonly [string, Readonly<Record<string, unknown>>])[]): FixtureAttempt[] {
  return calls.map(([tool, input]) => ({ alias: "work", server: "wisprflow-work", tool, input: structuredClone(input), ok: true }))
}

function commitPermission(actionId: string, decision: PermissionDecision, planId: string, changes?: readonly string[]): ExpectedPermission {
  const preview = EXPECTED_PREVIEWS[actionId]
  const resources = EXPECTED_COMMIT_RESOURCES[actionId]
  if (preview === undefined || resources === undefined) throw new Error(`no expected permission was declared for ${actionId}`)
  return {
    action: `wisprflow.${preview.method}`,
    resources,
    decision,
    alias: "work",
    metadataKeys: ["input"],
    input(value) {
      assert.deepEqual(
        Object.keys(value).sort(),
        changes === undefined ? ["account", "planId"] : ["account", "changes", "planId"],
        `the ${actionId} permission input keys differ`
      )
      assert.equal(value["account"], "work", `the ${actionId} permission input names another account`)
      assert.equal(value["planId"], planId, `the ${actionId} permission input names another plan`)
      if (changes !== undefined) {
        assert.equal(typeof value["changes"], "string", `the ${actionId} permission input lacks its changes`)
        assert.deepEqual(JSON.parse(String(value["changes"])), changes, `the ${actionId} permission changes differ from the preview`)
      }
    }
  }
}

function rawPermission(tool: string, decision: PermissionDecision, args: Readonly<Record<string, unknown>>): ExpectedPermission {
  // The contract's ask summary collapses line breaks in a one-line value; every other raw argument is unchanged.
  const permissionInput =
    tool === "add_to_meeting_notes"
      ? { ...args, text: "## Raw append Fixture raw append text." }
      : structuredClone(args)
  return {
    action: `wisprflow-work_${tool}`,
    resources: ["*"],
    decision,
    metadataKeys: ["input", "required"],
    input: permissionInput,
    metadataCheck(metadata) {
      assert.equal(metadata["required"], true, `the ${tool} raw permission did not require a fresh answer`)
    }
  }
}

function assertRawPermissionDenied(error: unknown, label: string): void {
  assert.ok(error instanceof Error, `${label} did not throw an Error`)
  assert.equal(error.name, "Tool.Error", `${label} error name`)
  assert.equal(error.message, "Synthetic person declined.", `${label} error message`)
  const tagged = error as Error & { readonly _tag?: unknown; readonly error?: unknown }
  assert.equal(tagged._tag, "Tool.Error", `${label} tagged error`)
  assert.deepEqual(Object.keys(error).sort(), ["_tag", "error"], `${label} error fields`)
  assert.ok(tagged.error instanceof Error, `${label} cause is not an Error`)
  assert.equal(tagged.error.name, "Permission.CorrectedError", `${label} cause name`)
  assert.equal(tagged.error.message, "Synthetic person declined.", `${label} cause message`)
  assert.equal((tagged.error as Error & { readonly _tag?: unknown })._tag, "Permission.CorrectedError", `${label} cause tag`)
}

function accountsPermission(method: "accounts_add" | "accounts_remove", decision: PermissionDecision): ExpectedPermission {
  return {
    action: `wisprflow.${method}`,
    resources: ["default:*"],
    decision,
    alias: "default",
    metadataKeys: ["input", "required"],
    input: { account: "default", alias: "fixturetemp" },
    metadataCheck(metadata) {
      assert.equal(metadata["required"], true, `the ${method} permission did not require a fresh answer`)
    }
  }
}

test("the permission responder rejects wrong rows, unexpected asks and reply errors without swallowing them", async () => {
  const row = (overrides: Partial<PermissionRow> = {}): PermissionRow => ({
    id: "per_1",
    sessionID: "ses_1",
    action: "wisprflow.commit_notes_append",
    resources: ["work:add_to_meeting_notes"],
    metadata: { input: { account: "work", planId: "plan-1" } },
    source: { type: "tool", id: "rpc:1", messageID: "msg_rpc" },
    ...overrides
  })
  const fakeHost = (
    rows: readonly PermissionRow[],
    options: { readonly listError?: Error; readonly replyError?: Error; readonly holdReply?: Promise<void> } = {}
  ) => {
    const pending = new Map(rows.map((entry) => [entry.id, entry]))
    const replies: { readonly requestID: string; readonly decision: string; readonly message?: string }[] = []
    const host = {
      client: {
        permission: {
          async list() {
            if (options.listError !== undefined) throw options.listError
            return [...pending.values()]
          },
          async reply(input: { readonly requestID: string; readonly decision: string; readonly message?: string }) {
            replies.push(input)
            if (options.holdReply !== undefined) await options.holdReply
            if (options.replyError !== undefined) throw options.replyError
            pending.delete(input.requestID)
          }
        }
      }
    } as unknown as Pick<Host, "client">
    return { host, replies, pending }
  }
  const expectation = (overrides: Partial<ExpectedPermission> = {}): ExpectedPermission => ({
    action: "wisprflow.commit_notes_append",
    resources: ["work:add_to_meeting_notes"],
    decision: "once",
    alias: "work",
    metadataKeys: ["input"],
    input: { account: "work", planId: "plan-1" },
    ...overrides
  })

  let releaseReply: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    releaseReply = resolve
  })
  const success = fakeHost([row()], { holdReply: held })
  let beforeReplyRows = 0
  const successResponder = answerPermissions(success.host, "ses_1", [expectation()], (_expected, _row, index) => {
    beforeReplyRows += index + 1
  })
  await until("the permission reply was sent", async () => (success.replies.length > 0 ? true : undefined), 5_000)
  let stopped = false
  const stopping = successResponder.stop().then(() => {
    stopped = true
  })
  await sleep(20)
  assert.equal(stopped, false, "stop resolved before the awaited reply succeeded")
  releaseReply?.()
  await stopping
  assert.equal(successResponder.replied(), 1)
  assert.equal(beforeReplyRows, 1)
  assert.equal(success.replies[0]?.decision, "once")
  assert.equal(success.pending.size, 0)

  const wrongAction = fakeHost([row({ action: "wisprflow.commit_notes_edit" })])
  await assert.rejects(async () => {
    const responder = answerPermissions(wrongAction.host, "ses_1", [expectation()])
    await until("the wrong row was answered", async () => (wrongAction.replies.length > 0 ? true : undefined), 5_000)
    await responder.stop()
  }, /permission action differs/)

  const wrongResources = fakeHost([row({ resources: ["work:edit_meeting_notes"] })])
  await assert.rejects(async () => {
    const responder = answerPermissions(wrongResources.host, "ses_1", [expectation()])
    await until("the wrong resource row was answered", async () => (wrongResources.replies.length > 0 ? true : undefined), 5_000)
    await responder.stop()
  }, /permission resources differ/)

  const wrongAccount = fakeHost([row({ metadata: { input: { account: "personal", planId: "plan-1" } }, resources: ["work:add_to_meeting_notes"] })])
  await assert.rejects(async () => {
    const responder = answerPermissions(wrongAccount.host, "ses_1", [expectation()])
    await until("the wrong-account row was answered", async () => (wrongAccount.replies.length > 0 ? true : undefined), 5_000)
    await responder.stop()
  }, /permission input differs/)
  assert.equal(wrongAccount.replies[0]?.decision, "reject", "a failed assertion must not grant the ask")

  const unexpected = fakeHost([row()])
  await assert.rejects(async () => {
    const responder = answerPermissions(unexpected.host, "ses_1", [])
    await until("the unexpected ask was answered", async () => (unexpected.replies.length > 0 ? true : undefined), 5_000)
    await responder.stop()
  }, /unexpected permission ask/)
  assert.equal(unexpected.replies[0]?.decision, "reject")

  const replyFailure = fakeHost([row()], { replyError: new Error("the reply transport failed") })
  await assert.rejects(async () => {
    const responder = answerPermissions(replyFailure.host, "ses_1", [expectation()])
    await until("the failed reply was attempted", async () => (replyFailure.replies.length > 0 ? true : undefined), 5_000)
    await responder.stop()
  }, /the reply transport failed/)

  const listFailure = fakeHost([], { listError: new Error("the permission list failed") })
  const listResponder = answerPermissions(listFailure.host, "ses_1", [])
  await assert.rejects(() => listResponder.stop(), /the permission list failed/)

  const rejected = fakeHost([row()])
  const rejectedResponder = answerPermissions(rejected.host, "ses_1", [expectation({ decision: "reject", metadataKeys: ["input"] })])
  await until("the rejected reply was sent", async () => (rejected.replies.length > 0 ? true : undefined), 5_000)
  await rejectedResponder.stop()
  assert.equal(rejected.replies[0]?.decision, "reject")
  assert.equal(rejected.replies[0]?.message, "Synthetic person declined.")
})

test("the independent answer checks catch wrong fields and wrong rename and series-removal counts", () => {
  const rename = structuredClone(EXPECTED_COMMIT_OUTPUTS["wisprflow.folder-rename"]) ?? {}
  assert.deepEqual(hostOutputProblems("wisprflow.folder-rename", rename), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-rename", { ...rename, folder_id: "fol-02" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-rename", { ...rename, folder_name: "Wrong Folder" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-rename", { ...rename, name: "Wrong Name" }), [])
  const incompleteRename = { ...rename }
  delete incompleteRename["name"]
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-rename", incompleteRename), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-rename", { ...rename, outcome: "wrong" }), [])

  const series = structuredClone(EXPECTED_COMMIT_OUTPUTS["wisprflow.folder-remove-series"]) ?? {}
  assert.deepEqual(hostOutputProblems("wisprflow.folder-remove-series", series), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, removed_count: 2 }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, unchecked_count: 1 }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, past_meetings: "remove_added" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, scope: "all" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, starts_from: "2026-01-02T00:00:00Z" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, folder_id: "fol-02" }), [])
  assert.notDeepEqual(hostOutputProblems("wisprflow.folder-remove-series", { ...series, stopped: false }), [])

  const preview = { planId: "plan-1", ...(EXPECTED_PREVIEWS["wisprflow.folder-rename"] ?? {}) }
  assert.deepEqual(previewProblems("wisprflow.folder-rename", preview), [])
  assert.notDeepEqual(previewProblems("wisprflow.folder-rename", { ...preview, planId: "" }), [])
  assert.notDeepEqual(previewProblems("wisprflow.folder-rename", { ...preview, changes: ["One change only"] }), [])
  assert.notDeepEqual(previewProblems("wisprflow.folder-rename", { ...preview, output: { account: "work" } }), [])
  assert.notDeepEqual(previewProblems("wisprflow.folder-rename", { ...preview, extra: true }), [])

  const rawRename = structuredClone(EXPECTED_RAW_RESULTS["rename_folder"]) ?? {}
  assert.deepEqual(rawResultProblems("rename_folder", rawRename), [])
  assert.notDeepEqual(rawResultProblems("rename_folder", { output: { ...(rawRename["output"] as object), name: "Wrong Raw Name" } }), [])
  assert.notDeepEqual(rawResultProblems("rename_folder", { output: { ...(rawRename["output"] as object), folder_id: "fol-02" } }), [])
  const rawSeries = structuredClone(EXPECTED_RAW_RESULTS["stop_adding_series_to_folder"]) ?? {}
  assert.deepEqual(rawResultProblems("stop_adding_series_to_folder", rawSeries), [])
  assert.notDeepEqual(rawResultProblems("stop_adding_series_to_folder", { output: { ...(rawSeries["output"] as object), removed_count: 1 } }), [])
  assert.notDeepEqual(rawResultProblems("stop_adding_series_to_folder", { output: { ...(rawSeries["output"] as object), scope: "all" } }), [])
  assert.notDeepEqual(rawResultProblems("stop_adding_series_to_folder", { output: { ...(rawSeries["output"] as object), unchecked_count: 1 } }), [])
})

test("all eight action pairs preview, decline, approve and replay through the byte-checked packed entry", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-actions")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW })
    const allow = await allowSession(host)
    const status = await rpc(host, "status", allow, {})
    const statusOutput = status.output as Record<string, unknown>
    assert.equal(statusOutput["name"], "wisprflow")
    assert.equal(statusOutput["version"], version)
    assert.deepEqual((statusOutput["accounts"] as { alias: string }[]).map((entry) => entry.alias), ["work", "personal"])

    for (const action of manifest.actions) {
      resetFixture(fixture)
      const input = fixtureInput(action.preview)
      const before = structuredClone(fixture.state)
      const emittedBefore: number = host.emitted.length
      const previewSession = await allowSession(host)
      const planned = await rpc(host, action.preview, previewSession, { account: "work", ...input })
      const plan = planned.output as Record<string, unknown>
      const expectedPreview = EXPECTED_PREVIEWS[action.id]
      assert.ok(expectedPreview !== undefined, `${action.id} has an independent preview expectation`)
      assert.deepEqual(previewProblems(action.id, planned.output), [], `${action.id} independent preview check`)
      assert.equal(plan["method"], action.commit, `${action.id} preview method`)
      const planId = plan["planId"]
      assert.ok(typeof planId === "string" && planId.length > 0, `${action.id} planId`)
      const previewTrace = expectedAttempts(EXPECTED_READ_CALLS[action.id] ?? [])
      assert.deepEqual(fixture.calls, previewTrace, `${action.id} preview full ordered trace`)
      assert.equal(fixture.effects.length, 0, `${action.id} preview recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} preview changed state`)
      assert.equal(host.emitted.length, emittedBefore, `${action.id} preview emitted an event`)

      const declineSession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "ask" }])
      const rejecter = answerPermissions(host, declineSession, [commitPermission(action.id, "reject", planId, expectedPreview.changes)], () => {
        assert.deepEqual(fixture.calls, previewTrace, `${action.id} declined ask dispatched before the reply`)
        assert.equal(fixture.effects.length, 0, `${action.id} declined ask recorded an effect before the reply`)
        assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} declined ask changed state before the reply`)
      })
      let declined: { readonly code: string; readonly message: string }
      try {
        declined = await rpcRefusal(() => rpc(host as Host, action.commit, declineSession, { planId }))
      } finally {
        await rejecter.stop()
      }
      assert.equal(declined.code, "PERMISSION_DENIED", `${action.id} declined ask code`)
      assert.equal(rejecter.replied(), 1, `${action.id} declined ask answered exactly once`)
      assert.deepEqual(fixture.calls, previewTrace, `${action.id} declined ask full trace`)
      assert.equal(fixture.effects.length, 0, `${action.id} declined ask recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} declined ask changed state`)
      assert.equal(host.emitted.length, emittedBefore, `${action.id} declined ask emitted an event`)

      const denySession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "deny" }])
      const denied = await rpcRefusal(() => rpc(host as Host, action.commit, denySession, { planId }))
      assert.equal(denied.code, "PERMISSION_DENIED", `${action.id} deny rule code`)
      assert.deepEqual(fixture.calls, previewTrace, `${action.id} deny rule full trace`)
      assert.equal(fixture.effects.length, 0, `${action.id} deny rule recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} deny rule changed state`)
      assert.equal(host.emitted.length, emittedBefore, `${action.id} deny rule emitted an event`)

      const approveSession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "ask" }])
      const approver = answerPermissions(host, approveSession, [commitPermission(action.id, "once", planId, expectedPreview.changes)], () => {
        assert.deepEqual(fixture.calls, previewTrace, `${action.id} approved ask dispatched before the grant`)
        assert.equal(fixture.effects.length, 0, `${action.id} approved ask recorded an effect before the grant`)
        assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} approved ask changed state before the grant`)
      })
      let committed: { readonly output?: unknown }
      try {
        committed = await rpc(host as Host, action.commit, approveSession, { planId })
      } finally {
        await approver.stop()
      }
      assert.equal(approver.replied(), 1, `${action.id} approved commit answered exactly once`)
      const answer = committed.output as { readonly account?: string; readonly trust?: string; readonly output?: Record<string, unknown> }
      assert.equal(answer.account, "work", `${action.id} commit answer account`)
      assert.equal(answer.trust, "untrusted", `${action.id} commit answer trust`)
      assert.deepEqual(
        committed.output,
        { account: "work", output: EXPECTED_COMMIT_OUTPUTS[action.id], trust: "untrusted" },
        `${action.id} complete commit answer`
      )
      assert.deepEqual(hostOutputProblems(action.id, answer.output ?? {}), [], `${action.id} independent output check`)

      const expected = fixtureExpected(action.commit)
      const writeTool = toolForCommit(action.commit)
      const previewCalls = EXPECTED_READ_CALLS[action.id] ?? []
      const commitTrace = expectedAttempts([...previewCalls, ...previewCalls, ...previewCalls, [writeTool, input]])
      assert.deepEqual(fixture.calls, commitTrace, `${action.id} commit full ordered trace including reads before and the write after`)
      assert.deepEqual(
        effectProblems(fixture.effects.map((entry) => entry.effect), before, fixture.state, expected),
        [],
        `${action.id} effect and state transition`
      )
      assert.equal(canonicalJson(fixture.state.accounts.personal), canonicalJson(before.accounts.personal), `${action.id} personal sibling isolation`)
      assert.equal(canonicalJson(fixture.state.meetings), canonicalJson(before.meetings), `${action.id} meetings untouched`)
      assert.deepEqual(
        host.emitted.slice(emittedBefore),
        [{ event: "changed", data: { capability: "wisprflow.meetings", account: "work", reason: EXPECTED_CHANGED_REASONS[action.id] } }],
        `${action.id} emitted exactly one changed nudge with the exact capability, account and reason`
      )

      const afterCommitState = structuredClone(fixture.state)
      const afterCommitCalls = fixture.calls.length
      const afterCommitEffects = fixture.effects.length
      const afterCommitEvents: number = host.emitted.length
      const replayApprover = answerPermissions(host, approveSession, [commitPermission(action.id, "once", planId)], () => {
        assert.deepEqual(fixture.calls, commitTrace, `${action.id} replay dispatched before its reply`)
      })
      let replayed: { readonly output?: unknown }
      try {
        replayed = await rpc(host as Host, action.commit, approveSession, { planId })
      } finally {
        await replayApprover.stop()
      }
      assert.equal(replayApprover.replied(), 1, `${action.id} replay answered its permission ask once`)
      assert.deepEqual(replayed.output, committed.output, `${action.id} replay returned a different answer`)
      assert.deepEqual(fixture.calls, commitTrace, `${action.id} replay full trace did not add an attempt`)
      assert.equal(fixture.calls.length, afterCommitCalls, `${action.id} replay dispatched another attempt`)
      assert.equal(fixture.effects.length, afterCommitEffects, `${action.id} replay recorded another effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(afterCommitState), `${action.id} replay changed state`)
      assert.deepEqual(host.emitted.slice(afterCommitEvents), [], `${action.id} replay emitted another nudge`)
    }
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("the eight raw MCP mutation wrappers ask, decline, approve and preserve state and attempts through the packed entry", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-raw-mutations")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    const firstRawId = `wisprflow-work_${WISPRFLOW_RAW_MUTATION_TOOLS[0] ?? "add_meeting_to_folder"}`
    const originalRawExecute = (await fixture.host.tools()).find((candidate) => candidate.id === firstRawId)?.execute
    assert.ok(originalRawExecute !== undefined, "the fixture exposes its raw MCP tools before host setup")
    host = await startWisprFlowHost({
      entry,
      root,
      fake: fixture,
      clock: WISPRFLOW_FIXTURE_NOW,
      options: { access: "ask-changes", accounts: { work: {}, personal: {} } },
      exposeHostTools: true
    })
    await until(
      "the contract guard wraps the raw MCP tools",
      async () => {
        const current = (await fixture.host.tools()).find((candidate) => candidate.id === firstRawId)
        return current !== undefined && current.execute !== originalRawExecute ? true : undefined
      },
      15_000
    )
    const hostedTools = await fixture.host.tools()
    for (const tool of WISPRFLOW_RAW_MUTATION_TOOLS) {
      resetFixture(fixture)
      const args = WISPRFLOW_RAW_MUTATION_ARGUMENTS[tool]
      assert.ok(args !== undefined)
      const entryTool = hostedTools.find((candidate) => candidate.id === `wisprflow-work_${tool}`)
      assert.ok(entryTool !== undefined, `${tool} raw tool entry`)
      const before = structuredClone(fixture.state)
      const callContext = (sessionID: string, id: string) => ({
        sessionID,
        agent: "build",
        messageID: `msg_fixture_${tool}`,
        id,
        signal: new AbortController().signal,
        progress: async () => undefined
      })

      const declineSession = await allowSession(host)
      const rejecter = answerPermissions(host, declineSession, [rawPermission(tool, "reject", args)], () => {
        assert.equal(fixture.calls.length, 0, `${tool} declined raw ask dispatched before its reply`)
        assert.equal(fixture.effects.length, 0, `${tool} declined raw ask recorded an effect before its reply`)
      })
      let declined: unknown
      try {
        declined = await entryTool
          .execute(structuredClone(args), callContext(declineSession, `call_decline_${tool}`))
          .then(
            () => undefined,
            (error: unknown) => error
          )
      } finally {
        await rejecter.stop()
      }
      assertRawPermissionDenied(declined, `${tool} declined permission`)
      assert.equal(rejecter.replied(), 1, `${tool} declined permission answered exactly once`)
      assert.deepEqual(fixture.calls, [], `${tool} declined permission full trace`)
      assert.equal(fixture.effects.length, 0, `${tool} declined permission recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${tool} declined permission changed state`)

      const approveSession = await allowSession(host)
      const approvedTrace: FixtureAttempt[] = [{ alias: "work", server: "wisprflow-work", tool, input: structuredClone(args), ok: true }]
      const approver = answerPermissions(host, approveSession, [rawPermission(tool, "once", args)], () => {
        assert.equal(fixture.calls.length, 0, `${tool} approved raw ask dispatched before its grant`)
        assert.equal(fixture.effects.length, 0, `${tool} approved raw ask recorded an effect before its grant`)
        assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${tool} approved raw ask changed state before its grant`)
      })
      let result: unknown
      try {
        result = await entryTool.execute(structuredClone(args), callContext(approveSession, `call_approve_${tool}`))
      } finally {
        await approver.stop()
      }
      assert.equal(approver.replied(), 1, `${tool} approved permission answered exactly once`)
      assert.deepEqual(fixture.calls, approvedTrace, `${tool} approved full ordered trace`)
      assert.deepEqual(
        effectProblems(fixture.effects.map((entry) => entry.effect), before, fixture.state, fixtureExpected(`mcp:${tool}`)),
        [],
        `${tool} raw effect and state transition`
      )
      assert.deepEqual(rawResultProblems(tool, result), [], `${tool} complete raw result`)
      assert.deepEqual(result, EXPECTED_RAW_RESULTS[tool], `${tool} raw result equals the expected answer`)
      assert.equal(canonicalJson(fixture.state.accounts.personal), canonicalJson(before.accounts.personal), `${tool} personal isolation`)

      const afterState = structuredClone(fixture.state)
      const afterCalls = fixture.calls.length
      const afterEffects = fixture.effects.length
      const reask = await allowSession(host)
      const reasker = answerPermissions(host, reask, [rawPermission(tool, "reject", args)], () => {
        assert.deepEqual(fixture.calls, approvedTrace, `${tool} replayed denied call dispatched before its reply`)
      })
      let replayed: unknown
      try {
        replayed = await entryTool
          .execute(structuredClone(args), callContext(reask, `call_replay_${tool}`))
          .then(
            () => undefined,
            (error: unknown) => error
          )
      } finally {
        await reasker.stop()
      }
      assertRawPermissionDenied(replayed, `${tool} replayed permission`)
      assert.equal(reasker.replied(), 1, `${tool} replayed permission answered exactly once`)
      assert.deepEqual(fixture.calls, approvedTrace, `${tool} replayed denied call kept its full trace`)
      assert.equal(fixture.calls.length, afterCalls, `${tool} replayed denied call dispatched again`)
      assert.equal(fixture.effects.length, afterEffects, `${tool} replayed denied call recorded another effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(afterState), `${tool} replayed denied call changed state`)
    }

    const lastTool = WISPRFLOW_RAW_MUTATION_TOOLS.at(-1)
    assert.ok(lastTool !== undefined)
    const lastArgs = WISPRFLOW_RAW_MUTATION_ARGUMENTS[lastTool]
    assert.ok(lastArgs !== undefined)
    const expectedFinalCalls: FixtureAttempt[] = [
      { alias: "work", server: "wisprflow-work", tool: lastTool, input: structuredClone(lastArgs), ok: true }
    ]
    const expectedFinalEffects = [
      {
        alias: "work",
        tool: lastTool,
        input: structuredClone(lastArgs),
        effect: {
          operation: `wisprflow.${lastTool}`,
          account: "work",
          target: String(lastArgs["rule_id"] ?? lastArgs["folder_id"] ?? lastArgs["meeting_id"] ?? lastArgs["name"]),
          detail: { tool: lastTool }
        }
      }
    ]
    const expectedFinalState = createFixtureState()
    expectedFinalState.accounts.work.rules = expectedFinalState.accounts.work.rules.filter((rule) => rule.rule_id !== lastArgs["rule_id"])
    assert.deepEqual(fixture.calls, expectedFinalCalls, "the final raw trace equals the last approved attempt")
    assert.deepEqual(fixture.effects, expectedFinalEffects, "the final raw effects equal the last approved effect")
    assert.deepEqual(fixture.state, expectedFinalState, "the final raw state equals the last approved state")
    await host.close()
    host = undefined
    assert.deepEqual(fixture.calls, expectedFinalCalls, "host disposal did not change the final raw trace")
    assert.deepEqual(fixture.effects, expectedFinalEffects, "host disposal did not change the final raw effects")
    assert.deepEqual(fixture.state, expectedFinalState, "host disposal did not change the final raw state")
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("dynamic account add and remove keep complete alias lists and sibling identities with no provider effect", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-accounts")
  const fixture = createFixtureHost()
  const fixtureInitialState = structuredClone(fixture.state)
  const options = {
    entry,
    root,
    fake: fixture,
    clock: WISPRFLOW_FIXTURE_NOW,
    storageKey: "durable-accounts",
    options: { access: "ask-changes", accounts: { work: {}, personal: {} } }
  } as const
  const DYNAMIC_KEY = "accounts.dynamic.v1"
  let host: Host | undefined
  try {
    host = await startWisprFlowHost(options)
    const location = (current: Host) => ({ location: { directory: current.directory } })
    const freshCall = async (current: Host, method: string, input: Readonly<Record<string, unknown>>) =>
      rpc(current, method, await allowSession(current), input)
    const expectedStaticAccounts = [
      {
        account: "work",
        server: "wisprflow-work",
        integrationID: "int-wisprflow-work",
        credentialID: "synthetic-wisprflow-work",
        label: "Wispr Flow (work)",
        active: true
      },
      {
        account: "personal",
        server: "wisprflow-personal",
        integrationID: "int-wisprflow-personal",
        credentialID: "synthetic-wisprflow-personal",
        label: "Wispr Flow (personal)",
        active: true
      }
    ]
    const expectedDynamicAccount = {
      account: "fixturetemp",
      server: "wisprflow-fixturetemp",
      integrationID: "int-wisprflow-fixturetemp",
      active: false
    }
    const hostRegistrations = async (current: Host): Promise<string[]> =>
      (await current.client.mcp.list(location(current))).data.map((entry) => entry.name ?? "").sort()
    const pluginActive = async (current: Host): Promise<boolean> => {
      const plugins = (await current.client.plugin.list(location(current))).data
      return plugins.find((entry) => entry.id === "wisprflow")?.state?.status === "active"
    }
    const expectAccounts = async (
      current: Host,
      label: string,
      expectedAccounts: readonly Record<string, unknown>[],
      expectedServers: readonly string[],
      expectedState: string,
      expectedStorage: unknown
    ) => {
      assert.equal(await pluginActive(current), true, `${label} plugin registration is not active`)
      const listed = await freshCall(current, "accounts_list", {})
      assert.deepEqual(listed.output, { accounts: expectedAccounts, trust: "untrusted" }, `${label} complete accounts_list`)
      const status = await freshCall(current, "status", {})
      const statusOutput = status.output as {
        readonly state?: string
        readonly accounts?: readonly { readonly alias: string; readonly state: string; readonly server: string }[]
      }
      assert.equal(statusOutput.state, expectedState, `${label} status state`)
      assert.deepEqual(
        statusOutput.accounts?.map((entry) => [entry.alias, entry.state, entry.server]),
        expectedAccounts.map((entry) => [entry.account, entry.account === "fixturetemp" ? "needs_sign_in" : "ready", entry.server]),
        `${label} status account registrations`
      )
      assert.deepEqual(await hostRegistrations(current), expectedServers, `${label} host MCP server registrations`)
      assert.deepEqual(await current.readStorage(DYNAMIC_KEY), expectedStorage, `${label} persisted dynamic account storage`)
      assert.deepEqual(fixture.state, fixtureInitialState, `${label} changed fixture state`)
      assert.equal(fixture.calls.length, 0, `${label} called a provider tool`)
      assert.equal(fixture.searches.length, 0, `${label} searched the provider`)
      assert.equal(fixture.effects.length, 0, `${label} recorded a provider effect`)
    }
    const staticAccounts = expectedStaticAccounts
    const staticServers = ["wisprflow-personal", "wisprflow-work"]
    const dynamicAccounts = [...expectedStaticAccounts, expectedDynamicAccount]
    const dynamicServers = ["wisprflow-fixturetemp", "wisprflow-personal", "wisprflow-work"]
    const siblingIdentities = structuredClone(expectedStaticAccounts)

    await expectAccounts(host, "before add", staticAccounts, staticServers, "ready", undefined)

    const declinedAddSession = await allowSession(host, [{ action: "wisprflow.accounts_add", resource: "*", effect: "ask" }])
    const declineAdder = answerPermissions(
      host,
      declinedAddSession,
      [accountsPermission("accounts_add", "reject")],
      async () => {
        assert.equal(await (host as Host).readStorage(DYNAMIC_KEY), undefined, "declined add wrote storage before its reply")
        assert.deepEqual(await hostRegistrations(host as Host), staticServers, "declined add registered a server before its reply")
        assert.equal(fixture.calls.length, 0, "declined add dispatched before its reply")
      }
    )
    let declinedAdd: { readonly code: string; readonly message: string }
    try {
      declinedAdd = await rpcRefusal(() => rpc(host as Host, "accounts_add", declinedAddSession, { alias: "fixturetemp" }))
    } finally {
      await declineAdder.stop()
    }
    assert.equal(declinedAdd.code, "PERMISSION_DENIED")
    assert.equal(declineAdder.replied(), 1, "declined accounts_add answered exactly once")
    await expectAccounts(host, "after declined add", staticAccounts, staticServers, "ready", undefined)
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    await expectAccounts(host, "durable reopen after declined add", staticAccounts, staticServers, "ready", undefined)

    const approvedAddSession = await allowSession(host, [{ action: "wisprflow.accounts_add", resource: "*", effect: "ask" }])
    const approverAdder = answerPermissions(
      host,
      approvedAddSession,
      [accountsPermission("accounts_add", "once")],
      async () => {
        assert.equal(await (host as Host).readStorage(DYNAMIC_KEY), undefined, "approved add wrote storage before its reply")
        assert.deepEqual(await hostRegistrations(host as Host), staticServers, "approved add registered a server before its reply")
        const listed = await freshCall(host as Host, "accounts_list", {})
        assert.deepEqual(listed.output, { accounts: staticAccounts, trust: "untrusted" }, "approved add listed the alias before its reply")
        assert.equal(fixture.calls.length, 0, "approved add dispatched before its reply")
      }
    )
    let added: { readonly output?: unknown }
    try {
      added = await rpc(host as Host, "accounts_add", approvedAddSession, { alias: "fixturetemp" })
    } finally {
      await approverAdder.stop()
    }
    assert.equal(approverAdder.replied(), 1, "approved accounts_add answered exactly once")
    const addedOutput = added.output as Record<string, unknown>
    assert.deepEqual(Object.keys(addedOutput).sort(), ["addedAt", "alias", "name", "problems"], "approved accounts_add returned extra or missing fields")
    assert.deepEqual(
      { ...addedOutput, addedAt: "<timestamp>" },
      { alias: "fixturetemp", name: "wisprflow-fixturetemp", addedAt: "<timestamp>", problems: [] },
      "approved accounts_add returned the exact complete answer"
    )
    assert.equal(typeof addedOutput["addedAt"], "string")
    assert.ok(Number.isFinite(Date.parse(String(addedOutput["addedAt"]))), "accounts_add addedAt is not a timestamp")
    const addedStorage = [{ alias: "fixturetemp", addedAt: addedOutput["addedAt"] }]
    await expectAccounts(host, "after approved add", dynamicAccounts, dynamicServers, "needs_sign_in", addedStorage)
    assert.deepEqual(expectedStaticAccounts, siblingIdentities, "adding the dynamic alias changed sibling identities")
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    await expectAccounts(host, "durable reopen after approved add", dynamicAccounts, dynamicServers, "needs_sign_in", addedStorage)

    const declineRemoveSession = await allowSession(host, [{ action: "wisprflow.accounts_remove", resource: "*", effect: "ask" }])
    const rejecter = answerPermissions(
      host,
      declineRemoveSession,
      [accountsPermission("accounts_remove", "reject")],
      async () => {
        assert.deepEqual(await (host as Host).readStorage(DYNAMIC_KEY), addedStorage, "declined remove changed storage before its reply")
        assert.deepEqual(await hostRegistrations(host as Host), dynamicServers, "declined remove changed registrations before its reply")
        assert.equal(fixture.calls.length, 0, "declined remove dispatched before its reply")
      }
    )
    let declinedRemove: { readonly code: string; readonly message: string }
    try {
      declinedRemove = await rpcRefusal(() => rpc(host as Host, "accounts_remove", declineRemoveSession, { alias: "fixturetemp" }))
    } finally {
      await rejecter.stop()
    }
    assert.equal(declinedRemove.code, "PERMISSION_DENIED")
    assert.equal(rejecter.replied(), 1, "declined accounts_remove answered exactly once")
    await expectAccounts(host, "after declined removal", dynamicAccounts, dynamicServers, "needs_sign_in", addedStorage)
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    await expectAccounts(host, "durable reopen after declined removal", dynamicAccounts, dynamicServers, "needs_sign_in", addedStorage)

    const approveRemoveSession = await allowSession(host, [{ action: "wisprflow.accounts_remove", resource: "*", effect: "ask" }])
    const approver = answerPermissions(
      host,
      approveRemoveSession,
      [accountsPermission("accounts_remove", "once")],
      async () => {
        assert.deepEqual(await (host as Host).readStorage(DYNAMIC_KEY), addedStorage, "approved remove wrote storage before its reply")
        assert.deepEqual(await hostRegistrations(host as Host), dynamicServers, "approved remove changed registrations before its reply")
        const listed = await freshCall(host as Host, "accounts_list", {})
        assert.deepEqual(listed.output, { accounts: dynamicAccounts, trust: "untrusted" }, "approved remove lost the alias before its reply")
        assert.equal(fixture.calls.length, 0, "approved remove dispatched before its reply")
      }
    )
    let removed: { readonly output?: unknown }
    try {
      removed = await rpc(host as Host, "accounts_remove", approveRemoveSession, { alias: "fixturetemp" })
    } finally {
      await approver.stop()
    }
    assert.equal(approver.replied(), 1, "accounts_remove approval answered exactly once")
    assert.deepEqual(removed.output, { alias: "fixturetemp", name: "wisprflow-fixturetemp", removed: true, problems: [] })
    await expectAccounts(host, "after approved removal", staticAccounts, staticServers, "ready", [])
    assert.deepEqual(expectedStaticAccounts, siblingIdentities, "removing the dynamic alias changed sibling identities")
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    await expectAccounts(host, "durable reopen after approved removal", staticAccounts, staticServers, "ready", [])
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("meeting cursor pages stay nonempty and continue across restart while rejecting wrong aliases and owners", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-cursor")
  const fixture = createFixtureHost()
  const initialFixtureState = structuredClone(fixture.state)
  const initialPersonalState = structuredClone(fixture.state.accounts.personal)
  const options = { entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW, storageKey: "durable-cursor" } as const
  const SINCE = "2026-11-21"
  const expectedSearch = {
    alias: "work",
    input: { since: "2026-11-21T00:00:00.000Z", until: "2026-11-25T07:00:01.000Z", limit: 200 }
  }
  const expectedAttempt = {
    alias: "work",
    server: "wisprflow-work",
    tool: "search_meetings",
    input: { since: "2026-11-21T00:00:00.000Z", until: "2026-11-25T07:00:01.000Z", limit: 200 },
    ok: true
  }
  const BINDING_WORK = { plugin: "wisprflow", source: "wisprflow", account: "work" } as const
  const OWNER = { id: "wisprflow:credential:synthetic-wisprflow-work", label: "Wispr Flow (work)", verified: false }
  const event02 = {
    source: "wisprflow",
    account: "work",
    external_id: "fixture-meeting-02",
    kind: "meeting",
    occurred_at: "2026-11-21T10:00:00.000Z",
    thread: null,
    actors: [{ role: "attendee", id: "name:Lin%20Sample", name: "Lin Sample" }],
    title: "Fixture meeting two",
    text: "Fixture summary two.",
    url: "https://notes.wisprflow.ai/shared/fixture-meeting-02",
    labels: [],
    ids: { meetingId: "fixture-meeting-02" },
    hash: "sha256:b7f8d8f60873c908df28c1dc08075c0fe535b9e5819377b2d73dff07a1186ff7"
  }
  const event03 = {
    source: "wisprflow",
    account: "work",
    external_id: "fixture-meeting-03",
    kind: "meeting",
    occurred_at: "2026-11-22T10:00:00.000Z",
    thread: null,
    actors: [],
    title: "Fixture meeting three",
    text: "Fixture summary three.",
    url: "https://notes.wisprflow.ai/shared/fixture-meeting-03",
    labels: [],
    ids: { meetingId: "fixture-meeting-03" },
    hash: "sha256:d7866d636289f787a5ca0dd7273873ad0ced91254e20742459d74417036e920c"
  }
  const event04 = {
    source: "wisprflow",
    account: "work",
    external_id: "fixture-meeting-04",
    kind: "meeting",
    occurred_at: "2026-11-23T10:00:00.000Z",
    thread: null,
    actors: [],
    title: "Fixture meeting four",
    text: "Fixture summary four.",
    url: "https://notes.wisprflow.ai/shared/fixture-meeting-04",
    labels: [],
    ids: { meetingId: "fixture-meeting-04" },
    hash: "sha256:5cf0caf4989b44be8ccdbe19379ab70b90bf009c2e148ec8b0d0b11f8b0d9241"
  }
  const firstCursorExpected =
    "eyJ2IjoyLCJzIjoid2lzcHJmbG93IiwiYiI6ImVjOWE1ZTk2ZDQyZTljZWQiLCJvIjoiM2FlOTE4ODFkM2JiM2UwMCIsInQiOjE3OTUyNTUyMDAwMDAsImkiOiJmaXh0dXJlLW1lZXRpbmctMDIiLCJmIjoxNzk1MjE5MjAwMDAwLCJyIjoia1B5eDcwTTMifQ"
  const secondCursorExpected =
    "eyJ2IjoyLCJzIjoid2lzcHJmbG93IiwiYiI6ImVjOWE1ZTk2ZDQyZTljZWQiLCJvIjoiM2FlOTE4ODFkM2JiM2UwMCIsInQiOjE3OTUzNDE2MDAwMDAsImkiOiJmaXh0dXJlLW1lZXRpbmctMDMiLCJmIjoxNzk1MjE5MjAwMDAwLCJyIjoia1B5eDcwTTNQUkhpUGZTcSJ9"
  const terminalCursorExpected =
    "eyJ2IjoyLCJzIjoid2lzcHJmbG93IiwiYiI6ImVjOWE1ZTk2ZDQyZTljZWQiLCJvIjoiM2FlOTE4ODFkM2JiM2UwMCIsInQiOjE3OTU0MjgwMDAwMDAsImkiOiJmaXh0dXJlLW1lZXRpbmctMDQiLCJmIjoxNzk1MjE5MjAwMDAwLCJyIjoia1B5eDcwTTNQUkhpUGZTcVNCejhRdnBRIn0"
  const terminalResponseCursor =
    "eyJ2IjoyLCJzIjoid2lzcHJmbG93IiwiYiI6ImVjOWE1ZTk2ZDQyZTljZWQiLCJvIjoiM2FlOTE4ODFkM2JiM2UwMCIsInQiOjE3OTU1OTAwMDAwMDAsImkiOiIiLCJmIjoxNzk1MjE5MjAwMDAwLCJyIjoia1B5eDcwTTNQUkhpUGZTcVNCejhRdnBRIn0"
  const expectCursorEvidence = (count: number, label: string) => {
    assert.deepEqual(fixture.searches, Array.from({ length: count }, () => structuredClone(expectedSearch)), `${label} provider searches`)
    assert.deepEqual(fixture.calls, Array.from({ length: count }, () => structuredClone(expectedAttempt)), `${label} full ordered attempts`)
    assert.deepEqual(fixture.effects, [], `${label} recorded a provider effect`)
    assert.deepEqual(fixture.state, initialFixtureState, `${label} changed the complete fixture state`)
    assert.deepEqual(fixture.state.accounts.personal, initialPersonalState, `${label} changed the personal sibling state`)
  }
  const snapshot = (target: FixtureHost) => ({
    calls: structuredClone(target.calls),
    searches: structuredClone(target.searches),
    effects: structuredClone(target.effects),
    state: structuredClone(target.state)
  })
  const expectUnchanged = (target: FixtureHost, before: ReturnType<typeof snapshot>, label: string) => {
    assert.deepEqual(target.calls, before.calls, `${label} changed the complete provider attempt trace`)
    assert.deepEqual(target.searches, before.searches, `${label} changed the complete provider searches`)
    assert.deepEqual(target.effects, before.effects, `${label} changed the provider effects`)
    assert.deepEqual(target.state, before.state, `${label} changed the complete fixture state`)
  }
  let host: Host | undefined
  try {
    host = await startWisprFlowHost(options)
    const allow = await allowSession(host)
    const first = await rpc(host, "events_list", allow, { source: "wisprflow", account: "work", since: SINCE, limit: 1 })
    const expectedFirst = {
      source: "wisprflow",
      account: "work",
      owner: OWNER,
      events: [event02],
      cursor: firstCursorExpected,
      more: true,
      trust: "untrusted",
      plugin: packageName,
      asOf: "2026-11-25T09:00:00.000Z"
    }
    assert.deepEqual(first.output, expectedFirst, "the first page has the exact full event envelope and bound cursor")
    expectCursorEvidence(1, "the first read")
    const firstPage = first.output as { readonly cursor: string; readonly events: readonly Record<string, unknown>[] }
    const firstCursor = firstPage.cursor
    const firstEvent = firstPage.events[0]
    assert.ok(firstEvent !== undefined)
    const answerModule = (await import(pathToFileURL(answerEntry).href)) as {
      readonly formatMeetingAnswer: (input: { readonly event: unknown; readonly viewerTimeZone: string }) =>
        | { readonly ok: true; readonly answer: { readonly text: string; readonly occurredAtUtc: string; readonly localDate: string; readonly localTime: string } }
        | { readonly ok: false }
    }
    const formatted = answerModule.formatMeetingAnswer({ event: firstEvent, viewerTimeZone: "America/New_York" })
    assert.deepEqual(
      formatted,
      {
        ok: true,
        answer: {
          text: [
            'Meeting: "Fixture meeting two" ("fixture-meeting-02")',
            'Account: "work"',
            'Viewer time zone: "America/New_York"',
            "Local date: 2026-11-21",
            "Local time: 05:00",
            "UTC offset: UTC-05:00",
            'Share link: "https://notes.wisprflow.ai/shared/fixture-meeting-02"',
            'Summary (not a transcript): "Fixture summary two."',
            "Transcript: unavailable (missing_view_transcript: view_transcript text was not provided; the summary and the transcript flag are not a transcript)"
          ].join("\n"),
          account: "work",
          meetingId: "fixture-meeting-02",
          title: "Fixture meeting two",
          occurredAtUtc: "2026-11-21T10:00:00.000Z",
          viewerTimeZone: "America/New_York",
          localDate: "2026-11-21",
          localTime: "05:00",
          utcOffset: "UTC-05:00",
          shareLink: "https://notes.wisprflow.ai/shared/fixture-meeting-02",
          summary: { kind: "summary", text: "Fixture summary two." },
          transcript: { status: "unavailable", reason: "missing_view_transcript" }
        }
      },
      "the formatted meeting answer has the exact rendered local time and complete envelope"
    )
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    const resumedAllow = await allowSession(host)
    const beforeWrongAlias = snapshot(fixture)
    expectCursorEvidence(1, "the first read before the wrong-alias refusal")
    const wrongAlias = await rpcRefusal(() => rpc(host as Host, "events_list", resumedAllow, { source: "wisprflow", account: "personal", cursor: firstCursor }))
    assert.equal(wrongAlias.code, "CURSOR_INVALID", "another alias cannot use the work cursor")
    expectUnchanged(fixture, beforeWrongAlias, "the first wrong-alias refusal")
    expectCursorEvidence(1, "the first wrong-alias refusal")
    const resumed = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", cursor: firstCursor, limit: 1 })
    assert.deepEqual(
      resumed.output,
      {
        source: "wisprflow",
        account: "work",
        owner: OWNER,
        events: [event03],
        cursor: secondCursorExpected,
        more: true,
        trust: "untrusted",
        plugin: packageName,
        asOf: "2026-11-25T09:00:00.000Z"
      },
      "the resumed second page has the exact full event envelope and bound cursor"
    )
    expectCursorEvidence(2, "the resumed second read")
    const secondPage = resumed.output as { readonly cursor: string }
    const secondCursor = secondPage.cursor
    const rest = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", cursor: secondCursor, limit: 50 })
    assert.deepEqual(
      rest.output,
      {
        source: "wisprflow",
        account: "work",
        owner: OWNER,
        events: [event04],
        cursor: terminalCursorExpected,
        more: false,
        trust: "untrusted",
        plugin: packageName,
        asOf: "2026-11-25T09:00:00.000Z"
      },
      "the terminal page has the exact full event envelope and terminal cursor"
    )
    expectCursorEvidence(3, "the terminal page read")
    const restPage = rest.output as { readonly cursor: string }
    const terminalCursor = restPage.cursor
    const full = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", since: SINCE, limit: 50 })
    const fullOutput = full.output as Record<string, unknown>
    assert.deepEqual(
      fullOutput,
      {
        source: "wisprflow",
        account: "work",
        owner: OWNER,
        events: [event02, event03, event04],
        cursor: terminalCursorExpected,
        more: false,
        trust: "untrusted",
        plugin: packageName,
        asOf: "2026-11-25T09:00:00.000Z"
      },
      "the full filtered read has the exact complete event envelopes and cursor"
    )
    expectCursorEvidence(4, "the full filtered read")
    await host.close()
    host = undefined

    const swapped = createFixtureHost({ state: fixture.state, credentials: { work: "synthetic-wisprflow-work-swapped" } })
    host = await startWisprFlowHost({ ...options, fake: swapped })
    const swappedAllow = await allowSession(host)
    const beforeWrongOwner = snapshot(swapped)
    assert.deepEqual(swapped.searches, [])
    assert.deepEqual(swapped.calls, [])
    const wrongOwner = await rpcRefusal(() => rpc(host as Host, "events_list", swappedAllow, { source: "wisprflow", account: "work", cursor: terminalCursor }))
    assert.equal(wrongOwner.code, "ACCOUNT_MISMATCH", "a different owner cannot use the terminal cursor")
    expectUnchanged(swapped, beforeWrongOwner, "the wrong-owner refusal")
    assert.deepEqual(swapped.searches, [], "the wrong owner refusal made zero provider searches")
    assert.deepEqual(swapped.calls, [], "the wrong owner refusal made zero provider attempts")
    assert.deepEqual(swapped.effects, [], "the wrong owner refusal recorded no effect")
    assert.deepEqual(swapped.state, initialFixtureState, "the wrong owner refusal changed no fixture state")
    assert.deepEqual(fixture.searches, Array.from({ length: 4 }, () => structuredClone(expectedSearch)), "the wrong-owner refusal left the original host searches unchanged")
    await host.close()
    host = undefined

    host = await startWisprFlowHost(options)
    const terminalAllow = await allowSession(host)
    const beforeTerminalWrongAlias = snapshot(fixture)
    const wrongAliasTerminal = await rpcRefusal(() => rpc(host as Host, "events_list", terminalAllow, { source: "wisprflow", account: "personal", cursor: terminalCursor }))
    assert.equal(wrongAliasTerminal.code, "CURSOR_INVALID", "another alias cannot use the terminal cursor after restart")
    expectUnchanged(fixture, beforeTerminalWrongAlias, "the terminal wrong-alias refusal")
    expectCursorEvidence(4, "the terminal wrong-alias refusal")
    const terminal = await rpc(host, "events_list", terminalAllow, { source: "wisprflow", account: "work", cursor: terminalCursor })
    const expectedTerminal = {
      source: "wisprflow",
      account: "work",
      owner: OWNER,
      events: [],
      cursor: terminalResponseCursor,
      more: false,
      trust: "untrusted",
      plugin: packageName,
      asOf: "2026-11-25T09:00:00.000Z"
    }
    assert.deepEqual(terminal.output, expectedTerminal, "the terminal response is the exact empty page in the bound work cursor identity")
    expectCursorEvidence(5, "the terminal resumed read")
    assert.deepEqual(
      decodeBoundCursor(BINDING_WORK, terminalCursor),
      { ok: true, state: { o: "3ae91881d3bb3e00", t: 1795428000000, i: "fixture-meeting-04", f: 1795219200000, r: "kPyx70M3PRHiPfSqSBz8QvpQ" } },
      "the terminal input cursor carries the exact work binding, position and look-back identity"
    )
    assert.deepEqual(
      decodeBoundCursor(BINDING_WORK, terminalResponseCursor),
      { ok: true, state: { o: "3ae91881d3bb3e00", t: 1795590000000, i: "", f: 1795219200000, r: "kPyx70M3PRHiPfSqSBz8QvpQ" } },
      "the terminal response cursor carries the same owner and filter identity at the terminal position"
    )
    assert.deepEqual(decodeBoundCursor({ ...BINDING_WORK, account: "personal" }, terminalResponseCursor), { ok: false, reason: "foreign" })
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
