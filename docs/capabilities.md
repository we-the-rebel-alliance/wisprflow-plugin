# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | none |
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
| `mcp:add_meeting_to_folder` | write | none | `add_meeting_to_folder` |
| `mcp:remove_meeting_from_folder` | delete | none | `remove_meeting_from_folder` |
| `mcp:add_series_to_folder` | write | none | `add_series_to_folder` |
| `mcp:stop_adding_series_to_folder` | write | none | `stop_adding_series_to_folder` |
| `mcp:get_meeting_attachments` | read | none | `get_meeting_attachments` |
| `mcp:list_series_rules` | read | none | `list_series_rules` |
| `calendar_agenda` | read | optional | `list_upcoming_meetings` |
| `plan_notes_append` | read | optional | none |
| `commit_notes_append` | write | none | `add_to_meeting_notes` |
| `plan_notes_edit` | read | optional | none |
| `commit_notes_edit` | write | none | `edit_meeting_notes` |
| `plan_folder_create` | read | optional | none |
| `commit_folder_create` | write | none | `create_folder` |
| `plan_folder_rename` | read | optional | none |
| `commit_folder_rename` | write | none | `rename_folder` |
| `plan_folder_add_meeting` | read | optional | none |
| `commit_folder_add_meeting` | write | none | `add_meeting_to_folder` |
| `plan_folder_remove_meeting` | read | optional | none |
| `commit_folder_remove_meeting` | write | none | `remove_meeting_from_folder` |
| `plan_folder_add_series` | read | optional | none |
| `commit_folder_add_series` | write | none | `add_series_to_folder` |
| `plan_folder_remove_series` | read | optional | none |
| `commit_folder_remove_series` | write | none | `stop_adding_series_to_folder` |

### Sources

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|
| `wisprflow.meetings` | events | `meeting` | `events_list` | free |
| `wisprflow.meetings.list` | snapshot | `list` | `events_list` | free |
| `wisprflow.calendar` | snapshot | `agenda` | `calendar_agenda` | free |

### Actions

| Action | Effect | Preview | Commit |
|---|---|---|---|
| `wisprflow.notes-append` | local | `plan_notes_append` | `commit_notes_append` |
| `wisprflow.notes-edit` | local | `plan_notes_edit` | `commit_notes_edit` |
| `wisprflow.folder-create` | local | `plan_folder_create` | `commit_folder_create` |
| `wisprflow.folder-rename` | local | `plan_folder_rename` | `commit_folder_rename` |
| `wisprflow.folder-add-meeting` | local | `plan_folder_add_meeting` | `commit_folder_add_meeting` |
| `wisprflow.folder-remove-meeting` | local | `plan_folder_remove_meeting` | `commit_folder_remove_meeting` |
| `wisprflow.folder-add-series` | local | `plan_folder_add_series` | `commit_folder_add_series` |
| `wisprflow.folder-remove-series` | local | `plan_folder_remove_series` | `commit_folder_remove_series` |

### Bus events

`rpc.wisprflow.changed`
<!-- /generated:capabilities -->

## Notes

- **`status`** reads no account. It reports the plugin's version, the OpenCode host, one entry per alias with its
  sign-in state and owner, the agents whose rules no longer match the generated rules, and any next step.
- **`probe`** reads one account's owner and nothing else. It calls no provider tool; the owner is OpenCode's sign-in for
  the alias's MCP server, marked `verified: false`.
- **`events_list`** reads the `wisprflow.meetings` events source for one account, oldest first. A page names its owner,
  carries a cursor, and refuses a meeting whose title or summary holds a secret. A cursor is bound to the plugin, the
  source and the account; another account's cursor is `CURSOR_INVALID`, and another sign-in's is `ACCOUNT_MISMATCH`.
  With `list: "meetings"` the same method answers the `wisprflow.meetings.list` snapshot: up to 50 meeting titles from
  the window the free plan shows, newest first, never editable.
- **The 26 `mcp:` methods** are Wispr Flow's own MCP tools, passed through by the vendor's server. The plugin declares
  each one so its class and access rule are known before it runs, but it does not proxy them. Two are `ask`:
  `get_participant_contacts` and `get_meeting_participants_enriched`, because they return other people's email
  addresses, job titles, companies and contact ids. Eight are writes, and `remove_meeting_from_folder` is `delete`:
  the contract refuses any class but `delete` for a `remove_*` method.
- **`calendar_agenda`** reads the `wisprflow.calendar` snapshot: the next 24 hours of upcoming meetings on one
  account's calendar, as the contract's `agenda` output, soonest first. An event without an id or a start is left out,
  an event whose title holds a secret is refused, and the answer fits 64 KB.
- **The sources** are `wisprflow.meetings` (events: `meeting`, private, free, 64 KB per page),
  `wisprflow.meetings.list` (snapshot: the `list` shape, private, free, 64 KB per answer) and `wisprflow.calendar`
  (snapshot: the `agenda` shape, calendar category, private, free, 64 KB per answer). The two meeting sources share the
  `Meetings` service, a 5-minute suggested cadence, the `search_meetings` operation and the `bus` signal, which is
  how the eight writes announce a change; the calendar source declares the `list_upcoming_meetings` operation and no
  signal, because it is read only.
- **Eight writes, each a preview and a commit.** A preview is class `read` and plans the change; it writes nothing and
  calls Wispr Flow not at all. A commit is class `write` and takes only the `planId` its preview answered. Every commit
  runs one vendor tool from the plan it kept, once, and emits one `changed` nudge. A note append and a note edit act on
  a meeting the events or list source lists; the six folder writes act on no listed item. The four folder writes that
  file or unfile a meeting or a series are `reversible`.
