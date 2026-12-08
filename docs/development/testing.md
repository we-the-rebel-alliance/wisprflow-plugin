# Testing and checks

CI calls the organisation's reusable plugin workflow on the `boxd-public` runner. Its `check` job runs the plugin's
checks, `docs` builds this site with `mkdocs build --strict`, `actionlint` lints every workflow and `install` installs
the pushed commit in OpenCode. A `pack` job runs `npm run test:pack`, a `docs` job proves the built site carries its own
OpenMono and Inter faces and asks no font host, and a `brand` job runs the brand guard. The required status check, `ci`,
needs them all.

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
6. `npm run test:pack`, which installs the packed tarball and starts OpenCode 2.4.5 with it;
7. `plugin-kit check`, the T0, T1 and forbidden-pattern gate;
8. `plugin-kit docs --check`, which fails when a generated section drifts from the manifest.

CI also runs `npm run bundle && git diff --exit-code dist/` and fails when the committed bundle is stale.

## The RPC host test

`test/host/rpc.test.ts` drives `events_list` through OpenCode 2.4.5's real RPC door with the synthetic account the
unit tests use, and proves that a populated page crosses the door. The page schema carries `pattern` keywords, and
OpenCode 2.4.5 refuses to encode an RPC answer against a schema it does not trust; `plugin-contract` attaches the
Standard Schema validator to every RPC output schema from v0.4.1 on, so the page is accepted. Below v0.4.1 the same
call fails with `rpc.invalid_output` at the page schema's first `pattern`.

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
