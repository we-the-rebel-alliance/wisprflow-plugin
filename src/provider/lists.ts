/**
 * The list snapshots: Wispr Flow folders, Scratchpad notes and folder series rules as the contract's `list` output.
 *
 * Each read calls one vendor read tool for the account and answers `{ source, account, data, asOf, trust }`: `data`
 * holds up to 50 items with a bounded id and one-line text, never editable. A title, owner, folder name or preview
 * holding a secret is left out for good, as the other snapshots do, and the whole answer stays inside the source's
 * 64 KB `maxBytes` by dropping items from the end.
 */
import { secretKinds, SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { readFolders, readSeriesRules } from "./folders.ts"
import { SOURCE, type Search } from "./meetings.ts"

/** The most bytes one answer holds: every list source's `maxBytes`. */
const MAX_BYTES = 65_536
/** The registry's list output holds 50 items. One answer returns no more. */
const MAX_ITEMS = 50
/** The contract's list item id is 1 to 128 characters. */
const ID_MAX = 128
/** The contract's list item text is at most 200 characters. */
const TEXT_MAX = 200
const NOTE_MAX = 200
const CONTROL = /\p{Cc}/gu
const NEXT = "Read the provider list again; if it keeps failing, update the plugin."

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined

/** One item as the contract's `list` output carries it. */
interface ListItem {
  readonly id: string
  readonly text: string
  readonly note?: string
}

/** The snapshot one list read answers. */
export interface ListSnapshot {
  readonly source: string
  readonly account: string
  readonly data: { readonly items: readonly ListItem[]; readonly editable: false }
  readonly asOf: string
  readonly trust: "untrusted"
}

/** One line of at most `max` characters, control characters removed and whitespace collapsed. */
function oneLine(value: string, max: number): string {
  const clean = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

function invalid(what: string): never {
  throw new SourceError({ code: "SCHEMA_VIOLATION", what: `${what}.`, next: NEXT })
}

function identifier(value: string | undefined, what: string): string | undefined {
  if (value === undefined) return undefined
  if (/\s|\p{Cc}/u.test(value)) invalid(`${what} is not an id this plugin can name`)
  return value.length <= ID_MAX ? value : undefined
}

/** Build one list snapshot and drop items from the end until its JSON fits `maxBytes`. */
function snapshot(account: string, now: number, items: ListItem[]): ListSnapshot {
  const answer: ListSnapshot = {
    source: SOURCE,
    account,
    data: { items, editable: false },
    asOf: new Date(now).toISOString(),
    trust: "untrusted",
  }
  while (items.length > 0 && new TextEncoder().encode(JSON.stringify(answer)).length > MAX_BYTES) items.pop()
  return answer
}

/** The notes of a `search_scratchpad_notes` answer: its list under the names the tool uses, or a bare list. */
function notesOf(data: unknown): readonly unknown[] {
  if (Array.isArray(data)) return data
  if (!record(data)) invalid("search_scratchpad_notes did not answer a page")
  for (const key of ["notes", "items", "results", "data"]) {
    if (Array.isArray(data[key])) return data[key] as readonly unknown[]
  }
  return invalid("search_scratchpad_notes answered no notes list")
}

/** The folders the user owns or joined as a list snapshot: id, name and a bounded owner/sharing note. */
export async function foldersSnapshot(search: Search, account: string, now: number): Promise<ListSnapshot> {
  const folders = readFolders(await search({}))
  const items: ListItem[] = []
  const seen = new Set<string>()
  for (const folder of folders) {
    if (items.length >= MAX_ITEMS) break
    const id = identifier(folder.id, `list_folders answered folder ${folder.id} with an id the list cannot carry`)
    if (id === undefined || seen.has(id)) continue
    const detail = folder.shared
      ? `Shared with ${folder.memberCount ?? folder.members.length} · owner ${folder.owner}`
      : `Private · owner ${folder.owner}`
    if (secretKinds(`${folder.name} ${folder.owner}`).length > 0) continue
    seen.add(id)
    items.push({ id, text: oneLine(folder.name, TEXT_MAX), note: oneLine(detail, NOTE_MAX) })
  }
  return snapshot(account, now, items)
}

/** The user's most recent Scratchpad notes as a list snapshot: id and title. */
export async function scratchpadSnapshot(search: Search, account: string, now: number): Promise<ListSnapshot> {
  const notes = notesOf(await search({ limit: MAX_ITEMS }))
  const items: ListItem[] = []
  const seen = new Set<string>()
  for (const note of notes) {
    if (items.length >= MAX_ITEMS) break
    if (!record(note)) invalid("search_scratchpad_notes answered a note that is not an object")
    const id = identifier(text(note["id"] ?? note["note_id"]), "search_scratchpad_notes answered a note without a valid id")
    if (id === undefined || seen.has(id)) continue
    const preview = text(note["preview"] ?? note["snippet"])
    const title = text(note["title"] ?? note["name"] ?? note["heading"] ?? preview) ?? "Untitled note"
    if (secretKinds(`${title} ${preview ?? ""}`).length > 0) continue
    const clean = oneLine(title, TEXT_MAX)
    if (clean === "") continue
    seen.add(id)
    items.push({ id, text: clean })
  }
  return snapshot(account, now, items)
}

/** The user's own folder series rules as a list snapshot: rule id, folder and starts_from note. */
export async function seriesSnapshot(search: Search, account: string, now: number): Promise<ListSnapshot> {
  const rules = readSeriesRules(await search({}))
  const items: ListItem[] = []
  const seen = new Set<string>()
  for (const rule of rules) {
    if (items.length >= MAX_ITEMS) break
    const id = identifier(rule.id, `list_series_rules answered rule ${rule.id} with an id the list cannot carry`)
    if (id === undefined || seen.has(id)) continue
    const label = rule.folderName ?? rule.folderID
    if (secretKinds(`${label} ${rule.startsFrom}`).length > 0) continue
    seen.add(id)
    items.push({ id, text: oneLine(label, TEXT_MAX), note: oneLine(`Scope ${rule.scope} · starts ${rule.startsFrom}`, NOTE_MAX) })
  }
  return snapshot(account, now, items)
}
