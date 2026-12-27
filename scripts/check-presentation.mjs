/** Check the package as a host sees it, without executing the plugin or contacting a provider. */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { connectionPage, connectionView } from "@we-the-rebel-alliance/plugin-contract/presentation"

const out = mkdtempSync(join(realpathSync(tmpdir()), "plugin-presentation-"))
try {
  const packed = execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", out], { encoding: "utf8" })
  const [{ filename }] = JSON.parse(packed)
  execFileSync("tar", ["-xzf", join(out, filename), "-C", out])
  const dir = join(out, "package")
  const { name, presentation, artwork } = indexPresentation(dir)
  const resolve = createRequire(join(dir, "package.json")).resolve
  for (const file of ["package.json", "presentation.v1.json"]) {
    assert.equal(resolve(`${name}/${file}`), join(dir, file))
  }
  for (const file of ["icon.svg", "icon-128.png", "icon-256.png"]) {
    const path = resolve(`${name}/${file}`)
    assert.equal(path, join(dir, "assets", file))
    assert.ok(artwork.some(icon => join(dir, icon.src) === path))
  }
  const bytes = readFileSync(resolve(`${name}/icon-128.png`))
  const providerIcon = `data:image/png;base64,${bytes.toString("base64")}`
  const stage = presentation.connection ? "review" : "ready"
  const input = { presentation, providerIcon, stage }
  const plain = connectionPage(input)
  const branded = connectionPage({ ...input, brand: { name: "Sample host", accent: "#3454bc" } })
  const alternate = connectionPage({ ...input, brand: { name: "Alternate host", accent: "#1f6f4a" } })
  assert.ok(plain.includes(providerIcon) && branded.includes(providerIcon) && alternate.includes(providerIcon))
  assert.ok(!plain.includes("Sample host") && !plain.includes("Alternate host"))
  assert.ok(branded.includes("Sample host") && !branded.includes("Alternate host"))
  assert.ok(alternate.includes("Alternate host") && !alternate.includes("Sample host"))
  assert.equal(connectionView(input).stage, stage)
  if (presentation.connection) {
    assert.ok(plain.includes(presentation.connection.instructions), "neutral review shows the provider copy")
    // Synthetic requested scopes include one unfamiliar scope: it stays visible verbatim and is escaped in HTML.
    const requested = ["synthetic:read", "<unfamiliar&scope>"]
    const review = connectionView({ ...input, scopes: requested, account: "Work account" })
    assert.equal(review.stage, "review")
    assert.deepEqual(review.access.map((entry) => entry.scope), requested)
    assert.ok(review.access.every((entry) => entry.description === entry.scope), "unknown scopes keep their verbatim fallback")
    const reviewPage = connectionPage({ ...input, scopes: requested, account: "Work account" })
    assert.ok(!reviewPage.includes("<unfamiliar&scope>"), "scope text is escaped")
    assert.ok(reviewPage.includes("&lt;unfamiliar&amp;scope&gt;"))
    assert.equal(connectionView({ ...input, stage: "received" }).stage, "received")
    assert.equal(connectionView({ ...input, stage: "connected" }).stage, "verifying", "a callback alone never confirms")
    const target = {
      host: "sample-host",
      subject: "synthetic-subject",
      workspace: "synthetic-workspace",
      provider: presentation.provider.id,
      alias: "work",
      attempt: "attempt-1",
    }
    const wrongAccount = connectionView({
      ...input,
      stage: "connected",
      target,
      observation: { target: { ...target, alias: "personal" }, state: "ready", grantedScopes: ["synthetic:read"] },
    })
    assert.equal(wrongAccount.stage, "failed", "an observation for another alias never confirms")
    const mismatchedProvider = connectionView({
      ...input,
      stage: "connected",
      target: { ...target, provider: "other" },
      observation: { target: { ...target, provider: "other" }, state: "ready", grantedScopes: ["synthetic:read"] },
    })
    assert.equal(mismatchedProvider.stage, "failed", "an observation for another provider never confirms")
    const failedScope = connectionView({
      ...input,
      stage: "connected",
      target,
      observation: { target, state: "needs_sign_in", grantedScopes: [] },
    })
    assert.equal(failedScope.stage, "failed", "a signed-out observation never confirms")
    const connected = connectionView({
      ...input,
      stage: "connected",
      target,
      observation: { target, state: "ready", grantedScopes: ["synthetic:read"] },
    })
    assert.equal(connected.stage, "connected")
    assert.deepEqual(connected.access, [{ scope: "synthetic:read", description: "synthetic:read" }], "connected shows only verified granted scopes")
    assert.notEqual(review.access.length, connected.access.length, "requested and granted scopes stay distinct")
  } else {
    assert.throws(() => connectionView({ ...input, stage: "review" }))
  }
} finally {
  rmSync(out, { recursive: true, force: true })
}
