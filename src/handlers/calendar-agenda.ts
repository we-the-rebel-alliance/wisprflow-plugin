/**
 * `calendar_agenda`: the `wisprflow.calendar` snapshot's one read.
 *
 * The source is a snapshot, so the read takes the source's fixed input and nothing else: no cursor, no since, no limit.
 * The handler validates that input, refuses any other source, and passes the resolved account through to the provider,
 * which runs `list_upcoming_meetings` for that alias. The agenda's items are the provider's own events, soonest first.
 */
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { refuseInput, refuseSource } from "./shared.ts"
import { SOURCE, WINDOW_HOURS } from "../provider/calendar.ts"
import type { HandlerRuntime } from "./index.ts"

/** The contract's `agenda` output, which the source declares, and the table of its items. */
const AGENDA = outputValidator("agenda")?.jsonSchema()
if (AGENDA === undefined) throw new Error("the contract has no agenda output")

/**
 * The snapshot envelope the read path accepts: the account, the output's data, its time and its trust. It matches the
 * meetings snapshot's own shape, so an app renders both through the same code, and the `maxBytes` the source declares.
 */
const SNAPSHOT = {
  type: "object",
  additionalProperties: false,
  required: ["account", "data", "asOf", "trust"],
  properties: {
    account: { type: "string", minLength: 1, title: "Account" },
    data: AGENDA,
    asOf: { type: "string", title: "As of" },
    trust: { type: "string", const: "untrusted" },
  },
} as const

/**
 * The input the source fixes: the source's name. `read` supplies it, so no caller supplies anything else, and the
 * handler refuses a cursor, a since or a limit rather than quietly ignoring it.
 */
const INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    source: { type: "string", enum: [SOURCE], description: "The source to read; wisprflow." },
  },
} as const

/** `calendar_agenda`: the next day's upcoming meetings on one account's calendar, as the contract's agenda. */
export function calendarAgendaHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description: `Read the next ${WINDOW_HOURS} hours of upcoming Wispr Flow calendar events as the agenda snapshot: id, title, start, end, place, calendar, link, soonest first; inputs source wisprflow and account only. Wispr Flow only, not GWS Calendar, Granola or Plaud.`,
    input: INPUT_SCHEMA as JsonSchema,
    output: SNAPSHOT as JsonSchema,
    async run(input, call) {
      const source = input.source
      if (source !== undefined && source !== SOURCE) refuseSource(runtime.plugin, String(source))
      const extra = Object.keys(input).filter((key) => key !== "source")
      if (extra.length > 0) refuseInput([`the calendar agenda takes no ${extra.join(", ")}; it reads the next ${WINDOW_HOURS} hours`])
      return runtime.provider.calendar({ account: call.account, now: runtime.clock(), call })
    },
  }
}
