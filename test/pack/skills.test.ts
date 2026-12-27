// The packed tarball carries both shipped skills as real files and they parse the same way after extraction.
// This is the offline half of the packed skill proof; the host pack test loads the same packed bytes in OpenCode.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { after, test } from "node:test"
import { fileURLToPath } from "node:url"
import { readSkills } from "../../src/skills.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = mkdtempSync(join(realpathSync("/tmp"), "wisprflow-packed-skills-"))

after(() => rmSync(work, { recursive: true, force: true }), { timeout: 60_000 })

test("the packed tarball carries both parseable skills", { timeout: 120_000 }, () => {
  const packed = execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", work], {
    cwd: root,
    encoding: "utf8",
  })
  const [{ filename }] = JSON.parse(packed) as [{ readonly filename: string }]
  const tarball = join(work, filename)
  const entries = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).split("\n")
  for (const file of ["package/skills/wisprflow/SKILL.md", "package/skills/wisprflow-meeting-brief/SKILL.md"]) {
    assert.ok(entries.includes(file), `${file} is in the packed tarball`)
  }
  execFileSync("tar", ["-xzf", tarball, "-C", work], { encoding: "utf8" })
  const packedSkills = readSkills(join(work, "package", "skills"))
  const sourceSkills = readSkills()
  assert.deepEqual(
    packedSkills.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description, content: skill.content })),
    sourceSkills.map((skill) => ({ id: skill.id, name: skill.name, description: skill.description, content: skill.content })),
    "the packed skills match the repository skills",
  )
  for (const skill of packedSkills) {
    assert.ok(skill.description.trim().length > 0 && skill.description.length <= 300, `${skill.id} keeps the description budget`)
    assert.ok(skill.content.includes("Wispr Flow"), `${skill.id} keeps its content`)
  }
})
