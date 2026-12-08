# Installation

## Before you start

- OpenCode `>=2.4.1 <2.5.0`. The plugin is tested on 2.4.5; another release is refused with `HOST_UNTESTED`.
- Node.js 24, which OpenCode runs on.
- A Wispr Flow account that can sign in to Wispr Flow's MCP server.

## Install

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.10
```

Or add the package to `opencode.json(c)`:

```json
{
  "plugins": [{ "package": "github:we-the-rebel-alliance/wisprflow-plugin#v0.0.10" }]
}
```

Install from a release tag. There is no `master` install: the tag carries the committed `dist/index.js` and the
contract it was built with.

## Sign in

One account is the MCP server `wisprflow`:

```sh
opencode mcp auth wisprflow
```

`/connect` lists the same server. The plugin never asks for a password or an API key; OpenCode holds the OAuth
session and Wispr Flow's server holds the credentials.

## Check it

`status` reports the plugin and every alias as `ready`, `needs_sign_in` or `error`. It takes no account.

`probe` names the signed-in credential of one alias and takes an optional `account`:

```json
{ "account": "default" }
```

With one account, `probe` may leave out `account`. See [Accounts](../accounts.md) for more than one.

## Next

- [Quick start](quickstart.md) reads the first meeting.
- [Configuration](../configuration.md) sets access and accounts.
- [Errors](../reference/errors.md) explains a refusal.
