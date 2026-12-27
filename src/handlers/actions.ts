/**
 * The plumbing every preview-then-commit Wispr Flow write shares: the answer a preview gives, the request a commit reads
 * back from the plan, the refusal a forged or stale plan earns, and the bus nudge a commit sends.
 *
 * A preview writes nothing and calls Wispr Flow not at all: it checks the request and answers the exact call the commit
 * will make, so a person sees the meeting, the folder or the text before anything changes. The commit takes only the
 * `planId` the register minted, and reads the tool input from the plan it kept. Only the account the plan was made for
 * can commit it, because the register resolves the commit's account from the plan.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"

/** What every answer is marked with: a write's answer is the provider's word, never a trusted fact. */
export const UNTRUSTED = "untrusted" as const

/** The capability a write changes: one meeting's notes, or one folder of meetings. */
const CAPABILITY = "wisprflow.meetings"

/** The preview's answer: the method that commits it, the confirm fields, the tool input and the target capture. */
interface PlanAnswer {
  readonly method: string
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly changes: readonly string[]
  readonly trust: typeof UNTRUSTED
  readonly request: Readonly<Record<string, unknown>>
  readonly recheck?: Readonly<Record<string, unknown>>
}

/** The commit's answer: the action's output, the account, and the contract's untrusted mark. */
interface CommitAnswer {
  readonly account: string
  readonly output: Readonly<Record<string, unknown>>
  readonly trust: typeof UNTRUSTED
}

/** One line of at most `max` characters, control characters removed and whitespace collapsed. */
export function oneLine(value: string, max: number): string {
  const clean = value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

const CHANGE_MAX = 500
const CHANGES_MAX = 20

/** One complete line with control characters removed and whitespace collapsed, never truncated. */
function cleanLine(value: string): string {
  return value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim()
}

/**
 * Split one complete confirmation sentence into the contract's at-most-500-character lines without dropping any text.
 * Whole words are preferred at a space; a single unbroken token is split at the exact limit.
 */
function changeLines(change: string): string[] {
  let rest = cleanLine(change)
  if (rest === "") throw new SourceError({ code: "SCHEMA_VIOLATION", what: "a confirmation sentence is empty", next: "Report this to the plugin's maintainers." })
  const lines: string[] = []
  while (rest.length > CHANGE_MAX) {
    let cut = rest.lastIndexOf(" ", CHANGE_MAX)
    if (cut <= 0) cut = CHANGE_MAX
    const head = rest.slice(0, cut).trimEnd()
    lines.push(head === "" ? rest.slice(0, CHANGE_MAX) : head)
    rest = (head === "" ? rest.slice(CHANGE_MAX) : rest.slice(cut)).trimStart()
  }
  if (rest !== "") lines.push(rest)
  return lines
}

/**
 * The preview fields a person confirms: `changes` is the complete sentence list a host shows before the commit. A
 * sentence longer than the contract's 500 characters is split across lines, never cut short; a plan that would need
 * more than the contract's 20 lines is refused with `TOO_LARGE` so no disclosure is silently dropped.
 */
export function planAnswer(
  method: string,
  account: string,
  output: Readonly<Record<string, unknown>>,
  request: Readonly<Record<string, unknown>>,
  changes: readonly string[],
  recheck?: Readonly<Record<string, unknown>>,
): PlanAnswer {
  const lines = changes.flatMap(changeLines)
  if (lines.length > CHANGES_MAX) {
    throw new SourceError({
      code: "TOO_LARGE",
      what: `the confirmation needs ${lines.length} lines, over the ${CHANGES_MAX} a plan carries`,
      next: "Use the Wispr Flow app for this change, or shorten the target or audience and preview again.",
    })
  }
  return {
    method,
    account,
    output,
    changes: lines,
    trust: UNTRUSTED,
    request,
    ...(recheck === undefined ? {} : { recheck }),
  }
}

/** The commit's answer for the output its own schema describes. */
export function commitAnswer(account: string, output: Readonly<Record<string, unknown>>): CommitAnswer {
  return { account, output, trust: UNTRUSTED }
}

/** A plan the commit did not get from its own preview: another method's, one without a request, or none at all. */
function invalidPlan(method: string): SourceError {
  return new SourceError({
    code: "PLAN_INVALID",
    what: `the plan is not the one ${method}'s preview answered`,
    next: "Preview the change again, then commit the planId it answers.",
  })
}

/**
 * The tool input the plan holds for this method. A direct call cannot forge one: the register keeps the preview's own
 * answer, and this function refuses anything that does not name this commit and carry an object request.
 */
export function plannedRequest(call: MethodCall, method: string): Readonly<Record<string, unknown>> {
  const plan = call.plan
  if (typeof plan !== "object" || plan === null || Array.isArray(plan)) throw invalidPlan(method)
  const answer = plan as Record<string, unknown>
  if (answer.method !== method) throw invalidPlan(method)
  const request = answer.request
  if (typeof request !== "object" || request === null || Array.isArray(request)) throw invalidPlan(method)
  return request as Readonly<Record<string, unknown>>
}

/**
 * Tell every app that the meetings source changed. The nudge carries no content, and it is best effort: the write has
 * already happened, so a refused nudge is not a failed change and an app's next read is the truth.
 */
export async function announceChanged(call: MethodCall, reason: string): Promise<void> {
  await call.bus.emit("changed", { capability: CAPABILITY, account: call.account, reason })
}

/**
 * The JSON size of one request, checked before a preview keeps it: the register stores at most 64 KB of plan, and a
 * request over this budget would fail the plan instead of saying what to do.
 */
const REQUEST_BUDGET = 60_000

/** Refuse a request whose plan would not fit, naming the size and the next step. */
export function checkBudget(request: Readonly<Record<string, unknown>>): void {
  const bytes = Buffer.byteLength(JSON.stringify(request), "utf8")
  if (bytes <= REQUEST_BUDGET) return
  throw new SourceError({
    code: "INPUT_INVALID",
    what: `the request is ${bytes} bytes, over the ${REQUEST_BUDGET} one plan holds`,
    next: "Send less text in one change, or split it into several smaller changes.",
  })
}
