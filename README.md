# Wispr Flow

<!-- header:start -->
<!-- header:meta {"title":"Wispr Flow","tagline_1":"Wispr Flow meetings and notes in OpenCode.","tagline_2":"Transcripts, summaries, Scratchpad and calendar.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/wisprflow-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/wisprflow-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/wisprflow-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/wisprflow-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/wisprflow-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
__        ___                  _____ _
\ \      / (_)___ _ __  _ __  |  ___| | _____      __
 \ \ /\ / /| / __| '_ \| '__| | |_  | |/ _ \ \ /\ / /
  \ V  V / | \__ \ |_) | |    |  _| | | (_) \ V  V /
   \_/\_/  |_|___/ .__/|_|    |_|   |_|\___/ \_/\_/
                 |_|

   Wispr Flow meetings and notes in OpenCode.
   Transcripts, summaries, Scratchpad and calendar.
```

<div align="center">

**Wispr Flow meetings and notes in OpenCode. Transcripts, summaries, Scratchpad and calendar.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/wisprflow-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/wisprflow-plugin/security/policy)

</div>

<!-- header:end -->

Wispr Flow's Notetaker meetings in OpenCode, for people and teams whose meetings Wispr Flow records: one Wispr Flow
account per alias, each meeting as an event for an app or an automation, and Wispr Flow's own MCP tools for everything
else.

## What it does

- Read Notetaker meetings as contract events, oldest first, with each meeting's start, attendees, summary and share
  link.
- Read on from a cursor that is bound to the account, so a restart continues where it stopped and another account's
  cursor is refused.
- Read transcripts, summaries, Scratchpad notes, folders, calendar events and contact details through Wispr Flow's own
  26 MCP tools, and read snapshots of the next day's agenda, folders, Scratchpad notes and folder series rules.
- Write a note, create or rename a folder, and file a meeting or a whole series into a folder, each as a preview a
  person confirms before it changes anything. Previews show the exact text, folder target and audience. Permissions are
  allow-by-default under `options.access: "all"`; `ask-changes` asks before every mutating call, `read-only` denies
  them, and a user rule or manifest `effect: "deny"` always applies.
- Report every alias as `ready`, `needs_sign_in` or `error`, and name the signed-in owner of one alias.
- Keep two or more Wispr Flow accounts apart: each alias is its own MCP server, OAuth session, permission rule and
  cursor.

### Local answer formatter

The development tree for the next release adds `@we-the-rebel-alliance/wisprflow-plugin/answer`, a read-only
deterministic formatter for one `events_list` event, built to `dist/answer.js`. The published `v0.0.17` tarball does not
contain this entry or `dist/answer.js` yet.

```js
import { formatMeetingAnswer } from "@we-the-rebel-alliance/wisprflow-plugin/answer"

const result = formatMeetingAnswer({
  event, // one unmodified wisprflow meeting event from events_list, including account alias, ids and occurred_at
  viewerTimeZone: "America/New_York",
  transcript: {
    source: "view_transcript",
    account: event.account,
    meeting_id: event.external_id,
    text: "exact text returned by the vendor view_transcript read",
  },
})
```

`result.ok` is `true` with `result.answer.text` showing the local date, local clock and UTC offset (never the raw UTC
`occurred_at` timestamp), plus structured fields including `occurredAtUtc`, share link, summary and transcript, or
`false` with an explicit `INVALID_TIME_ZONE`, `TIME_ZONE_UNAVAILABLE`,
`INVALID_EVENT`, `INVALID_UTC_TIMESTAMP` or `UNSAFE_INPUT` error. The formatter requires a local Node runtime with
full ICU time-zone data: it uses `Intl.DateTimeFormat` and the runtime's bundled tzdb as the authoritative IANA oracle,
does not embed static zone rules, and does not invent DST labels; the UTC offset is the runtime's accurate offset,
including daylight saving where that zone observes it. It was verified here with Node 24.22.3 and ICU tzdb `2026e`
(for example `America/Vancouver` `2026-12-25T07:30:00.000Z` is 00:30 `UTC-07:00`, and historical `Asia/Almaty` uses
its then-current offset). Fixed numeric offset zones such as `-05:00`, `+05:30` or `-0500` are refused even where
Node's `Intl` accepts them; only genuine IANA names and `UTC` are accepted. Another runtime without `Intl` or its tzdb
returns explicit `TIME_ZONE_UNAVAILABLE`, never a guessed time. Code Mode cannot import this package entry as is; use
the entry only where Node package imports are available, and otherwise apply the shipped guidance manually.

The event must be one unmodified `wisprflow` `meeting` event with matching `external_id` and `ids.meetingId`, valid
UTC `occurred_at`, account alias, genuine ordered `Summary (part N)` section rows and, when present, a genuine
`https://notes.wisprflow.ai/shared/...` share URL. Long summaries split by `events_list` across `text` and `sections[]`
are joined in order, keeping separator whitespace at the split boundary; malformed rows, out-of-order or mislabelled
sections and non-Wispr or userinfo share links are refused. Missing share links keep the explicit unavailable wording.
Input and transcript strings are screened with the plugin's existing secret guard, all directional override/isolate
controls (such as U+202E) and other unsafe controls are refused across every emitted field, and unsafe text is never
echoed or logged. Accepted untrusted text is JSON-quoted in the rendered lines so a newline cannot forge a
`Transcript (view_transcript)` or other label, while the structured `summary.text` and `transcript.text` fields
preserve the exact original text. `Summary (not a transcript)` is always labelled separately from `Transcript
(view_transcript)`, which appears only when `source`, `account` and `meeting_id` all match the event; missing,
wrong-source, conflicting and empty sources render an explicit `Transcript: unavailable (...)` line and never infer
transcript text from the `transcript` label or summary. The formatter makes no provider or network call, takes no
action on untrusted text and writes nothing. The skills reference this entry where the host can load the next-release
package entry.

## Contract

- **For:** people and teams whose meetings Wispr Flow's Notetaker records, and the apps and automations that read
  those meetings. It reads Notetaker meetings oldest first with an account-bound cursor, passes Wispr Flow's 26 MCP
  tools through, previews and commits eight typed writes, and reports each alias's sign-in.
- **Not for:** the plugin protocol, the host that loads it or another vendor's integration.
  [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) holds the protocol, the conformance suite
  and the fence; OpenCode hosts and loads the plugin; and each other provider's plugin holds its own integration with
  its vendor's API or MCP server. This repository is Wispr Flow's meetings, folders, Scratchpad notes, series rules,
  calendar agenda and its eight typed writes alone.
- **Publishes:** the release `v0.0.17` for OpenCode 2.6.7. A release tag `v<version>` carries the packed
  npm tarball of `@we-the-rebel-alliance/wisprflow-plugin`, the plugin-kit conformance report `conformance.json` and
  `SHA256SUMS`. The published `v0.0.17` tag installs the committed `dist/index.js`, skills and assets, whose manifest
  is at `capabilities.version` 2 on plugin-contract v0. The `./answer` entry and `dist/answer.js` are in the development
  tree for the next release, not in the published `v0.0.17` tarball. Nothing is published to npm.
- **Consumes:** the contract `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`
  in `package-lock.json`; OpenCode's plugin API and SDK
  2.6.7, pinned by version and `sha512` integrity, with OpenCode `2.6.7` the supported target, `tested` empty
  pending stock binary verification, and other versions starting and reporting untested status, refusing only when a
  required API is missing; and Wispr Flow's MCP server at `https://api.wisprflow.ai/connect/mcp`, the vendor's live
  server, which carries no version pin.
- **Run by:** the OpenCode hosts that install it, a person's OpenCode and the host an app builds, whose curated set
  pins the release. `deploy` pins that release in its environments but does not run the plugin itself.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/cccf84a31421717b335bde9f7d06bf86e5a863ec/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.

## Highlights

- **Notetaker events.** A meeting arrives with its start, attendees, summary and share link, and a page carries a
  cursor and a gap when the provider cannot reach further.
- **26 pass-through tools.** Every Wispr Flow MCP tool is declared with its class, so its class and access rule are
  known before it runs: the reads are `read` and the writes carry their own class.
- **One server per alias.** `wisprflow` is the default; `wisprflow-work` and `wisprflow-personal` are others, each with
  its own OAuth session.
- **No credentials of its own.** OpenCode owns sign-in, the MCP transport, permission prompts and limits.
- **Eight typed writes.** A note append, a note edit, a folder create and rename, and filing a meeting or a whole
  series in or out of a folder. Notes and folder creation are `local`; folder rename and the four folder-filing
  actions are `notify`. Adding or removing one meeting has no undo claim (whoever already read a meeting in a shared
  folder has read it), and removing from external-company folders works without `confirm_external`. Adding a meeting
  or series to an external-company folder requires `confirm_external: true` after naming the owner. Series add and
  remove are `notify` and `irreversible` because a later add cannot restore the previous rule or meetings. Previews
  disclose the exact text, resolved folder name, owner and complete recipient audience; unavailable folder metadata
  refuses the preview instead of inventing a target, and long audiences are split across confirmation lines or refused
  with `TOO_LARGE`, never truncated. Every commit rechecks the stable host credential evidence (credential id, method
  and shared sign-in when present; the mutable display label is not binding and no revision or tenant is invented)
  after awaited reads and after host tool resolution before dispatch, refusing re-sign drift, stale targets,
  same-count audience swaps, name-only recipient fallbacks and changed series `starts_from` (which bounds
  `"remove_added"`, so that mode requires the exact `rule_id`). Each preview writes nothing and calls no write tool; each
  commit runs one vendor tool from its plan, once, and nudges one `changed` event. Raw MCP mutation tools follow their
  class and the access rules; the typed action shows more before you decide.
- **Privacy and identity.** All six sources are private with an explicit `meeting`, `document` or `calendar` category.
  No scope filter or verified provider identity service is declared, and meeting events carry only the supplied
  summary and labels.
- **Allow-by-default permissions.** Under `options.access: "all"`, every non-denied method and pass-through tool runs
  without forcing a prompt; `ask-changes` asks before every mutating call and `read-only` denies them. The person's own
  OpenCode rules, operator policies and a manifest `effect: "deny"` always apply.
- **Account-bound cursors.** A cursor from another account or an older sign-in is refused, never silently restarted.
- **A calendar agenda.** `calendar_agenda` reads the next day of upcoming meetings as the contract's `agenda`
  snapshot, soonest first.
- **Four more snapshots.** `folders_list`, `scratchpad_list` and `series_list` answer folders, recent Scratchpad notes
  and folder series rules as the contract's `list` snapshot; `events_list` with `list: "meetings"` answers recent
  meeting titles.
- **Two agent skills.** `wisprflow` covers the reads and writes, and `wisprflow-meeting-brief` prepares a meeting
  brief.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.17
opencode mcp auth wisprflow
```

In OpenCode's terminal app you can also open `/mcps`, choose `wisprflow` and sign in. In an app that has no `/mcps`, open its list of MCP servers in the settings and sign in there.

Ask the agent to list your latest meetings, or call `status` to see every alias. OpenCode `2.6.7` is the supported
target with `tested` empty pending stock binary verification; other versions start and report untested status,
refusing only when a required API is missing.

## Documentation

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md), [Configuration](docs/configuration.md) |
| Guides | [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Errors](docs/reference/errors.md), [Security](docs/reference/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing and checks](docs/development/testing.md), [Release](docs/development/release.md) |

## Capabilities

The declaration below is generated from the manifest.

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

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

```sh
npm ci --ignore-scripts
npm run check
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

`npm run check` runs Biome, the brand guard, the type check, the bundle, the unit, host and fixture tests, the pack
test, `plugin-kit check` and `plugin-kit docs --check`. CI calls the organisation's reusable plugin workflow pinned at
commit `9d8a2e4d7fd27c8d0ea1fe37dcd48f3c7fc96b4d` with `check_font_coverage: true`: `check` runs the same steps, `docs` builds
this site with strict MkDocs and proves it carries its own OpenMono and Inter faces and OFLs, the CSS code and text font
variables and no font host, `actionlint` lints every workflow and `install` installs the pushed commit in OpenCode
2.6.7. A `pack` job runs the packed tarball, a `brand` job runs the brand guard, and a `repo-check` job runs the
organisation's repository standard (decision 0058). The required `ci` job needs them all.
[CONTRIBUTING.md](CONTRIBUTING.md) has the commit and pull request conventions.

## Release

`v0.0.17` is a release for OpenCode 2.6.7. An annotated tag `v<version>` on a green commit of `master` starts
`release.yml`. The workflow checks that the tag names the package version, packs the tarball, the conformance report
and `SHA256SUMS`, and creates the GitHub Release. Nothing is published to npm; a consumer pins the tag. See
[CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. See [LICENSE](LICENSE).
