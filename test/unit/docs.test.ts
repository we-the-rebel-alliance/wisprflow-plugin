// The repository's reading surface: the README's standard sections, the MkDocs site and its navigation, the docs job
// and the Pages deploy, the Release's files against SHA256SUMS, every relative link, and no legacy word. A change that
// breaks one of them fails here before CI builds the site.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

const SECTIONS = [
  "What it does",
  "Contract",
  "Highlights",
  "30-second start",
  "Documentation",
  "Development",
  "Release",
  "Licence",
]
const NAV_PAGES = [
  "index.md",
  "getting-started/installation.md",
  "getting-started/quickstart.md",
  "configuration.md",
  "accounts.md",
  "automations.md",
  "capabilities.md",
  "reference/contract.md",
  "reference/errors.md",
  "reference/security.md",
  "development/architecture.md",
  "development/testing.md",
  "development/release.md",
]
const LEGACY = [
  /\bhey[- ]?jel{2}y\b/i,
  /\bJel{2}y\b/,
  /\bParley\b/,
  /\bMneme\b/,
  new RegExp(`\\btoq${"an"} artifacts\\b`, "i"),
  /\bjoe-broadhead\//,
  /\bopencode-mem(?:ory)?\b/,
  /\b(?:split from|formerly|moved from|renamed from)\b/i,
]

interface Job {
  readonly "runs-on"?: string
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly steps?: readonly { readonly run?: string; readonly uses?: string }[]
}

function headings(markdown: string): string[] {
  return [...markdown.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]?.trim() ?? "")
}

function pagesInNav(nav: unknown): string[] {
  if (!Array.isArray(nav)) return []
  const pages: string[] = []
  for (const entry of nav) {
    if (typeof entry === "string") {
      pages.push(entry)
      continue
    }
    if (entry === null || typeof entry !== "object") continue
    for (const value of Object.values(entry)) {
      if (typeof value === "string") pages.push(value)
      else pages.push(...pagesInNav(value))
    }
  }
  return pages
}

function markdownPages(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) return markdownPages(path)
    return entry.name.endsWith(".md") ? [path] : []
  })
}

function prose(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "").replace(/<!--[\s\S]*?-->/g, "")
}

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  const workflow = parse(read(path)) as { readonly jobs?: Record<string, Job> }
  return Object.values(workflow.jobs ?? {}).flatMap((job) =>
    (job.steps ?? []).map((step) => (typeof step.run === "string" ? step.run : "")),
  )
}

/** The first step script and trimmed line that match the pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
}

function relativeLinks(markdown: string): string[] {
  const body = prose(markdown)
  return [...body.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)]
    .map((match) => match[1] ?? "")
    .filter((link) => link !== "" && !link.startsWith("#") && !/^[a-z]+:/i.test(link))
}

test("the README has the standard's sections, in order", () => {
  const readme = read("README.md")
  assert.match(readme, /^# Wispr Flow$/m)
  const found = headings(readme).map((heading) => heading.toLowerCase())
  const positions = SECTIONS.map((section) =>
    found.findIndex((heading) => heading.startsWith(section.toLowerCase())),
  )
  const missing = SECTIONS.filter((_, index) => positions[index] === -1)
  assert.deepEqual(missing, [])
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right))
  assert.equal(found.includes("license"), false)
})

test("the README states the contract, and the docs site says it in full", () => {
  const labels = ["For", "Not for", "Publishes", "Consumes", "Run by"]
  const readme = prose(read("README.md"))
  const contract = /^## Contract\s*\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? ""
  assert.notEqual(contract, "", "the README has a ## Contract section")
  let previous = -1
  for (const label of labels) {
    assert.match(contract, new RegExp(`^- \\*\\*${label}:\\*\\* \\S`, "m"), `the contract's **${label}:** line says something`)
    const at = contract.indexOf(`**${label}:**`)
    assert.ok(at > previous, `**${label}:** follows the line before it`)
    previous = at
  }

  const page = read("docs/reference/contract.md")
  for (const label of labels) {
    const section = new RegExp(`^## ${label}\\s*$([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m").exec(page)?.[1]?.trim() ?? ""
    assert.notEqual(section, "", `docs/reference/contract.md's ## ${label} section says something`)
  }

  const site = parse(read("mkdocs.yml").replace(/!!python\/name:[^\s]+/g, '"python-name"')) as {
    readonly nav?: unknown
  }
  assert.ok(pagesInNav(site.nav).includes("reference/contract.md"), "the nav links the contract page under Reference")
})

test("the MkDocs site is Material, lists every page and pins its requirements", () => {
  const siteYaml = read("mkdocs.yml").replace(/!!python\/name:[^\s]+/g, '"python-name"')
  const site = parse(siteYaml) as {
    readonly site_name?: string
    readonly theme?: { readonly name?: string }
    readonly nav?: unknown
  }
  assert.equal(site.site_name, "Wispr Flow")
  assert.equal(site.theme?.name, "material")
  const pages = pagesInNav(site.nav)
  assert.deepEqual([...new Set(pages)].sort(), [...pages].sort())
  for (const page of NAV_PAGES) assert.ok(pages.includes(page), `${page} is in nav`)
  for (const page of pages) assert.ok(existsSync(join(root, "docs", page)), `docs/${page} exists`)
  const requirements = read("docs/requirements.txt")
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#"))
  assert.ok(requirements.length > 0)
  assert.deepEqual(requirements.filter((line) => !line.includes("==")), [])
})

test("the docs job builds the site and ci fails closed when it does not", () => {
  const workflow = parse(read(".github/workflows/ci.yml")) as { readonly jobs?: Record<string, Job> }
  const docs = workflow.jobs?.docs
  assert.ok(docs !== undefined)
  assert.equal(docs["runs-on"], "boxd-public")
  assert.ok(docs.steps?.some((step) => step.run?.includes("mkdocs build --strict")))
  const ci = workflow.jobs?.ci
  assert.ok(ci !== undefined)
  assert.equal(ci.needs, "docs")
  assert.match(ci.if ?? "", /^\$\{\{ !cancelled\(\) \}\}$/)
  const gate = ci.steps?.[0]?.run ?? ""
  assert.match(
    gate,
    /if \[ "\$\{\{ needs\.docs\.result \}\}" != "success" \]; then\n\s*.*\n\s*exit 1/,
    "the first step compares the docs result and exits 1 unless it succeeded",
  )
})

test("the Pages deploy is held to a push to master", () => {
  const workflow = parse(read(".github/workflows/docs.yml")) as { readonly jobs?: Record<string, Job> }
  const deploy = workflow.jobs?.deploy
  assert.ok(deploy !== undefined)
  assert.equal(deploy["runs-on"], "boxd-public")
  assert.equal(deploy.if, "github.event_name == 'push' && github.ref == 'refs/heads/master'")
  assert.ok(deploy.steps?.some((step) => step.uses?.startsWith("actions/deploy-pages@")))
})

test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
  const write = findLine(".github/workflows/release.yml", /sha256sum\b.*> .*SHA256SUMS\)?$/)
  assert.ok(write !== undefined, "release.yml writes no SHA256SUMS")
  assert.equal(
    write.line,
    "(cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)",
    "release.yml writes SHA256SUMS with a folder in each name",
  )
  const check = findLine(".github/workflows/release.yml", /sha256sum -c SHA256SUMS\)?$/)
  assert.ok(check !== undefined, "release.yml does not check SHA256SUMS")
  assert.equal(check.line, "(cd release && sha256sum -c SHA256SUMS)", "release.yml checks SHA256SUMS somewhere else")
  assert.ok(check.at > write.at, "release.yml checks SHA256SUMS before it writes them")

  const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
  const download = mkdtempSync(join(tmpdir(), "release-download-"))
  try {
    mkdirSync(join(directory, "release"))
    writeFileSync(join(directory, "release", "wisprflow-plugin-0.0.0.tgz"), "the tarball")
    writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
    execFileSync("bash", ["-c", `set -euo pipefail\n${write.line}\n${check.line}`], { cwd: directory, stdio: "pipe" })
    const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
    assert.equal(sums.length, 2, "SHA256SUMS does not name both release files")
    for (const line of sums) {
      const name = line.split(/\s+/).slice(1).join(" ")
      assert.match(name, /^\.\/[^/]+$/, `SHA256SUMS names ${name}, not a file beside it`)
    }
    for (const file of ["wisprflow-plugin-0.0.0.tgz", "conformance.json", "SHA256SUMS"]) {
      copyFileSync(join(directory, "release", file), join(download, file))
    }
    execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
  } finally {
    rmSync(directory, { recursive: true, force: true })
    rmSync(download, { recursive: true, force: true })
  }
})

test("every install line pins the release the package names", () => {
  const { version } = JSON.parse(read("package.json")) as { readonly version: string }
  assert.equal(headings(read("CHANGELOG.md"))[0]?.split(" ")[0], version, "the CHANGELOG's newest section is not the package's version")
  const pins = ["README.md", ...markdownPages("docs")].flatMap((file) =>
    [...read(file).matchAll(/wisprflow-plugin#(v\d+\.\d+\.\d+)/g)].map((match) => ({ file, pin: match[1] ?? "" })),
  )
  assert.ok(pins.length >= 4, "the README and the getting-started pages pin no release tag")
  for (const { file, pin } of pins) assert.equal(pin, `v${version}`, `${file} pins ${pin}, not v${version}`)
})

test("every relative link in the README and docs resolves", () => {
  for (const file of ["README.md", ...markdownPages("docs")]) {
    for (const link of relativeLinks(read(file))) {
      const target = resolve(root, dirname(file), link.split("#")[0] ?? "")
      assert.ok(existsSync(target), `${file} links to ${link}`)
    }
  }
})

test("no legacy word appears in the repository's reading surface", () => {
  const files = [
    "README.md",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "mkdocs.yml",
    "package.json",
    ...markdownPages("docs"),
  ]
  for (const file of files) {
    const text = prose(read(file))
    for (const pattern of LEGACY) assert.doesNotMatch(text, pattern, file)
  }
})
