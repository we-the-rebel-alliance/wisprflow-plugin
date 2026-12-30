# Changelog

## [0.0.17] - 2026-12-30

- **README:** aligns `README.md` to the canonical ten-section layout with `## Capabilities` and `## Errors` generated from the manifest, and pins the install example to `#v0.0.17`.
- **Skills and docs:** names all six sources (`wisprflow.meetings`, `wisprflow.meetings.list`, `wisprflow.calendar`, `wisprflow.folders`, `wisprflow.scratchpad`, `wisprflow.series`) and all eight actions in the main skill, and removes stale permission and beta wording across the README, docs and skills for `v0.8.3` allow-by-default permissions under `options.access: "all"`.
- **CI:** pins `reusable-plugin-ci.yml` to commit `b05dc2ef3d171ecce412b4bae157f82f879744ac` and keeps `reusable-plugin-release.yml` at commit `676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- **Version:** bumps `package.json` and `package-lock.json` to `0.0.17` and rebuilds `dist/index.js` and `fixtures/conformance.json`.

## [0.0.16] - 2026-12-30

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`) and rebuilds `dist/index.js`.
- **Permissions:** adopts allow-by-default permissions under `options.access: "all"`; `ask-changes` asks before every mutating call, `read-only` denies them, and explicit user OpenCode rules, operator policies and manifest `effect: "deny"` always apply. Removes the stale `effect: "ask"` declarations from the manifest.
- **Sources audit:** adds three list snapshot sources from the declared Wispr Flow MCP read tools: `wisprflow.folders` (`folders_list` over `list_folders`), `wisprflow.scratchpad` (`scratchpad_list` over `search_scratchpad_notes`) and `wisprflow.series` (`series_list` over `list_series_rules`), with handlers, provider readers, secret screening, 64 KB bounds, fixture entries and tests.
- **Actions audit:** all eight mutating MCP tools (`add_to_meeting_notes`, `edit_meeting_notes`, `create_folder`, `rename_folder`, `add_meeting_to_folder`, `remove_meeting_from_folder`, `add_series_to_folder`, `stop_adding_series_to_folder`) already have preview-then-commit actions; the declared server exposes no Scratchpad write or folder delete tool, so no new action is invented.
- **Docs and skills:** updates the access, capabilities, security, configuration, contract, architecture, testing and troubleshooting pages and both skills for the six sources and allow-by-default permissions.

## 0.0.15 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.8.1` (commit `ac7885054679c116c4df5633dfd6a258063fd324`) and rebuilds `dist/index.js`.
- **Added accounts:** inherits `plugin-contract` `v0.8.1` dynamic account profile validation and status aggregation.

## 0.0.0-beta.8 (2026-12-28)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.7` (commit `3a916c63e9f3696ad9be5793f2ce54d6eda71444`) and rebuilds `dist/index.js`.
- **Execution timeout:** sets a 120-second `timeout.execution` limit (`EXECUTION_TIMEOUT_MS = 120_000`) on every registered Wispr Flow MCP server.

## 0.0.0-beta.7 (2026-12-27)

- **OAuth:** forwards the full validated `options.oauth` value (including `clientId` when configured) so the authorization page reads client metadata from the configured document. If you signed in previously with a dynamically registered client, sign in once more so token renewal uses the configured client document.

## 0.0.0-beta.6 (2026-12-27)

- **Contract:** updates `@we-the-rebel-alliance/plugin-contract` to `v0.0.0-beta.5` and rebuilds `dist/index.js`.

## 0.0.0-beta.5 (2026-12-27)

- **Contract:** pins `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta.4`, commit `df67af905f984eb7d88ec2eae63bedfa25e61bc2`.
- **OAuth redirect configuration:** adds `options.oauth` validation accepting `redirectUri` and optional `clientId`, forwarding only `redirect_uri` to the MCP server configuration for dynamic client registration.
- **Quiet skills:** gates skill registration with `createQuietSurface` so skills register when at least one account reports `ready` and unregister when accounts disconnect.
- **Dynamic accounts:** adds `accounts_add` and `accounts_remove` on the primary `wisprflow` RPC with `class: "admin"`, `effect: "ask"`, and `accounts: "none"`, backed by `createDynamicAccountsManager` under `"accounts.dynamic.v1"`.
- **Conformance:** adds `ownerSwap` and `isolation` cases to `fixtures/conformance.json`.
- **Status and signal:** reports non-pending, non-connected, non-`needs_auth` MCP server states distinctly instead of collapsing them to connecting, and reuses the single server listing fetch in `signal()`.

## 0.0.0-beta.4 (2026-12-27)

- Maps read-tool authentication failures (`401`, `Unauthorized`, sign-in required) to `NEEDS_SIGN_IN` with `/mcps` and `opencode mcp auth <server>` guidance, and rate-limit failures (`429`, `too many requests`, `rate limit`) to `RATE_LIMITED` with optional `retryAfterSec` parsed from `Retry-After` and clamped to 1 to 3,600 seconds. Write tools continue to report uncertain `UNAVAILABLE` errors with no automatic retry.
- Splits meeting summaries longer than 4,096 characters across `text` and up to 20 `sections[]` chunks (`Summary (part 2)`, `Summary (part 3)`, ...), preferring a newline or whitespace boundary at or after character 3,000, and screens the full summary for secrets. Short summaries omit `sections`.
- Raises `wisprflow.meetings` `maxBytes` to 262,144 bytes while keeping snapshot sources at 65,536 bytes.

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- Moves the reusable release workflow pin to `676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- Adds tests for declined `commit_notes_edit` and non-retried unknown-outcome `commit_notes_append`.

## 0.0.0-beta.2 (2026-12-27)

- Sign-in instructions name `/mcps` and `opencode mcp auth <server>`.
- `status` reports a server that is still connecting as such and writes no account event for it.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.

Beta release for OpenCode 2.6.7.

- **Host baseline bump.** The supported OpenCode version moved from `2.6.6` to `2.6.7`; `tested` remains empty pending
  stock binary verification.
- **Manifest v2 and host.** `capabilities.version` is 2, the supported host is `2.6.7`, and `@opencode/plugin`, `@opencode/sdk` and `@opencode/client` are pinned to exact `2.6.7` with integrity digests. Another release starts and is reported as untested; `allowUntestedHost` has no effect.
- **Source metadata.** All three sources are private; the two meeting sources declare category `meeting` and the calendar
  source `calendar`. No scope filter is invented: reads are whole-source and reject an undeclared `scope`, and no source
  claims an unverified `identityService`.
- **Action metadata and confirmation.** All eight actions carry titles, descriptions, effects and explicit
  reversibility. Notes and folder creation are `local`; folder rename and the four folder-filing actions are `notify`.
  Adding or removing one meeting is not reversible (whoever already read a meeting in a shared folder has read it), and
  removing from an external-company folder works without `confirm_external`. Series add and remove
  are `notify` and `irreversible` because a later add cannot restore the previous rule or meetings. Non-local folder
  commits carry method `effect: ask`; the eight raw MCP write and delete tools carry `effect: ask` so the vendor's own
  tool asks every time and the action shows more before you decide (`read-only` still refuses them, and a commit asks at most once). Folder-adding tools are class `share` and remove/stop tools
  class `delete`. Previews require complete folder and rule facts, stable recipient ids rather than display-name
  fallbacks, refuse unavailable, malformed or overlong targets instead of truncating labels or confirmation lines,
  disclose the exact notes text, folder name, owner, complete recipient audience and series consequences (including
  `starts_from` for `remove_added`, which requires the exact `rule_id`). Previews capture the stable host credential
  evidence from OpenCode 2.6.6's connection shape (credential id, method and shared sign-in when present; the host
  supplies no revision or tenant, so none is claimed and tenant is null, and the mutable display label is not binding)
  plus the target facts for a commit recheck of the same account, name, owner, full canonical membership and series
  start; stale, unknown, recipient-rename or same-count membership swaps and re-sign drift are refused, including for
  create and note writes, after awaited reads and after host tool resolution before dispatch. Commit answers preserve
  provider scope, `incomplete_reason`, counts and partial outcomes; a failed write is uncertain and is never retried
  automatically. Adding to an external-company folder needs `confirm_external: true` in the preview.
- **Status and sign-in.** `status` names each alias's MCP server and active credential entry. The presentation sidecar
  records the host-owned sign-in copy without inventing a provider scope dictionary, and the screen fixtures cover
  neutral and two alternate brands, requested versus verified scopes, and wrong-account refusal.
- **Tool descriptions, skills and docs.** Every tool description is one line of at most 300 characters with its exact
  inputs and routing boundaries, and the namespace summary is at most 400 characters. The two skills state the exact
  pass-through tool inputs they use and route other meeting and calendar data to the matching plugin. The README, docs
  and changelog match the current code, manifest and beta tag grammar.
- **Clean-up.** Removed the unused account-context assertion, stale reversibility claims in handler comments and an
  obsolete calendar test setup; added guards for the description and namespace budgets.

## 0.0.14 (2026-12-21)

Wave 4 of the plugin, from pull request #66. No account, contract pin or host change: this release adds the calendar
agenda, the eight typed writes with their preview plans, one bus event, and the ten pass-through tools the manifest
still lacked.

- **The calendar agenda.** A `wisprflow.calendar` snapshot source and its `calendar_agenda` read: the next 24 hours of
  upcoming meetings on one account's calendar, as the contract's `agenda` output, soonest first, at most 50 items and
  64 KB per answer. It reads `list_upcoming_meetings`, and refuses an event whose title, place, calendar or link holds
  a secret.
- **Eight typed writes.** `wisprflow.notes-append`, `wisprflow.notes-edit`, `wisprflow.folder-create`,
  `wisprflow.folder-rename`, `wisprflow.folder-add-meeting`, `wisprflow.folder-remove-meeting`,
  `wisprflow.folder-add-series` and `wisprflow.folder-remove-series`. Each is a preview (`plan_*`, class `read`, which
  writes nothing and calls Wispr Flow not at all) and a commit (`commit_*`, class `write`, which runs one vendor tool
  from the plan its preview kept, once). The four folder writes that file or unfile a meeting or a series are
  `reversible`.
- **One bus event.** `events.changed` is declared, and each of the eight commits emits one `changed` nudge after its
  write.
- **Ten more pass-through tools.** `add_to_meeting_notes`, `edit_meeting_notes`, `create_folder`, `rename_folder`,
  `add_meeting_to_folder`, `remove_meeting_from_folder`, `add_series_to_folder`, `stop_adding_series_to_folder`,
  `get_meeting_attachments` and `list_series_rules` are now declared, so every one of the vendor's 26 live tools is in
  the manifest. The eight writes are class `write`; `remove_meeting_from_folder` is class `delete`, because the
  contract refuses any class but `delete` for a `remove_*` method. The read-only pair `get_meeting_attachments` and
  `list_series_rules` are class `read`.
- **The live capture and the fixture.** `test/fixtures/live-tools.json` records all 26 tools, and
  `fixtures/conformance.json` records the calendar snapshot, one preview and one commit per action, the five grant cases
  and an RPC input for every plan, so the host gate proves each confirm-then-commit path.

## 0.0.13 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.12 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.11 (2026-12-14)

Moves the plugin to OpenCode 2.5.1 and plugin-contract v0.6.0, and applies the repository standard in Decision 0058. No
method, schema or action changes: the reads, the 16 Wispr Flow MCP tools and the two skills are the same.

- **OpenCode 2.5.1:** `@opencode/plugin` and `@opencode/sdk` move from 2.4.5 to 2.5.1, and
  `capabilities.plugin.host.tested` names `2.5.1`. The host range becomes `>=2.4.5 <2.6.0`, so a 2.4.5 install still
  starts and a 2.6.0 host is `HOST_UNTESTED`. The host and pack suites boot the real 2.5.1 host, the conformance
  fixture and the status assertions follow, and CI installs the pushed commit on 2.5.1.
- **plugin-contract v0.6.0:** the pin moves from `v0.5.0` to `v0.6.0`, commit
  `b3af392c48abf670a85706b13230af0db119d63e`, over `git+https://`. `register` receives
  `{ telemetry: { version } }`, and `dist/index.js` and `NOTICE` are rebuilt from the new release.
- **Traced account events:** `status` passes the call's `traceparent` and `tracestate` to
  `createAccountTelemetry().record`, so an `account.*@1` record continues the host's trace instead of starting a root
  one.
- **Decision 0058:** `LICENSE` names `we-the-rebel-alliance` as the copyright holder; the README carries the managed
  header; `AGENTS.md` carries the managed `## Organisation baseline` block within its 120-line budget; and the
  organisation's `CODEOWNERS` and `actionlint.yaml` replace the local copies. `ci.yml` calls the reusable plugin CI and
  the reusable repository check at `master`, with `opencode-version: "2.5.1"` and the `repo-check` job in `ci.needs`;
  `release.yml` pins the reusable plugin release to `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- **Version:** `package.json`, `package-lock.json`, the bundle, the conformance fixture and every install pin in the
  README and the docs name 0.0.11.

## 0.0.10 (2026-12-08)

The OpenCode 2.4.5 baseline: the host API, the contract and the reusable workflows move up together, and no method,
schema or behaviour changes.

- Host: tested on OpenCode 2.4.5, inside the unchanged `>=2.4.1 <2.5.0` range. The dev dependencies
  `@opencode/plugin` and `@opencode/sdk` pin 2.4.5, the lockfile resolves `@opencode/client` 2.4.5 beside them, and
  the host and pack tests start that release.
- Contract: pinned to `plugin-contract` v0.4.3, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over
  `git+https://`. `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs are rebuilt against
  it; the manifest stays as it was apart from `host.tested`.
- CI: the reusable `ci` and `release` workflows of `we-the-rebel-alliance/.github` are pinned at commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, which installs 2.4.5 in the smoke test. `ci.yml` and `docs.yml` set
  `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs, so a Node step that fetches over TLS no longer
  fails with a chain error.
- The install pins in the README and the docs move to `v0.0.10`.

## 0.0.9 (2026-12-07)

The first release above the `v0.0.0` wave, cut from the merged wave work.

- The package resets to `0.0.9`, so the release tag sits above the `v0.0.8` line while the wave work, which landed on
  `0.0.0`, publishes for the first time.
- Contract: pinned to `plugin-contract` v0.4.1, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, over
  `git+https://`. This is the wave release that attaches the Standard Schema validator to an RPC method's output
  schema, so `events_list` answers its page over OpenCode 2.4.1's RPC door, and that removes the contract's default
  sign-in brand from the bundle.
- The release workflow calls the organisation's reusable plugin release at the reviewed commit, with `contents: write`
  and the public runner. It writes `SHA256SUMS` with each file's bare name, so `sha256sum -c SHA256SUMS` passes in the
  download folder, and nothing is published to npm.
- CI calls the organisation's reusable plugin CI and keeps the pack test as a job of its own. The `ci` job needs every
  job: the reusable check, the pack test, the docs build and the brand guard.
- The docs site sets code in OpenMono 1.001 and text in Inter 4.1, both self-hosted under `docs/fonts/` with their
  licences and SHA-256 pins. The theme's own font loader is off, so no page asks a font host.
- The brand guard reads every tracked text file and refuses another product's name. The repository names only its own
  product and its vendor.
- The plugin declares no action, so its manifest is unchanged.
- `status` and `probe` answer per alias, and `probe` names the signed-in owner, marked `verified: false`.
- The `wisprflow.meetings` events source lists Notetaker meetings oldest first, with a cursor bound to the account,
  the two-hour settle, the 30-day plan window, cap splitting, gaps, the late-meeting look-back and secret refusal. The
  `wisprflow.meetings.list` snapshot lists up to 50 recent meeting titles, newest first, and never edits them.
- All 16 Wispr Flow MCP tools are declared as `mcp:` pass-through methods. `get_participant_contacts` and
  `get_meeting_participants_enriched` ask first because they return other people's contact data.
- No write, no action and no bus event. This plugin is reads alone. The two skills, `wisprflow` and
  `wisprflow-meeting-brief`, are registered at setup from `skills/<name>/SKILL.md`.

## 0.0.0 (2026-12-06)

The clean `v0.0.0` line for the plugins wave. The plugin's reads and its contract are unchanged; the release, the
checks and the site move onto the organisation's standard.

- The release workflow calls the organisation's reusable plugin release at the reviewed commit, with `contents: write`
  and the public runner. It writes `SHA256SUMS` with each file's bare name, so `sha256sum -c SHA256SUMS` passes in the
  download folder, and nothing is published to npm.
- CI calls the organisation's reusable plugin CI and keeps the pack test as a job of its own. The `ci` job needs every
  job: the reusable check, the pack test, the docs build and the brand guard.
- The docs site sets code in OpenMono 1.001 and text in Inter 4.1, both self-hosted under `docs/fonts/` with their
  licences and SHA-256 pins. The theme's own font loader is off, so no page asks a font host.
- The brand guard reads every tracked text file and refuses another product's name. The repository names only its own
  product and its vendor.
- The plugin declares no action, so its manifest is unchanged, and the contract pin moves to `plugin-contract` v0.4.1
  with the action metadata and release checks. `package.json`, the lockfile and the contract pages name the tag and
  commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`. v0.4.1 attaches the Standard Schema validator to RPC output
  schemas, so `events_list` answers over OpenCode 2.4.1's RPC door instead of failing on the page schema's `pattern`
  keywords, and it removes the contract's default sign-in brand from the bundle.
- `status` and `probe` answer per alias, and `probe` names the signed-in owner, marked `verified: false`.
- The `wisprflow.meetings` events source lists Notetaker meetings oldest first, with a cursor bound to the account,
  the two-hour settle, the 30-day plan window, cap splitting, gaps, the late-meeting look-back and secret refusal.
- The `wisprflow.meetings.list` snapshot lists up to 50 recent meeting titles, newest first, and never edits them.
- All 16 Wispr Flow MCP tools are declared as `mcp:` pass-through methods. `get_participant_contacts` and
  `get_meeting_participants_enriched` ask first because they return other people's contact data.
- No write, no action and no bus event. This plugin is reads alone.
- The two skills, `wisprflow` and `wisprflow-meeting-brief`, are registered at setup from `skills/<name>/SKILL.md`.
