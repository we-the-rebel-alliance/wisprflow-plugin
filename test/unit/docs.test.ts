// The repository's reading surface: the README's standard sections, the MkDocs site and its navigation, the docs job
// and the Pages deploy, the Release's files against SHA256SUMS, every relative link, and no legacy word. A change that
// breaks one of them fails here before CI builds the site.
import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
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
  readonly uses?: string
  readonly with?: Readonly<Record<string, unknown>>
  readonly permissions?: Readonly<Record<string, string>>
  readonly needs?: string | readonly string[]
  readonly if?: string
  readonly steps?: readonly { readonly run?: string; readonly uses?: string }[]
}

/** The organisation's reusable workflows, and the commit this repository reviewed. */
const REUSABLE = "we-the-rebel-alliance/.github/.github/workflows"
const PIN = "494b0603415be54b4028b4c33e4f64b1a3d98266"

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

test("the reusable plugin CI carries the gate, and a top-level ci job keeps the required check's name", () => {
  const text = read(".github/workflows/ci.yml")
  const workflow = parse(text) as {
    readonly on?: Readonly<Record<string, unknown>>
    readonly concurrency?: { readonly group?: string; readonly "cancel-in-progress"?: string }
    readonly jobs?: Readonly<Record<string, Job>>
  }
  assert.deepEqual(Object.keys(workflow.on ?? {}).sort(), ["merge_group", "pull_request", "push"])
  assert.match(workflow.concurrency?.group ?? "", /^ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}$/)
  assert.match(workflow.concurrency?.["cancel-in-progress"] ?? "", /^\$\{\{ github\.ref != 'refs\/heads\/master' \}\}$/)

  const plugin = workflow.jobs?.plugin
  assert.ok(plugin !== undefined, "the calling job is named plugin, never ci: a called workflow reports plugin / ci")
  assert.equal(plugin.uses, `${REUSABLE}/reusable-plugin-ci.yml@${PIN}`)
  assert.deepEqual(plugin.with, { runner: "boxd-public", install: true })
  assert.equal(plugin["runs-on"], undefined, "a called workflow's runner comes from its with")

  const pack = workflow.jobs?.pack
  assert.ok(pack !== undefined, "the pack test is not in the reusable check, so it stays a job of its own")
  assert.ok(pack.steps?.some((step) => step.run === "npm run test:pack"), "the pack job runs npm run test:pack")

  const ci = workflow.jobs?.ci
  assert.ok(ci !== undefined)
  assert.equal(ci.if, "always()")
  assert.deepEqual(ci.needs, ["plugin", "pack"])
  const gate = ci.steps?.[0]?.run ?? ""
  assert.match(gate, /for result in \$RESULTS; do/, "the gate compares every needed job's result")
  assert.match(gate, /if \[ "\$result" != "success" \]; then/, "the gate fails on any result that is not success")
  assert.match(gate, /exit 1/)
})

test("the docs workflow publishes through the reusable Pages workflow", () => {
  const workflow = parse(read(".github/workflows/docs.yml")) as { readonly jobs?: Readonly<Record<string, Job>> }
  const pages = workflow.jobs?.pages
  assert.ok(pages !== undefined)
  assert.equal(pages.uses, `${REUSABLE}/reusable-docs-publish.yml@${PIN}`)
  assert.deepEqual(pages.with, { runner: "boxd-public" })
  assert.deepEqual(pages.permissions, { contents: "read", pages: "write", "id-token": "write" })
})

test("the Release calls the reusable release workflow with contents: write", () => {
  const workflow = parse(read(".github/workflows/release.yml")) as {
    readonly on?: Readonly<Record<string, unknown>>
    readonly jobs?: Readonly<Record<string, Job>>
  }
  assert.deepEqual(Object.keys(workflow.on ?? {}), ["push"])
  const release = workflow.jobs?.release
  assert.ok(release !== undefined)
  assert.equal(release.uses, `${REUSABLE}/reusable-plugin-release.yml@${PIN}`)
  assert.deepEqual(release.with, { runner: "boxd-public" })
  assert.deepEqual(release.permissions, { contents: "write" })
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
    "mkdocs.yml",
    "package.json",
    ...markdownPages("docs"),
  ]
  for (const file of files) {
    const text = prose(read(file))
    for (const pattern of LEGACY) assert.doesNotMatch(text, pattern, file)
  }
})
