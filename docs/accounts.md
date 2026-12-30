# Accounts

Several aliases at once, each signed in separately.

<!-- generated:accounts -->
Accounts are held by the **mcp** mechanism: the vendor's MCP server holds them.

The profile has no fields.
<!-- /generated:accounts -->

## Sign in

The mechanism is `mcp`: Wispr Flow's MCP server holds the credentials. OpenCode adds one server per alias, named
`wisprflow` for `default` and `wisprflow-work` / `wisprflow-personal` for the other aliases. Each server has its own
OAuth, so two aliases are two independent sessions. Sign in through OpenCode's MCP sign-in, once per alias.

The account profile has no fields: the alias names the server, and nothing else differs between accounts.

## Picking an account

Pass `account: "<alias>"` on `events_list`, `calendar_agenda`, `folders_list`, `scratchpad_list`, `series_list`,
`probe` and every `plan_*` method; `status` and `accounts_list` take no account. With one alias it may be left out. With two aliases and no account, the call is
refused with `ACCOUNT_REQUIRED`, whose next step lists the aliases. An alias the plugin does not serve is
`ACCOUNT_UNKNOWN`.

Cursors are bound to the account. A cursor issued for `work` and passed with `personal` is `CURSOR_INVALID`, never a
silent restart. The page's owner is OpenCode's sign-in for that alias's server, marked `verified: false`; a new sign-in
changes the owner id, and a cursor from the old sign-in is `ACCOUNT_MISMATCH`.

## The vendor's own tools

The 26 pass-through MCP tools take no `account`: their alias is the server that owns them. A rule or a grant for
`work` reaches `wisprflow-work_<tool>` only, never `wisprflow-personal_<tool>`. The host registers each server with one
prefix: `default` is `wisprflow` and an alias is `wisprflow-<alias>`, including an alias named `wisprflow`, which gets
`wisprflow-wisprflow`, never a doubled tool prefix. Every pass-through tool follows its class and the access level:
permissions are allow-by-default under `all`, `ask-changes` asks before every mutating call, `read-only` denies them,
and an explicit user rule or manifest `effect: "deny"` always applies.

Sign-in belongs to OpenCode. Requested provider scopes appear at review, verified grants appear after connection, and the
plugin requests no OpenCode scope of its own. A wrong account, stale callback or limited grant does not become a verified
connection.

## Status and account listing

`status` lists every alias in the order the options name them, with `ready`, `needs_sign_in` or `error`, each alias's MCP
server and its active credential entry. `accounts_list` takes no account and returns every configured alias with its
server, non-secret sign-in label and `active` state without mutating active credentials. Disconnecting or revoking one
alias clears only that alias's cached owner state without affecting other aliases. A failure's reason is one line of at
most 160 characters, with query values, bearer credentials and token-shaped words replaced.
