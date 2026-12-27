// The lockfile's advisory floor: `npm ci` installs exactly what `package-lock.json` resolves, so the committed
// lockfile is what the gate reads. cross-spawn 7.0.0 to 7.0.6 carries GHSA-ghv9-86vm-4v8m (CVE-2026-137199, command
// injection on Windows when spawning batch files); 7.1.0 is the first release past it. `@opencode/util` pins 7.0.6
// exactly, so the manifest overrides every copy to 7.1.2 and this test holds the floor and the override.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"))

interface Lockfile {
  readonly packages?: Record<string, { readonly version?: string }>
}

interface Manifest {
  readonly overrides?: Record<string, string>
}

/** A version as its three numbers, so a floor compares without another dependency. */
function version(text: string): readonly [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = text.split(".").map((part) => Number.parseInt(part, 10))
  return [major, minor, patch]
}

/** Whether `candidate` resolves at or above `floor`. */
function atLeast(candidate: string, floor: string): boolean {
  const left = version(candidate)
  const right = version(floor)
  for (const at of [0, 1, 2] as const) {
    if (left[at] !== right[at]) return left[at] > right[at]
  }
  return true
}

/** Every lockfile entry whose package is `name`, with the path npm keyed it by. */
function entries(lockfile: Lockfile, name: string): { readonly path: string; readonly version: string }[] {
  return Object.entries(lockfile.packages ?? {}).flatMap(([path, entry]) => {
    const settled = path.split("node_modules/").pop() ?? ""
    return settled === name && entry.version !== undefined ? [{ path, version: entry.version }] : []
  })
}

test("the lockfile resolves no cross-spawn below 7.1.0, the first release past GHSA-ghv9-86vm-4v8m", () => {
  const found = entries(read("package-lock.json") as Lockfile, "cross-spawn")
  assert.ok(found.length > 0, "the lockfile resolves cross-spawn at all")
  assert.deepEqual(
    found.filter((entry) => !atLeast(entry.version, "7.1.0")).map((entry) => `${entry.path} resolves ${entry.version}`),
    [],
  )
})

test("the manifest holds every cross-spawn at 7.1.2, because a dependency pins 7.0.6 exactly", () => {
  const manifest = read("package.json") as Manifest
  assert.equal(manifest.overrides?.["cross-spawn"], "7.1.2")
})

// A runner has no ssh key: the contract is a public repository, and its dependency must fetch over https, with no
// `insteadOf` rewrite in a workflow or an npm configuration.
test("the lockfile resolves plugin-contract over https, so a runner needs no ssh key", () => {
  const lockfile = readFileSync(join(root, "package-lock.json"), "utf8")
  assert.doesNotMatch(lockfile, /git\+ssh:\/\//)
  const manifest = read("package.json") as {
    readonly devDependencies?: Readonly<Record<string, string>>
  }
  assert.match(
    manifest.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? "",
    /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#(?:v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|[0-9a-f]{40})$/,
  )
})
