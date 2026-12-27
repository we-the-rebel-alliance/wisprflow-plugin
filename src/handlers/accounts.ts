/**
 * `accounts_list`, `accounts_add` and `accounts_remove`: inspect configured Wispr Flow account aliases and manage
 * runtime dynamic accounts without restarting the plugin or mutating active credentials.
 *
 * `accounts_list` returns `{ account, server, integrationID?, credentialID?, label?, active }` for every configured
 * and dynamic alias, marked untrusted because credential labels are user- or host-supplied strings. `accounts_add` and
 * `accounts_remove` validate strictly against the contract's `ACCOUNTS_ADD_SCHEMA` / `ACCOUNTS_REMOVE_SCHEMA`.
 */
import {
  ACCOUNTS_ADD_SCHEMA,
  ACCOUNTS_REMOVE_SCHEMA,
  type DynamicAccountErrorCode,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError, TRUST, type ErrorCode } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { HandlerRuntime } from "./index.ts"
import { EMPTY, refuseInput } from "./shared.ts"

/** Strict answer schema for `accounts_list`. */
export const ACCOUNTS_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          server: { type: "string", minLength: 1 },
          integrationID: { type: "string", minLength: 1 },
          credentialID: { type: "string", minLength: 1 },
          label: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "server", "active"],
        additionalProperties: false,
      },
    },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_add`. */
const ACCOUNTS_ADD_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    addedAt: { type: "string", minLength: 1 },
    label: { type: "string", minLength: 1 },
    ownerId: { type: "string", minLength: 1 },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "addedAt", "problems"],
  additionalProperties: false,
}

/** Strict answer schema for `accounts_remove`. */
const ACCOUNTS_REMOVE_OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    alias: { type: "string", minLength: 1 },
    name: { type: "string", minLength: 1 },
    removed: { type: "boolean", const: true },
    problems: { type: "array", items: { type: "string" } },
  },
  required: ["alias", "name", "removed", "problems"],
  additionalProperties: false,
}

function dynamicErrorCode(code: DynamicAccountErrorCode): ErrorCode {
  if (code === "ACCOUNT_UNKNOWN") return "ACCOUNT_UNKNOWN"
  if (code === "UNSUPPORTED") return "UNAVAILABLE"
  return "INPUT_INVALID"
}

/** `accounts_list`: list every configured and dynamic alias with its non-secret label and active state. */
export function accountsHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "List every configured Wispr Flow account alias with its MCP server, non-secret sign-in label and active state; takes no input. Use to pick a Wispr Flow alias, not Granola, Plaud or GWS Calendar.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(input) {
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const extra = Object.keys(input)
      if (extra.length > 0) {
        refuseInput([`accounts_list takes no input fields; remove ${extra.join(", ")}`])
      }
      const profiles = runtime.getAccounts?.() ?? runtime.accounts
      const accounts = await Promise.all(profiles.map((profile) => runtime.provider.accountInfo({ account: profile.alias })))
      return { accounts, trust: TRUST }
    },
  }
}

/** `accounts_add`: add a dynamic Wispr Flow account alias at runtime without restarting the plugin. */
export function accountsAddHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Add a dynamic Wispr Flow account alias at runtime and register its MCP server without restarting; takes optional alias, profile, label and ownerId. Wispr Flow only.",
    input: ACCOUNTS_ADD_SCHEMA,
    output: ACCOUNTS_ADD_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.accountsAdd === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic accounts are not configured for this runtime",
          next: "Restart the plugin with host storage support to manage dynamic accounts.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const result = await runtime.accountsAdd(input)
      if (!result.ok) {
        throw new SourceError({
          code: dynamicErrorCode(result.code),
          what: result.what,
          next: result.next,
        })
      }
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        addedAt: value.addedAt,
        ...(value.label === undefined ? {} : { label: value.label }),
        ...(value.ownerId === undefined ? {} : { ownerId: value.ownerId }),
        problems: [...value.problems],
      }
    },
  }
}

/** `accounts_remove`: remove a dynamic Wispr Flow account alias at runtime without disturbing sibling accounts. */
export function accountsRemoveHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Remove a dynamic Wispr Flow account alias at runtime without disturbing other aliases; takes alias. Static options.accounts aliases cannot be removed here. Wispr Flow only.",
    input: ACCOUNTS_REMOVE_SCHEMA,
    output: ACCOUNTS_REMOVE_OUTPUT_SCHEMA,
    async run(input) {
      if (runtime.accountsRemove === undefined) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: "dynamic accounts are not configured for this runtime",
          next: "Restart the plugin with host storage support to manage dynamic accounts.",
        })
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        refuseInput(["input must be an object"])
      }
      const result = await runtime.accountsRemove({ alias: String(input.alias ?? "") })
      if (!result.ok) {
        throw new SourceError({
          code: dynamicErrorCode(result.code),
          what: result.what,
          next: result.next,
        })
      }
      const value = result.value
      return {
        alias: value.alias,
        name: value.name,
        removed: true as const,
        problems: [...value.problems],
      }
    },
  }
}
