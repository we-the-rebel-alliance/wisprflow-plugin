# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it. The
[repository style](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md#the-contract)
asks every repository to state the same five lines; this page is the full version. The
[README](https://github.com/we-the-rebel-alliance/wisprflow-plugin#readme) states the same in brief.

## For

People and teams whose meetings Wispr Flow's Notetaker records, and the apps and automations that read those
meetings. It reads Notetaker meetings oldest first, with a cursor bound to the account, so a restart continues where it
stopped and another account's cursor is refused. It passes Wispr Flow's 26 MCP tools through for transcripts,
summaries, Scratchpad notes, folders, calendar events and contact details, and reports every alias as `ready`,
`needs_sign_in` or `error`.

Each alias is its own MCP server, OAuth session, permission rule and cursor, so two or more Wispr Flow accounts never
share one. The plugin stores no credential and no meeting. It reads three sources and writes through eight
preview-then-commit actions: a plan previews one change, discloses the exact text, folder target and audience, and
writes nothing; the commit runs one vendor tool from the plan it kept, once. Raw MCP write and delete tools are
explicitly refused because a pass-through write has no preview or single-use plan.

## Not for

It is not the plugin protocol, the host that loads it or another vendor's integration.

[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) holds the protocol, the conformance suite
and the fence. [OpenCode](https://github.com/anomalyco/opencode) hosts and loads the plugin and owns sign-in, the MCP
transport, permission prompts and limits. Each other provider's plugin holds its own integration with its vendor's API
or MCP server.

It is not a Wispr Flow client library, CLI or MCP server for other software to import or call. This repository is one
OpenCode plugin for Wispr Flow: three sources to read and eight preview-then-commit actions to write.

## Publishes

`v0.0.0-beta.1` is a beta release for OpenCode 2.6.7. An annotated tag `v<version>` on a green commit of `master` starts
`release.yml`, which checks that the tag names the package version, packs the release files, writes `SHA256SUMS` with
each file's bare name, verifies it with `sha256sum -c SHA256SUMS`, and creates the GitHub Release. The Release carries
three files:

| File | What it is |
|---|---|
| the packed tarball of `@we-the-rebel-alliance/wisprflow-plugin` | the package at the tag's version, with its committed `dist/index.js`, skills and assets |
| `conformance.json` | the plugin-kit conformance report, on plugin-contract v0 |
| `SHA256SUMS` | the SHA-256 digest of the tarball and the report |

A consumer pins the beta tag, `github:we-the-rebel-alliance/wisprflow-plugin#v0.0.0-beta.1`, and
installs it with `opencode plugin add`. The tag runs with no build and no runtime dependency. Its manifest is at
`capabilities.version` 2 on plugin-contract v0, under the RPC id `wisprflow` and the tool namespace `wisprflow`, with
three sources (`wisprflow.meetings`, `wisprflow.meetings.list` and `wisprflow.calendar`), eight preview-then-commit
actions and one bus event, `changed`. Nothing is published to npm; the docs site is published separately to GitHub Pages from `master`, not as a release artefact.

## Consumes

| What | Pin |
|---|---|
| [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.0.0-beta.2 | the tag in `package.json`, and commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd` in `package-lock.json` |
| OpenCode's plugin API and SDK 2.6.7 | the version and `sha512` integrity in `package-lock.json`; the exact supported host is `2.6.7`, with `tested` empty pending stock binary verification |
| Wispr Flow's MCP server | `https://api.wisprflow.ai/connect/mcp`, the vendor's live server, which carries no version pin |

plugin-contract is a development dependency: the runtime modules the plugin uses are bundled into `dist/index.js`.
The MCP server is the one vendor endpoint, named once in `src/provider/client.ts`; the plugin reaches no other vendor
API and no other MCP server.

## Run by

The OpenCode hosts that install it: a person's own OpenCode, from the release tag, and the host an app builds, whose
curated set pins its release. `deploy` pins that release in its environments, but it does not run the plugin itself:
the host that installs it does.
