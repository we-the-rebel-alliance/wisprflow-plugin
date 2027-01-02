// The repository's reading surface: the README's standard sections, the MkDocs site and its navigation, the docs job
// and the Pages deploy, the Release's files against SHA256SUMS, every relative link, and no legacy word. A change that
// breaks one of them fails here before CI builds the site.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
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
  "Capabilities",
  "Errors",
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

/** The organisation's reusable workflows, and the refs this repository calls them at. */
const REUSABLE = "we-the-rebel-alliance/.github/.github/workflows"
const CI_PIN = "b05dc2ef3d171ecce412b4bae157f82f879744ac"
const RELEASE_PIN = "676c58ee37ae4d3661ffca68150f37bfe84adabc"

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

test("the README has the ten standard sections, in order", () => {
  const readme = read("README.md")
  assert.match(readme, /^# Wispr Flow$/m)
  const found = headings(readme).map((heading) => heading.toLowerCase())
  assert.deepEqual(found, SECTIONS.map((section) => section.toLowerCase()))
  const positions = SECTIONS.map((section) =>
    found.findIndex((heading) => heading.startsWith(section.toLowerCase())),
  )
  const missing = SECTIONS.filter((_, index) => positions[index] === -1)
  assert.deepEqual(missing, [])
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right))
  assert.equal(found.includes("license"), false)
  for (const section of ["capabilities", "errors"]) {
    assert.ok(readme.includes(`<!-- generated:${section} -->`), `the README has the generated ${section} start marker`)
    assert.ok(readme.includes(`<!-- /generated:${section} -->`), `the README has the generated ${section} end marker`)
  }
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
  assert.equal(plugin.uses, `${REUSABLE}/reusable-plugin-ci.yml@${CI_PIN}`)
  assert.deepEqual(plugin.with, { runner: "boxd-public", install: true, "opencode-version": "2.6.7" })
  assert.equal(plugin["runs-on"], undefined, "a called workflow's runner comes from its with")

  const pack = workflow.jobs?.pack
  assert.ok(pack !== undefined, "the pack test is not in the reusable check, so it stays a job of its own")
  assert.ok(pack.steps?.some((step) => step.run === "npm run test:pack"), "the pack job runs npm run test:pack")

  const docs = workflow.jobs?.docs
  assert.ok(docs !== undefined, "the docs job builds the site where the standard's check reads it")
  assert.equal(docs["runs-on"], "boxd-public")
  assert.ok(docs.steps?.some((step) => step.run?.includes("mkdocs build --strict")), "the docs job builds with --strict")

  const brand = workflow.jobs?.brand
  assert.ok(brand !== undefined, "the brand job is a job of its own")
  assert.equal(brand["runs-on"], "boxd-public")
  assert.ok(brand.steps?.some((step) => step.run === "npm run check:brand"), "the brand job runs the brand guard")

  const repoCheck = workflow.jobs?.["repo-check"]
  assert.ok(repoCheck !== undefined, "the repository standard is a job of its own")
  assert.equal(repoCheck.uses, "we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check-v2.yml@9574e8f84a89706c8837fd6efa4919635d5bcb3a")
  assert.deepEqual(repoCheck.with, {
    runner: "boxd-public",
    kind: "plugin",
    scripts_ref: "9574e8f84a89706c8837fd6efa4919635d5bcb3a",
    check_site_assets: true,
    check_llms: true,
  })

  const ci = workflow.jobs?.ci
  assert.ok(ci !== undefined)
  assert.equal(ci.if, "always()")
  assert.deepEqual(ci.needs, ["plugin", "pack", "docs", "brand", "repo-check"])
  const gate = ci.steps?.[0]?.run ?? ""
  assert.match(gate, /for result in \$RESULTS; do/, "the gate compares every needed job's result")
  assert.match(gate, /if \[ "\$result" != "success" \]; then/, "the gate fails on any result that is not success")
  assert.match(gate, /exit 1/)
})

test("the docs workflow builds the site and publishes it to Pages only from master", () => {
  const workflow = parse(read(".github/workflows/docs.yml")) as {
    readonly on?: {
      readonly push?: { readonly branches?: readonly string[]; readonly paths?: readonly string[] }
      readonly workflow_dispatch?: unknown
    }
    readonly jobs?: Readonly<Record<string, Job>>
  }
  assert.deepEqual(workflow.on?.push?.branches, ["master"])
  assert.deepEqual(workflow.on?.push?.paths, [
    "docs/**",
    "mkdocs.yml",
    "README.md",
    ".github/workflows/docs.yml",
  ])
  assert.ok("workflow_dispatch" in (workflow.on ?? {}), "the docs workflow can be run manually from master")

  const build = workflow.jobs?.build
  assert.ok(build !== undefined)
  assert.equal(build["runs-on"], "boxd-public")
  assert.ok(build.steps?.some((step) => step.run === "mkdocs build --strict"), "the build job runs mkdocs with --strict")
  assert.ok(build.steps?.some((step) => step.uses === "actions/configure-pages@45bfe0192ca1faeb007ade9deae92b16b8254a0d"))
  assert.ok(build.steps?.some((step) => step.uses === "actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9"))

  const deploy = workflow.jobs?.deploy
  assert.ok(deploy !== undefined)
  assert.equal(
    deploy.if,
    "github.ref == 'refs/heads/master' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
  )
  assert.equal(deploy.needs, "build")
  assert.equal(deploy.steps?.[0]?.run, 'test "$GITHUB_REF" = refs/heads/master')
  assert.ok(deploy.steps?.some((step) => step.uses === "actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346"))
})

test("the Release calls the reusable release workflow with contents: write, and names its bare sums", () => {
  const text = read(".github/workflows/release.yml")
  const workflow = parse(text) as {
    readonly on?: Readonly<Record<string, unknown>>
    readonly jobs?: Readonly<Record<string, Job>>
  }
  assert.deepEqual(Object.keys(workflow.on ?? {}), ["push"])
  const release = workflow.jobs?.release
  assert.ok(release !== undefined)
  assert.equal(release.uses, `${REUSABLE}/reusable-plugin-release.yml@${RELEASE_PIN}`)
  assert.deepEqual(release.with, { runner: "boxd-public" })
  assert.deepEqual(release.permissions, { contents: "write" })
  assert.match(text, /sha256sum -c SHA256SUMS/, "the release names the bare-filename check the reusable workflow runs")
  assert.doesNotMatch(text, /gh release create/, "no hand-written release job remains")
})

const FONTS: Readonly<Record<string, string>> = {
  "docs/fonts/openmono/OpenMono-Regular.woff2": "ad22946d643f79cd1e25e2df49f69b129ea9f720bdb9fb8019c1fa6a42894aa1",
  "docs/fonts/openmono/OpenMono-Italic.woff2": "d990e6fe61dcd5778e145165e3c2e8c413b4bcb042762ccaab85a150b26bf25d",
  "docs/fonts/openmono/OpenMono-SemiBold.woff2": "a1cd79ec9f6224e1bf867b9fb4af90360556ed81b35a60e73e4550a35c7efbfb",
  "docs/fonts/openmono/OpenMono-Bold.woff2": "7d1023ccfa1a01bf78d41198f9b34eccb872a89811812bbbfb9b63a67c9ad575",
  "docs/fonts/inter/InterVariable.woff2": "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3",
  "docs/fonts/inter/InterVariable-Italic.woff2": "e564f652916db6c139570fefb9524a77c4d48f30c92928de9db19b6b5c7a262a",
}

test("the site sets code in OpenMono and text in Inter, self-hosted and pinned", () => {
  const site = parse(read("mkdocs.yml").replace(/!!python\/name:[^\s]+/g, '"python-name"')) as {
    readonly theme?: { readonly font?: boolean }
  }
  assert.equal(site.theme?.font, false, "the theme's own font loader is off")

  for (const [file, pin] of Object.entries(FONTS)) {
    assert.ok(existsSync(join(root, file)), `${file} exists`)
    assert.equal(createHash("sha256").update(readFileSync(join(root, file))).digest("hex"), pin, `${file} matches its pin`)
  }
  for (const directory of ["openmono", "inter"]) {
    assert.ok(existsSync(join(root, `docs/fonts/${directory}/OFL.txt`)), `docs/fonts/${directory}/OFL.txt exists`)
    assert.ok(existsSync(join(root, `docs/fonts/${directory}/ATTRIBUTION.md`)), `docs/fonts/${directory}/ATTRIBUTION.md exists`)
  }

  const css = read("docs/stylesheets/extra.css")
  assert.match(css, /--md-code-font: "OpenMono"/)
  assert.match(css, /--md-text-font: "Inter"/)
  for (const file of Object.keys(FONTS)) {
    const face = file.split("/").pop() ?? ""
    const directory = file.split("/").at(-2) ?? ""
    assert.ok(css.includes(`url("../fonts/${directory}/${face}")`), `${face} has an @font-face from its own directory`)
  }
  assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com/)
})

test("the contract pin every page names is the tag and commit the manifest and lockfile carry", () => {
  const NAME = "@we-the-rebel-alliance/plugin-contract"
  const pkg = JSON.parse(read("package.json")) as { readonly devDependencies?: Readonly<Record<string, string>> }
  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Readonly<Record<string, { readonly version?: string; readonly resolved?: string }>>
  }
  const spec = pkg.devDependencies?.[NAME] ?? ""
  const pin = /#([0-9a-f]{40}|v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(spec)?.[1] ?? ""
  assert.notEqual(pin, "", "package.json pins the contract by tag or commit")
  const resolved = lock.packages?.[`node_modules/${NAME}`]?.resolved ?? ""
  const commit = /^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#([0-9a-f]{40})$/.exec(resolved)?.[1] ?? ""
  assert.notEqual(commit, "", "the lockfile pins the contract by commit over git+https")
  const lockVersion = lock.packages?.[`node_modules/${NAME}`]?.version ?? ""
  assert.notEqual(lockVersion, "", "the lockfile records the contract version")
  const tag = pin.startsWith("v") ? pin : `v${lockVersion}`
  if (pin.startsWith("v")) {
    assert.equal(lockVersion, pin.slice(1), "the lockfile resolves the tag's version")
  } else {
    assert.equal(commit, pin, "the lockfile resolves the pinned commit")
  }

  const pages: Readonly<Record<string, readonly string[]>> = {
    "README.md": [tag, commit],
    "docs/reference/contract.md": [tag, commit],
    "CONTRIBUTING.md": [pin],
    "NOTICE": [`${lockVersion} (MIT)`],
  }
  for (const [file, needles] of Object.entries(pages)) {
    const text = read(file)
    for (const needle of needles) assert.ok(text.includes(needle), `${file} names ${needle}`)
  }
})

test("every install line pins the release the package names", () => {
  const { version } = JSON.parse(read("package.json")) as { readonly version: string }
  const tag = `v${version}`
  const newest = headings(read("CHANGELOG.md"))[0] ?? ""
  assert.equal(newest.split(" ")[0]?.replace(/^\[|\]$/g, ""), version, "the CHANGELOG's newest section is not the package's version")
  const pins = ["README.md", ...markdownPages("docs")].flatMap((file) =>
    [...read(file).matchAll(/wisprflow-plugin#(beta-v\d+\.\d+\.\d+|v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g)].map((match) => ({ file, pin: match[1] ?? "" })),
  )
  assert.ok(pins.length >= 4, "the README and the getting-started pages pin no release tag")
  for (const { file, pin } of pins) assert.equal(pin, tag, `${file} pins ${pin}, not ${tag}`)
})

test("every relative link in the README and docs resolves", () => {
  for (const file of ["README.md", ...markdownPages("docs")]) {
    for (const link of relativeLinks(read(file))) {
      const target = resolve(root, dirname(file), link.split("#")[0] ?? "")
      assert.ok(existsSync(target), `${file} links to ${link}`)
    }
  }
})

test("the docs name the exact supported OpenCode release 2.6.7, and no other", () => {
  const { tested, opencode: range } = (
    JSON.parse(read("package.json")) as {
      readonly capabilities: { readonly plugin: { readonly host: { readonly opencode: string; readonly tested: readonly string[] } } }
    }
  ).capabilities.plugin.host
  assert.deepEqual([...tested], [], "the manifest claims no stock binary verification before it is recorded")
  assert.equal(range, "2.6.7", "the exact supported host is stated in the manifest")
  const stale: string[] = []
  for (const file of ["README.md", "AGENTS.md", "CONTRIBUTING.md", "mkdocs.yml", ...markdownPages("docs")]) {
    for (const match of read(file).split(range).join("").matchAll(/\b2\.\d+\.\d+\b/g)) {
      if (match[0] !== range) stale.push(`${file}: ${match[0]}`)
    }
  }
  assert.deepEqual(stale, [])
})

test("the docs name the code setup throws for a broken skill, and never another", () => {
  const thrown = /new Error\(`([A-Z_]+): /.exec(read("src/skills.ts"))?.[1]
  assert.ok(thrown !== undefined, "src/skills.ts throws the contract's code and a next step")
  // The pages that describe a skill failure each name the code setup throws.
  for (const file of ["AGENTS.md", "docs/reference/errors.md", "docs/guides/troubleshooting.md"]) {
    assert.ok(read(file).includes(thrown), `${file} names ${thrown}`)
  }
  // `OPTIONS_INVALID` is the options schema's code, never a skill file's. Prose wraps across lines, so the unit is a
  // sentence: any sentence about a skill file that names a contract code must name the one setup throws.
  const wrong: string[] = []
  for (const file of ["AGENTS.md", "docs/reference/errors.md", "docs/guides/troubleshooting.md"]) {
    const prose = read(file).replace(/\s+/g, " ")
    for (const sentence of prose.split(/(?<=\.)\s+/)) {
      if (!/skill/i.test(sentence)) continue
      for (const match of sentence.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)) {
        if (match[0] !== thrown) wrong.push(`${file}: ${match[0]}`)
      }
    }
  }
  assert.deepEqual(wrong, [])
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
