/**
 * `plan_folder_remove_meeting` and `commit_folder_remove_meeting`: preview and commit taking one meeting out of one
 * folder.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks both references and answers the meeting and the
 * folder a person will separate. The commit takes only the `planId`, runs `remove_meeting_from_folder` for the account
 * its plan was made for, and tells every app the meetings source changed. The meeting and its notes are kept, and it
 * stays in its other folders, so the action is reversible.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, folderReference, invalidRequest, meetingReference } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const ALLOWED = ["meeting_id", "folder_id"] as const

/** The request the preview checks and the commit runs. */
interface FolderRemoveMeetingRequest {
  readonly meetingID: string
  readonly folderID: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["meeting_id", "folder_id"],
  properties: {
    meeting_id: { title: "Meeting", type: "string", minLength: 1, maxLength: 200, description: "A meeting id from search_meetings, get_meeting or list_folder_meetings." },
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder id from list_folders, or one of the meeting's own folders." },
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
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_remove_meeting" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderRemoveMeetingRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only meeting_id and folder_id.")
  return { meetingID: meetingReference(raw.meeting_id), folderID: folderReference(raw.folder_id) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderRemoveMeetingRequest {
  return parseRequest(plannedRequest(call, "commit_folder_remove_meeting"))
}

/** `plan_folder_remove_meeting`: preview taking one meeting out of one folder, without removing it. */
export function planFolderRemoveMeetingHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview taking one Wispr Flow meeting out of one folder, only when the user asks. It writes nothing and answers the planId commit_folder_remove_meeting commits. Show the meeting, the folder and who loses access to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_folder_remove_meeting",
        call.account,
        { account: call.account, meeting_id: request.meetingID, folder_id: request.folderID, trust: UNTRUSTED },
        { meeting_id: request.meetingID, folder_id: request.folderID },
        [
          `Take the meeting ${request.meetingID} out of the folder ${request.folderID}.`,
          "The meeting and its notes are kept, and it stays in every other folder it is in. Anyone who could see it only through this folder loses access.",
          "wisprflow.folder-add-meeting undoes this.",
        ],
      )
    },
  }
}

/** `commit_folder_remove_meeting`: take the planned meeting out with `remove_meeting_from_folder`. */
export function commitFolderRemoveMeetingHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_remove_meeting: take the same meeting out of the same folder, as the account its plan was made for. It takes only the planId plan_folder_remove_meeting answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(
        await runtime.provider.call({ account: call.account, tool: "remove_meeting_from_folder", request: { meeting_id: request.meetingID, folder_id: request.folderID }, call }),
      )
      await announceChanged(call, "folder-remove-meeting")
      return commitAnswer(call.account, {
        account: call.account,
        meeting_id: facts.meetingID ?? request.meetingID,
        folder_id: facts.folderID ?? request.folderID,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}
