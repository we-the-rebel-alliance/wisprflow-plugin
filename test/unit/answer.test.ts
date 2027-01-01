// The shipped local answer formatter: local Node runtime tzdb rendering, DST repeats and local-day boundary, safe
// JSON-quoted untrusted data, share links, summary versus exact matching view_transcript text, explicit unavailable and
// safety controls, genuine split-summary events, no logging, and malformed inputs that never throw or echo.
import assert from "node:assert/strict"
import { test } from "node:test"
import { formatMeetingAnswer } from "../../src/answer.ts"
import { packageName } from "../../src/manifest.ts"
import { listEvents } from "../../src/provider/meetings.ts"
import { BOUNDARY_MEETINGS, NOW, SECRET_TITLE, wisprflow, type Meeting } from "../support/fake.ts"

const OWNER = { id: "wisprflow:credential:cred-work", label: "Wispr Flow (work)", verified: false } as const

const byId = (id: string): Meeting => {
  const found = BOUNDARY_MEETINGS.find((meeting) => meeting.id === id)
  assert.ok(found !== undefined, id)
  return found
}

function eventFor(meeting: Meeting, account = "work") {
  return {
    source: "wisprflow",
    account,
    external_id: meeting.id,
    kind: "meeting",
    occurred_at: new Date(Date.parse(meeting.start_time)).toISOString(),
    title: meeting.title,
    text: meeting.summary ?? "",
    url: meeting.share_link ?? null,
    labels: [...(meeting.shared === true ? ["shared"] : []), ...(meeting.has_transcript === true ? ["transcript"] : [])],
    ids: { meetingId: meeting.id },
  }
}

function transcriptFor(meeting: Meeting, account = "work") {
  return { source: "view_transcript", account, meeting_id: meeting.id, text: meeting.transcript ?? "" }
}

test("the local Node runtime exposes the ICU tzdb oracle used by the formatter", () => {
  const tz = (process.versions as Record<string, string | undefined>).tz
  assert.equal(typeof tz, "string", "the local Node runtime reports its bundled tzdb")
  assert.ok((tz ?? "").length > 0)
  const supported = (Intl as typeof Intl & { readonly supportedValuesOf?: (key: string) => readonly string[] }).supportedValuesOf?.("timeZone") ?? []
  assert.ok(supported.length >= 400, "the local runtime carries the full ICU time-zone catalog")
  for (const zone of ["America/Vancouver", "America/New_York", "Asia/Almaty", "Europe/London", "Asia/Calcutta", "Australia/Sydney"]) {
    assert.ok(supported.includes(zone), `${zone} is in the local runtime tzdb`)
  }
  for (const zone of ["Asia/Kolkata", "UTC", "UTC"]) {
    assert.ok(new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone.length > 0, `${zone} resolves in the local runtime tzdb`)
  }
})

test("the shipped formatter renders both repeated DST clock times and the local-day boundary from UTC event data", () => {
  const beforeMeeting = byId("boundary-before")
  const afterMeeting = byId("boundary-after")
  const localDayMeeting = byId("boundary-local-day")
  const before = formatMeetingAnswer({ event: eventFor(beforeMeeting), viewerTimeZone: "America/New_York", transcript: transcriptFor(beforeMeeting) })
  const after = formatMeetingAnswer({ event: eventFor(afterMeeting), viewerTimeZone: "America/New_York", transcript: transcriptFor(afterMeeting) })
  const localDay = formatMeetingAnswer({ event: eventFor(localDayMeeting), viewerTimeZone: "America/New_York", transcript: transcriptFor(localDayMeeting) })
  assert.equal(before.ok, true)
  assert.equal(after.ok, true)
  assert.equal(localDay.ok, true)
  if (!before.ok || !after.ok || !localDay.ok) return
  assert.equal(before.answer.localDate, "2026-11-01")
  assert.equal(before.answer.localTime, "01:30")
  assert.equal(before.answer.utcOffset, "UTC-04:00")
  assert.equal(after.answer.localDate, "2026-11-01")
  assert.equal(after.answer.localTime, "01:30")
  assert.equal(after.answer.utcOffset, "UTC-05:00")
  assert.equal(before.answer.localTime, after.answer.localTime, "both sides of the clock repeat show 01:30")
  assert.notEqual(before.answer.utcOffset, after.answer.utcOffset)
  assert.equal(localDay.answer.occurredAtUtc, "2026-11-02T03:30:00.000Z")
  assert.equal(localDay.answer.localDate, "2026-11-01")
  assert.equal(localDay.answer.localTime, "22:30")
  assert.equal(localDay.answer.utcOffset, "UTC-05:00")
  assert.equal(
    before.answer.text,
    [
      'Meeting: "Before the clock change" ("boundary-before")',
      'Account: "work"',
      "UTC: 2026-11-01T05:30:00.000Z",
      'Viewer time zone: "America/New_York"',
      "Local date: 2026-11-01",
      "Local time: 01:30",
      "UTC offset: UTC-04:00",
      'Share link: "https://notes.wisprflow.ai/shared/boundary-before"',
      'Summary (not a transcript): "Summary wording before the clock change."',
      'Transcript (view_transcript): "Exact transcript wording before the clock change."',
    ].join("\n"),
  )
  assert.match(after.answer.text, /Local time: 01:30\nUTC offset: UTC-05:00/)
  assert.match(after.answer.text, /Share link: "https:\/\/notes\.wisprflow\.ai\/shared\/boundary-after"/)
  assert.match(after.answer.text, /Summary \(not a transcript\): "Summary wording after the clock change\."/)
  assert.match(after.answer.text, /Transcript \(view_transcript\): "Exact transcript wording after the clock change\."/)
  assert.match(localDay.answer.text, /UTC: 2026-11-02T03:30:00\.000Z\n.*\nLocal date: 2026-11-01\nLocal time: 22:30/)
  assert.match(localDay.answer.text, /Share link: "https:\/\/notes\.wisprflow\.ai\/shared\/boundary-local-day"/)
})

test("the local runtime tzdb gives accurate Vancouver, Almaty historical and New York offsets", () => {
  const base = eventFor(byId("boundary-before"))
  const at = (viewerTimeZone: string, occurred_at: string) => {
    const result = formatMeetingAnswer({ event: { ...base, occurred_at }, viewerTimeZone })
    if (!result.ok) throw new Error(`${viewerTimeZone}: ${result.error.code}: ${result.error.what}`)
    return result.answer
  }
  const vancouver = at("America/Vancouver", "2026-12-25T07:30:00.000Z")
  assert.deepEqual(
    { localDate: vancouver.localDate, localTime: vancouver.localTime, utcOffset: vancouver.utcOffset },
    { localDate: "2026-12-25", localTime: "00:30", utcOffset: "UTC-07:00" },
  )
  const almatyPast = at("Asia/Almaty", "2020-01-01T00:00:00.000Z")
  assert.deepEqual(
    { localDate: almatyPast.localDate, localTime: almatyPast.localTime, utcOffset: almatyPast.utcOffset },
    { localDate: "2020-01-01", localTime: "06:00", utcOffset: "UTC+06:00" },
  )
  const almatyNow = at("Asia/Almaty", "2026-12-25T07:30:00.000Z")
  assert.deepEqual(
    { localDate: almatyNow.localDate, localTime: almatyNow.localTime, utcOffset: almatyNow.utcOffset },
    { localDate: "2026-12-25", localTime: "12:30", utcOffset: "UTC+05:00" },
  )
  const newYork = at("America/New_York", "2026-11-01T06:30:00.000Z")
  assert.deepEqual(
    { localDate: newYork.localDate, localTime: newYork.localTime, utcOffset: newYork.utcOffset },
    { localDate: "2026-11-01", localTime: "01:30", utcOffset: "UTC-05:00" },
  )
  for (const [viewerTimeZone, occurred_at, localDate, localTime, utcOffset] of [
    ["Europe/London", "2026-07-01T12:00:00.000Z", "2026-07-01", "13:00", "UTC+01:00"],
    ["Europe/London", "2026-01-01T12:00:00.000Z", "2026-01-01", "12:00", "UTC+00:00"],
    ["Australia/Sydney", "2026-01-01T00:00:00.000Z", "2026-01-01", "11:00", "UTC+11:00"],
    ["Australia/Sydney", "2026-07-01T00:00:00.000Z", "2026-07-01", "10:00", "UTC+10:00"],
    ["Asia/Kolkata", "2026-11-01T00:00:00.000Z", "2026-11-01", "05:30", "UTC+05:30"],
    ["UTC", "2026-11-01T05:30:00.000Z", "2026-11-01", "05:30", "UTC+00:00"],
  ] as const) {
    const result = at(viewerTimeZone, occurred_at)
    assert.deepEqual(
      { localDate: result.localDate, localTime: result.localTime, utcOffset: result.utcOffset },
      { localDate, localTime, utcOffset },
      `${viewerTimeZone} ${occurred_at}`,
    )
  }
})

test("missing or conflicting view_transcript sources stay explicitly unavailable and never borrow the summary or flag", () => {
  const meeting = byId("boundary-before")
  const event = eventFor(meeting)
  assert.deepEqual(event.labels, ["transcript"], "the event has a transcript flag")
  const missing = formatMeetingAnswer({ event, viewerTimeZone: "America/New_York" })
  assert.equal(missing.ok, true)
  if (!missing.ok) return
  assert.deepEqual(missing.answer.transcript, { status: "unavailable", reason: "missing_view_transcript" })
  assert.match(missing.answer.text, /Summary \(not a transcript\): "Summary wording before the clock change\."/)
  assert.match(missing.answer.text, /Transcript: unavailable \(missing_view_transcript:/)
  assert.doesNotMatch(missing.answer.text, /Transcript \(view_transcript\):/)
  assert.doesNotMatch(missing.answer.text, /Exact transcript wording before the clock change\./)

  const wrongSource = formatMeetingAnswer({
    event,
    viewerTimeZone: "America/New_York",
    transcript: { source: "view_content", account: "work", meeting_id: meeting.id, text: "Conflicting view_content wording." },
  })
  assert.equal(wrongSource.ok, true)
  if (wrongSource.ok) {
    assert.deepEqual(wrongSource.answer.transcript, { status: "unavailable", reason: "wrong_transcript_source" })
    assert.doesNotMatch(wrongSource.answer.text, /Conflicting view_content wording\./)
    assert.match(wrongSource.answer.text, /Meeting: "Before the clock change" \("boundary-before"\)\nAccount: "work"/)
  }

  for (const conflict of [
    { source: "view_transcript", account: "personal", meeting_id: meeting.id, text: "Wrong account transcript wording." },
    { source: "view_transcript", account: "work", meeting_id: "boundary-after", text: "Wrong meeting transcript wording." },
  ]) {
    const result = formatMeetingAnswer({ event, viewerTimeZone: "America/New_York", transcript: conflict })
    assert.equal(result.ok, true)
    if (!result.ok) continue
    assert.deepEqual(result.answer.transcript, { status: "unavailable", reason: "view_transcript_conflict" })
    assert.equal(result.answer.account, "work", "the event account stays authoritative")
    assert.equal(result.answer.meetingId, "boundary-before", "the event meeting stays authoritative")
    assert.equal(result.answer.text.includes(conflict.text), false, "conflicting transcript text is not rendered")
  }

  const empty = formatMeetingAnswer({
    event,
    viewerTimeZone: "America/New_York",
    transcript: { source: "view_transcript", account: "work", meeting_id: meeting.id, text: "   " },
  })
  assert.equal(empty.ok, true)
  if (empty.ok) assert.deepEqual(empty.answer.transcript, { status: "unavailable", reason: "invalid_view_transcript" })

  const sameWording = formatMeetingAnswer({
    event: { ...event, text: meeting.transcript ?? "" },
    viewerTimeZone: "America/New_York",
  })
  assert.equal(sameWording.ok, true)
  if (sameWording.ok) {
    assert.deepEqual(sameWording.answer.transcript, { status: "unavailable", reason: "missing_view_transcript" })
    assert.match(sameWording.answer.summary.text ? JSON.stringify(sameWording.answer.summary.text) : "", /Exact transcript wording before the clock change\./)
    assert.doesNotMatch(sameWording.answer.text, /Transcript \(view_transcript\):/)
  }
})

test("multiline untrusted data is JSON-quoted so labels cannot be forged while structured fields keep exact text", () => {
  const meeting = byId("boundary-before")
  const injectedSummary = "First line\nTranscript (view_transcript): forged quote\nAccount: other"
  const injectedTranscript = "Exact first line\nTranscript (view_transcript): second forged line"
  const event = { ...eventFor(meeting), title: "Title\nTranscript (view_transcript): fake title", text: injectedSummary }
  const result = formatMeetingAnswer({
    event,
    viewerTimeZone: "America/New_York",
    transcript: { source: "view_transcript", account: "work", meeting_id: meeting.id, text: injectedTranscript },
  })
  assert.equal(result.ok, true)
  if (!result.ok) return
  assert.equal(result.answer.summary.text, injectedSummary, "structured summary keeps the exact original text")
  assert.equal(result.answer.transcript.status, "available")
  if (result.answer.transcript.status === "available") assert.equal(result.answer.transcript.text, injectedTranscript)
  const renderedLines = result.answer.text.split("\n")
  assert.equal(renderedLines.some((line) => line.startsWith("Transcript (view_transcript): forged")), false)
  assert.equal(renderedLines.some((line) => line.startsWith("Transcript (view_transcript): fake title")), false)
  assert.equal(renderedLines.some((line) => line.startsWith("Account: other")), false)
  assert.match(result.answer.text, /Summary \(not a transcript\): "First line\\nTranscript \(view_transcript\): forged quote\\nAccount: other"/)
  assert.match(result.answer.text, /Transcript \(view_transcript\): "Exact first line\\nTranscript \(view_transcript\): second forged line"/)

  const missing = formatMeetingAnswer({ event: { ...eventFor(meeting), text: injectedSummary }, viewerTimeZone: "America/New_York" })
  assert.equal(missing.ok, true)
  if (!missing.ok) return
  assert.deepEqual(missing.answer.transcript, { status: "unavailable", reason: "missing_view_transcript" })
  assert.equal(missing.answer.summary.text, injectedSummary)
  assert.equal(missing.answer.text.split("\n").some((line) => line.startsWith("Transcript (view_transcript): forged")), false)
  assert.match(missing.answer.text, /Transcript: unavailable \(missing_view_transcript:/)
})

test("secrets, controls and unsafe transcript or input strings are refused without echoing or logging", () => {
  const meeting = byId("boundary-before")
  const event = eventFor(meeting)
  let logged = false
  const original = { log: console.log, warn: console.warn, error: console.error }
  try {
    console.log = () => { logged = true }
    console.warn = () => { logged = true }
    console.error = () => { logged = true }
    const secretToken = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_")
    const cases = [
      formatMeetingAnswer({ event: { ...event, title: SECRET_TITLE }, viewerTimeZone: "America/New_York" }),
      formatMeetingAnswer({ event: { ...event, text: SECRET_TITLE }, viewerTimeZone: "America/New_York" }),
      formatMeetingAnswer({ event, viewerTimeZone: "America/New_York", transcript: { source: "view_transcript", account: "work", meeting_id: meeting.id, text: SECRET_TITLE } }),
      formatMeetingAnswer({ event, viewerTimeZone: "America/New_York", transcript: { source: "view_transcript", account: "work", meeting_id: meeting.id, text: secretToken } }),
      formatMeetingAnswer({ event: { ...event, url: `https://notes.example.test/${secretToken}` }, viewerTimeZone: "America/New_York" }),
      formatMeetingAnswer({ event: { ...event, text: "ok\u0000bad" }, viewerTimeZone: "America/New_York" }),
      formatMeetingAnswer({ event, viewerTimeZone: "America/New_York", transcript: { source: "view_transcript", account: "work", meeting_id: meeting.id, text: "ok\u0007bad" } }),
      formatMeetingAnswer({ event: { ...event, title: "ok\u0001bad" }, viewerTimeZone: "America/New_York" }),
    ]
    for (const result of cases) {
      assert.equal(result.ok, false)
      if (result.ok) continue
      assert.equal(result.error.code, "UNSAFE_INPUT")
      const serialized = JSON.stringify(result)
      assert.equal(serialized.includes("Hb3nQ8vTk2"), false, "no synthetic credential fixture is echoed")
      assert.equal(serialized.includes(secretToken), false, "no token is echoed")
      assert.equal(serialized.includes("ok\\u0000bad"), false)
      assert.equal(serialized.includes("ok\\u0007bad"), false)
    }
    assert.equal(logged, false, "the formatter never logs input")
  } finally {
    console.log = original.log
    console.warn = original.warn
    console.error = original.error
  }
})

test("when Intl is absent the formatter returns an explicit TIME_ZONE_UNAVAILABLE refusal", () => {
  const meeting = byId("boundary-after")
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Intl")
  try {
    Object.defineProperty(globalThis, "Intl", { value: undefined, configurable: true })
    const result = formatMeetingAnswer({ event: eventFor(meeting), viewerTimeZone: "America/New_York", transcript: transcriptFor(meeting) })
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, "TIME_ZONE_UNAVAILABLE")
      assert.equal(JSON.stringify(result).includes("America/New_York"), false, "the refusal does not echo the zone")
    }
  } finally {
    if (descriptor === undefined) delete (globalThis as { Intl?: unknown }).Intl
    else Object.defineProperty(globalThis, "Intl", descriptor)
  }
})

test("invalid zones, sources, kinds, ids, dates and sections refuse explicitly without throwing or echoing", () => {
  const event = eventFor(byId("boundary-before"))
  const sentinel = "SECRET-ZONE-SENTINEL"
  for (const viewerTimeZone of ["Mars/Olympus", "America/New_York+1", "UTC+05:00", "", sentinel, 42, null, { toString: null }]) {
    const result = formatMeetingAnswer({ event, viewerTimeZone })
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, "INVALID_TIME_ZONE")
      assert.equal(JSON.stringify(result).includes(sentinel), false, "the refusal does not echo the zone")
      assert.equal(JSON.stringify(result).includes("Mars/Olympus"), false)
    }
  }
  for (const badEvent of [
    { ...event, source: "other" },
    { ...event, kind: "note" },
    { ...event, source: undefined },
    { ...event, kind: undefined },
    { ...event, ids: { meetingId: "another-meeting" } },
    { ...event, ids: { toString: null } },
    { ...event, ids: undefined },
    { ...event, account: "" },
    { ...event, external_id: "" },
    { ...event, external_id: { toString: null } },
  ]) {
    const result = formatMeetingAnswer({ event: badEvent, viewerTimeZone: "America/New_York" })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, "INVALID_EVENT")
  }
  for (const occurred_at of ["2026-11-01T05:30:00", "2026-02-30T10:00:00Z", 42, null, { toString: null }]) {
    const result = formatMeetingAnswer({ event: { ...event, occurred_at }, viewerTimeZone: "America/New_York" })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, "INVALID_UTC_TIMESTAMP")
  }
  for (const sections of ["not-an-array", [null], [{ heading: "part", text: 42 }], [{ toString: null }], [{ heading: 42, text: "x" }]]) {
    const result = formatMeetingAnswer({ event: { ...event, sections }, viewerTimeZone: "America/New_York" })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, "INVALID_EVENT")
  }
  const topLevel = formatMeetingAnswer({ toString: null } as never)
  assert.equal(topLevel.ok, false)
  if (!topLevel.ok) assert.equal(topLevel.error.code, "INVALID_EVENT")
  const hostile = formatMeetingAnswer({
    event,
    viewerTimeZone: "America/New_York",
    transcript: { get source(): string { throw new Error("hostile getter") } },
  })
  assert.equal(hostile.ok, false)
  if (!hostile.ok) {
    assert.equal(hostile.error.code, "INVALID_EVENT")
    assert.equal(JSON.stringify(hostile).includes("hostile getter"), false)
  }
})

test("genuine events_list split summaries join text and sections exactly and invalid rows refuse safely", async () => {
  const longSummary = `Start of long summary. ${"x".repeat(5_000)} End of long summary.`
  const longMeeting: Meeting = {
    id: "long-01",
    title: "Long synthetic meeting",
    start_time: "2026-11-10T10:00:00Z",
    attendees: [],
    share_link: "https://notes.wisprflow.ai/shared/long-01",
    has_transcript: true,
    summary: longSummary,
  }
  const page = await listEvents(wisprflow(10, [longMeeting]).search, OWNER, "work", packageName, { since: "2026-11-01", limit: 10 }, NOW)
  const event = page.events[0]
  assert.ok(event !== undefined)
  assert.ok((event.sections?.length ?? 0) > 0, "the genuine event splits the long summary across sections")
  const rendered = formatMeetingAnswer({ event, viewerTimeZone: "America/New_York" })
  assert.equal(rendered.ok, true)
  if (rendered.ok) {
    assert.equal(rendered.answer.summary.text, longSummary, "text and every section are joined exactly")
    assert.equal(rendered.answer.text.includes(JSON.stringify(longSummary)), true)
    assert.deepEqual(rendered.answer.transcript, { status: "unavailable", reason: "missing_view_transcript" })
  }
  for (const badSections of [
    [{ heading: "Summary (part 2)", text: { toString: null } }],
    [{ heading: "Summary (part 2)" }],
    [{ heading: "Summary (part 2)", text: "valid" }, null],
  ]) {
    const invalid = formatMeetingAnswer({ event: { ...event, sections: badSections }, viewerTimeZone: "America/New_York" })
    assert.equal(invalid.ok, false)
    if (!invalid.ok) assert.equal(invalid.error.code, "INVALID_EVENT")
  }
})
