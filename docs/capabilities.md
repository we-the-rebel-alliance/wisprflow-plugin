# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
| `accounts_add` | admin | none | none |
| `accounts_remove` | admin | none | none |
| `probe` | read | optional | none |
| `events_list` | read | optional | `search_meetings` |
| `mcp:get_calendar_event` | read | none | `get_calendar_event` |
| `mcp:get_meeting` | read | none | `get_meeting` |
| `mcp:get_meeting_by_calendar_id` | read | none | `get_meeting_by_calendar_id` |
| `mcp:get_meeting_participants_enriched` | read | none | `get_meeting_participants_enriched` |
| `mcp:get_participant_contacts` | read | none | `get_participant_contacts` |
| `mcp:get_scratchpad_note` | read | none | `get_scratchpad_note` |
| `mcp:get_upcoming_meeting` | read | none | `get_upcoming_meeting` |
| `mcp:list_folder_meetings` | read | none | `list_folder_meetings` |
| `mcp:list_folders` | read | none | `list_folders` |
| `mcp:list_meeting_series` | read | none | `list_meeting_series` |
| `mcp:list_upcoming_meetings` | read | none | `list_upcoming_meetings` |
| `mcp:resolve_calendar_link` | read | none | `resolve_calendar_link` |
| `mcp:resolve_share_link` | read | none | `resolve_share_link` |
| `mcp:search_calendar_events` | read | none | `search_calendar_events` |
| `mcp:search_meetings` | read | none | `search_meetings` |
| `mcp:search_scratchpad_notes` | read | none | `search_scratchpad_notes` |
| `mcp:add_to_meeting_notes` | write | none | `add_to_meeting_notes` |
| `mcp:edit_meeting_notes` | write | none | `edit_meeting_notes` |
| `mcp:create_folder` | write | none | `create_folder` |
| `mcp:rename_folder` | write | none | `rename_folder` |
| `mcp:add_meeting_to_folder` | share | none | `add_meeting_to_folder` |
| `mcp:remove_meeting_from_folder` | delete | none | `remove_meeting_from_folder` |
| `mcp:add_series_to_folder` | share | none | `add_series_to_folder` |
| `mcp:stop_adding_series_to_folder` | delete | none | `stop_adding_series_to_folder` |
| `mcp:get_meeting_attachments` | read | none | `get_meeting_attachments` |
| `mcp:list_series_rules` | read | none | `list_series_rules` |
| `calendar_agenda` | read | optional | `list_upcoming_meetings` |
| `folders_list` | read | optional | `list_folders` |
| `scratchpad_list` | read | optional | `search_scratchpad_notes` |
| `series_list` | read | optional | `list_series_rules` |
| `plan_notes_append` | read | optional | none |
| `commit_notes_append` | write | none | `add_to_meeting_notes` |
| `plan_notes_edit` | read | optional | none |
| `commit_notes_edit` | write | none | `edit_meeting_notes` |
| `plan_folder_create` | read | optional | none |
| `commit_folder_create` | write | none | `create_folder` |
| `plan_folder_rename` | read | optional | `list_folders` |
| `commit_folder_rename` | write | none | `rename_folder`, `list_folders` |
| `plan_folder_add_meeting` | read | optional | `list_folders` |
| `commit_folder_add_meeting` | share | none | `add_meeting_to_folder`, `list_folders` |
| `plan_folder_remove_meeting` | read | optional | `list_folders` |
| `commit_folder_remove_meeting` | delete | none | `remove_meeting_from_folder`, `list_folders` |
| `plan_folder_add_series` | read | optional | `list_folders` |
| `commit_folder_add_series` | share | none | `add_series_to_folder`, `list_folders` |
| `plan_folder_remove_series` | read | optional | `list_series_rules`, `list_folders` |
| `commit_folder_remove_series` | delete | none | `stop_adding_series_to_folder`, `list_series_rules`, `list_folders` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `wisprflow.meetings` | events | `meeting` | `events_list` | meeting | true | `search_meetings` | free |
| `wisprflow.meetings.list` | snapshot | `list` | `events_list` | meeting | true | `search_meetings` | free |
| `wisprflow.calendar` | snapshot | `agenda` | `calendar_agenda` | calendar | true | `list_upcoming_meetings` | free |
| `wisprflow.folders` | snapshot | `list` | `folders_list` | meeting | true | `list_folders` | free |
| `wisprflow.scratchpad` | snapshot | `list` | `scratchpad_list` | document | true | `search_scratchpad_notes` | free |
| `wisprflow.series` | snapshot | `list` | `series_list` | meeting | true | `list_series_rules` | free |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `wisprflow.notes-append` | local | `plan_notes_append` | `commit_notes_append` |
| `wisprflow.notes-edit` | local | `plan_notes_edit` | `commit_notes_edit` |
| `wisprflow.folder-create` | local | `plan_folder_create` | `commit_folder_create` |
| `wisprflow.folder-rename` | notify | `plan_folder_rename` | `commit_folder_rename` |
| `wisprflow.folder-add-meeting` | notify | `plan_folder_add_meeting` | `commit_folder_add_meeting` |
| `wisprflow.folder-remove-meeting` | notify | `plan_folder_remove_meeting` | `commit_folder_remove_meeting` |
| `wisprflow.folder-add-series` | notify, irreversible | `plan_folder_add_series` | `commit_folder_add_series` |
| `wisprflow.folder-remove-series` | notify, irreversible | `plan_folder_remove_series` | `commit_folder_remove_series` |

### Bus events

`rpc.wisprflow.changed`
<!-- /generated:capabilities -->

## Notes

- **`status`** reads no account. It reports the plugin's version, the OpenCode host, one entry per alias with its
  sign-in state, MCP server, active credential entry and owner, the agents whose rules no longer match the generated
  rules, and any next step.
- **`probe`** reads one account's owner and nothing else. It calls no provider tool; the owner is OpenCode's sign-in for
  the alias's MCP server, marked `verified: false`, and no unverified provider scope is claimed.
- **`events_list`** reads the `wisprflow.meetings` events source for one account, oldest first. A page names its owner,
  carries a cursor, and refuses a meeting whose title or summary holds a secret. The event text carries the supplied
  summary only; labels are exactly `shared` and `transcript` from the supplied flags, never invented, and private notes
  or transcript bodies never enter the event. The event keeps the supplied meeting link, and a `transcript` label is a
  flag that a transcript exists, not transcript text. Timestamps are UTC instants; a consumer converts them with the
  viewer's time zone, including daylight-saving boundaries. The package also publishes the read-only
  `@we-the-rebel-alliance/wisprflow-plugin/answer` entry in the development tree for the next release (not in the
  published `v0.0.17` tarball), whose deterministic `formatMeetingAnswer` renders one event with an explicit IANA
  viewer zone through the local Node runtime's `Intl`/ICU tzdb (refusing fixed numeric offsets), an accurate offset,
  genuine ordered summary sections with their separators, only a genuine Wispr share link or its unavailable line,
  safe quoted text, summary and exact matching `view_transcript` text, with explicit unavailable/unsafe refusals
  across directional controls and no network or writes; a runtime without `Intl` returns `TIME_ZONE_UNAVAILABLE`. A
  cursor is bound to the plugin, the source and the account; another
  account's cursor is `CURSOR_INVALID`, and another sign-in's is `ACCOUNT_MISMATCH`. With `list: "meetings"` the same
  method answers the `wisprflow.meetings.list` snapshot: up to 50 meeting titles from the window the free plan shows,
  newest first, never editable, and it refuses any undeclared input field.
- **The 26 `mcp:` methods** are Wispr Flow's own MCP tools, passed through by the vendor's server. The plugin declares
  each one so its class and access rule are known before it runs, but it does not proxy them. The two contact-data
  reads `get_participant_contacts` and `get_meeting_participants_enriched` return other people's email addresses, job
  titles, companies and contact ids, and are ordinary reads under allow-by-default permissions; an explicit user rule
  asks or denies them. The two folder-adding tools `add_meeting_to_folder` and `add_series_to_folder` are class
  `share` because a shared folder widens access; `remove_meeting_from_folder` and `stop_adding_series_to_folder` are
  class `delete`, and the note, folder create and rename tools are class `write`. No `mcp:` row carries `effect: ask`:
  under `all` every non-denied tool runs without forcing a prompt, `ask-changes` asks before every mutating call, and
  `read-only` denies them. Prefer the typed actions below; folder previews read `list_folders` (and `list_series_rules`
  for series rules) only to disclose targets and audiences.
- **`calendar_agenda`** reads the `wisprflow.calendar` snapshot: the next 24 hours of upcoming meetings on one
  account's calendar, as the contract's `agenda` output, soonest first. An event without an id or a start is left out,
  an event whose title, place, calendar or link holds a secret is left out, and the answer fits 64 KB.
- **`folders_list`**, **`scratchpad_list`** and **`series_list`** read the `wisprflow.folders`, `wisprflow.scratchpad`
  and `wisprflow.series` snapshots as the contract's `list` output: up to 50 items, never editable, each with an id and
  bounded one-line text. Folders keep the provider's own-first order with a bounded owner and sharing note; Scratchpad
  notes are newest first and an untitled note is named `Untitled note`; series rules carry the folder, scope and
  `starts_from`. A title or label holding a secret is left out, and each answer fits 64 KB. All three take only
  `source` `wisprflow` and `account`, and refuse any extra input.
- **The sources** are `wisprflow.meetings` (events: `meeting`, category `meeting`, private, free, 256 KB per page),
  `wisprflow.meetings.list` (snapshot: the `list` shape, category `meeting`, private, free, 64 KB per answer),
  `wisprflow.calendar` (snapshot: the `agenda` shape, category `calendar`, private, free, 64 KB per answer),
  `wisprflow.folders` (snapshot: the `list` shape, category `meeting`, private, free, 64 KB per answer),
  `wisprflow.scratchpad` (snapshot: the `list` shape, category `document`, private, free, 64 KB per answer) and
  `wisprflow.series` (snapshot: the `list` shape, category `meeting`, private, free, 64 KB per answer). All six are
  whole-source reads. No source declares a `scope` filter: `events_list` refuses `scope`, its list snapshot refuses
  every extra key, and `calendar_agenda`, `folders_list`, `scratchpad_list` and `series_list` refuse any input beyond
  `source`. No source declares `identityService`; owner identity is the unverified OpenCode credential and actors stay
  observed `mailto:` or `name:` values. The meetings, folders and series sources share the `Meetings` service, a
  5-minute suggested cadence and the `bus` signal, which is how the eight writes announce a change; the calendar source
  declares the `list_upcoming_meetings` operation and no signal, and the Scratchpad source declares
  `search_scratchpad_notes` and no signal, because neither is written here.
- **Eight writes, each a preview and a commit.** A preview is class `read` and plans the change; it writes nothing and
  calls no write tool, reading `list_folders` and `list_series_rules` only to disclose the folder target, audience and
  series consequences. Notes previews carry the exact text in `output.added_text` or `output.old_text` and
  `output.new_text`; folder previews carry the folder name and audience. A commit takes only the `planId` its preview
  answered and runs one vendor tool from the plan it kept, once, emitting one `changed` nudge. Under `all` every
  non-denied commit runs without forcing a prompt; `ask-changes` asks before every commit, `read-only` denies them, and
  a user rule or manifest `effect: "deny"` always applies. Commit answers preserve the
  provider's `scope` (which can be wider than requested), `incomplete` with `incomplete_reason`, added and removed
  counts, `unchecked_count`, `stopped`, `already_*` flags and `note`. Each action carries a title, a description,
  titled inputs, its effect list and explicit reversibility. A note append, a note edit and a private folder create are
  `local`; a folder rename and the four filing writes are `notify`, because shared folders expose the change to their
  members. Adding or removing a meeting is not reversible (whoever already read a meeting in a shared folder has read
  it), and removing from an external-company folder works without `confirm_external`. Series add and remove are `notify` plus `irreversible` with no undo because
  adding a series again cannot restore the previous rule or the meetings it removed. Notes edits, folder creation,
  folder removal and folder rename state no unsupported undo. Every folder preview requires complete provider facts
  (owner and explicit booleans with no defaults), stable recipient ids rather than display-name fallbacks, full
  disclosure or `TOO_LARGE` rather than truncated labels or confirmation lines, and refuses unavailable or malformed
  metadata instead of inventing a private target. Every preview captures the stable host credential evidence from
  OpenCode 2.6.7's connection shape (credential id, sign-in method and shared sign-in identity when present; no
  credential revision or tenant is supplied or claimed, tenant is null, and the mutable display label is not binding)
  plus the complete canonical recipient membership and series id/scope/`starts_from`; every commit, including notes and
  folder creation, rechecks that evidence before writing, after awaited reads and after host tool resolution before
  dispatch, and folder commits reread the same account's provider metadata and refuse stale, unknown or same-count
  membership-swapped targets and changed `starts_from` before any write. `starts_from` is disclosed and bounds
  `past_meetings: remove_added`, which requires the exact `rule_id`. For an external-company folder,
  `plan_folder_add_meeting` and `plan_folder_add_series` name the folder's owner and require `confirm_external: true`
  before committing with `confirm_external: true`. The plugin cannot change a meeting's sharing setting or create a share link; it returns only an existing
  `"share_link"`.
