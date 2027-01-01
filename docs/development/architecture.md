# Architecture

## Layers

| Layer | Files | Does |
|---|---|---|
| Entry | `src/index.ts` | `Plugin.define({ id, setup })`, `assertHost`, the account wiring, the skills and one `register` call |
| Accounts | `src/accounts.ts` | one Wispr Flow MCP server per alias, through the contract's `accounts` module |
| Skills | `src/skills.ts` | reads `skills/<name>/SKILL.md`, checks the frontmatter and registers each one with `ctx.skill` |
| Manifest | `src/manifest.ts` | reads `package.json` `capabilities` and checks it with the contract's validator |
| Answer formatter | `src/answer.ts` | the next-release read-only `./answer` entry: safe deterministic event rendering in an explicit viewer IANA zone through the local Node runtime `Intl`/ICU tzdb, with explicit unavailable when absent |
| Handlers | `src/handlers/` | one handler per method: the input, the answer schema, the description and the work |
| Provider client | `src/provider/client.ts` | the one vendor URL, the alias's server and tool, the sign-in, the error mapping |
| Meetings | `src/provider/meetings.ts` | the page, the cursor, the windows, the cap handling and the list snapshot |
| Calendar | `src/provider/calendar.ts` | the agenda snapshot, its time and size bounds and secret screening |
| Lists | `src/provider/lists.ts` | the folder, Scratchpad-note and series-rule list snapshots, their bounds and secret screening |
| Folders | `src/provider/folders.ts` | the strict folder and series-rule metadata a preview and the list snapshots read |
| Write facts | `src/provider/changes.ts` | the bounded provider facts a commit answer preserves |

The entry is deliberately thin. `register` from the contract wires doors 1 to 3: one agent tool per method in the
`wisprflow` namespace, the same tools in Code Mode, one RPC registration under `wisprflow`, the permission assertions on
`<alias>:<operation>`, and the access rules inserted into every agent. This repository never calls `ctx.tool`,
`ctx.rpc` or `ctx.permission` itself. Skills are the exception the contract does not cover: `src/skills.ts` adds them
through `ctx.skill.transform`, because OpenCode loads a plugin's skills only if the plugin registers them.

## The call path

1. OpenCode loads `dist/index.js` through the package's `./server` export and calls `setup(ctx)`.
2. `assertHost` refuses a host that lacks a required API. A release other than `2.6.7` starts and reports untested status; `allowUntestedHost` is reserved.
3. `src/accounts.ts` adds one MCP server per alias through `ctx.mcp.transform`, named `wisprflow` or
   `wisprflow-<alias>`. All aliases point at the same vendor URL; OpenCode keys OAuth by server name, so each alias is
   its own session.
4. `src/skills.ts` parses every `skills/<name>/SKILL.md` as YAML before the synchronous transform. Invalid YAML, a
   frontmatter name that is not the folder, a missing description or an empty body is `SCHEMA_VIOLATION` and stops
   setup; `registerSkills` adds the parsed skills through `ctx.skill.transform` after `register`.
5. `register` checks the handler table against `capabilities.methods`, resolves the accounts from the options, generates
   the access rules into every agent, and registers the tools and the single RPC id.
6. A call resolves the account, validates the input against the handler's schema, asserts the method's operations, runs
   the handler, checks the answer and maps a failure to the contract's error table.

## The provider

`src/provider/client.ts` is the only file that names the vendor. It says which server and which vendor tool belong to an
alias, reads the sign-in through the public host APIs (`ctx.mcp.list`, `ctx.integration.connection.active`), and maps a
host state to the contract's errors: `needs_auth` is `NEEDS_SIGN_IN`, a failed server or tool is `UNAVAILABLE` with a
redacted reason.

`events_list` reads through the host's own registered `search_meetings` tool, executed as the calling session and agent.
The host therefore asserts the vendor tool's own permission on every call, and a grant's fenced rules cover it.

`src/provider/folders.ts` reads the bounded folder and series-rule metadata (`list_folders`, `list_series_rules`) a
folder preview discloses: the folder name, owner, shared state, member count and labels, sharing block and
external-company ownership. Every boolean fact and the owner must be present; there are no defaults. Recipients need a
stable provider id (or email), never a display-name fallback, and labels, membership and confirmation lines are kept
whole or refused with `TOO_LARGE`. A folder preview never calls a write tool and refuses when the metadata read is
unavailable, malformed or missing the folder instead of inventing a private target. `src/provider/client.ts` reads the
exact OpenCode 2.6.7 connection shape: credential id, label, method and `experimental.identity`. The label is mutable
display text and never binding; `experimental.identity` is the shared sign-in name, not a tenant; the host has no
credential revision or tenant field, so tenant is captured as null and no verification of either is claimed. Missing
or incomplete credential evidence is refused. `src/handlers/folder-target.ts` captures that binding plus the folder
name, owner, complete canonical recipient membership and series id/scope/`starts_from` in every mutation plan; every
commit, including notes and folder creation, rechecks the credential evidence before writing, after awaited reads and
after the host resolves the server and tool immediately before dispatch, and folder commits reread the same account's
metadata and refuse stale, unknown or membership-swapped targets and changed `starts_from` with `PLAN_INVALID` before
calling a write tool. `"remove_added"` requires the exact `rule_id` so its `starts_from` boundary is bound.
`src/provider/changes.ts` preserves the provider's applied scope, counts, `incomplete_reason` and other partial-outcome
facts without copying note or meeting text.

`src/provider/lists.ts` turns `list_folders`, `search_scratchpad_notes` and `list_series_rules` answers into the
contract's `list` snapshot output: up to 50 items, bounded ids and one-line text, secret entries left out and the
answer kept inside 64 KB.

`src/provider/meetings.ts` turns `search_meetings` answers into contract events and builds every answer with the
contract's own modules:

- `makeEvent` normalises an event and computes its hash;
- `encodeBoundCursor` / `decodeBoundCursor` bind a cursor to the plugin, source and account;
- `screenEvents` refuses a meeting whose title or summary holds a secret;
- `fitPage` keeps a page inside the source's 256 KB;
- `eventsListResult` builds the page and its `gap`, `refused` and `asOf` fields.

A read walks the window a week at a time, splits a capped window in two, and answers a `window-truncated` gap only for a
minute the provider still caps. It looks back behind the cursor for a meeting that reached the provider late, and the
cursor carries short tags of what it already accounted for there.

## OpenCode APIs

| API | Who calls it |
|---|---|
| `Plugin.define` | `src/index.ts` |
| `ctx.app.version` | `src/index.ts`, for the host gate and status |
| `ctx.mcp.transform` | `src/accounts.ts` |
| `ctx.skill.transform` | `src/skills.ts` |
| `ctx.mcp.list`, `ctx.integration.connection.active`, `ctx.tool.list` | the provider client, reads only |
| `ctx.agent.transform` | `register`'s access rules |
| `ctx.tool.transform`, `ctx.rpc.register`, `ctx.permission.assert` | `register` only |

## Contract joins

This repository owns the Wispr Flow manifest metadata, provider mapping, handler table, skills and synthetic tests. It
does not reimplement the shared contract authority:

- **Manifest and consent.** `src/manifest.ts` validates the `capabilities.version: 2` value from the installed
  `package.json` through the contract's `./manifest` validator; the full and consent hashes are computed by that module.
- **Reads, binding and scope.** The plugin declares whole-source reads with explicit category and privacy, and
  refuses an undeclared `scope` or snapshot extra before calling the provider. Grant persistence, tenant/account binding,
  scope authorisation, privacy decisions and shared consumers remain the shared contract and host boundary;
  the synthetic tests here do not claim to qualify those consumers.
- **Execution, journal and confirmation.** Each preview is class `read`, writes nothing and only reads folder
  metadata for disclosure; each commit takes only `{ planId }` and runs one vendor tool from the plan. Permissions are
  allow-by-default under `all`; `ask-changes` asks before every mutating call, `read-only` denies them, and a user rule
  or manifest `effect: "deny"` always applies. Every `mcp:` row follows its class and the access rules, and no method
  carries a stale `effect: "ask"`. Durable plan journals, single-use host-signed grants,
  confirmation, status lookup and crash or uncertain recovery belong to the contract's `register` and the executing host. The plugin keeps no
  retry loop, background replay or alternate alias path; a failed write says its outcome may be uncertain and keeps its
  plan spent, while `register` replays a completed plan idempotently. The plugin sends the provider's
  `confirm_external` flag only when the previewed request carries it.
- **Conformance and releases.** Conformance/skill checks and release workflows are validated by CI.

## State and caching

The plugin keeps no content cache and no credential. The consumer owns the cursor and stores it; the plugin binds the
cursor to the account and refuses one that another account presents. `status` reads the host and the accounts on demand
and never calls the provider for content. The plugin declares one bus event, `changed`, because its eight typed writes
emit change nudges after their provider call succeeds.

## Bundle

`scripts/bundle.mjs` bundles `src/index.ts` into `dist/index.js` and `src/answer.ts` into `dist/answer.js` with esbuild.
`@opencode/*` stays external, because OpenCode provides it; the contract modules are bundled, so an install needs no
build step. `dist/` is generated by `npm run bundle` and committed; CI rebuilds it and fails when the committed copy is
stale. The development-tree formatter entry is pure local code: it uses the runtime's `Intl`/ICU tzdb and the plugin's
existing secret guard, genuine-share-URL and ordered-section checks, and directional-control refusals, with no
contract service, host API call, network, file, logging or static IANA table. The published `v0.0.17` tarball does not
include this entry or `dist/answer.js`; they are for the next release.
