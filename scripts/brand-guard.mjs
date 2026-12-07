#!/usr/bin/env node
/**
 * The brand guard (principles#169): no text file this repository tracks names another product of ours.
 *
 * The names are built here rather than written, so this file is clean too. Every tracked text file is read, the
 * committed bundle included, except the lockfile and the generated site; a finding names the file and line and fails
 * the gate.
 *
 *   node scripts/brand-guard.mjs           check the tree
 *   node scripts/brand-guard.mjs --json    print the findings as JSON
 */
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
/** The names the guard refuses, built from their codes so this file is clean too. */
export const NAMES = [
  String.fromCharCode(106, 101, 108, 108, 121),
  String.fromCharCode(116, 111, 113, 97, 110),
  String.fromCharCode(114, 117, 110, 101),
]
/**
 * A name and whatever follows it. The first two match anywhere, so a hyphen, an underscore or a camelCase prefix
 * still holds the name; the third needs a word boundary before it, so `prune` is not read as it.
 */
const TOKEN = new RegExp(`(?:${NAMES[0]}|${NAMES[1]}|\\b${NAMES[2]})[-\\w.+]*`, "giu")
const EXCEPT_DIRS = new Set(["node_modules", ".git", "site", ".venv"])
const EXCEPT_FILES = new Set(["package-lock.json"])
const TEXT = /\.(?:md|json|ts|tsx|js|mjs|cjs|yml|yaml|sh|txt|css|html|svg)$/u

/** Every tracked text file the guard reads, in sorted order. */
export function files(root = ROOT) {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .filter((file) => !file.split("/").some((part) => EXCEPT_DIRS.has(part)))
    .filter((file) => !EXCEPT_FILES.has(file))
    .filter((file) => TEXT.test(file))
    .sort()
}

/** Every finding: the file, the line and the name it writes. */
export function findings(root = ROOT) {
  const found = []
  for (const file of files(root)) {
    const lines = readFileSync(path.join(root, file), "utf8").split("\n")
    for (const [index, line] of lines.entries()) {
      for (const match of line.matchAll(TOKEN)) found.push({ file, line: index + 1, name: match[0] })
    }
  }
  return found
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const found = findings()
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ findings: found }, null, 2))
  } else if (found.length === 0) {
    console.log(`brand-guard: ok (${files().length} files)`)
  } else {
    console.error(`brand-guard: ${found.length} finding(s)`)
    for (const finding of found) console.error(`${finding.file}:${finding.line}: ${finding.name}`)
  }
  process.exitCode = found.length === 0 ? 0 : 1
}
