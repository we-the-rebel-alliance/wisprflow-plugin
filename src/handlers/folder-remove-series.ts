/**
 * `plan_folder_remove_series` and `commit_folder_remove_series`: preview and commit stopping one series rule, and
 * optionally taking out the meetings it filed.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks the rule id, or the folder and one meeting in the
 * series, and what happens to the meetings already filed, and answers the rule a person will stop. The commit takes only
 * the `planId`, runs `stop_adding_series_to_folder` for the account its plan was made for, and tells every app the
 * meetings source changed. The meetings stay in the folder unless the person asks for them to go, so the default action
 * is reversible.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { calendarReference, extraFields, folderReference, invalidRequest, meetingReference, oneOf, ruleReference } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const PAST = ["keep", "remove_added", "remove_all"] as const
const ALLOWED = ["rule_id", "folder_id", "meeting_id", "calendar_id", "past_meetings"] as const

/** The request the preview checks and the commit runs. */
interface FolderRemoveSeriesRequest {
  readonly ruleID?: string
  readonly folderID?: string
  readonly meetingID?: string
  readonly calendarID?: string
  readonly pastMeetings: (typeof PAST)[number]
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  properties: {
    rule_id: { title: "Series rule", type: "string", minLength: 1, maxLength: 200, description: "A rule id from list_series_rules, or the rule_id commit_folder_add_series answered. Omit every other id." },
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "The folder the series is being added to. Omit when using rule_id." },
    meeting_id: { title: "Meeting in the series", type: "string", minLength: 1, maxLength: 200, description: "One of the user's own meetings in the series. Omit when using calendar_id or rule_id." },
    calendar_id: { title: "Calendar event in the series", type: "string", minLength: 1, maxLength: 200, description: "One of the user's calendar events in the series. Omit when using meeting_id or rule_id." },
    past_meetings: {
      title: "Meetings already filed",
      type: "string",
      enum: PAST,
      default: "keep",
      description: "keep leaves them in the folder. remove_added also takes out the user's meetings of the series filed since the rule was set. remove_all also takes out every meeting of the series the user ever added, ones filed by hand included.",
    },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "stopped", "past_meetings", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    rule_id: { title: "Series rule", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    stopped: { title: "Rule stopped", type: "boolean" },
    removed_count: { title: "Meetings removed", type: "integer", minimum: 0 },
    unchecked_count: { title: "Meetings left unchecked", type: "integer", minimum: 0 },
    past_meetings: { title: "Meetings already filed", type: "string", enum: PAST },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_remove_series" },
    account: { type: "string" },
    output: OUTPUT,
    changes: { type: "array", maxItems: 4, items: { type: "string", minLength: 1, maxLength: 500 } },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderRemoveSeriesRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only rule_id, folder_id, meeting_id, calendar_id and past_meetings.")
  const ruleID = raw.rule_id === undefined ? undefined : ruleReference(raw.rule_id)
  const folderID = raw.folder_id === undefined ? undefined : folderReference(raw.folder_id)
  const meetingID = raw.meeting_id === undefined ? undefined : meetingReference(raw.meeting_id)
  const calendarID = raw.calendar_id === undefined ? undefined : calendarReference(raw.calendar_id)
  if (ruleID !== undefined) {
    if (folderID !== undefined || meetingID !== undefined || calendarID !== undefined) {
      throw invalidRequest("the request names a rule and another id", "Pass rule_id alone, or the folder and one meeting in its series.")
    }
  } else {
    if (folderID === undefined) throw invalidRequest("the request names no folder or rule", "Pass rule_id, or folder_id with meeting_id or calendar_id.")
    if (meetingID === undefined && calendarID === undefined) {
      throw invalidRequest("the request names no meeting in the series", "Pass meeting_id for a recorded meeting, or calendar_id for an upcoming event in the series.")
    }
    if (meetingID !== undefined && calendarID !== undefined) {
      throw invalidRequest("the request names both a meeting and a calendar event", "Pass meeting_id or calendar_id, never both.")
    }
  }
  // `remove_all` takes out meetings filed by hand, so it stays out unless a caller asks for it by name.
  const pastMeetings = raw.past_meetings === undefined ? "keep" : oneOf(raw.past_meetings, PAST, "past_meetings")
  return {
    ...(ruleID === undefined ? {} : { ruleID }),
    ...(folderID === undefined ? {} : { folderID }),
    ...(meetingID === undefined ? {} : { meetingID }),
    ...(calendarID === undefined ? {} : { calendarID }),
    pastMeetings,
  }
}

/** The same request as Wispr Flow's `stop_adding_series_to_folder` input. */
function toolInput(request: FolderRemoveSeriesRequest): Record<string, unknown> {
  return {
    ...(request.ruleID === undefined ? {} : { rule_id: request.ruleID }),
    ...(request.folderID === undefined ? {} : { folder_id: request.folderID }),
    ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
    ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
    past_meetings: request.pastMeetings,
  }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderRemoveSeriesRequest {
  return parseRequest(plannedRequest(call, "commit_folder_remove_series"))
}

/** `plan_folder_remove_series`: preview stopping one series rule, without stopping it. */
export function planFolderRemoveSeriesHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview stopping one of the user's own recurring series rules for one Wispr Flow folder, only when the user asks. It writes nothing and answers the planId commit_folder_remove_series commits. Show the folder and what happens to the meetings already filed to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const target =
        request.ruleID === undefined
          ? `the series of ${request.meetingID === undefined ? `the calendar event ${request.calendarID ?? ""}` : `the meeting ${request.meetingID}`} in the folder ${request.folderID ?? ""}`
          : `the series rule ${request.ruleID}`
      const past =
        request.pastMeetings === "keep"
          ? "The meetings already in the folder stay."
          : request.pastMeetings === "remove_added"
            ? "The user's meetings of the series filed since the rule was set are taken out; the meetings themselves are kept."
            : "Every meeting of the series the user ever filed in the folder is taken out, ones filed by hand included; the meetings themselves are kept."
      return planAnswer(
        "commit_folder_remove_series",
        call.account,
        {
          account: call.account,
          stopped: true,
          past_meetings: request.pastMeetings,
          ...(request.ruleID === undefined ? {} : { rule_id: request.ruleID }),
          ...(request.folderID === undefined ? {} : { folder_id: request.folderID }),
          trust: UNTRUSTED,
        },
        { ...(request.ruleID === undefined ? {} : { rule_id: request.ruleID }), ...(request.folderID === undefined ? {} : { folder_id: request.folderID }), ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }), ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }), past_meetings: request.pastMeetings },
        [`Stop adding new meetings of ${target} to its folder.`, past, "Only the user's own rule ends: other people's rules and their meetings stay."],
      )
    },
  }
}

/** `commit_folder_remove_series`: stop the planned rule with `stop_adding_series_to_folder`. */
export function commitFolderRemoveSeriesHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_remove_series: stop the same series rule and treat the meetings already filed the same way, as the account its plan was made for. It takes only the planId plan_folder_remove_series answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const answer = await runtime.provider.call({ account: call.account, tool: "stop_adding_series_to_folder", request: toolInput(request), call })
      const facts = writeFacts(answer)
      const record = typeof answer === "object" && answer !== null && !Array.isArray(answer) ? (answer as Record<string, unknown>) : {}
      await announceChanged(call, "folder-remove-series")
      return commitAnswer(call.account, {
        account: call.account,
        ...(facts.ruleID === undefined && request.ruleID === undefined ? {} : { rule_id: facts.ruleID ?? request.ruleID }),
        ...(facts.folderID === undefined && request.folderID === undefined ? {} : { folder_id: facts.folderID ?? request.folderID }),
        stopped: record["stopped"] === true,
        ...(facts.removed === undefined ? {} : { removed_count: facts.removed }),
        ...(typeof record["unchecked_count"] === "number" && Number.isSafeInteger(record["unchecked_count"]) && record["unchecked_count"] >= 0
          ? { unchecked_count: record["unchecked_count"] as number }
          : {}),
        past_meetings: request.pastMeetings,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}
