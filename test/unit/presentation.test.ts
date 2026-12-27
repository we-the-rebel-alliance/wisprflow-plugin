// The connection sidecar and the host-owned sign-in screens: provider copy, neutral and alternate brands, requested
// versus verified scopes, and wrong-account or wrong-provider evidence refusing to confirm.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { connectionPage, connectionView } from "@we-the-rebel-alliance/plugin-contract/presentation"

const root = fileURLToPath(new URL("../..", import.meta.url))
const { presentation, artwork } = indexPresentation(root)
const icon = artwork.find((entry) => entry.type === "image/png" && entry.size === 128)
assert.ok(icon !== undefined)
const providerIcon = "data:image/png;base64," + readFileSync(join(root, icon.src)).toString("base64")
const base = { presentation, providerIcon }
const target = {
  host: "sample-host",
  subject: "synthetic-subject",
  workspace: "synthetic-workspace",
  provider: presentation.provider.id,
  alias: "work",
  attempt: "attempt-1",
}

test("the production sidecar is neutral provider copy bound to the manifest identity and icons", () => {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    capabilities: { version: number; plugin: { name: string; title: string }; accounts?: unknown }
  }
  assert.equal(manifest.capabilities.version, 2)
  assert.equal(presentation.schemaVersion, 1)
  assert.equal(presentation.provider.id, manifest.capabilities.plugin.name)
  assert.equal(presentation.provider.label, manifest.capabilities.plugin.title)
  assert.ok(presentation.connection !== undefined)
  assert.match(presentation.connection.instructions, /OpenCode/)
  assert.match(presentation.connection.instructions, /no OpenCode scope of its own/)
  // The optional scope dictionary is omitted: no provider scope list is verified, and unknown scopes render verbatim.
  assert.equal(presentation.connection.scopeDescriptions, undefined)
  assert.equal(presentation.connection.setup, undefined)
})

test("neutral and two alternate host brands render the same provider artwork and copy", () => {
  const neutral = connectionPage({ ...base, stage: "review" })
  const first = connectionPage({ ...base, stage: "review", brand: { name: "Sample host", accent: "#3454bc" } })
  const second = connectionPage({ ...base, stage: "review", brand: { name: "Alternate host", accent: "#1f6f4a" } })
  assert.ok(neutral.includes(providerIcon) && first.includes(providerIcon) && second.includes(providerIcon))
  const instructions = presentation.connection?.instructions
  assert.ok(instructions !== undefined)
  assert.ok(neutral.includes(instructions))
  assert.ok(!neutral.includes("Sample host") && !neutral.includes("Alternate host"))
  assert.ok(first.includes("Sample host") && !first.includes("Alternate host"))
  assert.ok(second.includes("Alternate host") && !second.includes("Sample host"))
})

test("review shows requested scopes, and a callback alone or wrong account never confirms", () => {
  const requested = ["synthetic:read", "<unfamiliar&scope>"]
  const review = connectionView({ ...base, stage: "review", scopes: requested, account: "Synthetic work" })
  assert.equal(review.stage, "review")
  assert.deepEqual(review.access, [
    { scope: "synthetic:read", description: "synthetic:read" },
    { scope: "<unfamiliar&scope>", description: "<unfamiliar&scope>" },
  ])
  const page = connectionPage({ ...base, stage: "review", scopes: requested, account: "Synthetic work" })
  assert.ok(!page.includes("<unfamiliar&scope>"))
  assert.ok(page.includes("&lt;unfamiliar&amp;scope&gt;"))

  assert.equal(connectionView({ ...base, stage: "received" }).stage, "received")
  assert.equal(connectionView({ ...base, stage: "connected" }).stage, "verifying")
  const wrongAlias = connectionView({
    ...base,
    stage: "connected",
    target,
    observation: { target: { ...target, alias: "personal" }, state: "ready", grantedScopes: ["synthetic:read"] },
  })
  assert.equal(wrongAlias.stage, "failed")
  const wrongProvider = connectionView({
    ...base,
    stage: "connected",
    target: { ...target, provider: "other" },
    observation: { target: { ...target, provider: "other" }, state: "ready", grantedScopes: ["synthetic:read"] },
  })
  assert.equal(wrongProvider.stage, "failed")
  const wrongHost = connectionView({
    ...base,
    stage: "connected",
    target,
    observation: { target: { ...target, host: "other-host" }, state: "ready", grantedScopes: ["synthetic:read"] },
  })
  assert.equal(wrongHost.stage, "failed")
  const signedOut = connectionView({
    ...base,
    stage: "connected",
    target,
    observation: { target, state: "needs_sign_in", grantedScopes: [] },
  })
  assert.equal(signedOut.stage, "failed")

  const connected = connectionView({
    ...base,
    stage: "connected",
    target,
    observation: { target, state: "ready", grantedScopes: ["synthetic:read"] },
  })
  assert.equal(connected.stage, "connected")
  assert.deepEqual(connected.access, [{ scope: "synthetic:read", description: "synthetic:read" }], "connected shows verified grants only")
})
