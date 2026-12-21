/**
 * `plan_notes_edit` and `commit_notes_edit`: preview and commit replacing one exact passage in a meeting's notes.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks the meeting, the passage to replace and its
 * replacement, and answers what a person will change. The commit takes only the `planId`, runs `edit_meeting_notes` for
 * the account its plan was made for, and tells every app the meetings source changed. An empty replacement deletes the
 * passage, so a person can take a line out without retyping the notes.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, invalidRequest, meetingReference, prose } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const TEXT_MAX = 16_384
const ALLOWED = ["meeting_id", "old_text", "new_text"] as const

/** The request the preview checks and the commit runs. */
interface NotesEditRequest {
  readonly meetingID: string
  readonly oldText: string
  readonly newText: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "old_text", "new_text"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A meeting's id from search_meetings or get_meeting; edit_meeting_notes takes only a meeting id." },
    old_text: { title: "Old text", type: "string", minLength: 1, maxLength: TEXT_MAX, description: "The exact passage to replace, copied from the notes with enough of the surrounding text to appear only once." },
    new_text: { title: "New text", type: "string", maxLength: TEXT_MAX, description: "The replacement Markdown; an empty string deletes old_text." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "replaced", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    replaced: { title: "Characters replaced", type: "integer", minimum: 1, maximum: TEXT_MAX },
    written: { title: "Characters written", type: "integer", minimum: 0, maximum: TEXT_MAX },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_notes_edit" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 3, items: { type: "string", minLength: 1, maxLength: 500 } },
    trust: { type: "string", const: UNTRUSTED },
    request: INPUT,
  },
} as const

const COMMIT_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["account", "output", "trust"],
  properties: { account: { type: "string" }, output: OUTPUT, trust: { type: "string", const: UNTRUSTED } },
} as const

/** The request the preview's own checks accept, or the refusal it earns. */
function parseRequest(raw: Readonly<Record<string, unknown>>): NotesEditRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id, old_text and new_text.")
  const meetingID = meetingReference(raw.meeting_id)
  const oldText = prose(raw.old_text, TEXT_MAX, "old_text")
  // An empty replacement is how the server deletes a passage, so it is checked and kept as an empty string.
  const newText = prose(raw.new_text, TEXT_MAX, "new_text", true)
  return { meetingID, oldText, newText }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): NotesEditRequest {
  return parseRequest(plannedRequest(call, "commit_notes_edit"))
}

/** `plan_notes_edit`: preview replacing one passage in one meeting's notes, without writing. */
export function planNotesEditHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview replacing one exact passage in one Wispr Flow meeting's notes, or deleting it with an empty replacement, only when the user asks. It writes nothing and answers the planId commit_notes_edit commits. Show the meeting, the old passage and the new one to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const change =
        request.newText === ""
          ? `Delete ${request.oldText.length} characters from the notes of the meeting ${request.meetingID}.`
          : `Replace ${request.oldText.length} characters with ${request.newText.length} in the notes of the meeting ${request.meetingID}.`
      return planAnswer(
        "commit_notes_edit",
        call.account,
        { account: call.account, meeting_id: request.meetingID, replaced: request.oldText.length, written: request.newText.length, trust: UNTRUSTED },
        { meeting_id: request.meetingID, old_text: request.oldText, new_text: request.newText },
        [change, "The old passage appears only once in the notes, and a simultaneous edit in the app keeps the last save."],
      )
    },
  }
}

/** `commit_notes_edit`: replace the planned passage with `edit_meeting_notes`. */
export function commitNotesEditHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_notes_edit: replace the same passage in the same meeting's notes, as the account its plan was made for. It takes only the planId plan_notes_edit answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(
        await runtime.provider.call({ account: call.account, tool: "edit_meeting_notes", request: { meeting_id: request.meetingID, old_text: request.oldText, new_text: request.newText }, call }),
      )
      await announceChanged(call, "notes-edit")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        replaced: request.oldText.length,
        written: request.newText.length,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}
