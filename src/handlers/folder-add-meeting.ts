/**
 * `plan_folder_add_meeting` and `commit_folder_add_meeting`: preview and commit adding one meeting to one folder.
 *
 * The preview checks both references, reads the target folder, and answers the meeting and the folder a person will file
 * together. The commit takes only the `planId`, runs `add_meeting_to_folder` for the account its plan was made for, and
 * tells every app the meetings source changed. A meeting can be in several folders, so adding it never takes it out of
 * another one; this action is declared not reversible because whoever reads the meeting in a shared folder has read it.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { folderCapture, folderTarget, recheckFolder } from "./folder-target.ts"
import { extraFields, folderReference, invalidRequest, meetingReference } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const ALLOWED = ["meeting_id", "folder_id", "confirm_external"] as const

/** The request the preview checks and the commit runs. */
interface FolderAddMeetingRequest {
  readonly meetingID: string
  readonly folderID: string
  readonly confirmExternal?: boolean
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "folder_id"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A meeting id from search_meetings, get_meeting or list_folder_meetings." },
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder id from list_folders or the folder_id create_folder answered." },
    confirm_external: {
      title: "Confirm external folder",
      type: "boolean",
      description: "Must be true to file a meeting in a folder owned outside the person's company. Ask the person first after naming the folder's owner.",
    },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "meeting_id", "folder_id", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    meeting_id: { title: "Meeting", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    folder_name: { title: "Folder name", type: "string", minLength: 1, maxLength: 200 },
    audience: { title: "Audience", type: "string", minLength: 1, maxLength: 4000 },
    outcome: { title: "Outcome", type: "string" },
    already_in_folder: { title: "Already in the folder", type: "boolean" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_add_meeting" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderAddMeetingRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id, folder_id and optional confirm_external.")
  if (raw.confirm_external !== undefined && typeof raw.confirm_external !== "boolean") {
    throw invalidRequest("confirm_external must be a boolean", "Pass confirm_external: true only after the person confirms adding to an external-company folder.")
  }
  return {
    meetingID: meetingReference(raw.meeting_id),
    folderID: folderReference(raw.folder_id),
    ...(raw.confirm_external === undefined ? {} : { confirmExternal: raw.confirm_external }),
  }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderAddMeetingRequest {
  return parseRequest(plannedRequest(call, "commit_folder_add_meeting"))
}

/** `plan_folder_add_meeting`: preview filing one meeting into one folder, without filing it. */
export function planFolderAddMeetingHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview adding one Wispr Flow meeting to one folder; inputs meeting_id, folder_id and optional confirm_external. Reads the folder name and complete audience, writes nothing and answers the planId commit_folder_add_meeting commits. Use only when asked; not GWS Calendar, Granola or Plaud.",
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
      const sharing = target.sharingBlocked
        ? "A company policy stops sharing in this folder."
        : target.shared
          ? "Everyone who can see this folder then sees this meeting's summary and, when the company allows it, its transcript."
          : "Only the account owner can see this folder, so adding the meeting does not share it."
      const external = target.ownerOutsideCompany
        ? `This folder belongs to ${target.owner}, outside the person's company (confirm_external: true).`
        : undefined
      return planAnswer(
        "commit_folder_add_meeting",
        call.account,
        { account: call.account, meeting_id: request.meetingID, folder_id: target.id, folder_name: target.name, audience: target.audience, trust: UNTRUSTED },
        {
          meeting_id: request.meetingID,
          folder_id: request.folderID,
          ...(request.confirmExternal === undefined ? {} : { confirm_external: request.confirmExternal }),
        },
        [
          ...(external === undefined ? [] : [external]),
          `Add the meeting ${request.meetingID} to the folder "${target.name}" (id ${target.id}).`,
          `Audience: ${target.audience}`,
          sharing,
          "The meeting stays in every other folder it is already in; adding it again is a no-op (already_in_folder: true).",
          "This action is not reversible: wisprflow.folder-remove-meeting takes it out again; who has read it has read it.",
        ],
        folderCapture(target),
      )
    },
  }
}

/** `commit_folder_add_meeting`: file the planned meeting with `add_meeting_to_folder`. */
export function commitFolderAddMeetingHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_add_meeting: add the same Wispr Flow meeting to the same folder for the same account; input planId only. Runs add_meeting_to_folder once. Wispr Flow only, not Granola, Plaud or GWS Calendar.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      let external = false
      const verify = async () => {
        const target = await recheckFolder(runtime, call, "commit_folder_add_meeting")
        if (target.ownerOutsideCompany && request.confirmExternal !== true) {
          throw invalidRequest(
            `the folder "${target.name}" (id ${target.id}) belongs to ${target.owner}, outside the person's company`,
            "Preview again with confirm_external: true after the person confirms.",
          )
        }
        external = target.ownerOutsideCompany
      }
      await verify()
      const facts = writeFacts(
        await runtime.provider.call({
          account: call.account,
          tool: "add_meeting_to_folder",
          request: {
            meeting_id: request.meetingID,
            folder_id: request.folderID,
            ...(external && request.confirmExternal === true ? { confirm_external: true } : {}),
          },
          call,
          verify,
        }),
      )
      await announceChanged(call, "folder-add-meeting")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        folder_id: facts.folderID ?? request.folderID,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        ...(facts.already === true ? { already_in_folder: true } : {}),
        trust: UNTRUSTED,
      })
    },
  }
}
