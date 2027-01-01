/**
 * Deterministic local meeting answer formatter.
 *
 * This public package entry (`@we-the-rebel-alliance/wisprflow-plugin/answer`) takes one `events_list` meeting, an
 * explicit viewer IANA time zone and an optional exact `view_transcript` source. It renders a plain-text answer with
 * the local date, local clock, UTC offset, the meeting's share link, the provider summary labelled as a summary, and
 * exact `view_transcript` text only when that source matches the same meeting and account. Raw UTC is exposed only in
 * the structured `occurredAtUtc` field, never in the displayed text.
 *
 * The local runtime's Node Intl/ICU tzdb is the time-zone oracle: no static IANA table is embedded, and a runtime
 * without Intl.DateTimeFormat or its time-zone data returns an explicit unavailable result. It is a pure function: no
 * network, file, environment, logging, credential, timer or global write. All meeting, summary and transcript strings
 * are screened with the plugin's existing secret guard and unsafe controls are refused; accepted text is JSON-quoted
 * in the rendered answer so labels cannot be forged, while structured fields preserve the exact text.
 */
import { EVENT_LIMITS, secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"

/** One UTC instant parsed from the provider's event `occurred_at` string. */
interface UtcInstant {
  readonly text: string
  readonly ms: number
}

/** Input meeting event, shaped like one event from this plugin's `events_list` page. */
interface MeetingEventInput {
  readonly source?: unknown
  readonly account?: unknown
  readonly external_id?: unknown
  readonly kind?: unknown
  readonly occurred_at?: unknown
  readonly title?: unknown
  readonly text?: unknown
  readonly sections?: unknown
  readonly url?: unknown
  readonly labels?: unknown
  readonly ids?: unknown
}

/** Explicit transcript source supplied by the caller, normally from a vendor `get_meeting` + `view_transcript` read. */
interface TranscriptInput {
  readonly source?: unknown
  readonly account?: unknown
  readonly meeting_id?: unknown
  readonly text?: unknown
}

/** Input to `formatMeetingAnswer`. */
interface MeetingAnswerInput {
  readonly event: MeetingEventInput
  readonly viewerTimeZone: unknown
  readonly transcript?: TranscriptInput | null
}

type TranscriptUnavailableReason =
  | "missing_view_transcript"
  | "wrong_transcript_source"
  | "view_transcript_conflict"
  | "invalid_view_transcript"

interface TranscriptAvailable {
  readonly status: "available"
  readonly source: "view_transcript"
  readonly account: string
  readonly meetingId: string
  readonly text: string
}

interface TranscriptUnavailable {
  readonly status: "unavailable"
  readonly reason: TranscriptUnavailableReason
}

type TranscriptAnswer = TranscriptAvailable | TranscriptUnavailable

interface MeetingAnswer {
  readonly text: string
  readonly account: string
  readonly meetingId: string
  readonly title: string
  readonly occurredAtUtc: string
  readonly viewerTimeZone: string
  readonly localDate: string
  readonly localTime: string
  readonly utcOffset: string
  readonly shareLink: string | null
  readonly summary: { readonly kind: "summary"; readonly text: string }
  readonly transcript: TranscriptAnswer
}

type ErrorCode = "INVALID_TIME_ZONE" | "TIME_ZONE_UNAVAILABLE" | "INVALID_UTC_TIMESTAMP" | "INVALID_EVENT" | "UNSAFE_INPUT"

type FormatMeetingAnswerResult =
  | { readonly ok: true; readonly answer: MeetingAnswer }
  | {
      readonly ok: false
      readonly error: {
        readonly code: ErrorCode
        readonly what: string
        readonly next: string
      }
    }

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const pad2 = (value: number) => String(value).padStart(2, "0")
const pad3 = (value: number) => String(value).padStart(3, "0")
const floorDiv = (value: number, divisor: number) => Math.floor(value / divisor)

/** Days since 1970-01-01 for a proleptic Gregorian date (month 1 to 12). */
function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = floorDiv(adjustedYear, 400)
  const yearOfEra = adjustedYear - era * 400
  const dayOfYear = floorDiv(153 * (month + (month > 2 ? -3 : 9)) + 2, 5) + day - 1
  const dayOfEra = yearOfEra * 365 + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100) + dayOfYear
  return era * 146_097 + dayOfEra - 719_468
}

/** Proleptic Gregorian date for days since 1970-01-01. */
function civilFromDays(days: number): { readonly year: number; readonly month: number; readonly day: number } {
  const shifted = days + 719_468
  const era = floorDiv(shifted, 146_097)
  const dayOfEra = shifted - era * 146_097
  const yearOfEra = floorDiv(dayOfEra - floorDiv(dayOfEra, 1_460) + floorDiv(dayOfEra, 36_524) - floorDiv(dayOfEra, 146_096), 365)
  let year = yearOfEra + era * 400
  const dayOfYear = dayOfEra - (365 * yearOfEra + floorDiv(yearOfEra, 4) - floorDiv(yearOfEra, 100))
  const monthPrime = floorDiv(5 * dayOfYear + 2, 153)
  const day = dayOfYear - floorDiv(153 * monthPrime + 2, 5) + 1
  const month = monthPrime + (monthPrime < 10 ? 3 : -9)
  year += month <= 2 ? 1 : 0
  return { year, month, day }
}

const utcMs = (year: number, month: number, day: number, hour: number, minute: number, second = 0, millisecond = 0): number =>
  daysFromCivil(year, month, day) * DAY + (hour * HOUR + minute * MINUTE + second * 1_000 + millisecond)

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const roundTrip = civilFromDays(daysFromCivil(year, month, day))
  return roundTrip.year === year && roundTrip.month === month && roundTrip.day === day
}

const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?Z$/

function parseUtc(value: unknown): UtcInstant | undefined {
  if (typeof value !== "string" || value.length > 64) return undefined
  const match = ISO_UTC.exec(value)
  if (match === null) return undefined
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = match[6] === undefined ? 0 : Number(match[6])
  const millisecond = match[7] === undefined ? 0 : Number(match[7].slice(0, 3).padEnd(3, "0"))
  if (!validDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return undefined
  return { text: value, ms: utcMs(year, month, day, hour, minute, second, millisecond) }
}

/** Unicode Bidi_Control characters, including directional marks, embeddings, overrides and isolates. */
const BIDI_CONTROLS: ReadonlySet<number> = new Set([
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
])

function hasUnsafeControl(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || BIDI_CONTROLS.has(code)) return true
  }
  return false
}

/** Unsafe text is refused before it can be rendered or copied into an error. */
function unsafeText(value: string): boolean {
  return secretKinds(value).length > 0 || hasUnsafeControl(value)
}

function safeReference(value: unknown, max: number): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > max) return undefined
  if (/\s|\p{Cc}/u.test(value) || unsafeText(value)) return undefined
  return value
}

/** Only genuine https Wispr Flow note share URLs on the vendor's share host are rendered. */
function safeShareLink(value: string): boolean {
  if (value.length > EVENT_LIMITS.url || /\s|\\/u.test(value)) return false
  if (!/^https:\/\/notes\.wisprflow\.ai\/shared\/[^\s\\]+$/u.test(value)) return false
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "notes.wisprflow.ai" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.port === "" &&
      parsed.pathname.startsWith("/shared/") &&
      parsed.pathname.length > "/shared/".length
    )
  } catch {
    return false
  }
}

interface LocalZoneResult {
  readonly localDate: string
  readonly localTime: string
  readonly utcOffset: string
}

function localZone(instant: UtcInstant, viewerTimeZone: string): LocalZoneResult | "TIME_ZONE_UNAVAILABLE" | "INVALID_TIME_ZONE" {
  const intl = (globalThis as { readonly Intl?: { readonly DateTimeFormat?: unknown } }).Intl
  const DateTimeFormat = intl?.DateTimeFormat
  if (typeof DateTimeFormat !== "function") return "TIME_ZONE_UNAVAILABLE"
  if (/^[+\-\u2212]/u.test(viewerTimeZone)) return "INVALID_TIME_ZONE"
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new (DateTimeFormat as typeof Intl.DateTimeFormat)("en-US", {
      timeZone: viewerTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    })
  } catch {
    return "INVALID_TIME_ZONE"
  }
  let parts: Intl.DateTimeFormatPart[]
  try {
    const resolved = formatter.resolvedOptions().timeZone
    // Intl also accepts fixed numeric offsets such as "-05:00"; this entry accepts only the runtime's IANA zone names.
    if (typeof resolved !== "string" || resolved === "" || /^[+\-\u2212]/u.test(resolved)) return "INVALID_TIME_ZONE"
    parts = formatter.formatToParts(new Date(instant.ms))
  } catch {
    return "INVALID_TIME_ZONE"
  }
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? ""
  const year = Number(part("year"))
  const month = Number(part("month"))
  const day = Number(part("day"))
  const hour = Number(part("hour"))
  const minute = Number(part("minute"))
  const second = Number(part("second"))
  const zoneName = part("timeZoneName")
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    zoneName === ""
  ) {
    return "INVALID_TIME_ZONE"
  }
  const offsetMatch = /^(?:GMT|UTC)(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(zoneName)
  if (offsetMatch === null) return "INVALID_TIME_ZONE"
  const offsetSign = offsetMatch[1] === "-" ? "-" : "+"
  const offsetHours = offsetMatch[2] ?? "00"
  const offsetMinutes = offsetMatch[3] ?? "00"
  const offsetSeconds = offsetMatch[4] === undefined || offsetMatch[4] === "00" ? "" : `:${offsetMatch[4]}`
  const utcOffset = `UTC${offsetSign}${offsetHours}:${offsetMinutes}${offsetSeconds}`
  const millisecond = ((instant.ms % 1_000) + 1_000) % 1_000
  const localTime =
    `${pad2(hour)}:${pad2(minute)}` +
    (second !== 0 || millisecond !== 0 ? `:${pad2(second)}` : "") +
    (millisecond !== 0 ? `.${pad3(millisecond)}` : "")
  return {
    localDate: `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`,
    localTime,
    utcOffset,
  }
}

function transcriptAnswer(account: string, meetingId: string, raw: TranscriptInput | null | undefined): TranscriptAnswer {
  if (raw === undefined || raw === null) return { status: "unavailable", reason: "missing_view_transcript" }
  if (!record(raw)) return { status: "unavailable", reason: "invalid_view_transcript" }
  if (raw.source !== "view_transcript") return { status: "unavailable", reason: "wrong_transcript_source" }
  if (raw.account !== account || raw.meeting_id !== meetingId) return { status: "unavailable", reason: "view_transcript_conflict" }
  if (typeof raw.text !== "string" || raw.text.trim() === "") return { status: "unavailable", reason: "invalid_view_transcript" }
  return { status: "available", source: "view_transcript", account, meetingId, text: raw.text }
}

const TRANSCRIPT_REASON_TEXT: Readonly<Record<TranscriptUnavailableReason, string>> = {
  missing_view_transcript: "view_transcript text was not provided; the summary and the transcript flag are not a transcript",
  wrong_transcript_source: "the supplied transcript source is not view_transcript",
  view_transcript_conflict: "the supplied view_transcript source names another meeting or account",
  invalid_view_transcript: "the supplied view_transcript text is invalid or empty",
}

const failure = (code: ErrorCode, what: string, next: string): FormatMeetingAnswerResult => ({ ok: false, error: { code, what, next } })

/** Render one meeting answer locally, or return an explicit refusal for an invalid zone, timestamp, event or unsafe input. */
export function formatMeetingAnswer(input: MeetingAnswerInput): FormatMeetingAnswerResult {
  try {
    if (!record(input)) return failure("INVALID_EVENT", "the formatter input is not an object", "Pass an event, an explicit viewer IANA time zone and an optional view_transcript source.")
    const event = input.event
    if (!record(event)) return failure("INVALID_EVENT", "the meeting event is not an object", "Pass one event from events_list.")
    if (event.source !== "wisprflow" || event.kind !== "meeting") {
      return failure("INVALID_EVENT", "the event is not a wisprflow meeting event", "Pass one unmodified meeting event from events_list.")
    }
    if ((typeof event.account === "string" && unsafeText(event.account)) || (typeof event.external_id === "string" && unsafeText(event.external_id))) {
      return failure("UNSAFE_INPUT", "the meeting event identity contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
    }
    if (record(event.ids) && typeof event.ids.meetingId === "string" && unsafeText(event.ids.meetingId)) {
      return failure("UNSAFE_INPUT", "the meeting event identity contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
    }
    const account = safeReference(event.account, 100)
    if (account === undefined) {
      return failure("INVALID_EVENT", "the meeting event has no valid account alias", "Pass one unmodified event from events_list with its resolved account alias.")
    }
    const meetingId = safeReference(event.external_id, 200)
    if (meetingId === undefined || !record(event.ids) || event.ids.meetingId !== meetingId) {
      return failure("INVALID_EVENT", "the meeting event has no valid matching meeting id", "Pass one unmodified event from events_list.")
    }
    const instant = parseUtc(event.occurred_at)
    if (instant === undefined) {
      return failure("INVALID_UTC_TIMESTAMP", "the meeting event's occurred_at is not a valid UTC timestamp", "Pass one unmodified event from events_list with its occurred_at timestamp.")
    }
    if (typeof event.title !== "string" || typeof event.text !== "string") {
      return failure("INVALID_EVENT", "the meeting event has no string title or summary text", "Pass one unmodified event from events_list.")
    }
    if (event.title.length > EVENT_LIMITS.title || event.text.length > EVENT_LIMITS.text) {
      return failure("INVALID_EVENT", "the meeting event title or summary exceeds the contract limits", "Pass one unmodified event from events_list.")
    }
    if (unsafeText(event.title) || unsafeText(event.text)) {
      return failure("UNSAFE_INPUT", "the meeting event contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
    }
    let summary = event.text
    if (event.sections !== undefined) {
      if (
        !Array.isArray(event.sections) ||
        event.sections.length === 0 ||
        event.sections.length > EVENT_LIMITS.sections ||
        event.text.length === 0
      ) {
        return failure("INVALID_EVENT", "the meeting event has an invalid sections list", "Pass one unmodified event from events_list.")
      }
      for (const [index, row] of event.sections.entries()) {
        if (!record(row) || typeof row.heading !== "string" || typeof row.text !== "string") {
          return failure("INVALID_EVENT", "the meeting event has an invalid section row", "Pass one unmodified event from events_list.")
        }
        if (unsafeText(row.heading) || unsafeText(row.text)) {
          return failure("UNSAFE_INPUT", "the meeting event contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
        }
        if (row.heading !== `Summary (part ${index + 2})`) {
          return failure("INVALID_EVENT", "the meeting event has a section that is not the next ordered Summary part", "Pass one unmodified event from events_list.")
        }
        const keys = Object.keys(row)
        if (keys.length !== 2 || !keys.includes("heading") || !keys.includes("text") || row.text.length === 0 || row.text.length > EVENT_LIMITS.text) {
          return failure("INVALID_EVENT", "the meeting event has an invalid section row", "Pass one unmodified event from events_list.")
        }
        summary += row.text
      }
    }
    if (unsafeText(summary)) {
      return failure("UNSAFE_INPUT", "the meeting summary contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
    }
    if (event.labels !== undefined) {
      if (!Array.isArray(event.labels) || event.labels.some((label) => typeof label !== "string" || unsafeText(label))) {
        return failure("UNSAFE_INPUT", "the meeting event labels are invalid or unsafe", "Pass one unmodified event from events_list.")
      }
    }
    let shareLink: string | null = null
    if (event.url !== undefined && event.url !== null) {
      if (typeof event.url !== "string") {
        return failure("INVALID_EVENT", "the meeting event has an invalid share link", "Pass one unmodified event from events_list.")
      }
      if (unsafeText(event.url)) {
        return failure("UNSAFE_INPUT", "the meeting share link contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
      }
      if (event.url.trim() === "") {
        shareLink = null
      } else {
        if (!safeShareLink(event.url)) {
          return failure("INVALID_EVENT", "the meeting share link is not a genuine https Wispr Flow share URL", "Pass one unmodified event from events_list, or omit its share link.")
        }
        shareLink = event.url
      }
    }
    const rawTranscript = input.transcript
    if (rawTranscript !== undefined && rawTranscript !== null) {
      if (!record(rawTranscript)) return failure("UNSAFE_INPUT", "the transcript source is not a valid object", "Pass a view_transcript source object with source, account, meeting_id and text.")
      for (const field of [rawTranscript.source, rawTranscript.account, rawTranscript.meeting_id, rawTranscript.text]) {
        if (typeof field === "string" && unsafeText(field)) {
          return failure("UNSAFE_INPUT", "the transcript source contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
        }
      }
    }
    const zoneInput = input.viewerTimeZone
    if (typeof zoneInput !== "string" || zoneInput.length === 0 || zoneInput.length > 100) {
      return failure("INVALID_TIME_ZONE", "the viewer time zone is not a valid IANA time-zone string", "Pass an explicit IANA time zone the local Node runtime supports, such as America/New_York.")
    }
    if (unsafeText(zoneInput) || /\p{Cc}|\s/u.test(zoneInput)) {
      return failure("UNSAFE_INPUT", "the viewer time zone contains unsafe characters", "Pass an explicit IANA time zone without secrets, controls or whitespace.")
    }
    const viewerTimeZone = zoneInput
    const zone = localZone(instant, viewerTimeZone)
    if (zone === "TIME_ZONE_UNAVAILABLE") {
      return failure(
        "TIME_ZONE_UNAVAILABLE",
        "the local Node runtime does not provide Intl.DateTimeFormat time-zone data",
        "Run the formatter in a supported local Node runtime with full ICU time-zone data; do not guess the local time or offset.",
      )
    }
    if (zone === "INVALID_TIME_ZONE") {
      return failure("INVALID_TIME_ZONE", "the viewer time zone is not supported by the local Node runtime", "Pass an explicit IANA time zone the local Node runtime supports.")
    }
    const transcript = transcriptAnswer(account, meetingId, rawTranscript)
    if (transcript.status === "available" && unsafeText(transcript.text)) {
      return failure("UNSAFE_INPUT", "the transcript text contains a secret or control characters that cannot be rendered", "Remove the unsafe input or secret before formatting.")
    }
    const title = event.title === "" ? "(untitled)" : event.title
    const lines = [
      `Meeting: ${JSON.stringify(title)} (${JSON.stringify(meetingId)})`,
      `Account: ${JSON.stringify(account)}`,
      `Viewer time zone: ${JSON.stringify(viewerTimeZone)}`,
      `Local date: ${zone.localDate}`,
      `Local time: ${zone.localTime}`,
      `UTC offset: ${zone.utcOffset}`,
      `Share link: ${shareLink === null ? "unavailable (the meeting event has no share link)" : JSON.stringify(shareLink)}`,
      `Summary (not a transcript): ${JSON.stringify(summary)}`,
      transcript.status === "available"
        ? `Transcript (view_transcript): ${JSON.stringify(transcript.text)}`
        : `Transcript: unavailable (${transcript.reason}: ${TRANSCRIPT_REASON_TEXT[transcript.reason]})`,
    ]
    return {
      ok: true,
      answer: {
        text: lines.join("\n"),
        account,
        meetingId,
        title,
        occurredAtUtc: instant.text,
        viewerTimeZone,
        localDate: zone.localDate,
        localTime: zone.localTime,
        utcOffset: zone.utcOffset,
        shareLink,
        summary: { kind: "summary", text: summary },
        transcript,
      },
    }
  } catch {
    return failure("INVALID_EVENT", "the formatter input could not be read safely", "Pass the documented plain object input without hostile properties.")
  }
}
