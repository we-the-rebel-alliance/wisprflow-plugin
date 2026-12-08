// The code sweep's guard: every name `src/` and `test/support/` exports is also named by another file. A name only its
// own file names is dead weight in the bundle and in the reading surface, so the file keeps it private.
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** Every source file below a directory, relative to the repository root and sorted. */
function sourceFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.(?:ts|mjs)$/.test(entry.name) ? [path] : []
    })
    .sort()
}

/** The file without its comments: a name a comment mentions is not a name the code uses. */
function code(file: string): string {
  return readFileSync(join(root, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
}

/** The names a file exports, as its declaration writes them. */
function exportsOf(source: string): string[] {
  return [...source.matchAll(/^export (?:default )?(?:async )?(?:function|const|let|interface|type|class|enum) (\w+)/gm)].map((match) => match[1] ?? "")
}

test("every name src/ and test/support/ exports is used outside its own file", () => {
  const sources = [...sourceFiles("src"), ...sourceFiles("test/support")]
  const text = new Map(sourceFiles(".").map((file) => [file, code(file)]))
  const unused: string[] = []
  for (const file of sources) {
    for (const name of exportsOf(text.get(file) ?? "")) {
      const used = [...text].some(([other, source]) => other !== file && new RegExp(`\\b${name}\\b`).test(source))
      if (!used) unused.push(`${file}: ${name}`)
    }
  }
  assert.deepEqual(unused, [])
})
