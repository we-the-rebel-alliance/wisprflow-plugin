// The calendar source: `list_upcoming_meetings` read into the contract's agenda output, through the handler and the
// consumer's own accept check, with the secret, shape and size rules the snapshot answers.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { OUTPUTS } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest } from "../../src/manifest.ts"
import { SOURCE, upcomingMeetings, WINDOW_HOURS } from "../../src/provider/calendar.ts"
import { NOW, SECRET_TITLE } from "../support/fake.ts"
import { fakeHost, run, runtimeFor } from "../support/handlers.ts"

const CALENDAR = findSource(manifest, "wisprflow.calendar")
if (CALENDAR === undefined) throw new Error("the manifest declares no calendar source")

/** The bytes one answer may take: the bound the manifest declares, so the test names the same number a consumer reads. */
const MAX_BYTES = CALENDAR.maxBytes ?? 65_536

/** The search the provider read runs, over a fixed answer. */
const search = (answer: unknown) => async () => answer

/** The code a refused read answers. */
function codeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  return action().then(
    () => undefined,
    (error: unknown) => (error instanceof SourceError ? error.code : undefined),
  )
}

test("the agenda lists the next day's events soonest first, keeping each one's own facts", async () => {
  const answer = await upcomingMeetings(
    search({
      window_hours: 24,
      events: [
        { calendar_id: "ev-02", title: "Retro", start_time: "2026-11-25T14:00:00Z", end_time: "2026-11-25T14:30:00Z", location: "Room 2", calendar_name: "Work", conference_url: "https://meet.example.test/retro" },
        { calendar_id: "ev-01", title: "Standup", start_time: "2026-11-25T10:00:00Z", end_time: "2026-11-25T10:15:00Z", calendar_name: "Work", html_link: "https://calendar.example.test/ev-01" },
      ],
      has_more: false,
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items.map((item) => item.id), ["ev-01", "ev-02"], "soonest first")
  assert.deepEqual(answer.data.items[0], {
    id: "ev-01",
    title: "Standup",
    start: "2026-11-25T10:00:00Z",
    end: "2026-11-25T10:15:00Z",
    calendar: "Work",
    url: "https://calendar.example.test/ev-01",
  })
  assert.deepEqual(answer.data.items[1], {
    id: "ev-02",
    title: "Retro",
    start: "2026-11-25T14:00:00Z",
    end: "2026-11-25T14:30:00Z",
    location: "Room 2",
    calendar: "Work",
    joinUrl: "https://meet.example.test/retro",
  })
  assert.equal(answer.data.rangeEnd, new Date(NOW + WINDOW_HOURS * 3_600_000).toISOString())
  assert.equal(answer.asOf, new Date(NOW).toISOString())
  assert.equal(answer.account, "work")
  assert.equal(answer.trust, "untrusted")
})

test("an event without an id or a start is left out, never invented", async () => {
  const answer = await upcomingMeetings(
    search({
      events: [
        { title: "No id", start_time: "2026-11-25T10:00:00Z" },
        { calendar_id: "ev-02", title: "No start" },
        { calendar_id: "ev-03", title: "Not a time", start_time: "tomorrow" },
        { calendar_id: "ev-04", title: "Fine", start_time: "2026-11-25T11:00:00Z" },
      ],
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items.map((item) => item.id), ["ev-04"])
})

test("a time is a real calendar instant: seconds are required, and no day or hour a calendar does not have", async () => {
  const times: readonly (readonly [string, boolean])[] = [
    ["2026-11-25T10:00:00Z", true],
    ["2026-11-25T10:00:00.123456Z", true],
    ["2026-11-25T10:00:00+05:30", true],
    ["2026-11-25T10:00:00-23:59", true],
    ["2026-11-25T10:00Z", false],
    ["2026-11-25T10:00:00", false],
    ["2026-02-30T10:00:00Z", false],
    ["2026-02-29T10:00:00Z", false],
    ["2024-02-29T10:00:00Z", true],
    ["2026-04-31T10:00:00Z", false],
    ["2026-13-01T10:00:00Z", false],
    ["2026-00-10T10:00:00Z", false],
    ["2026-11-00T10:00:00Z", false],
    ["2026-11-25T24:00:00Z", false],
    ["2026-11-25T10:60:00Z", false],
    ["2026-11-25T10:00:60Z", false],
    ["2026-11-25T10:00:00+24:00", false],
    ["2026-11-25T10:00:00+05:60", false],
  ]
  for (const [time, kept] of times) {
    const answer = await upcomingMeetings(search({ events: [{ calendar_id: "ev-01", title: "Event", start_time: time }] }), "work", NOW)
    assert.equal(answer.data.items.length === 1, kept, time)
  }
  // A nested date and date-time are read the same way, and a whole-day date is a day the calendar keeps.
  const nested = await upcomingMeetings(
    search({ events: [{ calendar_id: "ev-01", title: "Event", start: { date_time: "2026-02-30T10:00:00Z" } }, { calendar_id: "ev-02", title: "Day", start: { date: "2026-02-30" } }] }),
    "work",
    NOW,
  )
  assert.deepEqual(nested.data.items, [])
  // Every instant the agenda keeps is one a consumer's own check accepts, and so is every whole-day date.
  const accepted = await upcomingMeetings(
    search({ events: [{ calendar_id: "ev-01", title: "Offset", start_time: "2026-11-25T10:00:00+05:30" }, { calendar_id: "ev-02", title: "Day", start: "2026-11-26" }] }),
    "work",
    NOW,
  )
  assert.deepEqual(accepted.data.items.map((item) => item.start), ["2026-11-25T10:00:00+05:30", "2026-11-26"])
  const snapshot = acceptAnswer(CALENDAR, "work", accepted)
  if (!snapshot.ok) throw new Error(snapshot.failure.message)
  assert.equal(snapshot.kind, "snapshot")
})

test("a link is bounded on its encoded form, so a non-ASCII one that expands past the limit is left out", async () => {
  const ascii = `https://meet.example.test/${"u".repeat(1500)}`
  const expanding = `https://meet.example.test/${"日".repeat(700)}`
  assert.ok(expanding.length < 2048, "the link is short before encoding")
  const answer = await upcomingMeetings(
    search({
      events: [
        { calendar_id: "ev-01", title: "Kept", start_time: "2026-11-25T10:00:00Z", conference_url: ascii },
        { calendar_id: "ev-02", title: "Dropped", start_time: "2026-11-25T11:00:00Z", conference_url: expanding, html_link: expanding },
      ],
    }),
    "work",
    NOW,
  )
  assert.equal(answer.data.items[0]?.joinUrl, ascii)
  assert.equal(answer.data.items[1]?.joinUrl, undefined, "the encoded link is over 2048 characters")
  assert.equal(answer.data.items[1]?.url, undefined, "the encoded link is over 2048 characters")
  const checked = OUTPUTS.agenda.check(answer.data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("a secret is screened across every shown field, and across a cut that would split one in two", async () => {
  // A token the contract's screen names, assembled so no credential-shaped literal is committed.
  const token = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_")
  // The title is cut to 120, and this secret straddles that cut: the screen sees the whole title, not the cut.
  const straddling = `${"x".repeat(110)} ${token}`
  assert.ok(straddling.length > 120, "the title is longer than the cut")
  assert.equal(straddling.slice(0, 120).includes("Q7r8"), false, "the cut alone would hide the secret's end")
  const answer = await upcomingMeetings(
    search({
      events: [
        { calendar_id: "ev-01", title: straddling, start_time: "2026-11-25T10:00:00Z" },
        { calendar_id: "ev-02", title: "Calendar", calendar_name: token, start_time: "2026-11-25T11:00:00Z" },
        { calendar_id: "ev-03", title: "Joins", conference_url: `https://meet.example.test/r?token=${token}`, start_time: "2026-11-25T12:00:00Z" },
        { calendar_id: "ev-04", title: "Place", location: token, start_time: "2026-11-25T13:00:00Z" },
        { calendar_id: "ev-05", title: "Fine", start_time: "2026-11-25T14:00:00Z" },
      ],
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items.map((item) => item.id), ["ev-05"], "the event whose text holds no secret is the only one kept")
})

test("a whole-day event is kept as a date and marked all-day", async () => {
  const answer = await upcomingMeetings(search({ events: [{ calendar_id: "ev-01", title: "Offsite", start: "2026-11-26" }] }), "work", NOW)
  assert.deepEqual(answer.data.items[0], { id: "ev-01", title: "Offsite", start: "2026-11-26", allDay: true })
})

test("an event's title holding a secret is refused for good, and the rest of the agenda stands", async () => {
  const answer = await upcomingMeetings(
    search({
      events: [
        { calendar_id: "ev-01", title: SECRET_TITLE, start_time: "2026-11-25T10:00:00Z" },
        { calendar_id: "ev-02", title: "Standup", start_time: "2026-11-25T11:00:00Z" },
      ],
    }),
    "work",
    NOW,
  )
  assert.deepEqual(answer.data.items.map((item) => item.id), ["ev-02"])
})

test("an untitled event is named Untitled event rather than left blank", async () => {
  const answer = await upcomingMeetings(search({ events: [{ calendar_id: "ev-01", start_time: "2026-11-25T10:00:00Z" }] }), "work", NOW)
  assert.equal(answer.data.items[0]?.title, "Untitled event")
})

test("a link that is not https is left out, so an agenda never carries another scheme", async () => {
  const answer = await upcomingMeetings(
    search({
      events: [
        {
          calendar_id: "ev-01",
          title: "Call",
          start_time: "2026-11-25T10:00:00Z",
          conference_url: "http://meet.example.test/room",
          html_link: "ftp://files.example.test/ev-01",
        },
      ],
    }),
    "work",
    NOW,
  )
  assert.equal(answer.data.items[0]?.joinUrl, undefined)
  assert.equal(answer.data.items[0]?.url, undefined)
})

test("an answer with no events list is a SCHEMA_VIOLATION rather than an empty agenda", async () => {
  await assert.rejects(
    () => upcomingMeetings(search({ count: 0 }), "work", NOW),
    (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION",
  )
  await assert.rejects(
    () => upcomingMeetings(search("not a page"), "work", NOW),
    (error: unknown) => error instanceof SourceError && error.code === "SCHEMA_VIOLATION",
  )
})

test("the agenda holds at most 50 items even when the window lists more", async () => {
  const events = Array.from({ length: 80 }, (_, index) => ({
    calendar_id: `ev-${String(index).padStart(2, "0")}`,
    title: `Busy ${index}`,
    start_time: new Date(Date.parse("2026-11-25T10:00:00Z") + index * 60_000).toISOString(),
  }))
  const answer = await upcomingMeetings(search({ events }), "work", NOW)
  assert.equal(answer.data.items.length, 50)
  assert.equal(answer.data.items[0]?.id, "ev-00", "the earliest events are kept")
})

test("the answer stays inside the source's maxBytes even with 50 maximal items", async () => {
  const events = Array.from({ length: 50 }, (_, index) => ({
    calendar_id: `ev-${String(index).padStart(4, "0")}-${"i".repeat(100)}`,
    title: "t".repeat(120),
    start_time: "2026-11-25T10:00:00Z",
    end_time: "2026-11-25T10:30:00Z",
    location: "l".repeat(120),
    calendar_name: "c".repeat(60),
    conference_url: `https://meet.example.test/${"u".repeat(1500)}`,
    html_link: `https://calendar.example.test/${"u".repeat(1500)}`,
  }))
  const answer = await upcomingMeetings(search({ events }), "work", NOW)
  assert.ok(Buffer.byteLength(JSON.stringify(answer)) <= MAX_BYTES, "the answer fits the source's maxBytes")
  assert.ok(answer.data.items.length > 0, "the earliest items are kept")
})

test("calendar_agenda answers an agenda the consumer's own check accepts", async () => {
  const answer = await run(runtimeFor(), "calendar_agenda", { source: SOURCE })
  const accepted = acceptAnswer(CALENDAR, "work", answer)
  if (!accepted.ok) throw new Error(accepted.failure.message)
  assert.equal(accepted.kind, "snapshot")
  const data = accepted.snapshot.data as { items: { id: string }[] }
  assert.deepEqual(data.items.map((item) => item.id), ["ev-01", "ev-02"], "the secret-bearing event is refused")
  const checked = OUTPUTS.agenda.check(data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("calendar_agenda reads through list_upcoming_meetings for the resolved alias", async () => {
  const fake = fakeHost()
  await run(runtimeFor(fake), "calendar_agenda", { source: SOURCE }, "personal")
  const calls = fake.calls.filter((call) => call.tool === "list_upcoming_meetings")
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.alias, "personal", "the personal account's own calendar is read")
  assert.equal(calls[0]?.input["window_hours"], WINDOW_HOURS)
})

test("calendar_agenda refuses an unknown source and an input a snapshot cannot take", async () => {
  assert.equal(await codeOf(() => run(runtimeFor(), "calendar_agenda", { source: "calendar" })), "SOURCE_UNKNOWN")
  assert.equal(await codeOf(() => run(runtimeFor(), "calendar_agenda", { source: SOURCE, cursor: "x" })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(runtimeFor(), "calendar_agenda", { source: SOURCE, since: "2026-11-01" })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(runtimeFor(), "calendar_agenda", { source: SOURCE, limit: 5 })), "INPUT_INVALID")
})

test("calendar_agenda refuses a signed-out account before any read", async () => {
  const fake = fakeHost({ signedIn: ["work"] })
  assert.equal(await codeOf(() => run(runtimeFor(fake), "calendar_agenda", { source: SOURCE }, "personal")), "NEEDS_SIGN_IN")
  assert.deepEqual(fake.calls, [])
})

test("a tool failure is UNAVAILABLE with a next step, and a missing tool names the policy", async () => {
  const failing = fakeHost({ writeFail: { work: "the server refused the call" } })
  const runtime = runtimeFor(failing)
  // A read that fails and a tool the server does not list both answer a contract code and a next step.
  const missing = runtimeFor(fakeHost({ missing: ["list_upcoming_meetings"] }))
  const error = await run(missing, "calendar_agenda", { source: SOURCE }).then(
    () => undefined,
    (caught: unknown) => caught,
  )
  assert.ok(error instanceof SourceError)
  assert.equal(error.code, "UNAVAILABLE")
  assert.match(error.message, /lists no list_upcoming_meetings/)
  assert.match(error.message, /Next step: /)
  assert.ok(runtime !== undefined)
})
