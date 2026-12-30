/**
 * The handler table: one entry per method the manifest declares, by the method's name.
 *
 * A handler says what one method looks like and does the work; `register` adds the account selector, the doors, the
 * permission assertions and the answer checks. The 26 `mcp:<tool>` methods are the vendor server's own and have no
 * handler here: the manifest declares them for their class and access rule, and the server owns the tools.
 *
 * The eight Wispr Flow writes are a preview and a commit each: the preview is a `read` that writes nothing, and the
 * commit runs one vendor tool from the plan its preview answered.
 */
import type {
  AccountProfile,
  AccountStatus,
  DynamicAccountAddInput,
  DynamicAccountAddOutput,
  DynamicAccountRemoveInput,
  DynamicAccountRemoveOutput,
  DynamicAccountResult,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import { accountsAddHandler, accountsHandler, accountsRemoveHandler } from "./accounts.ts"
import { calendarAgendaHandler } from "./calendar-agenda.ts"
import { eventsListHandler } from "./events-list.ts"
import { commitFolderAddMeetingHandler, planFolderAddMeetingHandler } from "./folder-add-meeting.ts"
import { commitFolderAddSeriesHandler, planFolderAddSeriesHandler } from "./folder-add-series.ts"
import { commitFolderCreateHandler, planFolderCreateHandler } from "./folder-create.ts"
import { commitFolderRemoveMeetingHandler, planFolderRemoveMeetingHandler } from "./folder-remove-meeting.ts"
import { commitFolderRemoveSeriesHandler, planFolderRemoveSeriesHandler } from "./folder-remove-series.ts"
import { commitFolderRenameHandler, planFolderRenameHandler } from "./folder-rename.ts"
import { commitNotesAppendHandler, planNotesAppendHandler } from "./notes-append.ts"
import { commitNotesEditHandler, planNotesEditHandler } from "./notes-edit.ts"
import { probeHandler } from "./probe.ts"
import { foldersListHandler, scratchpadListHandler, seriesListHandler } from "./snapshots.ts"
import { statusHandler } from "./status.ts"
import type { Provider } from "../provider/client.ts"

/** The plugin state the handlers may read, built once in `setup`. */
export interface HandlerRuntime {
  /** The plugin's id, as the manifest names it. */
  readonly plugin: string
  /** The installed package name, which a page states. */
  readonly packageName: string
  /** The validated manifest, which `status` reports from. */
  readonly manifest: Manifest
  /** The package version, which `status` reports. */
  readonly version: string
  /** The OpenCode release the plugin runs on. */
  readonly hostVersion: string
  /** The accounts the options declare, in their order. */
  readonly accounts: readonly AccountProfile[]
  /** Optional live account list reader reflecting dynamically added or removed aliases. */
  readonly getAccounts?: () => readonly AccountProfile[]
  /** Optional callback invoked whenever status checks observe account states (used for quiet skill gating). */
  readonly onStatusChange?: (accounts: readonly AccountStatus[]) => Promise<void> | void
  /** Optional dynamic account add handler backed by `createDynamicAccountsManager`. */
  readonly accountsAdd?: (input?: DynamicAccountAddInput) => Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  /** Optional dynamic account remove handler backed by `createDynamicAccountsManager`. */
  readonly accountsRemove?: (input: DynamicAccountRemoveInput) => Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
  /** What registering the MCP servers could not do, for `status`. */
  readonly accountProblems: readonly string[]
  readonly provider: Provider
  /** The clock a page's `asOf` is stamped with; tests pass a fixed one. */
  readonly clock: () => number
}

/** Every method's handler. */
export function handlersFor(runtime: HandlerRuntime): HandlerTable {
  return {
    status: statusHandler(runtime),
    accounts_list: accountsHandler(runtime),
    accounts_add: accountsAddHandler(runtime),
    accounts_remove: accountsRemoveHandler(runtime),
    probe: probeHandler(runtime),
    events_list: eventsListHandler(runtime),
    calendar_agenda: calendarAgendaHandler(runtime),
    folders_list: foldersListHandler(runtime),
    scratchpad_list: scratchpadListHandler(runtime),
    series_list: seriesListHandler(runtime),
    plan_notes_append: planNotesAppendHandler(runtime),
    commit_notes_append: commitNotesAppendHandler(runtime),
    plan_notes_edit: planNotesEditHandler(runtime),
    commit_notes_edit: commitNotesEditHandler(runtime),
    plan_folder_create: planFolderCreateHandler(runtime),
    commit_folder_create: commitFolderCreateHandler(runtime),
    plan_folder_rename: planFolderRenameHandler(runtime),
    commit_folder_rename: commitFolderRenameHandler(runtime),
    plan_folder_add_meeting: planFolderAddMeetingHandler(runtime),
    commit_folder_add_meeting: commitFolderAddMeetingHandler(runtime),
    plan_folder_remove_meeting: planFolderRemoveMeetingHandler(runtime),
    commit_folder_remove_meeting: commitFolderRemoveMeetingHandler(runtime),
    plan_folder_add_series: planFolderAddSeriesHandler(runtime),
    commit_folder_add_series: commitFolderAddSeriesHandler(runtime),
    plan_folder_remove_series: planFolderRemoveSeriesHandler(runtime),
    commit_folder_remove_series: commitFolderRemoveSeriesHandler(runtime),
  }
}
