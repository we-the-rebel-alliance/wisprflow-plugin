// Rewrites fixtures/conformance.json from the synthetic Wispr Flow in test/support/fake.ts.
//
//   npm run fixtures
//
// This script is specific to the plugin's deterministic test host: every answer is rebuilt from invented people,
// meetings, calendar events and sign-ins, so the recording is reproducible. A provider with real accounts records with
// `npx plugin-kit record --account <alias>` instead.
//
// The answers are redacted exactly as the kit redacts a real recording, so the committed fixture carries no name, no
// address and no home directory, and each page's event hash is recomputed over the redacted text. The eight actions
// record one preview and one commit each, the bus records the one event the commits emit, the grants record a host key
// and the five cases #40 names, and `rpc.inputs` records an input for every plan, so T1 can prove each one.
import { generateKeyPairSync } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { eventHash } from "@we-the-rebel-alliance/plugin-contract/events"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { redactText, redactValue } from "@we-the-rebel-alliance/plugin-contract/kit"
import { manifest, packageName } from "../src/manifest.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { callFor, fakeHost, run, runtimeFor } from "../test/support/handlers.ts"
import { SINCE } from "../test/support/fake.ts"

const host = fakeHost()
const runtime = runtimeFor(host)
const source = manifest.sources.find((item) => item.id === "wisprflow.meetings")
const snapshot = manifest.sources.find((item) => item.id === "wisprflow.meetings.list")
const calendar = manifest.sources.find((item) => item.id === "wisprflow.calendar")
const folders = manifest.sources.find((item) => item.id === "wisprflow.folders")
const scratchpad = manifest.sources.find((item) => item.id === "wisprflow.scratchpad")
const series = manifest.sources.find((item) => item.id === "wisprflow.series")
if (source === undefined || snapshot === undefined || calendar === undefined || folders === undefined || scratchpad === undefined || series === undefined) {
  throw new Error("the manifest declares no meetings, calendar, folders, scratchpad and series sources")
}

/** A name-based actor id is a person, so it becomes the kit's placeholder. */
function redactNameIDs(value) {
  if (Array.isArray(value)) {
    for (const item of value) redactNameIDs(item)
    return
  }
  if (value === null || typeof value !== "object") return
  const object = value
  if (Array.isArray(object["actors"])) {
    for (const actor of object["actors"]) {
      if (actor === null || typeof actor !== "object") continue
      if (typeof actor["id"] === "string" && actor["id"].startsWith("name:") && !actor["id"].includes("<redacted")) actor["id"] = "name:<redacted:personal>"
    }
  }
  for (const item of Object.values(object)) redactNameIDs(item)
}

/** One page, redacted, with each event's hash recomputed over the redacted text. */
function recordedPage(answer) {
  const redacted = redactValue(answer)
  redactNameIDs(redacted)
  for (const event of redacted?.events ?? []) event["hash"] = eventHash(event)
  return redacted
}

const work = "work"
const personal = "personal"
const workPage = await run(runtime, "events_list", { source: "wisprflow", since: SINCE }, work)
const personalPage = await run(runtime, "events_list", { source: "wisprflow", since: SINCE }, personal)
const emptyPage = await run(runtime, "events_list", { source: "wisprflow", since: "2999-01-01" }, work)
const snapshotAnswer = await run(runtime, "events_list", { source: "wisprflow", list: "meetings" }, work)
const calendarAnswer = await run(runtime, "calendar_agenda", { source: "wisprflow" }, work)
const personalCalendar = await run(runtime, "calendar_agenda", { source: "wisprflow" }, personal)
const foldersAnswer = await run(runtime, "folders_list", { source: "wisprflow" }, work)
const personalFolders = await run(runtime, "folders_list", { source: "wisprflow" }, personal)
const scratchpadAnswer = await run(runtime, "scratchpad_list", { source: "wisprflow" }, work)
const personalScratchpad = await run(runtime, "scratchpad_list", { source: "wisprflow" }, personal)
const seriesAnswer = await run(runtime, "series_list", { source: "wisprflow" }, work)
const personalSeries = await run(runtime, "series_list", { source: "wisprflow" }, personal)
const probe = await run(runtime, "probe", { source: "wisprflow" }, work)
const status = await run(runtime, "status", {})

async function refusal(input, account, method = "events_list") {
  try {
    await run(runtime, method, input, account)
  } catch (error) {
    if (error instanceof Error) return redactText(error.message)
    throw error
  }
  throw new Error("expected a refusal")
}

const cursorOf = (page) => (page && typeof page === "object" && typeof page.cursor === "string" ? page.cursor : undefined)
const workCursor = cursorOf(workPage)
if (workCursor === undefined) throw new Error("the work page answered no cursor")
const crossed = await refusal({ source: "wisprflow", cursor: workCursor }, personal)
const previousCred = host.state.credentials[work]
if (previousCred === undefined) throw new Error("the work account has no synthetic credential")
const previousOwner = workPage?.owner?.id
host.state.credentials[work] = { ...previousCred, id: "cred-work-swapped", label: "Wispr Flow (swapped)" }
let swappedRefusal
let nextOwner
try {
  const swappedProbe = await run(runtime, "probe", { source: "wisprflow" }, work)
  nextOwner = swappedProbe?.owner?.id
  swappedRefusal = await refusal({ source: "wisprflow", cursor: workCursor }, work)
} finally {
  host.state.credentials[work] = previousCred
}
if (typeof previousOwner !== "string" || typeof nextOwner !== "string" || previousOwner === nextOwner) {
  throw new Error("swapping the synthetic credential did not change the account owner")
}
if (!swappedRefusal.startsWith("ACCOUNT_MISMATCH:")) {
  throw new Error(`expected ACCOUNT_MISMATCH after owner swap, got ${swappedRefusal}`)
}
const workIDs = new Set((workPage?.events ?? []).map((event) => event.external_id))
const personalIDs = new Set((personalPage?.events ?? []).map((event) => event.external_id))
const isolated =
  workPage?.account === work &&
  personalPage?.account === personal &&
  workPage?.owner?.id !== personalPage?.owner?.id &&
  [...personalIDs].every((id) => !workIDs.has(id))
if (!isolated) throw new Error("work and personal pages were not isolated")
const unknownSource = await refusal({ source: "other" }, work)
const unknownScope = await refusal({ source: "wisprflow", scope: { folders: ["x"] } }, work)
const snapshotExtra = await refusal({ source: "wisprflow", list: "meetings", extra: "x" }, work)
const unknownCalendarSource = await refusal({ source: "calendar" }, work, "calendar_agenda")
const unknownFoldersSource = await refusal({ source: "folders" }, work, "folders_list")
const unknownScratchpadSource = await refusal({ source: "scratchpad" }, work, "scratchpad_list")
const unknownSeriesSource = await refusal({ source: "series" }, work, "series_list")

/** One input each preview accepts, by the action's id, built from the handler's own schema by hand. */
const ACTION_INPUT = {
  "wisprflow.notes-append": { meeting_id: "w-01", text: "## Prep\n\nRead the summary." },
  "wisprflow.notes-edit": { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" },
  "wisprflow.folder-create": { name: "Pilot" },
  "wisprflow.folder-rename": { folder_id: "folder-shared", name: "Customer Onboarding, renamed" },
  "wisprflow.folder-add-meeting": { meeting_id: "w-01", folder_id: "folder-shared" },
  "wisprflow.folder-remove-meeting": { meeting_id: "w-01", folder_id: "folder-shared" },
  "wisprflow.folder-add-series": { folder_id: "folder-shared", meeting_id: "w-01", scope: "from_this" },
  "wisprflow.folder-remove-series": { rule_id: "rule-01", past_meetings: "keep" },
}

/** A call context with a bus that records every nudge. */
function recordingCall(account, events) {
  const base = callFor(account)
  return { ...base, bus: { emit: async (event, data) => void events.push({ event, data }) } }
}

/** One action's preview and commit, with the plan a commit reads and the input it holds. */
async function recordedAction(action) {
  const plan = handlersFor(runtime)[action.preview]
  const commit = handlersFor(runtime)[action.commit]
  if (plan === undefined || commit === undefined) throw new Error(`${action.id} names a method with no handler`)
  const input = ACTION_INPUT[action.id]
  if (input === undefined) throw new Error(`${action.id} has no recorded input`)
  const previewEvents = []
  const preview = await plan.run(input, recordingCall(work, previewEvents))
  const commitEvents = []
  const committed = await commit.run({ planId: "plan_recorded" }, { ...recordingCall(work, commitEvents), plan: preview })
  return {
    id: action.id,
    preview: { answer: { output: redactValue(preview.output), changes: redactValue(preview.changes), trust: preview.trust } },
    commit: { answer: { output: redactValue(committed.output), trust: committed.trust } },
    emitted: [...previewEvents, ...commitEvents],
  }
}

const records = []
for (const action of manifest.actions) records.push(await recordedAction(action))
const emitted = [...new Set(records.flatMap((record) => record.emitted.map((event) => event.event)))].sort()
const actions = records.map(({ id, preview, commit }) => ({ id, preview, commit }))

/** A committed fixture's grants stay as they are when the file is written again, so their key survives. */
function heldGrants() {
  try {
    const held = JSON.parse(readFileSync("fixtures/conformance.json", "utf8")).grants
    return held === undefined ? undefined : held
  } catch {
    return undefined
  }
}

/**
 * A host key and the five grant cases #40 names, signed for `wisprflow.notes-append`: the fixture's own key, never a
 * credential, and one recorded tool input bound into each token. Only a first recording makes it.
 */
function recordedGrants() {
  const { privateKey: key, publicKey } = generateKeyPairSync("ed25519")
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString()
  const audience = packageName
  const consumer = "consumer:fixture"
  const manifestHash = `sha256:${"a".repeat(64)}`
  const now = 1_800_000_000
  const action = "wisprflow.notes-append"
  const input = ACTION_INPUT[action]
  const base = { key, kid: "host_2026_12", audience, consumer, capability: "commit_notes_append", account: "work", act: action, manifest: manifestHash, cfm: true }
  const token = signGrant({ ...base, input, iat: now - 5, exp: now + 55, jti: "wisprflow_notes_append_valid_1" })
  const request = { act: action, actions: { [action]: "required" }, audience, consumer, capability: "commit_notes_append", account: "work", scope: {}, manifest: manifestHash, now }
  return {
    publicKey: publicPem,
    cases: [
      { name: "valid", token, input, request, store: { used: [] }, expect: { ok: true } },
      { name: "wrong audience", token: signGrant({ ...base, audience: "@we-the-rebel-alliance/other-plugin", input, iat: now - 5, exp: now + 55, jti: "wisprflow_notes_append_wrong_aud_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" } },
      { name: "replayed", token, input, request, store: { used: ["wisprflow_notes_append_valid_1"] }, expect: { ok: false, code: "GRANT_REPLAYED" } },
      { name: "expired", token: signGrant({ ...base, input, iat: 1_799_999_000, exp: 1_799_999_060, jti: "wisprflow_notes_append_expired_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_EXPIRED" } },
      { name: "digest mismatch", token: signGrant({ ...base, input: { ...input, text: "## Another" }, iat: now - 5, exp: now + 55, jti: "wisprflow_notes_append_digest_1" }), input, request, store: { used: [] }, expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" } },
    ],
  }
}

/**
 * One input for every plan method and every read T1 calls, keyed by the method's own name so the host gate can plan and
 * commit each write. A commit's input is the `planId` its plan answers, so no commit is named here.
 */
const rpcInputs = {
  ...Object.fromEntries(manifest.actions.map((action) => [action.preview, ACTION_INPUT[action.id]])),
  accounts_list: {},
  calendar_agenda: { source: "wisprflow" },
  events_list: { source: "wisprflow", since: SINCE },
  folders_list: { source: "wisprflow" },
  scratchpad_list: { source: "wisprflow" },
  series_list: { source: "wisprflow" },
  probe: { source: "wisprflow" },
  status: {},
}

const fixture = {
  plugin: packageName,
  accounts: {
    real: false,
    aliases: [work, personal],
    required: { method: "events_list", code: "ACCOUNT_REQUIRED" },
    unknown: { method: "events_list", account: "nobodyhere", code: "ACCOUNT_UNKNOWN" },
    cursors: [{ method: "events_list", account: work, other: personal, code: "CURSOR_INVALID" }],
    ownerSwap: {
      method: "events_list",
      account: work,
      previousOwner: redactText(previousOwner),
      nextOwner: redactText(nextOwner),
      code: "ACCOUNT_MISMATCH",
    },
    isolation: {
      method: "events_list",
      first: work,
      second: personal,
      isolated,
    },
  },
  sources: {
    [source.id]: {
      cases: [
        { name: "the work account meetings", input: { source: "wisprflow", account: work, since: SINCE }, expect: "page", answer: recordedPage(workPage) },
        { name: "the personal account meeting", input: { source: "wisprflow", account: personal, since: SINCE }, expect: "page", answer: recordedPage(personalPage) },
        { name: "an empty window", input: { source: "wisprflow", account: work, since: "2999-01-01" }, expect: "empty", answer: recordedPage(emptyPage) },
        { name: "a cursor from another account is refused", input: { source: "wisprflow", account: personal, cursor: workCursor }, expect: "CURSOR_INVALID", refuses: crossed },
        { name: "an unknown source is refused", input: { source: "other", account: work }, expect: "SOURCE_UNKNOWN", refuses: unknownSource },
        { name: "an undeclared scope is refused", input: { source: "wisprflow", account: work, scope: { folders: ["x"] } }, expect: "INPUT_INVALID", refuses: unknownScope },
        { name: "an extra snapshot key is refused", input: { source: "wisprflow", account: work, list: "meetings", extra: "x" }, expect: "INPUT_INVALID", refuses: snapshotExtra },
      ],
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
    },
    [snapshot.id]: {
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
      snapshot: { input: { source: "wisprflow", list: "meetings", account: work }, answer: redactValue(snapshotAnswer) },
    },
    [calendar.id]: {
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
      cases: [
        { name: "the work account's next day", input: { source: "wisprflow", account: work }, answer: redactValue(calendarAnswer) },
        { name: "the personal account's next day", input: { source: "wisprflow", account: personal }, answer: redactValue(personalCalendar) },
        { name: "an unknown source is refused", input: { source: "calendar", account: work }, expect: "SOURCE_UNKNOWN", refuses: unknownCalendarSource },
      ],
      snapshot: { input: { source: "wisprflow", account: work }, answer: redactValue(calendarAnswer) },
    },
    [folders.id]: {
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
      cases: [
        { name: "the work account's folders", input: { source: "wisprflow", account: work }, answer: redactValue(foldersAnswer) },
        { name: "the personal account's folders", input: { source: "wisprflow", account: personal }, answer: redactValue(personalFolders) },
        { name: "an unknown source is refused", input: { source: "folders", account: work }, expect: "SOURCE_UNKNOWN", refuses: unknownFoldersSource },
      ],
      snapshot: { input: { source: "wisprflow", account: work }, answer: redactValue(foldersAnswer) },
    },
    [scratchpad.id]: {
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
      cases: [
        { name: "the work account's Scratchpad notes", input: { source: "wisprflow", account: work }, answer: redactValue(scratchpadAnswer) },
        { name: "the personal account's Scratchpad notes", input: { source: "wisprflow", account: personal }, answer: redactValue(personalScratchpad) },
        { name: "an unknown source is refused", input: { source: "scratchpad", account: work }, expect: "SOURCE_UNKNOWN", refuses: unknownScratchpadSource },
      ],
      snapshot: { input: { source: "wisprflow", account: work }, answer: redactValue(scratchpadAnswer) },
    },
    [series.id]: {
      probe: { input: { source: "wisprflow", account: work }, answer: redactValue(probe) },
      cases: [
        { name: "the work account's series rules", input: { source: "wisprflow", account: work }, answer: redactValue(seriesAnswer) },
        { name: "the personal account's series rules", input: { source: "wisprflow", account: personal }, answer: redactValue(personalSeries) },
        { name: "an unknown source is refused", input: { source: "series", account: work }, expect: "SOURCE_UNKNOWN", refuses: unknownSeriesSource },
      ],
      snapshot: { input: { source: "wisprflow", account: work }, answer: redactValue(seriesAnswer) },
    },
  },
  events: { emitted, status: redactValue(status, ["events", "status"]) },
  actions,
  grants: heldGrants() ?? recordedGrants(),
  rpc: { inputs: rpcInputs },
  namespace: manifest.plugin.summary,
}

mkdirSync("fixtures", { recursive: true })
writeFileSync("fixtures/conformance.json", `${JSON.stringify(fixture, null, 2)}\n`)
console.log(`recorded fixtures/conformance.json for ${packageName}: ${actions.length} actions, emitted ${emitted.join(", ")}`)
