# Troubleshooting

Every failure reads `CODE: What happened. Next step: What to do.` Start with `status` when the plugin does not behave;
it reports every alias as `ready`, `needs_sign_in` or `error` and never reads a meeting. The complete code list is in
[Errors](../reference/errors.md).

## No Wispr Flow tools, or `NEEDS_SIGN_IN`

Sign in to that account's server: open `/mcps` and choose it, or run `opencode mcp auth wisprflow` for the default
account and `opencode mcp auth wisprflow-<alias>` for another.

## `ACCOUNT_REQUIRED`

The plugin serves several aliases and the call names none. Pass `account`, one of the aliases `status` lists.
`ACCOUNT_UNKNOWN` means the alias is not configured; `status` has the real list.

## `RATE_LIMITED` or `UNAVAILABLE`

`RATE_LIMITED` means the provider asked the plugin to slow down: wait a minute, then retry with fewer, narrower calls.
`UNAVAILABLE` on a read means the vendor's MCP server is not connected, or the plugin could not read the answer as a
whole: retry once, then call `status`; a server that stays missing usually needs a restart. On a write commit,
`UNAVAILABLE` can mean the change was dispatched and its outcome is uncertain: do not retry automatically, check the
folder, meeting or rule state with a read, and preview a new attempt only after the person asks. Raw MCP mutation
tools follow their class and the access rules, and the action shows more before you decide.

## `CURSOR_INVALID` or `ACCOUNT_MISMATCH`

A cursor belongs to one account, source and sign-in. Read again without it, or pass the cursor with the account that
issued it. A cursor from another account is `CURSOR_INVALID`; one from an older sign-in for the same alias is
`ACCOUNT_MISMATCH`; read again with `since` in both cases.

## No meetings

A meeting is listed once it started two hours ago, when its notes are most likely done. On the free plan the provider
locks meetings older than 30 days, so a read that starts more than 29 days ago answers a `gap` and restarts at 29 days
ago. Pass `since`, or the previous cursor, to read a longer window. An empty page is not a failed one.

## A tool asks for permission

Permissions are allow-by-default under `options.access: "all"`; add an OpenCode `ask` rule or set `options.access` to
`ask-changes` to prompt before mutating calls. `get_participant_contacts` and `get_meeting_participants_enriched` are
ordinary reads under `options.access: "all"`, so add an explicit `ask` rule if the person wants a prompt for other
people's contact data. Adding a meeting or series to an external-company folder requires `confirm_external: true`
after naming the folder's owner; removing a meeting from an external-company folder works without
`confirm_external`.

## `HOST_UNTESTED`

OpenCode is not the supported release `2.6.7`. The plugin still starts and reports untested status; install OpenCode
2.6.7 to run the supported release.

## `PERMISSION_DENIED`

The person's deny rule, `read-only` or a declined prompt under `ask-changes` refused the call. Change the rule or the
`access` level; the plugin never routes around a refusal.

## `SCHEMA_VIOLATION` from setup

A bundled `skills/<id>/SKILL.md` has invalid YAML, a missing field or a bare block marker. The error names the file;
reinstall the plugin or fix the file. Descriptions written as `>`, `|`, `>-` or `|-` register their text.

## The docs site does not build

Run the commands CI runs:

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

A strict build fails on a broken link, a page missing from `nav`, or a page not in `docs/`.
