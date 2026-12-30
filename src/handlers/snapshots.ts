/**
 * `folders_list`, `scratchpad_list` and `series_list`: the list snapshots for folders, Scratchpad notes and series
 * rules.
 *
 * Each source is a snapshot, so its read takes the source's fixed input and nothing else: no cursor, no query, no
 * limit. The handlers validate that input, refuse another source, and pass the resolved account through to the
 * provider, which runs the matching vendor read tool for that alias.
 */
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall, MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { refuseInput, refuseSource } from "./shared.ts"
import { SOURCE } from "../provider/meetings.ts"
import type { ListSnapshot } from "../provider/lists.ts"
import type { HandlerRuntime } from "./index.ts"

/** The contract's `list` output, which every new source declares. */
const LIST = outputValidator("list")?.jsonSchema()
if (LIST === undefined) throw new Error("the contract has no list output")

/** The snapshot envelope each list snapshot answers: source, account, data, time and trust. */
const SNAPSHOT = {
  type: "object",
  additionalProperties: false,
  required: ["source", "account", "data", "asOf", "trust"],
  properties: {
    source: { type: "string", const: SOURCE },
    account: { type: "string", minLength: 1, title: "Account" },
    data: LIST,
    asOf: { type: "string", title: "As of" },
    trust: { type: "string", const: "untrusted" },
  },
} as const

/** The input every list snapshot takes: the source it names, and nothing else. */
const INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    source: { type: "string", enum: [SOURCE], description: "The source to read; wisprflow." },
  },
} as const

/** Shared answering: refuse a foreign source or extra input, then run the provider read. */
async function answer(
  runtime: HandlerRuntime,
  call: MethodCall,
  input: Readonly<Record<string, unknown>>,
  what: string,
  read: (input: { readonly account: string; readonly now: number; readonly call: MethodCall }) => Promise<ListSnapshot>,
): Promise<ListSnapshot> {
  const source = input.source
  if (source !== undefined && source !== SOURCE) refuseSource(runtime.plugin, String(source))
  const extra = Object.keys(input).filter((key) => key !== "source")
  if (extra.length > 0) refuseInput([`the ${what} snapshot takes no ${extra.join(", ")}; it takes only source and account`])
  return read({ account: call.account, now: runtime.clock(), call })
}

/** `folders_list`: the folders the user owns or joined as the contract's `list`. */
export function foldersListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read the Wispr Flow folders the user owns or joined as the list snapshot: id, name and owner, own first; inputs source wisprflow and account only. Wispr Flow only, not GWS Calendar, Granola or Plaud.",
    input: INPUT_SCHEMA as JsonSchema,
    output: SNAPSHOT as JsonSchema,
    run(input, call) {
      return answer(runtime, call, input, "folders", (args) => runtime.provider.folders(args))
    },
  }
}

/** `scratchpad_list`: the user's recent Scratchpad notes as the contract's `list`. */
export function scratchpadListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read the user's most recent Wispr Flow Scratchpad notes as the list snapshot: up to 50 note ids and titles, newest first; inputs source wisprflow and account only. Wispr Flow only, not Granola, Plaud or GWS Calendar.",
    input: INPUT_SCHEMA as JsonSchema,
    output: SNAPSHOT as JsonSchema,
    run(input, call) {
      return answer(runtime, call, input, "scratchpad", (args) => runtime.provider.scratchpad(args))
    },
  }
}

/** `series_list`: the user's folder series rules as the contract's `list`. */
export function seriesListHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read the user's Wispr Flow folder series rules as the list snapshot: rule id, folder, scope and starts_from; inputs source wisprflow and account only. Wispr Flow only, not GWS Calendar, Granola or Plaud.",
    input: INPUT_SCHEMA as JsonSchema,
    output: SNAPSHOT as JsonSchema,
    run(input, call) {
      return answer(runtime, call, input, "series", (args) => runtime.provider.series(args))
    },
  }
}
