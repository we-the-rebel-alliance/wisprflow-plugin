/**
 * `plan_folder_rename` and `commit_folder_rename`: preview and commit renaming one folder the user owns.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks both references and answers the folder and the
 * name a person will give it. The commit takes only the `planId`, runs `rename_folder` for the account its plan was made
 * for, and tells every app the meetings source changed. Only the name changes: the folder keeps its meetings, its
 * description and the people in it. Renaming a shared folder changes its name for everyone in it, so the change says so.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, folderName, folderReference, invalidRequest } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const NAME_MAX = 200
const ALLOWED = ["folder_id", "name"] as const

/** The request the preview checks and the commit runs. */
interface FolderRenameRequest {
  readonly folderID: string
  readonly name: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["folder_id", "name"],
  properties: {
    folder_id: { title: "Folder", type: "string", minLength: 1, maxLength: 200, description: "A folder id from list_folders; only a folder the user owns can be renamed." },
    name: { title: "New name", type: "string", minLength: 1, maxLength: NAME_MAX, description: "The folder's new name, 1 to 200 characters. Ask first when another folder already has it." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "folder_id", "name", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    name: { title: "New name", type: "string" },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_rename" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderRenameRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only folder_id and name.")
  return { folderID: folderReference(raw.folder_id), name: folderName(raw.name, NAME_MAX) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderRenameRequest {
  return parseRequest(plannedRequest(call, "commit_folder_rename"))
}

/** `plan_folder_rename`: preview renaming one folder, without renaming it. */
export function planFolderRenameHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview renaming one Wispr Flow folder the user owns, only when the user asks. It writes nothing and answers the planId commit_folder_rename commits. Show the folder and its new name to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_folder_rename",
        call.account,
        { account: call.account, folder_id: request.folderID, name: request.name, trust: UNTRUSTED },
        { folder_id: request.folderID, name: request.name },
        [`Rename the folder ${request.folderID} to ${oneLine(request.name, 200)}.`, "The folder keeps its meetings, its description and the people in it; a shared folder's new name shows for everyone in it."],
      )
    },
  }
}

/** `commit_folder_rename`: rename the planned folder with `rename_folder`. */
export function commitFolderRenameHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_rename: give the same folder the same new name, as the account its plan was made for. It takes only the planId plan_folder_rename answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(await runtime.provider.call({ account: call.account, tool: "rename_folder", request: { folder_id: request.folderID, name: request.name }, call }))
      await announceChanged(call, "folder-rename")
      return commitAnswer(call.account, {
        account: call.account,
        folder_id: facts.folderID ?? request.folderID,
        name: request.name,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}
