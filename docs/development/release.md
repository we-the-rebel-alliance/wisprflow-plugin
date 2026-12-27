# Release

`v0.0.0-beta.1` is a beta release for OpenCode 2.6.7.

## Cut a release

An annotated tag `v<version>` on a green commit of `master` starts `release.yml`. Ensure `package.json` and
`CHANGELOG.md` are ready and the checks pass before pushing the tag.

## What CI publishes

The workflow runs on the tag, checks that the tag names the package version, packs the release files, writes
`SHA256SUMS` with each file's bare name, verifies it with `sha256sum -c SHA256SUMS`, and creates a non-draft GitHub
Release with:

- the npm tarball;
- `conformance.json`, from `npx plugin-kit check --json`;
- `SHA256SUMS`, over the tarball and the conformance report.

Each sum names its file by bare name, so `sha256sum -c SHA256SUMS` passes in a folder a person downloads too.

There is no npm publish. A consumer installs the tag:

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v0.0.0-beta.1
```

## Before a release

- `npm run check` is green on `master`.
- `CHANGELOG.md` names the change.
- The docs build with `mkdocs build --strict`.
- Stock OpenCode 2.6.7 binary evidence is recorded before `tested` names it.
