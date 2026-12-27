/**
 * `plan_folder_add_series` and `commit_folder_add_series`: preview and commit adding a recurring meeting series to one
 * folder, and keeping each new recording of it filed there.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks the folder, the one meeting or calendar event
 * that names the series, and the scope the person wants, and answers the rule a person will set. The commit takes only
 * the `planId`, runs `add_series_to_folder` for the account its plan was made for, and tells every app the meetings
 * source changed. Everyone who can see a shared folder then sees the series' meetings, so the change says so; the
 * action is irreversible.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { folderCapture, folderTarget, recheckFolder } from "./folder-target.ts"
import { calendarReference, extraFields, folderReference, invalidRequest, meetingReference, oneOf } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const SCOPES = ["all", "from_this"] as const
const ALLOWED = ["folder_id", "meeting_id", "calendar_id", "scope", "confirm_external"] as const

/** The request the preview checks and the commit runs. */
interface FolderAddSeriesRequest {
  readonly folderID: string
  readonly meetingID?: string
  readonly calendarID?: string
  readonly scope: (typeof SCOPES)[number]
  readonly confirmExternal?: boolean
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["folder_id", "scope"],
  properties: {
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder id from list_folders or the folder_id create_folder answered." },
    meeting_id: { title: "Meeting in the series", type: "string", minLength: 1, maxLength: 200, description: "One of the user's own meetings in the series. Omit when using calendar_id." },
    calendar_id: { title: "Calendar event in the series", type: "string", minLength: 1, maxLength: 200, description: "One of the user's calendar events in the series, from list_upcoming_meetings or search_calendar_events. Omit when using meeting_id." },
    scope: {
      title: "Scope",
      type: "string",
      enum: SCOPES,
      description: "all: every past and future meeting in the series. from_this: the meeting or event passed and every later one.",
    },
    confirm_external: {
      title: "Confirm external folder",
      type: "boolean",
      description: "Must be true to file a series in a folder owned outside the person's company. Ask the person first after naming the folder's owner.",
    },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "folder_id", "scope", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    folder_name: { title: "Folder name", type: "string", minLength: 1, maxLength: 200 },
    audience: { title: "Audience", type: "string", minLength: 1, maxLength: 4000 },
    rule_id: { title: "Series rule", type: "string" },
    meeting_id: { title: "Meeting in the series", type: "string" },
    calendar_id: { title: "Calendar event in the series", type: "string" },
    scope: { title: "Scope", type: "string", enum: SCOPES },
    added_count: { title: "Meetings added", type: "integer", minimum: 0 },
    outcome: { title: "Outcome", type: "string" },
    already_on: { title: "Already filed", type: "boolean" },
    incomplete: { title: "Incomplete", type: "boolean" },
    incomplete_reason: { title: "Incomplete reason", type: "string", minLength: 1, maxLength: 500 },
    note: { title: "Provider note", type: "string", minLength: 1, maxLength: 500 },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_add_series" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderAddSeriesRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only folder_id, meeting_id, calendar_id, scope and optional confirm_external.")
  if (raw.confirm_external !== undefined && typeof raw.confirm_external !== "boolean") {
    throw invalidRequest("confirm_external must be a boolean", "Pass confirm_external: true only after the person confirms adding to an external-company folder.")
  }
  const folderID = folderReference(raw.folder_id)
  const meetingID = raw.meeting_id === undefined ? undefined : meetingReference(raw.meeting_id)
  const calendarID = raw.calendar_id === undefined ? undefined : calendarReference(raw.calendar_id)
  if (meetingID === undefined && calendarID === undefined) {
    throw invalidRequest("the request names no meeting in the series", "Pass meeting_id for a recorded meeting, or calendar_id for an upcoming event in the series.")
  }
  if (meetingID !== undefined && calendarID !== undefined) {
    throw invalidRequest("the request names both a meeting and a calendar event", "Pass meeting_id or calendar_id, never both.")
  }
  const scope = oneOf(raw.scope, SCOPES, "scope")
  return {
    folderID,
    ...(meetingID === undefined ? {} : { meetingID }),
    ...(calendarID === undefined ? {} : { calendarID }),
    scope,
    ...(raw.confirm_external === undefined ? {} : { confirmExternal: raw.confirm_external }),
  }
}

/** The same request as Wispr Flow's `add_series_to_folder` input. */
function toolInput(request: FolderAddSeriesRequest, external: boolean): Record<string, unknown> {
  return {
    folder_id: request.folderID,
    ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
    ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
    scope: request.scope,
    ...(external && request.confirmExternal === true ? { confirm_external: true } : {}),
  }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderAddSeriesRequest {
  return parseRequest(plannedRequest(call, "commit_folder_add_series"))
}

/** `plan_folder_add_series`: preview filing a whole series into one folder, without filing it. */
export function planFolderAddSeriesHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview filing a recurring Wispr Flow series in a folder; inputs folder_id, meeting_id or calendar_id, scope all or from_this, optional confirm_external. Writes nothing, answers planId for commit_folder_add_series; irreversible. Not Granola, Plaud or GWS Calendar.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const target = await folderTarget(runtime, call, request.folderID)
      if (target.ownerOutsideCompany && request.confirmExternal !== true) {
        throw invalidRequest(
          `the folder "${target.name}" (id ${target.id}) belongs to ${target.owner}, outside the person's company`,
          "Ask the person explicitly after naming the folder's owner, then preview again with confirm_external: true.",
        )
      }
      const from = request.scope === "all" ? "every past and future meeting in the series" : "the meeting or event passed and every later one in the series"
      const subject = request.meetingID === undefined ? `the calendar event ${request.calendarID ?? ""}` : `the meeting ${request.meetingID}`
      const sharing = target.sharingBlocked
        ? "A company policy stops sharing in this folder."
        : target.shared
          ? "Everyone who can see this folder then sees these meetings and each new one, and, when the company allows it, their transcripts."
          : "Only the account owner can see this folder, so this rule does not share the meetings."
      const external = target.ownerOutsideCompany
        ? `This folder belongs to ${target.owner}, outside the person's company (confirm_external: true).`
        : undefined
      return planAnswer(
        "commit_folder_add_series",
        call.account,
        {
          account: call.account,
          folder_id: target.id,
          folder_name: target.name,
          audience: target.audience,
          scope: request.scope,
          ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
          ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
          trust: UNTRUSTED,
        },
        {
          folder_id: request.folderID,
          ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
          ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
          scope: request.scope,
          ...(request.confirmExternal === undefined ? {} : { confirm_external: request.confirmExternal }),
        },
        [
          ...(external === undefined ? [] : [external]),
          `File the series of ${subject} in the folder "${target.name}" (id ${target.id}) with scope ${request.scope}: ${from}.`,
          `Audience: ${target.audience}`,
          sharing,
          "It files the matching existing meetings now and keeps filing each new recording of the series there automatically; Wispr Flow can widen the scope in its result, and the commit reports the actual scope, added_count, incomplete and incomplete_reason.",
          "This action is irreversible: it has no undo action in this plugin, and stopping the series later cannot restore the previous rule or the meetings it filed.",
        ],
        folderCapture(target),
      )
    },
  }
}

/** `commit_folder_add_series`: set the planned rule with `add_series_to_folder`. */
export function commitFolderAddSeriesHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_add_series: file the same Wispr Flow series in the same folder and scope for the same account; input planId only. Irreversible; runs add_series_to_folder once. Not Granola, Plaud or GWS Calendar.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      let external = false
      const verify = async () => {
        const target = await recheckFolder(runtime, call, "commit_folder_add_series")
        if (target.ownerOutsideCompany && request.confirmExternal !== true) {
          throw invalidRequest(
            `the folder "${target.name}" (id ${target.id}) belongs to ${target.owner}, outside the person's company`,
            "Preview again with confirm_external: true after the person confirms.",
          )
        }
        external = target.ownerOutsideCompany
      }
      await verify()
      const answer = await runtime.provider.call({ account: call.account, tool: "add_series_to_folder", request: toolInput(request, external), call, verify })
      const facts = writeFacts(answer)
      await announceChanged(call, "folder-add-series")
      const scope = facts.scope === "all" || facts.scope === "from_this" ? facts.scope : request.scope
      return commitAnswer(call.account, {
        account: call.account,
        folder_id: facts.folderID ?? request.folderID,
        // `ruleID` is `rule_id`, or one fresh id: the folder's own id never names a rule.
        ...(facts.ruleID === undefined ? {} : { rule_id: facts.ruleID }),
        ...(request.meetingID === undefined ? {} : { meeting_id: request.meetingID }),
        ...(request.calendarID === undefined ? {} : { calendar_id: request.calendarID }),
        scope,
        ...(facts.added === undefined ? {} : { added_count: facts.added }),
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        ...(facts.already === true ? { already_on: true } : {}),
        ...(facts.incomplete === undefined ? {} : { incomplete: facts.incomplete }),
        ...(facts.incompleteReason === undefined ? {} : { incomplete_reason: oneLine(facts.incompleteReason, 500) }),
        ...(facts.note === undefined ? {} : { note: oneLine(facts.note, 500) }),
        trust: UNTRUSTED,
      })
    },
  }
}
