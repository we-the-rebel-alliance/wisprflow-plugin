/**
 * What Wispr Flow's write tools answer.
 *
 * Each write answers a JSON object whose fields name what happened: an outcome word (`added`, `already_in_folder`,
 * `stopped`), the ids the change made, and the counts its own description promises (`added_count`, `removed_count`).
 * This module reads those facts and nothing else: no note text, no meeting title and no folder name from a write answer
 * reaches a method's output, and an outcome that is not a plain lowercase word is left out rather than repeated.
 */
import { resultData } from "./meetings.ts"

/** The facts a write answer may carry: a word, the identifiers the change made, and its counts. */
interface WriteFacts {
  readonly outcome?: string
  readonly meetingID?: string
  readonly folderID?: string
  readonly ruleID?: string
  readonly newID?: string
  readonly added?: number
  readonly removed?: number
  readonly already?: boolean
}

/** A word or an identifier, as Wispr Flow writes one: no whitespace, no markup, no control characters. */
const WORD = /^[a-z][a-z0-9_]{0,63}$/
const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,200}$/

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * The answer as an object. The provider hands a write's answer over already read (its `resultData`), so a plain object
 * is the answer itself; a raw tool result's `output` or JSON text is read here too, for a caller that passes one on.
 */
function objectOf(result: unknown): Record<string, unknown> | undefined {
  if (record(result) && !("output" in result) && !("content" in result)) return result
  const data = resultData(result as { readonly output?: unknown; readonly content?: unknown })
  return record(data) ? data : undefined
}

const word = (value: unknown): string | undefined => (typeof value === "string" && WORD.test(value) ? value : undefined)
const identifier = (value: unknown): string | undefined => (typeof value === "string" && IDENTIFIER.test(value) ? value : undefined)
const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : undefined

/** The fresh id an answer names, under the two names a create uses for any object it makes. */
const madeID = (answer: Record<string, unknown>): string | undefined => identifier(answer["id"]) ?? identifier(answer["new_id"])

/**
 * The series rule an answer names: `rule_id`, or one fresh id. It never reads `folder_id`: a series answer carries the
 * folder it filed into as well, and taking that for the rule would name the folder as the rule.
 */
const madeRuleID = (answer: Record<string, unknown>): string | undefined =>
  identifier(answer["rule_id"]) ?? identifier(answer["id"]) ?? identifier(answer["new_id"])

/** The outcome word, identifiers and counts a write answer names; every absent field stays absent. */
export function writeFacts(result: unknown): WriteFacts {
  const answer = objectOf(result)
  if (answer === undefined) return {}
  const outcome = word(answer["outcome"] ?? answer["status"] ?? answer["result"])
  const meetingID = identifier(answer["meeting_id"])
  const folderID = identifier(answer["folder_id"])
  const ruleID = madeRuleID(answer)
  const newID = madeID(answer)
  const added = count(answer["added_count"])
  const removed = count(answer["removed_count"])
  // `already_*` booleans are the server's own "nothing changed" words: the write succeeded and changed nothing.
  const already = answer["already_in_folder"] === true || answer["already_present"] === true || answer["already_on"] === true ? true : undefined
  return {
    ...(outcome === undefined ? {} : { outcome }),
    ...(meetingID === undefined ? {} : { meetingID }),
    ...(folderID === undefined ? {} : { folderID }),
    ...(ruleID === undefined ? {} : { ruleID }),
    ...(newID === undefined ? {} : { newID }),
    ...(added === undefined ? {} : { added }),
    ...(removed === undefined ? {} : { removed }),
    ...(already === undefined ? {} : { already }),
  }
}
