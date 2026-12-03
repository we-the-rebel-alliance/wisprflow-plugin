# Changelog

## 0.0.9 (2026-12-02)

- CI calls `we-the-rebel-alliance/.github`'s reusable plugin workflow, pinned at the reviewed commit, so `merge_group:`
  and actionlint join the gate. The calling job is `plugin`, because a called workflow's checks report as
  `plugin / check`, and a top-level `ci` job keeps the required check's name. The pack test stays its own job, which
  `ci` needs too.
- The release and docs workflows call that repository's reusable workflows, so a Release carries bare-name
  `SHA256SUMS` over the committed `dist/`, and Pages deploys with the actions the reusable workflow pins.
- `package-lock.json` fetches plugin-contract over `git+https://`, so a runner needs no ssh key and no `insteadOf`
  rewrite.
- `package.json` is `private`, its description fits the house style with no trailing full stop, and the version is
  0.0.9, past the `v0.0.8` tag.
- The organisation's duplicated defaults leave the repository: the issue and pull request forms and `SECURITY.md` live
  once in `we-the-rebel-alliance/.github`.
- The `AGENTS.md` and `CONTRIBUTING.md` links point at plugin-contract's `docs/reference/`.

## 0.0.2 (2026-12-01)

- `status` writes `account.needs_sign_in` and `account.signed_out` for each alias, once per state change, through
  plugin-contract v0.1.1's event envelope.
- The Release's `SHA256SUMS` names each file by its bare name, so `sha256sum -c SHA256SUMS` works in the download
  folder.
- The test toolchain resolves `cross-spawn` 7.1.2, past GHSA-ghv9-86vm-4v8m; no shipped file changes.

## 0.0.1 (2026-12-01)

- The README states the repository's contract and the install steps; no method, option or behaviour changes.

## 0.0.0 (2026-11-25)

- The first release on plugin-contract v0: `Plugin.define`, `assertHost` and one `register` call.
- Several Wispr Flow accounts at once through the `mcp` mechanism, one server per alias (`wisprflow`,
  `wisprflow-<alias>`), each with its own OAuth session. `probe` and `status` answer per alias; the owner is OpenCode's
  sign-in, marked `verified: false`.
- The `wisprflow.meetings` events source: Notetaker meetings, oldest first, with a cursor bound to the account, the
  two-hour settle, the 30-day plan window, cap splitting, gaps, the late-meeting look-back and secret refusal.
- The `wisprflow.meetings.list` snapshot: up to 50 recent meeting titles, newest first, never editable.
- All 16 Wispr Flow MCP tools declared as `mcp:` pass-through methods; `get_participant_contacts` and
  `get_meeting_participants_enriched` ask first because they return other people's contact data.
- No write, no action and no bus event.
- The two skills (`wisprflow`, `wisprflow-meeting-brief`) are read from `skills/<name>/SKILL.md` and registered with
  `ctx.skill.transform` at setup, because the contract's `register` does not register skills. A frontmatter name that is
  not the folder, a missing description or an empty body fails setup with `SCHEMA_VIOLATION` and a next step.
- Docs, skills and `AGENTS.md` generated from the manifest where the contract renders them; conformance fixtures for two
  accounts; Biome lint, a pack test and `plugin-kit check` in CI.
