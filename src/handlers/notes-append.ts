/**
 * `plan_notes_append` and `commit_notes_append`: preview and commit adding Markdown to one meeting's notes.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks the meeting, whether that meeting is named by a
 * meeting id or a calendar id, and the text, and answers the passage a person will add. The commit takes only the
 * `planId`, runs `add_to_meeting_notes` for the account its plan was made for, and tells every app the meetings source
 * changed. Existing notes are never changed: the text is added at the end, and the server itself refuses a repeat.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { identityCapture, recheckBinding } from "./folder-target.ts"
import { calendarReference, extraFields, invalidRequest, meetingReference, prose } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const TEXT_MAX = 16_384
const ALLOWED = ["meeting_id", "calendar_id", "text"] as const

/** The request the preview checks and the commit runs. */
interface NotesAppendRequest {
  readonly meetingID?: string
  readonly calendarID?: string
  readonly text: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["text"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A past meeting's id from search_meetings or get_meeting. Omit when using calendar_id." },
    calendar_id: { title: "Calendar event", type: "string", minLength: 1, maxLength: 200, description: "An upcoming event's calendar_id from list_upcoming_meetings or search_calendar_events. Omit when using meeting_id." },
    text: { title: "Text", type: "string", minLength: 1, maxLength: TEXT_MAX, description: "The Markdown to add at the end of the notes; start with a brief heading such as ## Prep." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "text", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    calendar_id: { title: "Calendar event", type: "string" },
    text: { title: "Characters added", type: "integer", minimum: 1, maximum: TEXT_MAX },
    added_text: { title: "Text to add", type: "string", maxLength: TEXT_MAX },
    outcome: { title: "Outcome", type: "string" },
    already_present: { title: "Already present", type: "boolean" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_notes_append" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: UNTRUSTED },
    request: INPUT,
    recheck: { type: "object", additionalProperties: true },
  },
} as const

const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["account", "output", "trust"],
  properties: { account: { type: "string" }, output: OUTPUT, trust: { type: "string", const: UNTRUSTED } },
} as const

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): NotesAppendRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id, calendar_id and text.")
  const meetingID = raw.meeting_id === undefined ? undefined : meetingReference(raw.meeting_id)
  const calendarID = raw.calendar_id === undefined ? undefined : calendarReference(raw.calendar_id)
  if (meetingID === undefined && calendarID === undefined) {
    throw invalidRequest("the request names no meeting", "Pass meeting_id for a past meeting, or calendar_id for an upcoming one.")
  }
  if (meetingID !== undefined && calendarID !== undefined) {
    throw invalidRequest("the request names both a meeting and a calendar event", "Pass meeting_id or calendar_id, never both.")
  }
  const text = prose(raw.text, TEXT_MAX, "text")
  return { ...(meetingID === undefined ? {} : { meetingID }), ...(calendarID === undefined ? {} : { calendarID }), text }
}

/** The same request as Wispr Flow's `add_to_meeting_notes` input. */
function toolInput(request: NotesAppendRequest): Record<string, unknown> {
  return { ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }), ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }), text: request.text }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): NotesAppendRequest {
  return parseRequest(plannedRequest(call, "commit_notes_append"))
}

/** `plan_notes_append`: preview adding Markdown to one meeting's notes, without writing. */
export function planNotesAppendHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview appending Markdown to one Wispr Flow meeting's notes; inputs meeting_id or calendar_id, and text of 1-16384 characters. Writes nothing and answers the planId commit_notes_append commits. Use only for Wispr Flow when asked; not Granola, Plaud or GWS Calendar.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const target = request.meetingID === undefined ? `the calendar event ${request.calendarID ?? ""}` : `the meeting ${request.meetingID}`
      const recheck = await identityCapture(runtime, call)
      return planAnswer(
        "commit_notes_append",
        call.account,
        {
          account: call.account,
          ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
          ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
          text: request.text.length,
          added_text: request.text,
          trust: UNTRUSTED,
        },
        { ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }), ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }), text: request.text },
        [
          `Append ${request.text.length} characters to the end of the notes of ${target}.`,
          `The exact text being added: "${oneLine(request.text, 220)}" (also in output.added_text).`,
          "Existing text is not changed; resending the same text is a no-op (already_present: true), and the text appears on the person's devices after sync.",
          "This change is local to the account and has no undo action in this plugin.",
        ],
        recheck,
      )
    },
  }
}

/** `commit_notes_append`: add the planned text with `add_to_meeting_notes`. */
export function commitNotesAppendHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_notes_append: append its exact text to the same Wispr Flow meeting's notes and account; input planId only. Runs add_to_meeting_notes once. Wispr Flow only, not Granola, Plaud or GWS Calendar.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const verify = () => recheckBinding(runtime, call, "commit_notes_append")
      await verify()
      const facts = writeFacts(await runtime.provider.call({ account: call.account, tool: "add_to_meeting_notes", request: toolInput(request), call, verify }))
      await announceChanged(call, "notes-append")
      return commitAnswer(call.account, {
        account: call.account,
        ...(request.meetingID === undefined ? {} : { meeting_id: facts.meetingID ?? request.meetingID }),
        ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
        text: request.text.length,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        ...(facts.already === true ? { already_present: true } : {}),
        trust: UNTRUSTED,
      })
    },
  }
}
