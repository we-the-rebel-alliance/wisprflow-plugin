/**
 * The folder and series-rule metadata the folder previews read through `list_folders` and `list_series_rules`.
 *
 * Every fact a preview discloses or a commit rechecks must be present in the provider answer: the folder's id, name,
 * owner, the explicit booleans `is_mine`, `shared`, `owner_outside_company` and `sharing_blocked`, and for a shared
 * folder its authoritative complete recipient membership. A missing or malformed field is a `SCHEMA_VIOLATION`; nothing
 * is defaulted into a private, owned folder. Recipients need a stable provider identity (`id`, `user_id`, `contact_id`
 * or `email`, or an email address string); a display name alone is refused rather than used as a mutable key. Labels
 * and membership are never truncated, and a list too large to disclose in full is refused with `TOO_LARGE` rather than
 * silently shortened. Each series rule must state its id, folder id, scope and `starts_from`.
 */
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"

/** One folder as `list_folders` describes it, with every text field kept in full. */
export interface FolderFacts {
  readonly id: string
  readonly name: string
  readonly owner: string
  readonly isMine: boolean
  readonly shared: boolean
  readonly ownerOutsideCompany: boolean
  readonly sharingBlocked: boolean
  readonly memberCount?: number
  /** Display labels for the complete recipient list, sorted by canonical member identity. */
  readonly sharedWith: readonly string[]
  /** Complete sorted unique canonical recipient identities, including every recipient the provider named. */
  readonly members: readonly string[]
}

/** One series rule as `list_series_rules` describes it. */
export interface SeriesRuleFacts {
  readonly id: string
  readonly folderID: string
  readonly folderName?: string
  readonly scope: "all" | "from_this"
  readonly startsFrom: string
}

const NEXT = "Read the provider list again; if it keeps failing, update the plugin."
const ID_MAX = 200
const NAME_MAX = 200
const STARTS_FROM_MAX = 120
const EMAIL = /^[^\s@]+@[^\s@]+$/

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function text(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim() !== "") return value.trim()
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

/** One line with control characters removed and whitespace collapsed, never truncated. */
function oneLine(value: string): string {
  return value.replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim()
}

function invalid(what: string): never {
  throw new SourceError({ code: "SCHEMA_VIOLATION", what: `${what}.`, next: NEXT })
}

function tooLarge(what: string): never {
  throw new SourceError({
    code: "TOO_LARGE",
    what,
    next: "Do this in the Wispr Flow app, or reduce what must be disclosed and preview again.",
  })
}

/** One bounded line: the cleaned text is refused when longer than the declared limit, never cut short. */
function boundedLine(value: unknown, what: string, max: number): string {
  const raw = text(value)
  if (raw === undefined) invalid(what)
  const clean = oneLine(raw)
  if (clean === "") invalid(what)
  if (clean.length > max) tooLarge(`${what} is ${clean.length} characters, over the ${max} this plugin discloses`)
  return clean
}

/** One opaque provider id: non-empty, bounded, without whitespace or control characters, and never abbreviated. */
function identifier(value: unknown, what: string): string {
  const raw = text(value)
  if (raw === undefined) invalid(what)
  if (/\s|\p{Cc}/u.test(raw)) invalid(`${what} is not an id this plugin can name`)
  if (raw.length > ID_MAX) tooLarge(`${what} is ${raw.length} characters, over the ${ID_MAX} this plugin accepts`)
  return raw
}

/** The list array inside a provider answer, under the names the tools use, or a bare list. */
function listOf(data: unknown, keys: readonly string[], what: string): readonly unknown[] {
  if (Array.isArray(data)) return data
  if (!record(data)) invalid(`${what} did not answer an object or a list`)
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key] as readonly unknown[]
  }
  return invalid(`${what} answered no ${keys[0] ?? "items"} list`)
}

function personLabel(value: unknown): string | undefined {
  if (typeof value === "string") {
    const clean = oneLine(value)
    return clean === "" ? undefined : clean
  }
  if (!record(value)) return undefined
  const name = text(value["name"] ?? value["display_name"])
  const email = text(value["email"])
  if (name !== undefined && email !== undefined) return oneLine(`${name} <${email}>`)
  if (name !== undefined) return oneLine(name)
  if (email !== undefined) return oneLine(email)
  const id = text(value["id"] ?? value["user_id"] ?? value["contact_id"])
  return id === undefined ? undefined : oneLine(id)
}

/**
 * A recipient's stable provider identity. Explicit ids and email addresses identify a member; departments and companies
 * without an id fall back to their name or display_name. Bare strings must be email addresses.
 */
function memberIdentity(value: unknown): string | undefined {
  if (typeof value === "string") {
    const candidate = value.trim()
    return EMAIL.test(candidate) ? candidate : undefined
  }
  if (!record(value)) return undefined
  return text(value["id"] ?? value["user_id"] ?? value["contact_id"] ?? value["email"] ?? value["name"] ?? value["display_name"])
}

/**
 * Complete canonical recipient membership: sorted unique keys and their complete display labels, never sliced or
 * truncated. Inactive entries are marked `(inactive)`. Duplicate entries for one key must agree on their label;
 * distinct keys that share a label are disambiguated with their key so the disclosure still names every recipient.
 */
function memberEntries(value: unknown, folderID: string): { readonly labels: readonly string[]; readonly keys: readonly string[] } {
  const raw = typeof value === "string" ? [value] : Array.isArray(value) ? value : value === undefined ? [] : undefined
  if (raw === undefined) invalid(`list_folders answered folder ${folderID} with an invalid shared_with`)
  const byKey = new Map<string, string>()
  for (const item of raw) {
    const key = memberIdentity(item)
    if (key === undefined) invalid(`list_folders answered folder ${folderID} with a shared_with member without a stable recipient id`)
    const baseLabel = personLabel(item) ?? oneLine(key)
    if (baseLabel === "") invalid(`list_folders answered folder ${folderID} with a shared_with member without a label`)
    const label = record(item) && item["active"] === false ? `${baseLabel} (inactive)` : baseLabel
    const previous = byKey.get(key)
    if (previous !== undefined) {
      if (previous !== label) invalid(`list_folders answered folder ${folderID} with duplicate recipient ${key} and conflicting labels`)
      continue
    }
    byKey.set(key, label)
  }
  const ordered = [...byKey.entries()].sort((left, right) => left[0].localeCompare(right[0]))
  const labelCounts = new Map<string, number>()
  for (const [, label] of ordered) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1)
  return {
    keys: ordered.map(([key]) => key),
    labels: ordered.map(([key, label]) => ((labelCounts.get(label) ?? 0) > 1 ? `${label} (${key})` : label)),
  }
}

function boundedCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : undefined
}

/**
 * Parse a `list_folders` answer. When `onlyFolderID` is passed, unrelated entries are skipped so one odd folder never
 * blocks changes to another folder; the requested folder must still state every fact a preview discloses and rechecks.
 */
export function readFolders(data: unknown, onlyFolderID?: string): FolderFacts[] {
  const rows = listOf(data, ["folders", "items", "results", "data"], "list_folders")
  const folders: FolderFacts[] = []
  for (const [index, row] of rows.entries()) {
    if (onlyFolderID !== undefined) {
      if (!record(row)) continue
      const candidateID = text(row["id"] ?? row["folder_id"])
      if (candidateID !== onlyFolderID) continue
    }
    if (!record(row)) invalid(`list_folders answered folder ${index} that is not an object`)
    const id = identifier(row["id"] ?? row["folder_id"], `list_folders answered folder ${index} without a valid id`)
    const name = boundedLine(row["name"] ?? row["title"], `list_folders answered folder ${id} without a name`, NAME_MAX)
    const owner = personLabel(row["owner"] ?? row["owner_name"])
    if (owner === undefined) invalid(`list_folders answered folder ${id} without an owner`)
    for (const flag of ["is_mine", "shared", "owner_outside_company", "sharing_blocked"] as const) {
      if (typeof row[flag] !== "boolean") invalid(`list_folders answered folder ${id} without boolean ${flag}`)
    }
    const shared = row["shared"] === true
    let memberCount: number | undefined
    if (row["member_count"] !== undefined) {
      memberCount = boundedCount(row["member_count"])
      if (memberCount === undefined) invalid(`list_folders answered folder ${id} with an invalid member_count`)
    }
    const membership = memberEntries(row["shared_with"], id)
    if (shared) {
      if (memberCount === undefined) invalid(`list_folders answered shared folder ${id} without member_count`)
      if (membership.keys.length === 0 && memberCount === 0) invalid(`list_folders answered shared folder ${id} without shared_with recipients`)
    }
    folders.push({
      id,
      name,
      owner,
      isMine: row["is_mine"] === true,
      shared,
      ownerOutsideCompany: row["owner_outside_company"] === true,
      sharingBlocked: row["sharing_blocked"] === true,
      ...(memberCount === undefined ? {} : { memberCount }),
      sharedWith: membership.labels,
      members: membership.keys,
    })
  }
  return folders
}

/** Parse a `list_series_rules` answer, requiring the rule id, folder id, scope and start boundary. */
export function readSeriesRules(data: unknown): SeriesRuleFacts[] {
  const rows = listOf(data, ["rules", "series_rules", "items", "results", "data"], "list_series_rules")
  const rules: SeriesRuleFacts[] = []
  for (const [index, row] of rows.entries()) {
    if (!record(row)) invalid(`list_series_rules answered rule ${index} that is not an object`)
    const id = identifier(row["rule_id"] ?? row["id"], `list_series_rules answered rule ${index} without a valid id`)
    const nested = record(row["folder"]) ? row["folder"] : undefined
    const folderID = identifier(row["folder_id"] ?? nested?.["id"], `list_series_rules answered rule ${id} without a valid folder_id`)
    const rawScope = text(row["scope"])
    if (rawScope !== "all" && rawScope !== "from_this") invalid(`list_series_rules answered rule ${id} without a valid scope`)
    const startsFrom = boundedLine(row["starts_from"], `list_series_rules answered rule ${id} without starts_from`, STARTS_FROM_MAX)
    const rawFolderName = row["folder_name"] ?? nested?.["name"]
    rules.push({
      id,
      folderID,
      ...(rawFolderName === undefined || rawFolderName === null ? {} : { folderName: boundedLine(rawFolderName, `list_series_rules answered rule ${id} with an invalid folder_name`, NAME_MAX) }),
      scope: rawScope,
      startsFrom,
    })
  }
  return rules
}
