# Wispr Flow

**Wispr Flow's Notetaker meetings as events, and its own MCP tools per account.**

Wispr Flow for OpenCode is for people and teams whose meetings Wispr Flow's Notetaker records. It reads the signed-in
person's meetings as contract events for automations, reports who is signed in, and passes Wispr Flow's 26 MCP tools
through to the agent: transcripts, summaries, Scratchpad notes, folders, calendar events and contact details. It also
reads list snapshots of folders, Scratchpad notes and folder series rules, and an agenda snapshot of the next day's
calendar. Permissions are allow-by-default under `all`; `ask-changes` asks before every mutating call, `read-only` denies
them, and a user rule or manifest `effect: "deny"` always applies. The eight typed preview-and-commit actions are the
journaled writes. Each account alias
is its own Wispr Flow MCP server, so two accounts never share an OAuth session, a permission rule or a cursor.

## Start here

| Goal | Page |
|---|---|
| Install the plugin and sign in | [Installation](getting-started/installation.md) |
| Read your first meeting | [Quick start](getting-started/quickstart.md) |
| Set options and access | [Configuration](configuration.md) |
| Add a second account | [Accounts](accounts.md) |
| Read meetings on a timer | [Automations](automations.md) |
| Fix a failure | [Troubleshooting](guides/troubleshooting.md) |

## What it declares

The plugin has its own reads (`status`, `accounts_list`, `probe`, `events_list`, `calendar_agenda`, `folders_list`,
`scratchpad_list` and `series_list`), its eight preview and commit pairs, 26 pass-through `mcp:<tool>` rows, eight
actions and six sources: `wisprflow.meetings`, `wisprflow.meetings.list`, `wisprflow.calendar`, `wisprflow.folders`,
`wisprflow.scratchpad` and `wisprflow.series`. It emits one bus event, `changed`. The complete declaration is in
[Capabilities](capabilities.md); the error codes are in [Errors](reference/errors.md).

## How a read works

The table reads as a numbered flow from the left node to the right node.

| Step | From | To | Connection |
| --- | --- | --- | --- |
| 1 | Agent or automation | events_list | |
| 2 | events_list | OpenCode MCP executor | |
| 3 | OpenCode MCP executor | Wispr Flow MCP server for the alias | |
| 4 | Wispr Flow MCP server for the alias | search_meetings | |
| 5 | search_meetings | Meeting events | |
| 6 | Meeting events | Cursor | |

OpenCode owns the transport, the sign-in and the permission rule. Wispr Flow owns the tool inputs and results. The
plugin declares the account, maps the answer and returns a page with a cursor. Action previews and results are kept
locally by `register` in `opencode/plugin-data/wisprflow/execution.sqlite` (see [Security](reference/security.md)).

## Help

- [Troubleshooting](guides/troubleshooting.md) for a sign-in, an account or a cursor.
- [Security](reference/security.md) for what leaves the machine and what an event carries.
- [Architecture](development/architecture.md) for the provider and the OpenCode APIs.
