// The code sweep's guard: every name `src/`, `test/support/` or `scripts/` exports is imported by name from another
// file. A name nothing imports is dead weight in the bundle and in the reading surface, so its file keeps it private. It
// reads the repository's own sources only, and matches an import of the name from that file, so a comment, a local
// variable of the same name or a same-named export in a dependency never counts as a use.
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { dirname, join, normalize, relative } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The directories the guard reads: the repository's own code, never a dependency or a build output. */
const SCANNED = ["src", "test", "scripts", "docs"]
/** The directories that export something another file is expected to import; a script export is dead by the same rule. */
const EXPORTING = ["src", "test/support", "scripts"]

/** Every `.ts` or `.mjs` file below a directory, relative to the repository root and sorted. */
function sourceFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.(?:ts|mjs)$/.test(entry.name) ? [path] : []
    })
    .sort()
}

/** The names a file exports, as its declaration writes them. */
function exportsOf(source: string): string[] {
  return [...source.matchAll(/^export (?:async )?(?:function|const|let|interface|type|class|enum) (\w+)/gm)].map((match) => match[1] ?? "")
}

/**
 * Every named import, as the file it resolves to and the name it imports, such as `src/skills.ts` and `readSkills`.
 * A relative specifier is resolved against the importing file's directory; a package specifier is skipped, because its
 * names are the package's, not this repository's.
 */
function importsOf(file: string, source: string): { file: string; from: string; name: string }[] {
  const found: { file: string; from: string; name: string }[] = []
  for (const match of source.matchAll(/^import\s+(?:type\s+)?(\{[^}]*\}|\w+)[^\n]*?\sfrom\s+["']([^"']+)["']/gm)) {
    const clause = match[1] ?? ""
    const specifier = match[2] ?? ""
    if (!specifier.startsWith(".")) continue
    const target = normalize(join(dirname(join(root, file)), specifier))
    for (const part of (clause.match(/\{([\s\S]*?)\}/)?.[1] ?? "").split(",")) {
      const name = /^\s*(?:type\s+)?(\w+)/.exec(part)?.[1]
      if (name !== undefined) found.push({ file: relative(root, target), from: file, name })
    }
  }
  return found
}

test("every name src/, test/support/ and scripts/ exports is imported by name from another file", () => {
  const readers = SCANNED.flatMap(sourceFiles)
  const text = new Map(readers.map((file) => [file, readFileSync(join(root, file), "utf8")]))
  const imports = [...text].flatMap(([file, source]) => importsOf(file, source))

  const unused: string[] = []
  for (const file of EXPORTING.flatMap(sourceFiles)) {
    const source = text.get(file)
    assert.ok(source !== undefined, `${file} is one of the files the guard reads`)
    for (const name of exportsOf(source)) {
      const imported = imports.some((entry) => entry.file === file && entry.from !== file && entry.name === name)
      if (!imported) unused.push(`${file}: ${name}`)
    }
  }
  assert.deepEqual(unused, [])
})
