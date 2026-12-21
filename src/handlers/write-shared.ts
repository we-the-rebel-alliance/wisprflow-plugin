/**
 * The requests the eight Wispr Flow writes share: one meeting's reference, one folder's reference, a person's text, a
 * folder's name and a series scope, with the refusal each bad value earns.
 *
 * Every request is checked twice. The host's schema check runs first for an agent's tool call; this module checks
 * again, because a preview must refuse a request it cannot describe, and because the commit reads its request from
 * the plan rather than from the caller. Nothing here calls Wispr Flow: a preview writes nothing at all.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

/**
 * The most characters a meeting id or a folder id takes. Wispr Flow writes its own opaque ids; the server never states
 * a limit, so this bound keeps a plan small and a refusal clear.
 */
const ID_MAX = 200

/** A person's text, as one of the methods takes it: no control characters beyond a newline, and a bounded length. */
const CONTROL = /[\p{Cc}\u2028\u2029]/gu
/** The same, but a newline is kept: a note or a replacement is Markdown, and a heading starts its own line. */
const PROSE_CONTROL = /(?!\n)[\p{Cc}\u2028\u2029]/gu

/** A request the preview's own checks refuse, beyond the method's JSON Schema. */
export function invalidRequest(what: string, next: string): SourceError {
  return new SourceError({ code: "INPUT_INVALID", what, next })
}

/** The fields one request may carry, checked against the method's own set. */
export function extraFields(input: Readonly<Record<string, unknown>>, allowed: readonly string[]): string[] {
  return Object.keys(input).filter((key) => !allowed.includes(key))
}

/** An opaque provider id: not empty, bounded, and never whitespace, control characters or a URL. */
function reference(value: unknown, field: string, next: string): string {
  const ref = typeof value === "string" ? value.trim() : ""
  if (ref === "" || ref.length > ID_MAX || /\p{Cc}/u.test(ref) || /\s/.test(ref)) {
    throw invalidRequest(`${field} is not an id Wispr Flow writes`, next)
  }
  return ref
}

/** A meeting id, from `search_meetings`, `get_meeting` or an event's own id. */
export function meetingReference(value: unknown, field = "meeting_id"): string {
  return reference(value, field, "Pass a meeting id from Wispr Flow's own meeting tools, such as the id search_meetings answered.")
}

/** A calendar id, from `list_upcoming_meetings`, `search_calendar_events` or `resolve_calendar_link`. */
export function calendarReference(value: unknown, field = "calendar_id"): string {
  return reference(value, field, "Pass a calendar id from list_upcoming_meetings, search_calendar_events or resolve_calendar_link.")
}

/** A folder id, from `list_folders` or the folder `create_folder` answered. */
export function folderReference(value: unknown, field = "folder_id"): string {
  return reference(value, field, "Pass a folder id from list_folders, or the folder_id create_folder answered.")
}

/** A series rule id, from `list_series_rules` or `add_series_to_folder`. */
export function ruleReference(value: unknown, field = "rule_id"): string {
  return reference(value, field, "Pass a rule id from list_series_rules, or commit the plan add_series_to_folder answered.")
}

/** A folder's name: one line, 1 to 200 characters, as `create_folder` and `rename_folder` take it. */
export function folderName(value: unknown, max: number, field = "name"): string {
  const text = typeof value === "string" ? value.replace(CONTROL, " ").replace(/\s+/g, " ").trim() : ""
  if (text === "") throw invalidRequest(`${field} is empty`, `Pass a ${field} of 1 to ${max} characters.`)
  if (text.length > max) {
    throw invalidRequest(`${field} is ${text.length} characters, over ${max}`, `Shorten the ${field} to at most ${max} characters.`)
  }
  return text
}

/**
 * A person's text: its length is checked, and its characters are kept as written apart from control characters, with a
 * newline kept because the text is Markdown. An empty string is refused for an addition, and allowed for a replacement
 * that deletes a passage.
 */
export function prose(value: unknown, max: number, field: string, allowEmpty = false): string {
  if (typeof value !== "string") throw invalidRequest(`${field} is not text`, `Pass ${field} as text of ${allowEmpty ? "0" : "1"} to ${max} characters.`)
  const text = value.replace(/\r\n/g, "\n").replace(PROSE_CONTROL, "")
  const trimmed = text.trim()
  if (!allowEmpty && trimmed === "") throw invalidRequest(`${field} is empty`, `Pass ${field} of 1 to ${max} characters.`)
  if (text.length > max) {
    throw invalidRequest(`${field} is ${text.length} characters, over ${max}`, `Send less text, at most ${max} characters in one ${field}.`)
  }
  return text
}

/** Whether a value is one of a closed list of words. */
export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw invalidRequest(`${field} is not one of ${allowed.join(", ")}`, `Pass ${field} as one of ${allowed.join(", ")}.`)
  }
  return value as T
}
