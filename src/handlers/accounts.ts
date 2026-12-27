/**
 * `accounts_list`: every configured Wispr Flow account alias, in the options' order, without mutating active credentials.
 *
 * Returns `{ account, server, integrationID?, credentialID?, label?, active }` for every configured alias. Marked
 * untrusted because credential labels are user- or host-supplied strings.
 */
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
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

/** `accounts_list`: list every configured alias with its non-secret label and active state. */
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
      const accounts = await Promise.all(runtime.accounts.map((profile) => runtime.provider.accountInfo({ account: profile.alias })))
      return { accounts, trust: TRUST }
    },
  }
}
