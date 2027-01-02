# Testing and checks

CI calls the organisation's reusable plugin workflow pinned at commit `9d8a2e4d7fd27c8d0ea1fe37dcd48f3c7fc96b4d` with
`check_font_coverage: true` on the public runner. Its `check` job runs the plugin's checks, `docs` builds this site with
`mkdocs build --strict` and proves it carries its own OpenMono and Inter faces and OFLs, the CSS code and text font
variables and the absence of known external font hosts. `actionlint` lints every workflow and `install` installs the pushed
commit in OpenCode. The `pack` job runs `npm run test:pack`, `brand` runs the brand guard and `repo-check` verifies
repository standards. The `ci` job requires `plugin`, `pack`, `brand` and `repo-check` to pass.

## Locally

```sh
npm ci --ignore-scripts
npm run check
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

`npm run check` runs, in order:

1. `biome check .` for lint;
2. `npm run check:brand`, which refuses another product's name in any tracked text file, the committed bundle included;
3. `tsc -p tsconfig.json` for the type check;
4. `npm run bundle`, which rebuilds the committed `dist/index.js`;
5. `npm test`, the unit, host and fixture tests;
6. `npm run test:pack`, which installs the packed tarball and starts OpenCode 2.6.7 with it;
7. `plugin-kit check`, the T0, T1 and forbidden-pattern gate;
8. `plugin-kit docs --check`, which fails when a generated section drifts from the manifest.

CI also runs `npm run bundle && git diff --exit-code dist/` and fails when the committed bundle is stale.

## The RPC host test

`test/host/rpc.test.ts` drives `events_list` through OpenCode 2.6.7's real RPC door with the synthetic account the
unit tests use, and proves that a populated page crosses the door. The page schema carries `pattern` keywords, and
OpenCode refuses to encode an RPC answer against a schema it does not trust; `plugin-contract` attaches its Standard
Schema validator to every RPC output schema, so the page is accepted.

## The manifest first

Change `capabilities` in `package.json` before the code: a method, source or action, with its class, operations,
accounts and cost. Then the handler in `src/handlers/`, the provider call in `src/provider/`, and the tests. The
register refuses a handler the manifest does not declare, and a declared method without one.

## Generated docs

Generated sections sit between `<!-- generated:<section> -->` and `<!-- /generated:<section> -->`. Edit the manifest,
then run:

```sh
npx plugin-kit docs
```

`npm run check` fails when a section drifts. The five files that carry generated sections are `README.md`,
`docs/capabilities.md`, `docs/configuration.md`, `docs/accounts.md` and `docs/automations.md`.

## The guards

Two unit tests keep the sweep from growing back. `test/unit/exports.test.ts` reads the repository's own sources, `src/`,
`test/` and `scripts/`, never `node_modules/` or a build output, and fails when a name `src/`, `test/support/` or
`scripts/` exports is not imported by name from another file: a name nothing imports is dead weight in the bundle, so
it stays private. Its matches are real import clauses resolved to the importing file, not words in a comment or a
same-named local, and `test/support/handlers.ts` is why: `OPTIONS` there is imported by `test/host/rpc.test.ts` precisely
because a local copy would hide the export from the guard. `test/unit/docs.test.ts` reads every page and fails when one
names an OpenCode release other than the exact supported `2.6.7`, or a skill failure code `src/skills.ts` does not throw.

## Synthetic provider and sign-in screens

`test/support/fake.ts` uses synthetic names, times, notes and calendar events, with no real account or provider call.
`test/unit/presentation.test.ts` and `scripts/check-presentation.mjs` exercise the production sidecar with a neutral page
and two alternate synthetic host brands, requested versus verified scopes, and wrong-account or wrong-provider evidence
that must fail closed. The production sidecar keeps neutral provider copy and no invented scope dictionary.

The synthetic provider in `test/support/handlers.ts` is stateful for folders, series rules and a separate meeting notes
store: `test/unit/undo.test.ts` proves adding then removing a meeting restores membership, while series add and remove
cannot restore the previous rule. Notes appends and edits change only that independent store, a repeated append returns
`already_present: true` without a second passage, and an ambiguous write leaves the provider effect and a spent plan
that stays spent after the journal reopens. `test/unit/meetings.test.ts` proves synthetic meetings at a local-day
boundary and a daylight-saving change keep their UTC instants, meeting links, summary wording and `transcript` flags
apart from transcript and private-note wording, then calls the shipped `formatMeetingAnswer` formatter for the fixed
`America/New_York` example. The formatter is the development-tree `./answer` entry (`dist/answer.js`, not in the
published `v0.0.17` tarball): it uses the local Node runtime `Intl`/ICU tzdb as the authoritative IANA oracle, does not
embed static zone rules or invent DST labels, and renders an actual `events_list` event into local date, local clock,
accurate UTC offset, safe quoted share link, summary and exact matching `view_transcript` text. A runtime without
`Intl` returns `TIME_ZONE_UNAVAILABLE`; Code Mode cannot import the package entry as is. `test/unit/answer.test.ts`
proves the local runtime tzdb coverage (including `America/Vancouver`, historical `Asia/Almaty` and New York), both
repeated DST clock times, the local-day boundary, structured `occurredAtUtc` preserved while displayed text contains no
raw UTC timestamp, no-Intl unavailability, fixed numeric offset zone refusals with
genuine IANA names and `UTC` preserved, genuine long summaries split across `text`/`sections[]` joined exactly at
spaces, newlines, tabs, CRLF and multi-section boundaries, malformed or out-of-order `Summary (part N)` section rows,
genuine Wispr share URLs versus arbitrary protocol/authority/userinfo refusals and unavailable wording,
directional override/isolate controls refused across every emitted field, JSON-quoted multiline data so labels cannot
be forged, secret/control screening with no echo or logging, and malformed source, kind, ids, dates and time zones
without throwing. `test/host/notes.test.ts` drives those routes, the declined notes edit, the applied-then-lost append and the
registered shipped skill guidance through the built bundle in the embedded OpenCode 2.6.7 host using the plugin's
default one argument setup, default contract registration and default durable journal under temporary `XDG_DATA_HOME`.
`test/pack/routes.test.ts` does the same through the development-tree tarball packed from this checkout (the published
`v0.0.17` tarball does not include `./answer`) installed and loaded in that host, resolves and imports
`@we-the-rebel-alliance/wisprflow-plugin/answer` from the installed package, renders the actual packed host
outputs for both clock repeats and the local-day boundary with the local runtime oracle, includes no-Intl, missing,
conflicting, secret/control, directional-control, arbitrary-share-link, numeric-offset, multiline-injection, genuine
separator-preserving long-summary, malformed-section and invalid-zone controls, and proves the packed skills carry the
same guidance. Those suites run against OpenCode 2.6.7 and the package build on this branch, using
only synthetic text and sanitised counts, and map the v0.0.16 recording's 19 unproven assertions below.
`test/unit/folders.test.ts` proves missing booleans, owner, stable recipient ids, complete canonical shared
audience, rule scope or `starts_from` are refused rather than defaulted or truncated, including long labels, duplicate
identities, duplicate display names and name-only entries. `test/unit/actions.test.ts` proves previews refuse
unavailable or malformed folder metadata instead of inventing private targets, disclose exact text/folder target and
complete recipient audience (splitting long lists or refusing with `TOO_LARGE`), capture the actual host-shaped
credential evidence (credential id, method and shared sign-in; no invented tenant or revision, and display labels are
display-only) and refuse stale, wrong-account, recipient-rename, same-count membership-swap, changed-`starts_from` or
re-sign drift commits (including create/notes, during awaited reads and after host tool resolution before dispatch)
before any write, require `rule_id` for `"remove_added"`, keep provider scope/incomplete/count fields, send
`confirm_external` for an external-company folder only after a confirmed preview, and do not retry an ambiguous failure.
`test/unit/manifest.test.ts` proves the allow-by-default rules at every access level, corrected share and delete
classes, series irreversibility, the six sources and the description and namespace budgets; `test/unit/snapshots.test.ts`
proves the folder, Scratchpad and series list snapshots, their secret screening, malformed-answer refusals and input
bounds. `test/pack/skills.test.ts` packs the tarball offline and proves both
skills are in it and parse;
the host pack test also reads the registered skills.

## Grounded presentation example for #74

The traceable synthetic fixtures are `BOUNDARY_MEETINGS` in `test/support/fake.ts`: they flow through
`src/provider/meetings.ts` `events_list` into `test/unit/meetings.test.ts` and both fixed-clock host and packed route
suites (`test/host/notes.test.ts` and `test/pack/routes.test.ts`). In the fixed viewer zone `America/New_York` the
emitted event facts are:

| Meeting id | Event `occurred_at` (UTC) | Runtime tzdb local result | Event `url` | Event `text` (summary only) | Event `labels` |
|---|---|---|---|---|---|
| `boundary-before` | `2026-11-01T05:30:00.000Z` | 2026-11-01 01:30 `UTC-04:00` | `https://notes.wisprflow.ai/shared/boundary-before` | `Summary wording before the clock change.` | `["transcript"]` |
| `boundary-after` | `2026-11-01T06:30:00.000Z` | 2026-11-01 01:30 `UTC-05:00` | `https://notes.wisprflow.ai/shared/boundary-after` | `Summary wording after the clock change.` | `["transcript"]` |
| `boundary-local-day` | `2026-11-02T03:30:00.000Z` | 2026-11-01 22:30 `UTC-05:00` | `https://notes.wisprflow.ai/shared/boundary-local-day` | `Summary wording at the local day boundary.` | `[]` |

Machine checks verify the emitted UTC instant, meeting link, summary text and `transcript` flag, the shipped
`formatMeetingAnswer` rendered answer for all three rows from packed host outputs through the local Node runtime's
`Intl`/ICU tzdb (verified here with Node 24.22.3 and tzdb `2026e`; no-`Intl` returns `TIME_ZONE_UNAVAILABLE`), the
genuine split long summary joined across `text` and `sections[]`, and missing, conflicting-source, unsafe/control and
invalid-zone controls. The rendered answer contains the local date, local clock and accurate UTC offset above and never exposes the raw UTC
`occurred_at` timestamp in displayed text (the structured `occurredAtUtc` field keeps it), JSON
quotes untrusted values so labels cannot be forged, keeps only genuine `https://notes.wisprflow.ai/shared/...` share
links (or the explicit unavailable line), refuses directional override/isolate controls and fixed numeric offsets,
labels the summary as a summary, and includes exact `view_transcript` text only for the matching meeting and account. The synthetic direct transcript-only quote for
`boundary-before` is `Exact transcript wording before the clock change.` and must not be replaced by its summary
`Summary wording before the clock change.` The remaining human check is to confirm that the assistant uses the shipped
guidance and formatter in its final brevity and wording, and that a live vendor `get_meeting` call with
`view_transcript: {}` is supplied only for the right meeting, alias and viewer zone. The vendor pass-through tools are
not proxied by this plugin, so live transcript retrieval and final model answer acceptance remain human checks with no
live provider data.

## Remaining #74 assertions mapped by package version

The v0.0.16 conformance recording reported 19 unproven assertions without a trusted synthetic provider fixture:
`T1.synthetic-fixture` x 1, `T1.cursor-persistence` x 1, `T1.replay-safe` x 8 and `T1.rpc-confirmation` x 9. The CLI
`plugin-kit check` still reports the same 19 warnings because it runs without that fixture and its synthetic host does
not model this plugin's MCP server status and credential connection shape. Actual plugin routes cover them as follows:

| v0.0.16 assertion | Method | Machine evidence | Status |
|---|---|---|---|
| `T1.synthetic-fixture` x 1 | plugin provider dependency | `test/support/opencode-host.ts` uses the real embedded OpenCode 2.6.7 host with the isolated synthetic vendor; `test/host/notes.test.ts` and `test/pack/routes.test.ts` use the default packed registration path | CLI warning remains without a trusted synthetic provider fixture |
| `T1.cursor-persistence` x 1 | `events_list` | `test/host/notes.test.ts` continues a cursor in a fresh host; `test/pack/routes.test.ts` does the same through the installed tarball; `test/unit/meetings.test.ts` covers cursor continuation cases | Covered on built and packed routes; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_notes_append` | `test/unit/act.test.ts` commits every write once and replays a completed plan to its recorded answer without a second write; its uncertain append refuses replay with `PLAN_USED`; `test/host/notes.test.ts` and `test/pack/routes.test.ts` prove an applied-then-lost append stays spent across restart while a new append is separate | Covered on act, built host and packed routes; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_notes_edit` | `test/unit/act.test.ts` commits every write once and replays a completed plan to its recorded answer without a second write; `test/unit/actions.test.ts` edits the independent notes store; the built host declines a valid plan; `test/pack/routes.test.ts` commits once, replays the same recorded answer with one edit call and one `changed` event, and separately declines a valid plan | Covered on act, built host and packed routes; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_create` | `test/unit/act.test.ts` commits every write once, replays its recorded answer and refuses a plan for another account | Covered on act; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_rename` | `test/unit/act.test.ts` commits every write once, replays its recorded answer and refuses a plan for another account | Covered on act; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_add_meeting` | `test/unit/act.test.ts` commits every write once and replays without a second write; its ambiguous test keeps the plan spent; `test/unit/undo.test.ts` proves membership and undo | Covered on act and unit state tests; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_remove_meeting` | `test/unit/act.test.ts` commits every write once and replays without a second write; `test/unit/undo.test.ts` proves removal and restoration | Covered on act and unit state tests; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_add_series` | `test/unit/act.test.ts` commits every write once and replays without a second write; `test/unit/undo.test.ts` proves a re-add creates a new rule | Covered on act and unit state tests; CLI warning remains |
| `T1.replay-safe` x 1 | `commit_folder_remove_series` | `test/unit/act.test.ts` commits every write once and replays without a second write; `test/unit/undo.test.ts` proves removal is irreversible | Covered on act and unit state tests; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `accounts_remove` | `test/unit/act.test.ts` declines the permission ask, refuses with `PERMISSION_DENIED` and proves the handler did not run; `test/unit/manifest.test.ts` proves generated access rules | Covered on act route; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_notes_append` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves allow, ask and deny rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_notes_edit` | `test/unit/act.test.ts` loops every commit with a declined ask; `test/host/notes.test.ts` and `test/pack/routes.test.ts` reject the real host ask with zero writes, unchanged notes and no `changed` event | Covered on act, built host and packed routes; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_create` | `test/unit/act.test.ts` loops every commit with a declined ask and separately proves the unhosted permission assertion; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_rename` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_add_meeting` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_remove_meeting` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_add_series` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |
| `T1.rpc-confirmation` x 1 | `commit_folder_remove_series` | `test/unit/act.test.ts` loops every commit with a declined ask proving zero provider calls and no `changed` event; `test/unit/manifest.test.ts` proves access rules | Covered on act; CLI warning remains |

## The shared test host

`test/support/` holds what the tests share: `fake.ts` is the synthetic Wispr Flow, `handlers.ts` is a fake host with one
MCP server per alias and the runtime the handlers read, `data-home.ts` points the contract's event log at a temporary
directory, and `until.ts` is the bounded wait the embedded host tests poll with.

## Fixtures

`fixtures/conformance.json` is the plugin's evidence to the conformance kit. This repository's provider is synthetic,
so `npm run fixtures` rebuilds the recording from invented people, meetings and sign-ins, and `test/fixture.test.ts`
replays every recorded answer through the handlers so the fixture cannot drift. With real accounts, record instead:

```sh
npx plugin-kit record --account work
npx plugin-kit record --account personal
```

`npx plugin-kit record` redacts credentials, emails, phone numbers and home directories before it writes.

## More

[CONTRIBUTING.md](https://github.com/we-the-rebel-alliance/wisprflow-plugin/blob/master/CONTRIBUTING.md) has the commit
and pull request conventions.
