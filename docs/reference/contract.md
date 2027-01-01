# Contract

What this repository is for, what it is not for, what it publishes, what it consumes and who runs it. The
[repository style](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md#the-contract)
asks every repository to state the same five lines; this page is the full version. The
[README](https://github.com/we-the-rebel-alliance/wisprflow-plugin#readme) states the same in brief.

## For

People and teams whose meetings Wispr Flow's Notetaker records, and the apps and automations that read those
meetings. It reads Notetaker meetings oldest first, with a cursor bound to the account, so a restart continues where it
stopped and another account's cursor is refused. It passes Wispr Flow's 26 MCP tools through for transcripts,
summaries, Scratchpad notes, folders, calendar events and contact details, reads snapshots for the next day's calendar,
folders, recent Scratchpad notes and folder series rules, and reports every alias as `ready`, `needs_sign_in` or
`error`.

Each alias is its own MCP server, OAuth session, permission rule and cursor, so two or more Wispr Flow accounts never
share one. The plugin stores no credential and no meeting. It reads six sources and writes through eight
preview-then-commit actions: a plan previews one change, discloses the exact text, folder target and audience, and
writes nothing; the commit runs one vendor tool from the plan it kept, once. Permissions are allow-by-default under
`all`; `ask-changes` asks before every mutating call, `read-only` denies them, and a user rule or manifest
`effect: "deny"` always applies. Every raw MCP tool follows its class and the access rules.

## Not for

It is not the plugin protocol, the host that loads it or another vendor's integration.

[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) holds the protocol, the conformance suite
and the fence. [OpenCode](https://github.com/anomalyco/opencode) hosts and loads the plugin and owns sign-in, the MCP
transport, permission prompts and limits. Each other provider's plugin holds its own integration with its vendor's API
or MCP server.

It is not a Wispr Flow client library, CLI or MCP server for other software to import or call. This repository is one
OpenCode plugin for Wispr Flow: six sources to read and eight preview-then-commit actions to write.

## Publishes

`v0.0.17` is a release for OpenCode 2.6.7. An annotated tag `v<version>` on a green commit of `master` starts
`release.yml`, which checks that the tag names the package version, packs the release files, writes `SHA256SUMS` with
each file's bare name, verifies it with `sha256sum -c SHA256SUMS`, and creates the GitHub Release. The Release carries
three files:

| File | What it is |
|---|---|
| the packed tarball of `@we-the-rebel-alliance/wisprflow-plugin` | the package at the tag's version, with its committed `dist/index.js`, skills and assets; the published `v0.0.17` tarball does not include the development-tree `./answer` entry or `dist/answer.js` |
| `conformance.json` | the plugin-kit conformance report, on plugin-contract v0 |
| `SHA256SUMS` | the SHA-256 digest of the tarball and the report |

A consumer pins the release tag, `github:we-the-rebel-alliance/wisprflow-plugin#v0.0.17`, and
installs it with `opencode plugin add`. The tag runs with no build and no runtime dependency. Its manifest is at
`capabilities.version` 2 on plugin-contract v0, under the RPC id `wisprflow` and the tool namespace `wisprflow`, with
six sources (`wisprflow.meetings`, `wisprflow.meetings.list`, `wisprflow.calendar`, `wisprflow.folders`,
`wisprflow.scratchpad` and `wisprflow.series`), eight preview-then-commit actions and one bus event, `changed`. Nothing is published to npm; the docs site is published separately to GitHub Pages from `master`, not as a release artefact.

## Consumes

| What | Pin |
|---|---|
| [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v0.8.3 | commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` in `package.json` and `package-lock.json` |
| OpenCode's plugin API and SDK 2.6.7 | the version and `sha512` integrity in `package-lock.json`; the exact supported host is `2.6.7`, with `tested` empty pending stock binary verification |
| Wispr Flow's MCP server | `https://api.wisprflow.ai/connect/mcp`, the vendor's live server, which carries no version pin |

plugin-contract is a development dependency: the runtime modules the plugin uses are bundled into `dist/index.js`.
The MCP server is the one vendor endpoint, named once in `src/provider/client.ts`; the plugin reaches no other vendor
API and no other MCP server.

## Run by

The OpenCode hosts that install it: a person's own OpenCode, from the release tag, and the host an app builds, whose
curated set pins its release. `deploy` pins that release in its environments, but it does not run the plugin itself:
the host that installs it does.
