/**
 * The folder target, audience and account binding a preview discloses and a commit rechecks.
 *
 * Preview methods are reads: these calls run the read-only vendor tools `list_folders` and `list_series_rules`, never
 * a write. Every target fact must come from the provider with an owner, explicit boolean flags and complete canonical
 * recipient membership; a missing or unavailable provider list refuses the preview rather than inventing a private
 * folder. The preview captures the stable host credential evidence (credential id, method and shared sign-in when
 * present; the host supplies no revision or tenant, so tenant is null and the mutable display label is not binding),
 * and every mutation rechecks that evidence (including after awaited reads and after resolving the write tool) before
 * it dispatches.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { AccountIdentity, Provider } from "../provider/client.ts"
import { readFolders, readSeriesRules, type FolderFacts, type SeriesRuleFacts } from "../provider/folders.ts"

/** One fully known folder target with the single audience sentence the preview shows. */
interface FolderTarget {
  readonly id: string
  readonly name: string
  readonly owner: string
  readonly isMine: boolean
  readonly shared: boolean
  readonly ownerOutsideCompany: boolean
  readonly sharingBlocked: boolean
  readonly memberCount?: number
  readonly sharedWith: readonly string[]
  readonly members: readonly string[]
  readonly audience: string
  readonly identity: AccountIdentity
  readonly known: true
}

/** One located series rule and its disclosed folder target. */
interface SeriesRuleTarget {
  readonly rule: SeriesRuleFacts
  readonly folder: FolderTarget
}

const AUDIENCE_MAX = 4000
const CREDENTIAL_METHODS = ["key", "oauth", "external"] as const

function oneLine(value: string): string {
  return value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim()
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function sameIdentity(left: AccountIdentity, right: AccountIdentity): boolean {
  return (
    left.account === right.account &&
    left.credentialID === right.credentialID &&
    left.credentialMethod === right.credentialMethod &&
    left.sharedSignIn === right.sharedSignIn &&
    left.tenant === right.tenant
  )
}

function identityDrift(what: string): never {
  throw new SourceError({
    code: "ACCOUNT_MISMATCH",
    what,
    next: "Preview the change again with the current sign-in.",
  })
}

function identityFields(identity: AccountIdentity): Record<string, unknown> {
  return {
    account: identity.account,
    credential_id: identity.credentialID,
    credential_method: identity.credentialMethod,
    shared_sign_in: identity.sharedSignIn,
    tenant: identity.tenant,
  }
}

/** Capture the stable host credential evidence for a preview that has no folder read of its own. */
export async function identityCapture(runtime: { readonly provider: Provider }, call: MethodCall): Promise<Record<string, unknown>> {
  const first = await runtime.provider.identity({ account: call.account })
  const second = await runtime.provider.identity({ account: call.account })
  if (!sameIdentity(first, second)) identityDrift("the account credential or shared sign-in changed while the preview ran")
  return { ...identityFields(second), known: true }
}

function describe(folder: FolderFacts, identity: AccountIdentity): FolderTarget {
  const count = folder.memberCount
  const peoplePart =
    count !== undefined && (count > 0 || folder.sharedWith.length === 0)
      ? `${count} ${count === 1 ? "person" : "people"} added one by one`
      : ""
  const recipientsPart = folder.sharedWith.length === 0 ? "" : `everyone in: ${folder.sharedWith.join(", ")}`
  const sharedSummary =
    peoplePart !== "" && recipientsPart !== ""
      ? `Shared with ${peoplePart}, and with ${recipientsPart}.`
      : peoplePart !== ""
        ? `Shared with ${peoplePart}.`
        : recipientsPart !== ""
          ? `Shared with ${recipientsPart}.`
          : "Shared folder (readers not listed)."
  const base = folder.shared
    ? `Shared folder "${folder.name}" (id ${folder.id}), owned by ${folder.owner}. ${sharedSummary}`
    : `Private folder "${folder.name}" (id ${folder.id}), owned by ${folder.owner}; only the account owner can see it.`
  const notes: string[] = []
  if (!folder.isMine) notes.push("The account does not own this folder.")
  if (folder.ownerOutsideCompany) notes.push("It belongs to someone outside the person's company.")
  if (folder.sharingBlocked) notes.push("A company policy stops sharing in this folder.")
  const audience = oneLine([base, ...notes].join(" "))
  if (audience.length > AUDIENCE_MAX) {
    throw new SourceError({
      code: "TOO_LARGE",
      what: `list_folders answered folder ${folder.id} with an audience of ${audience.length} characters, over the ${AUDIENCE_MAX} a preview discloses in full`,
      next: "Ask the person to make this change in the Wispr Flow app.",
    })
  }
  return { ...folder, audience, identity, known: true }
}

/** Resolve one folder by id through `list_folders`, binding the read to the same credential evidence throughout. */
export async function folderTarget(runtime: { readonly provider: Provider }, call: MethodCall, folderID: string): Promise<FolderTarget> {
  const before = await runtime.provider.identity({ account: call.account })
  const answer = await runtime.provider.call({ account: call.account, tool: "list_folders", request: {}, call })
  const after = await runtime.provider.identity({ account: call.account })
  if (!sameIdentity(before, after)) identityDrift("the account credential or shared sign-in changed while list_folders was read")
  const folder = readFolders(answer, folderID).find((entry) => entry.id === folderID)
  if (folder === undefined) {
    throw new SourceError({
      code: "INPUT_INVALID",
      what: `list_folders does not list the folder ${folderID}`,
      next: "Read list_folders, then preview again with a folder id it lists.",
    })
  }
  return describe(folder, after)
}

/** Resolve one series rule by id through `list_series_rules`, and its folder through `list_folders`. */
export async function seriesRule(runtime: { readonly provider: Provider }, call: MethodCall, ruleID: string): Promise<SeriesRuleTarget> {
  const before = await runtime.provider.identity({ account: call.account })
  const answer = await runtime.provider.call({ account: call.account, tool: "list_series_rules", request: {}, call })
  const after = await runtime.provider.identity({ account: call.account })
  if (!sameIdentity(before, after)) identityDrift("the account credential or shared sign-in changed while list_series_rules was read")
  const rule = readSeriesRules(answer).find((entry) => entry.id === ruleID)
  if (rule === undefined) {
    throw new SourceError({
      code: "INPUT_INVALID",
      what: `list_series_rules does not list the rule ${ruleID}`,
      next: "Read list_series_rules, then preview again with a rule id it lists, or pass folder_id with a meeting or calendar event in the series.",
    })
  }
  const folder = await folderTarget(runtime, call, rule.folderID)
  if (!sameIdentity(after, folder.identity)) identityDrift("the account credential or shared sign-in changed while the series target was read")
  return { rule, folder }
}

/** The target capture a folder plan keeps so its commit can recheck the same account, credential, facts and audience. */
export function folderCapture(target: FolderTarget): Record<string, unknown> {
  return {
    ...identityFields(target.identity),
    known: true,
    folder_id: target.id,
    folder_name: target.name,
    owner: target.owner,
    audience: target.audience,
    shared: target.shared,
    is_mine: target.isMine,
    owner_outside_company: target.ownerOutsideCompany,
    sharing_blocked: target.sharingBlocked,
    member_count: target.memberCount ?? null,
    members: [...target.members],
    member_labels: [...target.sharedWith],
  }
}

/** The target capture a series-rule plan keeps in addition to its folder capture. */
export function seriesCapture(rule: SeriesRuleFacts, folder: FolderTarget): Record<string, unknown> {
  return { ...folderCapture(folder), rule_id: rule.id, scope: rule.scope, starts_from: rule.startsFrom }
}

/** The target capture a new-folder plan keeps; it has no provider folder yet, only the account binding and name. */
export function createCapture(identity: Record<string, unknown>, name: string, audience: string): Record<string, unknown> {
  return { ...identity, known: true, folder_name: name, owner: "the account owner", audience }
}

function stale(method: string, what: string): never {
  throw new SourceError({
    code: "PLAN_INVALID",
    what: `the plan for ${method} is stale: ${what}`,
    next: "Preview the change again, then commit the planId the new preview answers.",
  })
}

function planRecord(call: MethodCall, method: string): Record<string, unknown> {
  const plan = call.plan
  if (!record(plan) || plan["method"] !== method) stale(method, "the plan is not this method's preview")
  const recheck = (plan as Record<string, unknown>)["recheck"]
  if (!record(recheck)) stale(method, "the preview recorded no folder target to recheck")
  if (recheck["known"] !== true) stale(method, "the preview did not record a known target")
  if (typeof recheck["account"] !== "string" || recheck["account"] === "" || recheck["account"] !== call.account) {
    stale(method, "the commit account differs from the preview account")
  }
  if (typeof recheck["credential_id"] !== "string" || recheck["credential_id"] === "") stale(method, "the preview recorded no credential binding")
  if (typeof recheck["credential_method"] !== "string" || !(CREDENTIAL_METHODS as readonly string[]).includes(recheck["credential_method"])) stale(method, "the preview recorded no credential method")
  if (recheck["shared_sign_in"] !== null && typeof recheck["shared_sign_in"] !== "string") stale(method, "the preview recorded no shared sign-in state")
  if (recheck["tenant"] !== null) stale(method, "the preview recorded a tenant the host does not supply")
  return recheck
}

function assertIdentity(method: string, captured: Record<string, unknown>, current: AccountIdentity): void {
  if (
    captured["account"] !== current.account ||
    captured["credential_id"] !== current.credentialID ||
    captured["credential_method"] !== current.credentialMethod ||
    captured["shared_sign_in"] !== current.sharedSignIn ||
    captured["tenant"] !== current.tenant
  ) {
    stale(method, "the account credential or shared sign-in changed since the preview")
  }
}

async function verifiedRecheck(runtime: { readonly provider: Provider }, call: MethodCall, method: string): Promise<Record<string, unknown>> {
  const captured = planRecord(call, method)
  const first = await runtime.provider.identity({ account: call.account })
  assertIdentity(method, captured, first)
  const second = await runtime.provider.identity({ account: call.account })
  if (!sameIdentity(first, second)) stale(method, "the account credential or shared sign-in changed during the recheck")
  assertIdentity(method, captured, second)
  return captured
}

/** Recheck the captured credential evidence before any mutation that has no folder read of its own. */
export async function recheckBinding(runtime: { readonly provider: Provider }, call: MethodCall, method: string): Promise<void> {
  await verifiedRecheck(runtime, call, method)
}

function folderRecord(call: MethodCall, method: string): Record<string, unknown> {
  const recheck = planRecord(call, method)
  for (const key of ["folder_id", "folder_name", "owner", "audience"] as const) {
    const value = recheck[key]
    if (typeof value !== "string" || value === "") stale(method, `the preview recorded no ${key}`)
  }
  for (const key of ["shared", "is_mine", "owner_outside_company", "sharing_blocked"] as const) {
    if (typeof recheck[key] !== "boolean") stale(method, `the preview recorded no ${key}`)
  }
  if (recheck["member_count"] !== null && !(typeof recheck["member_count"] === "number" && Number.isSafeInteger(recheck["member_count"]) && recheck["member_count"] >= 0)) {
    stale(method, "the preview recorded no member_count")
  }
  for (const key of ["members", "member_labels"] as const) {
    const value = recheck[key]
    if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) stale(method, `the preview recorded no complete ${key}`)
  }
  return recheck
}

function sameStrings(captured: unknown, current: readonly string[]): boolean {
  return Array.isArray(captured) && captured.length === current.length && captured.every((value, index) => value === current[index])
}

function sameFolder(captured: Record<string, unknown>, current: FolderTarget): boolean {
  return (
    captured["folder_id"] === current.id &&
    captured["folder_name"] === current.name &&
    captured["owner"] === current.owner &&
    captured["audience"] === current.audience &&
    captured["shared"] === current.shared &&
    captured["is_mine"] === current.isMine &&
    captured["owner_outside_company"] === current.ownerOutsideCompany &&
    captured["sharing_blocked"] === current.sharingBlocked &&
    captured["member_count"] === (current.memberCount ?? null) &&
    sameStrings(captured["members"], current.members) &&
    sameStrings(captured["member_labels"], current.sharedWith)
  )
}

/** Recheck a folder capture against the same account's current `list_folders` facts and credential evidence. */
export async function recheckFolder(runtime: { readonly provider: Provider }, call: MethodCall, method: string): Promise<FolderTarget> {
  const captured = folderRecord(call, method)
  const folderID = captured["folder_id"] as string
  let current: FolderTarget
  try {
    current = await folderTarget(runtime, call, folderID)
  } catch (error) {
    if (error instanceof SourceError && error.code === "INPUT_INVALID") stale(method, `the folder ${folderID} is no longer listed for this account`)
    if (error instanceof SourceError && error.code === "ACCOUNT_MISMATCH") stale(method, "the account credential or shared sign-in changed since the preview")
    throw error
  }
  assertIdentity(method, captured, current.identity)
  if (!sameFolder(captured, current)) stale(method, `the folder ${folderID} changed since the preview`)
  return current
}

/** Recheck a series-rule capture against the same account's current `list_series_rules` and `list_folders` facts. */
export async function recheckSeries(runtime: { readonly provider: Provider }, call: MethodCall, method: string): Promise<SeriesRuleTarget> {
  const captured = folderRecord(call, method)
  const ruleID = captured["rule_id"]
  if (typeof ruleID !== "string" || ruleID === "") stale(method, "the preview recorded no rule_id")
  const scope = captured["scope"]
  if (scope !== "all" && scope !== "from_this") stale(method, "the preview recorded no valid scope")
  const startsFrom = captured["starts_from"]
  if (typeof startsFrom !== "string" || startsFrom === "") stale(method, "the preview recorded no starts_from")
  let located: SeriesRuleTarget
  try {
    located = await seriesRule(runtime, call, ruleID as string)
  } catch (error) {
    if (error instanceof SourceError && error.code === "INPUT_INVALID") stale(method, `the series rule ${String(ruleID)} is no longer listed for this account`)
    if (error instanceof SourceError && error.code === "ACCOUNT_MISMATCH") stale(method, "the account credential or shared sign-in changed since the preview")
    throw error
  }
  assertIdentity(method, captured, located.folder.identity)
  if (located.rule.id !== ruleID || located.rule.scope !== scope || located.rule.startsFrom !== startsFrom) {
    stale(method, `the series rule ${String(ruleID)} changed since the preview`)
  }
  if (!sameFolder(captured, located.folder)) stale(method, `the folder ${located.folder.id} changed since the preview`)
  return located
}

/** Recheck a new-folder capture: same credential evidence, displayed name, owner and audience as the preview. */
export async function recheckCreate(
  runtime: { readonly provider: Provider },
  call: MethodCall,
  method: string,
  name: string,
  expectedAudience: string,
): Promise<void> {
  const recheck = await verifiedRecheck(runtime, call, method)
  if (
    recheck["folder_name"] !== name ||
    recheck["owner"] !== "the account owner" ||
    recheck["audience"] !== expectedAudience
  ) {
    stale(method, "the new folder's name, owner or audience differs from the preview")
  }
}
