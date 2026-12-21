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
  26 MCP tools, and read the next day's agenda as a snapshot.
- Write a note, create or rename a folder, and file a meeting or a whole series into a folder, each as a preview a
  person confirms before it changes anything.
- Report every alias as `ready`, `needs_sign_in` or `error`, and name the signed-in owner of one alias.
- Keep two or more Wispr Flow accounts apart: each alias is its own MCP server, OAuth session, permission rule and
  cursor.

## Contract

- **For:** people and teams whose meetings Wispr Flow's Notetaker records, and the apps and automations that read
  those meetings. It reads Notetaker meetings oldest first with an account-bound cursor, passes Wispr Flow's 26 MCP
  tools through, previews and commits eight typed writes, and reports each alias's sign-in.
- **Not for:** the plugin protocol, the host that loads it or another vendor's integration.
  [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) holds the protocol, the conformance suite
  and the fence; OpenCode hosts and loads the plugin; and each other provider's plugin holds its own integration with
  its vendor's API or MCP server. This repository is Wispr Flow's meetings, calendar agenda and its eight typed writes
  alone.
- **Publishes:** the tag `v<version>` and its GitHub Release, carrying the packed npm tarball of
  `@we-the-rebel-alliance/wisprflow-plugin`, the plugin-kit conformance report `conformance.json` and `SHA256SUMS`.
  The tag installs the committed `dist/index.js`, whose manifest is at `capabilities.version` 1 on plugin-contract v0.
  Nothing is published to npm.
- **Consumes:** plugin-contract at `v0.0.0-beta`, pinned in `package.json` by tag and in `package-lock.json` by commit
  `06404083bb6a9f201e05c95410afefcbee0ca570`; OpenCode's plugin API and SDK 2.6.4, pinned by version and `sha512`
  integrity, with the host range `>=2.5.1 <2.7.0` tested on 2.6.4; and Wispr Flow's MCP server at
  `https://api.wisprflow.ai/connect/mcp`, the vendor's live server, which carries no version pin.
- **Run by:** the OpenCode hosts that install it, a person's OpenCode and the host an app builds, whose curated set
  pins the release. `deploy` pins that release in its environments but does not run the plugin itself.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.0.0-beta/docs/reference/presentation.md).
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
  series in or out of a folder. Each previews a plan and writes nothing; each commit runs one vendor tool from that
  plan, once, and nudges one `changed` event.
- **Three access levels.** `all`, `ask-changes` and `read-only` set the ceiling for every generated rule, and the two
  contact-data tools ask at every level.
- **Account-bound cursors.** A cursor from another account or an older sign-in is refused, never silently restarted.
- **A calendar agenda.** `calendar_agenda` reads the next day of upcoming meetings as the contract's `agenda`
  snapshot, soonest first.
- **Two agent skills.** `wisprflow` covers the reads and writes, and `wisprflow-meeting-brief` prepares a meeting
  brief.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.14
opencode mcp auth wisprflow
```

Ask the agent to list your latest meetings, or call `status` to see every alias. The plugin needs OpenCode
`>=2.5.1 <2.7.0`; it is tested on 2.6.4.

## Documentation

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md), [Configuration](docs/configuration.md) |
| Guides | [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Errors](docs/reference/errors.md), [Security](docs/reference/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing and checks](docs/development/testing.md), [Release](docs/development/release.md) |

The declaration below is generated from the manifest.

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

### Errors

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
test, `plugin-kit check` and `plugin-kit docs --check`. CI calls the organisation's reusable plugin workflow at
`master`: `check` runs the same steps, `docs` builds this site, `actionlint` lints every workflow and `install`
installs the pushed commit in OpenCode 2.6.4. A `pack` job runs the packed tarball, a `docs` job proves the built site
carries its own faces, a `brand` job runs the brand guard, and a `repo-check` job runs the organisation's repository
standard (decision 0058). The required `ci` job needs them all.
[CONTRIBUTING.md](CONTRIBUTING.md) has the commit and pull request conventions.

## Release

A release is an annotated tag `v<version>` on a `master` commit whose CI passed, cut with
`npx plugin-kit release <version>`. The release workflow checks that the tag names the package version, packs the
tarball, the conformance report and `SHA256SUMS`, and creates the GitHub Release. Nothing is published to npm; a
consumer pins the tag. See [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. See [LICENSE](LICENSE).
