// The host gate: any OpenCode release starts and reports whether it is untested, and only a missing
// required API refuses, naming every missing API.
import assert from "node:assert/strict"
import { test } from "node:test"
import { assertHost } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.ts"

const required = {
  agent: { list() {}, transform() {}, get() {} },
  tool: { transform() {} },
  session: { get() {} },
  permission: { assert() {}, hook() {} },
  rpc: { register() {} },
}
const context = (version: string, options: Readonly<Record<string, unknown>> = {}) => ({ app: { version }, options, ...required })

test("the supported release starts untested until it is listed, and any other release starts with a note", () => {
  assert.deepEqual(assertHost(context("2.6.7"), manifest), {
    version: "2.6.7",
    range: "2.6.7",
    testedOn: [],
    tested: false,
    note: "OpenCode 2.6.7 is the supported target for wisprflow, and has not been recorded as tested yet.",
  })
  for (const version of ["2.5.1", "2.6.4", "2.6.5", "2.6.6", "2.7.0", "3.0.0"]) {
    const status = assertHost(context(version), manifest)
    assert.equal(status.version, version)
    assert.equal(status.range, "2.6.7")
    assert.equal(status.tested, false)
    assert.match(status.note ?? "", new RegExp(`OpenCode ${version} is untested with wisprflow`))
  }
})

test("allowUntestedHost is reserved and changes nothing on an untested host", () => {
  for (const allowUntestedHost of [true, false]) {
    const status = assertHost(context("2.7.0", { allowUntestedHost }), manifest)
    assert.equal(status.tested, false)
    assert.match(status.note ?? "", /untested with wisprflow/)
  }
})

test("a missing required API refuses with UNAVAILABLE, naming every missing API", () => {
  assert.throws(
    () => assertHost({ app: { version: "2.7.0" }, ...required, permission: {} }, manifest),
    (error: unknown) =>
      error instanceof Error &&
      error.message.startsWith("UNAVAILABLE: ") &&
      error.message.includes("ctx.permission.assert, ctx.permission.hook") &&
      error.message.includes("Next step: "),
  )
  assert.throws(
    () => assertHost({ ...required, tool: { transform() {} } } as never, manifest),
    /ctx\.app\.version/,
  )
})
