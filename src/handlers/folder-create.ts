/**
 * `plan_folder_create` and `commit_folder_create`: preview and commit one new Wispr Flow folder.
 *
 * The preview writes nothing and calls Wispr Flow not at all. It checks the name and answers the folder a person will
 * create, which only they can see. The commit takes only the `planId`, runs `create_folder` for the account its plan was
 * made for, and tells every app the meetings source changed. Names can repeat, so the change names the new folder and
 * the person confirms it before anything is made.
 */
import { COMMIT_INPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { writeFacts } from "../provider/changes.ts"
import { announceChanged, checkBudget, commitAnswer, oneLine, plannedRequest, planAnswer, UNTRUSTED } from "./actions.ts"
import { extraFields, folderName, invalidRequest } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const NAME_MAX = 200
const ALLOWED = ["name"] as const

/** The request the preview checks and the commit runs. */
interface FolderCreateRequest {
  readonly name: string
}

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["name"],
  properties: {
    name: { title: "Folder name", type: "string", minLength: 1, maxLength: NAME_MAX, description: "The new folder's name, 1 to 200 characters. Names can repeat, so check list_folders first." },
  },
} as const

const OUTPUT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "name", "trust"],
  properties: {
    account: { title: "Account", type: "string" },
    folder_id: { title: "Folder", type: "string" },
    name: { title: "Folder name", type: "string" },
    outcome: { title: "Outcome", type: "string" },
    trust: { type: "string", enum: [UNTRUSTED] },
  },
} as const

const PLAN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["method", "account", "output", "changes", "trust", "request"],
  properties: {
    method: { type: "string", const: "commit_folder_create" },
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
function parseRequest(raw: Readonly<Record<string, unknown>>): FolderCreateRequest {
  const extra = extraFields(raw, ALLOWED)
  if (extra.length > 0) throw invalidRequest(`the request carries ${extra.join(", ")}`, "Pass only name.")
  return { name: folderName(raw.name, NAME_MAX) }
}

/** The plan the register kept, checked again so a direct call cannot forge one. */
function requestOf(call: MethodCall): FolderCreateRequest {
  return parseRequest(plannedRequest(call, "commit_folder_create"))
}

/** `plan_folder_create`: preview one new folder, without creating it. */
export function planFolderCreateHandler(_runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview a new Wispr Flow folder that only the user can see, only when the user asks for one. It writes nothing and answers the planId commit_folder_create commits. Show the name to the user first.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      return planAnswer(
        "commit_folder_create",
        call.account,
        { account: call.account, name: request.name, trust: UNTRUSTED },
        { name: request.name },
        [`Create a new folder named ${oneLine(request.name, 200)}.`, "Only the user can see it until they add a meeting to it or share it."],
      )
    },
  }
}

/** `commit_folder_create`: create the planned folder with `create_folder`. */
export function commitFolderCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_create: create the folder it previewed with the same name, as the account its plan was made for. It takes only the planId plan_folder_create answered.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const facts = writeFacts(await runtime.provider.call({ account: call.account, tool: "create_folder", request: { name: request.name }, call }))
      await announceChanged(call, "folder-create")
      return commitAnswer(call.account, {
        account: call.account,
        ...(facts.folderID === undefined && facts.newID === undefined ? {} : { folder_id: facts.folderID ?? facts.newID }),
        name: request.name,
        ...(facts.outcome === undefined ? {} : { outcome: oneLine(facts.outcome, 64) }),
        trust: UNTRUSTED,
      })
    },
  }
}
