// The recording and the handlers agree: every recorded page, snapshot, probe, refusal, action, grant, RPC input and
// status is what the plugin answers today, so the fixture cannot drift from the code the conformance kit runs.
import "./support/data-home.ts"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { eventHash, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { redactText, redactValue } from "@we-the-rebel-alliance/plugin-contract/kit"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest, packageName } from "../src/manifest.ts"
import { handlersFor } from "../src/handlers/index.ts"
import { callFor, fakeHost, run, runtimeFor } from "./support/handlers.ts"

interface RecordedCase {
  readonly name: string
  readonly input: Readonly<Record<string, unknown>>
  readonly expect?: unknown
  readonly answer?: unknown
  readonly refuses?: string
}

interface Recorded {
  readonly plugin: string
  readonly namespace: string
  readonly accounts: {
    readonly real: boolean
    readonly aliases: readonly string[]
    readonly required: { readonly method: string; readonly code: string }
    readonly unknown: { readonly method: string; readonly account: string; readonly code: string }
    readonly cursors: readonly { readonly method: string; readonly account: string; readonly other: string; readonly code: string }[]
    readonly ownerSwap?: {
      readonly method: string
      readonly account: string
      readonly previousOwner: string
      readonly nextOwner: string
      readonly code: string
    }
    readonly isolation?: {
      readonly method: string
      readonly first: string
      readonly second: string
      readonly isolated: boolean
    }
  }
  readonly sources: Record<
    string,
    {
      readonly cases?: readonly RecordedCase[]
      readonly probe?: { readonly input: Readonly<Record<string, unknown>>; readonly answer: unknown }
      readonly snapshot?: { readonly input: Readonly<Record<string, unknown>>; readonly answer: unknown }
    }
  >
  readonly events: { readonly emitted: readonly string[]; readonly status: unknown }
  readonly actions: readonly { readonly id: string; readonly preview: { readonly answer: Readonly<Record<string, unknown>> }; readonly commit: { readonly answer: Readonly<Record<string, unknown>> } }[]
  readonly grants: { readonly publicKey: string; readonly cases: readonly { readonly name: string; readonly expect: { readonly ok: boolean; readonly code?: string } }[] }
  readonly rpc: { readonly inputs: Readonly<Record<string, Readonly<Record<string, unknown>>>> }
}

const fixture = JSON.parse(readFileSync(new URL("../fixtures/conformance.json", import.meta.url), "utf8")) as Recorded
const runtime = runtimeFor()
const eventsSource = findSource(manifest, "wisprflow.meetings")
const listSource = findSource(manifest, "wisprflow.meetings.list")
if (eventsSource === undefined || listSource === undefined) throw new Error("the manifest declares no meetings sources")
const calendarSource = findSource(manifest, "wisprflow.calendar")
const foldersSource = findSource(manifest, "wisprflow.folders")
const scratchpadSource = findSource(manifest, "wisprflow.scratchpad")
const seriesSource = findSource(manifest, "wisprflow.series")
const recordedEvents = fixture.sources["wisprflow.meetings"]
const recordedList = fixture.sources["wisprflow.meetings.list"]
const recordedCalendar = fixture.sources["wisprflow.calendar"]
const recordedFolders = fixture.sources["wisprflow.folders"]
const recordedScratchpad = fixture.sources["wisprflow.scratchpad"]
const recordedSeries = fixture.sources["wisprflow.series"]
if (calendarSource === undefined || foldersSource === undefined || scratchpadSource === undefined || seriesSource === undefined) {
  throw new Error("the manifest declares no calendar, folders, scratchpad or series source")
}
if (
  recordedEvents === undefined ||
  recordedList === undefined ||
  recordedCalendar === undefined ||
  recordedFolders === undefined ||
  recordedScratchpad === undefined ||
  recordedSeries === undefined
) {
  throw new Error("the fixture records no six sources")
}

/** The fixture is redacted; name-based actor ids are placeholders and event hashes were recomputed. */
function redactNameIDs(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) redactNameIDs(item)
    return
  }
  if (value === null || typeof value !== "object") return
  const object = value as Record<string, unknown>
  if (Array.isArray(object["actors"])) {
    for (const actor of object["actors"]) {
      if (actor === null || typeof actor !== "object") continue
      const entry = actor as Record<string, unknown>
      if (typeof entry["id"] === "string" && entry["id"].startsWith("name:") && !entry["id"].includes("<redacted")) entry["id"] = "name:<redacted:personal>"
    }
  }
  for (const item of Object.values(object)) redactNameIDs(item)
}

/** The fixture is redacted; its event hashes were recomputed after redaction. Do the same to the live page. */
function redactedPage(answer: unknown): unknown {
  const redacted = redactValue(answer) as { events?: Record<string, unknown>[] } | undefined
  redactNameIDs(redacted)
  for (const event of redacted?.events ?? []) event["hash"] = eventHash(event as never)
  return redacted
}

/** The input a handler sees: `register` removes the account selector. */
function withoutAccount(input: Readonly<Record<string, unknown>>): { readonly account: string; readonly input: Record<string, unknown> } {
  const { account, ...rest } = input
  return { account: typeof account === "string" ? account : "work", input: rest }
}

test("the fixture was recorded for this package, its namespace and the two-account run", () => {
  assert.equal(fixture.plugin, packageName)
  assert.equal(fixture.namespace, manifest.plugin.summary)
  assert.equal(fixture.accounts.real, false)
  assert.deepEqual(fixture.accounts.aliases, ["work", "personal"])
  assert.deepEqual(fixture.accounts.required, { method: "events_list", code: "ACCOUNT_REQUIRED" })
  assert.deepEqual(fixture.accounts.unknown, { method: "events_list", account: "nobodyhere", code: "ACCOUNT_UNKNOWN" })
  assert.deepEqual(fixture.accounts.cursors, [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }])
  assert.deepEqual(fixture.accounts.ownerSwap, {
    method: "events_list",
    account: "work",
    previousOwner: "wisprflow:credential:cred-work",
    nextOwner: "wisprflow:credential:cred-work-swapped",
    code: "ACCOUNT_MISMATCH",
  })
  assert.deepEqual(fixture.accounts.isolation, {
    method: "events_list",
    first: "work",
    second: "personal",
    isolated: true,
  })
})

test("every recorded page and refusal is what the handlers answer today", async () => {
  for (const item of recordedEvents.cases ?? []) {
    const { account, input } = withoutAccount(item.input)
    if (item.refuses !== undefined) {
      await assert.rejects(
        () => run(runtime, "events_list", input, account),
        (error: unknown) => error instanceof SourceError && redactText(error.message) === item.refuses,
        item.name,
      )
      continue
    }
    const answer = await run(runtime, "events_list", input, account)
    assert.deepEqual(redactedPage(answer), item.answer, item.name)
    assert.ok(eventsSource !== undefined)
    const accepted = acceptAnswer(eventsSource, account, answer)
    if (!accepted.ok) throw new Error(`${item.name}: ${accepted.failure.message}`)
  }
})

test("the recorded probe is what the probe handler answers today", async () => {
  const probe = recordedEvents.probe
  if (probe === undefined) throw new Error("the fixture records no probe")
  const { account, input } = withoutAccount(probe.input)
  assert.deepEqual(redactValue(await run(runtime, "probe", input, account)), probe.answer)
})

test("the recorded snapshot is what the list handler answers today", async () => {
  const snapshot = recordedList.snapshot
  if (snapshot === undefined) throw new Error("the fixture records no snapshot")
  const { account, input } = withoutAccount(snapshot.input)
  const answer = await run(runtime, "events_list", input, account)
  assert.deepEqual(redactValue(answer), snapshot.answer)
  assert.ok(listSource !== undefined)
  const accepted = acceptAnswer(listSource, account, answer)
  if (!accepted.ok) throw new Error(accepted.failure.message)
})

test("the recorded status is what the status handler answers today", async () => {
  assert.deepEqual(redactValue(await run(runtime, "status", {}), ["events", "status"]), fixture.events.status)
})

test("the recorded calendar snapshot is what the calendar handler answers today", async () => {
  for (const item of recordedCalendar.cases ?? []) {
    const { account, input } = withoutAccount(item.input)
    if (item.refuses !== undefined) {
      await assert.rejects(
        () => run(runtime, "calendar_agenda", input, account),
        (error: unknown) => error instanceof SourceError && redactText(error.message) === item.refuses,
        item.name,
      )
      continue
    }
    assert.deepEqual(redactValue(await run(runtime, "calendar_agenda", input, account)), item.answer, item.name)
  }
  const snapshot = recordedCalendar.snapshot
  if (snapshot === undefined) throw new Error("the fixture records no calendar snapshot")
  const { account, input } = withoutAccount(snapshot.input)
  const answer = await run(runtime, "calendar_agenda", input, account)
  assert.deepEqual(redactValue(answer), snapshot.answer)
  const accepted = acceptAnswer(calendarSource, account, answer)
  if (!accepted.ok) throw new Error(accepted.failure.message)
  assert.equal(accepted.kind, "snapshot")
})

test("the recorded folders, Scratchpad and series snapshots are what their handlers answer today", async () => {
  const snapshots = [
    ["wisprflow.folders", "folders_list", foldersSource, recordedFolders],
    ["wisprflow.scratchpad", "scratchpad_list", scratchpadSource, recordedScratchpad],
    ["wisprflow.series", "series_list", seriesSource, recordedSeries],
  ] as const
  for (const [id, method, source, recorded] of snapshots) {
    for (const item of recorded.cases ?? []) {
      const { account, input } = withoutAccount(item.input)
      if (item.refuses !== undefined) {
        await assert.rejects(
          () => run(runtime, method, input, account),
          (error: unknown) => error instanceof SourceError && redactText(error.message) === item.refuses,
          item.name,
        )
        continue
      }
      assert.deepEqual(redactValue(await run(runtime, method, input, account)), item.answer, item.name)
    }
    const snapshot = recorded.snapshot
    if (snapshot === undefined) throw new Error(`the fixture records no ${id} snapshot`)
    const { account, input } = withoutAccount(snapshot.input)
    const answer = await run(runtime, method, input, account)
    assert.deepEqual(redactValue(answer), snapshot.answer, id)
    const accepted = acceptAnswer(source, account, answer)
    if (!accepted.ok) throw new Error(accepted.failure.message)
    assert.equal(accepted.kind, "snapshot")
  }
})

test("every recorded action's preview and commit is what the handlers answer today", async () => {
  assert.deepEqual(fixture.actions.map((action) => action.id), manifest.actions.map((action) => action.id))
  const runtimeForActions = runtimeFor()
  const events: { readonly event: string; readonly data: Readonly<Record<string, unknown>> }[] = []
  for (const record of fixture.actions) {
    const declared = manifest.actions.find((action) => action.id === record.id)
    assert.ok(declared !== undefined, `${record.id} is declared`)
    const plan = handlersFor(runtimeForActions)[declared.preview]
    const commit = handlersFor(runtimeForActions)[declared.commit]
    assert.ok(plan !== undefined && commit !== undefined)
    const input = fixture.rpc.inputs[declared.preview]
    assert.ok(input !== undefined, `${record.id} records an input`)
    const call = {
      ...callFor("work"),
      bus: { name: "wisprflow", emit: async (event: string, data: Readonly<Record<string, unknown>>) => void events.push({ event, data }) },
    } as unknown as ReturnType<typeof callFor>
    const preview = (await plan.run(input, call)) as Record<string, unknown>
    assert.deepEqual(redactValue({ output: preview["output"], changes: preview["changes"], trust: preview["trust"] }), record.preview.answer, record.id)
    const committed = (await commit.run({ planId: "plan_recorded" }, { ...call, plan: preview } as unknown as typeof call)) as Record<string, unknown>
    assert.deepEqual(redactValue({ output: committed["output"], trust: committed["trust"] }), record.commit.answer, record.id)
  }
  // A preview and a commit both nudge nothing; only each commit's one nudge reaches the bus.
  assert.equal(events.length, fixture.actions.length)
  assert.deepEqual([...new Set(events.map((event) => event.event))], ["changed"])
})

test("the recorded grants carry the five cases #40 names, and the key that verifies them", () => {
  assert.match(fixture.grants.publicKey, /^-----BEGIN PUBLIC KEY-----/)
  assert.doesNotMatch(fixture.grants.publicKey, /PRIVATE KEY/, "the fixture never carries a private key")
  assert.deepEqual(fixture.grants.cases.map((item) => item.name), ["valid", "wrong audience", "replayed", "expired", "digest mismatch"])
  assert.ok(fixture.grants.cases.some((item) => item.expect.ok === true), "one case verifies")
  assert.deepEqual(
    fixture.grants.cases.flatMap((item) => (item.expect.code === undefined ? [] : [item.expect.code])).sort(),
    ["GRANT_AUDIENCE_MISMATCH", "GRANT_DIGEST_MISMATCH", "GRANT_EXPIRED", "GRANT_REPLAYED"],
  )
})

test("the fixture records the one bus event the plugin emits", () => {
  assert.deepEqual(fixture.events.emitted, ["changed"])
  assert.deepEqual(Object.keys(manifest.events), ["changed"])
})

test("every recorded rpc input is an actual valid request against the fake accounts", async () => {
  const fake = fakeHost()
  const fakeRuntime = runtimeFor(fake)
  for (const [method, raw] of Object.entries(fixture.rpc.inputs)) {
    const declared = manifest.methods[method]
    assert.ok(declared !== undefined, `${method} is declared`)
    const handler = handlersFor(fakeRuntime)[method]
    assert.ok(handler !== undefined, `${method} has a handler`)
    const input = withoutAccount(raw)
    const answer = await handler.run(input.input, callFor(input.account))
    assert.ok(answer !== undefined && answer !== null, `${method} answered`)
    if (declared.plans === true) {
      assert.equal(
        (answer as { method?: string }).method,
        Object.keys(manifest.methods).find((name) => manifest.methods[name]?.commits === method),
      )
    }
  }
})
