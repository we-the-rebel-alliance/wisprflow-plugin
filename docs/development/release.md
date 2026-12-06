# Release

A release is an annotated tag `v<version>` on a `master` commit whose CI passed. Only the owner decides a release; an
agent never pushes a tag on its own.

## Cut a release

The maintainer runs:

```sh
npx plugin-kit release <version>
```

The command requires `package.json` and `CHANGELOG.md` to be ready, runs the checks and creates the annotated tag.
`package.json` and the tag must name the same version.

## What CI publishes

The `release` workflow calls the organisation's reusable plugin release at the commit this repository reviewed, with
`contents: write` and the public runner. It runs on the tag, checks that the tag names the package version, packs the
release files, writes `SHA256SUMS` with each file's bare name, verifies it with `sha256sum -c SHA256SUMS`, and creates a
non-draft GitHub Release with:

- the npm tarball;
- `conformance.json`, from `npx plugin-kit check --json`;
- `SHA256SUMS`, over the tarball and the conformance report.

Each sum names its file by bare name, so `sha256sum -c SHA256SUMS` passes in a folder a person downloads too.

There is no npm publish. A consumer installs the tag:

```sh
opencode plugin add github:we-the-rebel-alliance/wisprflow-plugin#v<version>
```

## Before a release

- `npm run check` is green on `master`.
- `CHANGELOG.md` names the change.
- The docs build with `mkdocs build --strict`.
