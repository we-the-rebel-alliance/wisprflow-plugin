/**
 * The calendar source: the user's upcoming Wispr Flow calendar events as the contract's `agenda` snapshot.
 *
 * `list_upcoming_meetings` answers the events in the next window, soonest first, and this module reads one page of them
 * into the agenda's items. An event without an id or a start is left out rather than invented, a title holding a secret
 * is left out for good, and an answer with no events list is a `SCHEMA_VIOLATION` rather than an empty agenda. Every
 * time is the provider's own UTC instant; the agenda never shifts it, so a consumer shows it in the reader's zone.
 */
import { secretKinds, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Search } from "./meetings.ts"

/** The source's name, as `calendar_agenda` takes it. */
export const SOURCE = "wisprflow"

/** The window the agenda reads: `list_upcoming_meetings` takes at most 168 hours. */
export const WINDOW_HOURS = 24
/** The most bytes of JSON one answer holds: the source's `maxBytes`. */
const MAX_BYTES = 65_536
/** The agenda registry holds 50 items. One answer returns no more. */
const MAX_ITEMS = 50
/** One page of `list_upcoming_meetings`; the agenda caps its own items far below it. */
const PAGE_SIZE = 50
/** A title is cut to the agenda's own limit, so a long one never breaks the answer. */
const TITLE_MAX = 120
const LOCATION_MAX = 120
const CALENDAR_MAX = 60
const ID_MAX = 128
const URL_MAX = 2048

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined

/** The provider's times are UTC ISO ending in Z, or an offset; a whole-day event is a date. */
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|([+-])(\d{2}):(\d{2}))$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
/** C0 and C1 control characters, which an item's text never keeps. */
const CONTROL = /\p{Cc}/gu

/** A number field of a time: its value once `within` holds, or nothing. */
function field(value: string | undefined, within: (number: number) => boolean): number | undefined {
  if (value === undefined) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) && within(number) ? number : undefined
}

/** Days in one calendar month, counting February's leap day in a year the Gregorian rule keeps. */
function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** A real calendar date: `Date.UTC` rolls a bad day over into the next month, so a round trip proves it. */
function realDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return false
  const kept = new Date(Date.UTC(year, month - 1, day))
  return kept.getUTCFullYear() === year && kept.getUTCMonth() === month - 1 && kept.getUTCDate() === day
}

/**
 * A real calendar date and time, or nothing. The pattern alone lets `2026-02-30T10:00:00Z` and `T24:00:00Z` through, so
 * this reads every field back and refuses the ones a calendar does not have: no 30 February, no hour 24, no minute 60,
 * and an offset inside a real zone.
 */
function realInstant(match: RegExpExecArray): boolean {
  const year = field(match[1], (value) => value >= 0)
  const month = field(match[2], (value) => value >= 1 && value <= 12)
  const day = field(match[3], (value) => value >= 1 && value <= 31)
  const hours = field(match[4], (value) => value >= 0 && value <= 23)
  const minutes = field(match[5], (value) => value >= 0 && value <= 59)
  const seconds = field(match[6], (value) => value >= 0 && value <= 59)
  if (year === undefined || month === undefined || day === undefined || hours === undefined || minutes === undefined || seconds === undefined) return false
  if (!realDate(year, month, day)) return false
  if (match[8] === undefined) return true
  return field(match[9], (value) => value >= 0 && value <= 23) !== undefined && field(match[10], (value) => value >= 0 && value <= 59) !== undefined
}

/** A whole-day date: the pattern, and a day the calendar keeps. */
function realDay(match: RegExpExecArray): boolean {
  const year = field(match[1], (value) => value >= 0)
  const month = field(match[2], (value) => value >= 1 && value <= 12)
  const day = field(match[3], (value) => value >= 1 && value <= 31)
  return year !== undefined && month !== undefined && day !== undefined && realDate(year, month, day)
}

/** A start or an end: the provider's ISO instant, a whole-day date, or a nested date and date-time. */
function timeOf(value: unknown): { readonly at: string; readonly allDay: boolean } | undefined {
  if (typeof value === "string") {
    const at = value.trim()
    const date = DATE.exec(at)
    if (date !== null && realDay(date)) return { at, allDay: true }
    const instant = ISO.exec(at)
    if (instant !== null && realInstant(instant)) return { at, allDay: false }
    return undefined
  }
  if (!record(value)) return undefined
  const dateTime = text(value["date_time"] ?? value["dateTime"])
  if (dateTime !== undefined) {
    const instant = ISO.exec(dateTime)
    if (instant !== null && realInstant(instant)) return { at: dateTime, allDay: false }
  }
  const date = text(value["date"])
  if (date !== undefined) {
    const day = DATE.exec(date)
    if (day !== null && realDay(day)) return { at: date, allDay: true }
  }
  return undefined
}

/** An https link without credentials and without whitespace, or nothing. */
function https(value: unknown): string | undefined {
  const candidate = text(value)
  if (candidate === undefined || /\s/.test(candidate)) return undefined
  try {
    const url = new URL(candidate)
    if (url.protocol !== "https:" || url.username || url.password) return undefined
    // A non-ASCII link expands when percent-encoded, so the bound holds on the encoded form a consumer receives.
    return url.href.length <= URL_MAX ? url.href : undefined
  } catch {
    return undefined
  }
}

/** One agenda item, as the contract's `agenda` output carries it. */
interface AgendaItem {
  readonly id: string
  readonly title: string
  readonly start: string
  readonly end?: string
  readonly allDay?: boolean
  readonly location?: string
  readonly calendar?: string
  readonly joinUrl?: string
  readonly url?: string
}

/** The snapshot a calendar read answers. */
export interface AgendaSnapshot {
  readonly account: string
  readonly data: { readonly items: readonly AgendaItem[]; readonly rangeEnd: string }
  readonly asOf: string
  readonly trust: "untrusted"
}

/** One line of at most `max` characters, control characters removed and whitespace collapsed. */
function oneLine(value: string, max: number): string {
  const clean = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

const PAGE_NEXT = "Read again; if it keeps failing, update the plugin."

function pageError(what: string): never {
  throw new SourceError({ code: "SCHEMA_VIOLATION", what: `${what}.`, next: PAGE_NEXT })
}

/** The events of a `list_upcoming_meetings` answer: its list under the name the server uses, or a bare list. */
function eventsOf(data: unknown): readonly unknown[] {
  if (Array.isArray(data)) return data
  if (!record(data)) pageError("list_upcoming_meetings did not answer a page")
  for (const key of ["events", "items", "results", "data"]) {
    const listed = data[key]
    if (Array.isArray(listed)) return listed
  }
  // A connection with no calendar answers an empty list; an answer with none of those keys is a shape this plugin does
  // not read, and inventing an empty agenda would hide it.
  return pageError("list_upcoming_meetings answered no events list")
}

/** One event as the agenda shows it, and the raw text that must hold no secret before it may be shown. */
interface ReadEvent {
  readonly item: AgendaItem
  /** The event's own text, unscreened and untruncated: every field the item shows, or is cut from. */
  readonly raw: string
}

/**
 * One event, as the agenda shows it, or undefined when it cannot be placed in time. The caller screens `raw` before
 * keeping the item: a title, place, calendar or link holding a secret is refused whole, and screening the full text
 * catches one a cut at 120 characters would split in two.
 */
function itemOf(event: unknown): ReadEvent | undefined {
  if (!record(event)) return undefined
  const id = text(event["calendar_id"] ?? event["id"] ?? event["event_id"])
  const start = timeOf(event["start_time"] ?? event["start"] ?? event["starts_at"] ?? event["start_at"])
  if (id === undefined || id.length > ID_MAX || start === undefined) return undefined
  const end = timeOf(event["end_time"] ?? event["end"] ?? event["ends_at"] ?? event["end_at"])
  const title = text(event["title"] ?? event["summary"] ?? event["name"])
  const location = text(event["location"])
  const calendar = text(event["calendar_name"] ?? event["calendar"])
  const join = https(event["conference_url"] ?? event["join_url"] ?? event["hangout_link"] ?? event["meeting_url"])
  const url = https(event["html_link"] ?? event["url"])
  return {
    item: {
      id,
      title: title === undefined ? "Untitled event" : oneLine(title, TITLE_MAX),
      start: start.at,
      ...(end === undefined || end.allDay !== start.allDay ? {} : { end: end.at }),
      ...(start.allDay ? { allDay: true } : {}),
      ...(location === undefined ? {} : { location: oneLine(location, LOCATION_MAX) }),
      ...(calendar === undefined ? {} : { calendar: oneLine(calendar, CALENDAR_MAX) }),
      ...(join === undefined ? {} : { joinUrl: join }),
      ...(url === undefined ? {} : { url }),
    },
    raw: [title ?? "", location ?? "", calendar ?? "", join ?? "", url ?? ""].join(" "),
  }
}

/**
 * One account's upcoming meetings as the agenda snapshot: `search` runs `list_upcoming_meetings` as the caller, `now`
 * fixes the clock and the window's end, and `account` is the resolved alias.
 */
export async function upcomingMeetings(search: Search, account: string, now: number): Promise<AgendaSnapshot> {
  const answer = await search({ window_hours: WINDOW_HOURS, limit: PAGE_SIZE })
  const items: AgendaItem[] = []
  for (const event of eventsOf(answer)) {
    const read = itemOf(event)
    if (read === undefined) continue
    // A title, place, calendar or link holding a secret is refused for good: an agenda has no `refused` list to hand it
    // to. The screen sees the whole event, not the cut item, so a secret across a cut is still one secret.
    if (secretKinds(read.raw).length > 0) continue
    items.push(read.item)
  }
  const kept: AgendaItem[] = items
    .sort((left, right) => Date.parse(left.start) - Date.parse(right.start) || left.id.localeCompare(right.id))
    .slice(0, MAX_ITEMS)
  const rangeEnd = new Date(now + WINDOW_HOURS * 3_600_000).toISOString()
  const asOf = new Date(now).toISOString()
  const snapshot = (): AgendaSnapshot => ({ account, data: { items: kept, rangeEnd }, asOf, trust: "untrusted" })
  // `maxBytes` holds with 50 maximal items: drop items from the end, the latest, until the answer fits.
  while (kept.length > 0 && new TextEncoder().encode(JSON.stringify(snapshot())).length > MAX_BYTES) kept.pop()
  return snapshot()
}
