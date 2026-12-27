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
import { createCapture, identityCapture, recheckCreate } from "./folder-target.ts"
import { extraFields, folderName, invalidRequest } from "./write-shared.ts"
import type { HandlerRuntime } from "./index.ts"

const NAME_MAX = 200
const ALLOWED = ["name"] as const
const AUDIENCE = "Only the account owner can see a new folder until the person adds a meeting to it or shares it."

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
    audience: { title: "Audience", type: "string", minLength: 1, maxLength: 4000 },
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
export function planFolderCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Preview creating an empty private Wispr Flow folder visible only to the account owner; input name of 1-200 characters. Writes nothing and answers the planId commit_folder_create commits. Use only when asked; not GWS Calendar, Granola or Plaud.",
    input: INPUT as JsonSchema,
    output: PLAN_ANSWER as JsonSchema,
    async run(input, call) {
      const request = parseRequest(input)
      checkBudget(request as unknown as Record<string, unknown>)
      const identity = await identityCapture(runtime, call)
      return planAnswer(
        "commit_folder_create",
        call.account,
        { account: call.account, name: request.name, audience: AUDIENCE, trust: UNTRUSTED },
        { name: request.name },
        [
          `Create a new folder named "${oneLine(request.name, 200)}".`,
          `Audience: ${AUDIENCE}`,
          "The folder stays private to the account owner; the plugin cannot share it or invite anyone.",
          "This change is local and has no undo action in this plugin.",
        ],
        createCapture(identity, request.name, AUDIENCE),
      )
    },
  }
}

/** `commit_folder_create`: create the planned folder with `create_folder`. */
export function commitFolderCreateHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Commit a plan_folder_create: create the planned private Wispr Flow folder with the same name and account; input planId only. Runs create_folder once. Wispr Flow only, not GWS Calendar, Granola or Plaud.",
    input: COMMIT_INPUT as JsonSchema,
    output: COMMIT_ANSWER as JsonSchema,
    async run(_input, call) {
      const request = requestOf(call)
      const verify = () => recheckCreate(runtime, call, "commit_folder_create", request.name, AUDIENCE)
      await verify()
      const facts = writeFacts(await runtime.provider.call({ account: call.account, tool: "create_folder", request: { name: request.name }, call, verify }))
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
