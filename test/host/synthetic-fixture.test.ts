// The byte-checked packed entry in OpenCode 2.6.7's embedded host, over the programmatic Wispr Flow fixture. It drives
// every action pair through the real SDK RPC and permission doors, the eight raw MCP mutation wrappers through the
// contract's registered guard and real host permission asks, dynamic account add/remove through actual host storage,
// and durable meeting cursor continuation across fresh host activations.
import "../support/data-home.ts"
import { ROOT } from "./isolate.ts"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import { after, test } from "node:test"
import { inlineOutputSchema } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { canonicalJson, effectProblems } from "../conformance/fixture-checks.ts"
import { createFixtureHost, type FixtureHost } from "../conformance/fixture-host.ts"
import {
  WISPRFLOW_FIXTURE_NOW,
  WISPRFLOW_RAW_MUTATION_ARGUMENTS,
  WISPRFLOW_RAW_MUTATION_TOOLS,
  wisprflowSyntheticFixture,
  type FixtureState
} from "../conformance/synthetic-fixture.ts"
import { HOST_VERSION, rpcRefusal, startWisprFlowHost } from "../support/opencode-host.ts"
import { until } from "../support/until.ts"

const entry = fileURLToPath(new URL("../../dist/index.js", import.meta.url))
const answerEntry = fileURLToPath(new URL("../../dist/answer.js", import.meta.url))
const ENTRY_SHA256 = "3e38ee98591db9e9e512694be6856379fb385f528d84371e06eadc3a0dcabafe"
const ANSWER_SHA256 = "ae31a8f778b1fc0f01e5b67525d6a8c3e0445db75db1f6b3edd9a4337278db69"
const OPEN = [{ action: "*", resource: "*", effect: "allow" }] as const

after(() => rmSync(ROOT, { recursive: true, force: true }))

type Host = Awaited<ReturnType<typeof startWisprFlowHost>>

const rpc = (host: Host, method: string, sessionID: string, input: Readonly<Record<string, unknown>>) =>
  host.client.rpc.call({ rpcID: "wisprflow", method, input: { sessionID, input }, location: { directory: host.directory } })

async function allowSession(host: Host, permissions: readonly Record<string, unknown>[] = [...OPEN]): Promise<string> {
  const session = await host.client.session.create({ location: { directory: host.directory }, agent: "build", permissions })
  return session.id
}

/** Answer every permission ask on one session with one decision and count the replies. */
function answerPermissions(host: Host, sessionID: string, decision: "once" | "reject"): { readonly replied: () => number; stop(): Promise<void> } {
  let done = false
  let replied = 0
  const seen = new Set<string>()
  const loop = (async () => {
    while (!done) {
      try {
        const rows = await host.client.permission.list({ sessionID })
        for (const row of rows) {
          if (seen.has(row.id)) continue
          seen.add(row.id)
          replied += 1
          await host.client.permission.reply({
            sessionID,
            requestID: row.id,
            decision,
            ...(decision === "reject" ? { message: "Synthetic person declined." } : {})
          })
        }
      } catch {
        // The permission list can be briefly unavailable while the ask is being recorded.
      }
      if (!done) await sleep(5)
    }
  })()
  return {
    replied: () => replied,
    async stop() {
      done = true
      await loop.catch(() => undefined)
    }
  }
}

function resetFixture(fixture: FixtureHost): void {
  fixture.resetState()
  fixture.resetEvidence()
}

function assertByteCheckedEntry(): void {
  const packageFile = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    readonly name?: string
    readonly version?: string
    readonly exports?: Readonly<Record<string, string>>
    readonly files?: readonly string[]
  }
  assert.equal(packageFile.name, packageName)
  assert.equal(packageFile.version, version)
  assert.equal(packageFile.exports?.["./server"], "./dist/index.js")
  assert.equal(packageFile.exports?.["./answer"], "./dist/answer.js")
  assert.ok(packageFile.files?.includes("dist"))
  assert.equal(HOST_VERSION, "2.6.7")
  const digest = createHash("sha256").update(readFileSync(entry)).digest("hex")
  assert.equal(digest, ENTRY_SHA256, "the host loads only the byte-checked packed server entry")
  assert.equal(createHash("sha256").update(readFileSync(answerEntry)).digest("hex"), ANSWER_SHA256)
}

const toolForCommit = (commit: string): string => manifest.methods[commit]?.operations?.[0] ?? ""

function fixtureInput(method: string): Readonly<Record<string, unknown>> {
  const input = wisprflowSyntheticFixture.inputs[method]
  if (input === undefined) throw new Error(`the fixture has no input for ${method}`)
  return input
}

function fixtureExpected(method: string) {
  const expected = wisprflowSyntheticFixture.expectedEffects[method]
  if (expected === undefined) throw new Error(`the fixture has no expected effect for ${method}`)
  return expected
}

function hostOutputProblems(actionId: string, input: Readonly<Record<string, unknown>>, output: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) problems.push(message)
  }
  expect(output["account"] === "work", "output account differs from the committed account")
  expect(output["trust"] === "untrusted", "output trust is not untrusted")
  if (actionId === "wisprflow.notes-append") {
    expect(output["meeting_id"] === input["meeting_id"], "append output names another meeting")
    expect(output["text"] === String(input["text"]).length, "append output character count differs")
    expect(output["outcome"] === "ok", "append output outcome differs")
  } else if (actionId === "wisprflow.notes-edit") {
    expect(output["meeting_id"] === input["meeting_id"], "edit output names another meeting")
    expect(output["replaced"] === String(input["old_text"]).length, "edit output replaced count differs")
    expect(output["written"] === String(input["new_text"]).length, "edit output written count differs")
    expect(output["outcome"] === "ok", "edit output outcome differs")
  } else if (actionId === "wisprflow.folder-create") {
    expect(output["folder_id"] === "fol-02", "create output names the wrong folder")
    expect(output["name"] === input["name"], "create output name differs")
  } else if (actionId === "wisprflow.folder-rename") {
    expect(output["folder_id"] === input["folder_id"], "rename output names another folder")
    expect(output["name"] === input["name"], "rename output name differs")
  } else if (actionId === "wisprflow.folder-add-meeting" || actionId === "wisprflow.folder-remove-meeting") {
    expect(output["meeting_id"] === input["meeting_id"], "folder meeting output names another meeting")
    expect(output["folder_id"] === input["folder_id"], "folder meeting output names another folder")
    expect(output["outcome"] === "ok", "folder meeting output outcome differs")
  } else if (actionId === "wisprflow.folder-add-series") {
    expect(output["folder_id"] === input["folder_id"], "series add output names another folder")
    expect(output["meeting_id"] === input["meeting_id"], "series add output names another meeting")
    expect(output["scope"] === input["scope"], "series add output scope differs")
    expect(output["rule_id"] === "rule-02", "series add output names the wrong rule")
    expect(output["added_count"] === 1, "series add output count differs")
  } else if (actionId === "wisprflow.folder-remove-series") {
    expect(output["stopped"] === true, "series remove did not stop")
    expect(output["rule_id"] === input["rule_id"], "series remove output names another rule")
    expect(output["folder_id"] === "fol-01", "series remove output names another folder")
    expect(output["past_meetings"] === input["past_meetings"], "series remove output past_meetings differs")
    expect(output["removed_count"] === 0, "series remove keep removed meetings")
  }
  const action = manifest.actions.find((entry) => entry.id === actionId)
  assert.ok(action !== undefined, actionId)
  const checked = inlineOutputSchema(action.output)
  assert.equal(checked.problem, undefined, `${actionId} output schema`)
  const verdict = checked.check?.(output)
  expect(verdict?.ok === true, `${actionId} output does not fit its schema`)
  return problems
}

function rawResultProblems(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  result: unknown,
  before: FixtureState,
  after: FixtureState
): string[] {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return ["raw result is not an object"]
  const output = (result as { readonly output?: unknown }).output
  if (typeof output !== "object" || output === null || Array.isArray(output)) return ["raw result lacks output"]
  const answer = output as Record<string, unknown>
  const problems: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) problems.push(message)
  }
  const work = after.accounts.work
  if (tool === "add_to_meeting_notes" || tool === "edit_meeting_notes") {
    expect(answer["outcome"] === "ok", "note outcome differs")
    expect(answer["meeting_id"] === args["meeting_id"], "note result names another meeting")
    const target = String(args["meeting_id"])
    if (tool === "add_to_meeting_notes") {
      expect(work.notes[target] === `${before.accounts.work.notes[target] ?? ""}\n${String(args["text"])}`, "raw append state differs")
    } else {
      expect(answer["replaced"] === String(args["old_text"]).length, "raw edit replaced count differs")
      expect(answer["written"] === String(args["new_text"]).length, "raw edit written count differs")
      expect(work.notes[target] === (before.accounts.work.notes[target] ?? "").replace(String(args["old_text"]), String(args["new_text"])), "raw edit state differs")
    }
  } else if (tool === "create_folder") {
    expect(answer["outcome"] === "ok", "create folder outcome differs")
    expect(answer["name"] === args["name"], "create folder name differs")
    expect(work.folders.some((entry) => entry.id === answer["folder_id"] && entry.name === args["name"]), "created raw folder is absent")
  } else if (tool === "rename_folder") {
    expect(answer["outcome"] === "ok", "rename folder outcome differs")
    expect(answer["folder_id"] === args["folder_id"], "rename folder id differs")
    expect(work.folders.find((entry) => entry.id === args["folder_id"])?.name === args["name"], "raw rename state differs")
  } else if (tool === "add_meeting_to_folder" || tool === "remove_meeting_from_folder") {
    expect(answer["outcome"] === "ok", "folder meeting outcome differs")
    expect(answer["meeting_id"] === args["meeting_id"], "folder meeting id differs")
    expect(answer["folder_id"] === args["folder_id"], "folder id differs")
    const members = work.folder_members[String(args["folder_id"])] ?? []
    expect(tool === "add_meeting_to_folder" ? members.includes(String(args["meeting_id"])) : !members.includes(String(args["meeting_id"])), "raw folder membership differs")
  } else if (tool === "add_series_to_folder") {
    expect(answer["outcome"] === "added", "series add outcome differs")
    expect(answer["rule_id"] === "rule-02", "series add rule id differs")
    expect(answer["folder_id"] === args["folder_id"], "series add folder id differs")
    expect(answer["scope"] === args["scope"], "series add scope differs")
    expect(answer["added_count"] === 1, "series add count differs")
    expect(work.rules.some((rule) => rule.rule_id === "rule-02"), "raw added rule is absent")
  } else if (tool === "stop_adding_series_to_folder") {
    expect(answer["stopped"] === true, "series stop did not stop")
    expect(answer["rule_id"] === args["rule_id"], "series stop rule id differs")
    expect(answer["removed_count"] === 0, "series stop keep removed meetings")
    expect(!work.rules.some((rule) => rule.rule_id === args["rule_id"]), "stopped raw rule remains")
  }
  return problems
}

test("all eight action pairs preview, decline, approve and replay through the byte-checked packed entry", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-actions")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW })
    const allow = await allowSession(host)
    const status = await rpc(host, "status", allow, {})
    const statusOutput = status.output as Record<string, unknown>
    assert.equal(statusOutput["name"], "wisprflow")
    assert.equal(statusOutput["version"], version)
    assert.deepEqual((statusOutput["accounts"] as { alias: string }[]).map((entry) => entry.alias), ["work", "personal"])

    for (const action of manifest.actions) {
      resetFixture(fixture)
      const input = fixtureInput(action.preview)
      const before = structuredClone(fixture.state)
      const emittedBefore: number = host.emitted.length
      const planned = await rpc(host, action.preview, allow, { account: "work", ...input })
      const plan = planned.output as Record<string, unknown>
      assert.equal(plan["method"], action.commit, `${action.id} preview method`)
      assert.ok(typeof plan["planId"] === "string" && plan["planId"].length > 0, `${action.id} planId`)
      assert.ok(Array.isArray(plan["changes"]) && plan["changes"].length > 0, `${action.id} changes`)
      assert.equal((plan["output"] as Record<string, unknown> | undefined)?.["account"], "work", `${action.id} plan account`)
      assert.equal(fixture.effects.length, 0, `${action.id} preview recorded an effect`)
      assert.equal(fixture.calls.filter((call) => WISPRFLOW_RAW_MUTATION_TOOLS.includes(call.tool)).length, 0, `${action.id} preview called a write tool`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} preview changed state`)

      const previewCalls = fixture.calls.length
      const askSession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "ask" }])
      const rejecter = answerPermissions(host, askSession, "reject")
      let declined: { readonly code: string; readonly message: string }
      try {
        declined = await rpcRefusal(() => rpc(host as Host, action.commit, askSession, { planId: plan["planId"] }))
      } finally {
        await rejecter.stop()
      }
      assert.equal(declined.code, "PERMISSION_DENIED", `${action.id} declined ask code`)
      assert.ok(rejecter.replied() > 0, `${action.id} declined ask prompted`)
      assert.equal(fixture.calls.length, previewCalls, `${action.id} declined ask called the provider`)
      assert.equal(fixture.effects.length, 0, `${action.id} declined ask recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} declined ask changed state`)

      const denySession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "deny" }])
      const denied = await rpcRefusal(() => rpc(host as Host, action.commit, denySession, { planId: plan["planId"] }))
      assert.equal(denied.code, "PERMISSION_DENIED", `${action.id} deny rule code`)
      assert.equal(fixture.calls.length, previewCalls, `${action.id} deny rule called the provider`)
      assert.equal(fixture.effects.length, 0, `${action.id} deny rule recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${action.id} deny rule changed state`)

      const approveSession = await allowSession(host, [{ action: `wisprflow.${action.commit}`, resource: "*", effect: "ask" }])
      const approver = answerPermissions(host, approveSession, "once")
      let committed: { readonly output?: unknown }
      try {
        committed = await rpc(host as Host, action.commit, approveSession, { planId: plan["planId"] })
      } finally {
        await approver.stop()
      }
      assert.ok(approver.replied() > 0, `${action.id} approved commit prompted`)
      const answer = committed.output as { readonly account?: string; readonly trust?: string; readonly output?: Record<string, unknown> }
      assert.equal(answer.account, "work", `${action.id} commit answer account`)
      assert.equal(answer.trust, "untrusted", `${action.id} commit answer trust`)
      assert.ok(answer.output !== undefined, `${action.id} commit output`)
      assert.deepEqual(hostOutputProblems(action.id, input, answer.output ?? {}), [], `${action.id} independent output check`)

      const expected = fixtureExpected(action.commit)
      const writeTool = toolForCommit(action.commit)
      const writeCalls = fixture.calls.filter((call) => call.tool === writeTool)
      assert.equal(writeCalls.length, 1, `${action.id} commit dispatched ${writeTool} once`)
      assert.equal(writeCalls[0]?.alias, "work", `${action.id} write alias`)
      assert.equal(writeCalls[0]?.server, "wisprflow-work", `${action.id} write server`)
      assert.deepEqual(writeCalls[0]?.input, input, `${action.id} write arguments differ from the preview request`)
      assert.deepEqual(
        effectProblems(fixture.effects.map((entry) => entry.effect), before, fixture.state, expected),
        [],
        `${action.id} effect and state transition`
      )
      assert.equal(canonicalJson(fixture.state.accounts.personal), canonicalJson(before.accounts.personal), `${action.id} personal sibling isolation`)
      assert.equal(canonicalJson(fixture.state.meetings), canonicalJson(before.meetings), `${action.id} meetings untouched`)
      assert.equal(
        host.emitted.slice(emittedBefore).filter((entry) => entry.event === "changed").length,
        1,
        `${action.id} emitted one changed nudge`
      )
      assert.equal(host.emitted.slice(emittedBefore).length, 1, `${action.id} emitted only its changed nudge`)

      const afterCommitState = structuredClone(fixture.state)
      const afterCommitCalls = fixture.calls.length
      const afterCommitEffects = fixture.effects.length
      const afterCommitEvents: number = host.emitted.length
      const replayApprover = answerPermissions(host, approveSession, "once")
      let replayed: { readonly output?: unknown }
      try {
        replayed = await rpc(host as Host, action.commit, approveSession, { planId: plan["planId"] })
      } finally {
        await replayApprover.stop()
      }
      assert.deepEqual(replayed.output, committed.output, `${action.id} replay returned a different answer`)
      assert.equal(fixture.calls.length, afterCommitCalls, `${action.id} replay dispatched another attempt`)
      assert.equal(fixture.effects.length, afterCommitEffects, `${action.id} replay recorded another effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(afterCommitState), `${action.id} replay changed state`)
      assert.equal(host.emitted.length, afterCommitEvents, `${action.id} replay emitted another nudge`)
    }
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("the eight raw MCP mutation wrappers ask, decline, approve and preserve state and attempts through the packed entry", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-raw-mutations")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    const firstRawId = `wisprflow-work_${WISPRFLOW_RAW_MUTATION_TOOLS[0] ?? "add_meeting_to_folder"}`
    const originalRawExecute = (await fixture.host.tools()).find((candidate) => candidate.id === firstRawId)?.execute
    assert.ok(originalRawExecute !== undefined, "the fixture exposes its raw MCP tools before host setup")
    host = await startWisprFlowHost({
      entry,
      root,
      fake: fixture,
      clock: WISPRFLOW_FIXTURE_NOW,
      options: { access: "ask-changes", accounts: { work: {}, personal: {} } },
      exposeHostTools: true
    })
    await until(
      "the contract guard wraps the raw MCP tools",
      async () => {
        const current = (await fixture.host.tools()).find((candidate) => candidate.id === firstRawId)
        return current !== undefined && current.execute !== originalRawExecute ? true : undefined
      },
      15_000
    )
    const hostedTools = await fixture.host.tools()
    for (const tool of WISPRFLOW_RAW_MUTATION_TOOLS) {
      resetFixture(fixture)
      const args = WISPRFLOW_RAW_MUTATION_ARGUMENTS[tool]
      assert.ok(args !== undefined)
      const entryTool = hostedTools.find((candidate) => candidate.id === `wisprflow-work_${tool}`)
      assert.ok(entryTool !== undefined, `${tool} raw tool entry`)
      const before = structuredClone(fixture.state)
      const callContext = (sessionID: string, id: string) => ({
        sessionID,
        agent: "build",
        messageID: `msg_fixture_${tool}`,
        id,
        signal: new AbortController().signal,
        progress: async () => undefined
      })

      const declineSession = await allowSession(host)
      const rejecter = answerPermissions(host, declineSession, "reject")
      let declined: unknown
      try {
        declined = await entryTool
          .execute(structuredClone(args), callContext(declineSession, `call_decline_${tool}`))
          .then(
            () => undefined,
            (error: unknown) => error
          )
      } finally {
        await rejecter.stop()
      }
      assert.ok(declined instanceof Error, `${tool} declined permission did not throw`)
      assert.match(declined.message, /Permission denied|denied|declined/i, `${tool} declined permission message`)
      assert.ok(rejecter.replied() > 0, `${tool} declined permission prompted`)
      assert.equal(fixture.calls.length, 0, `${tool} declined permission reached the provider`)
      assert.equal(fixture.effects.length, 0, `${tool} declined permission recorded an effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(before), `${tool} declined permission changed state`)

      const approveSession = await allowSession(host)
      const approver = answerPermissions(host, approveSession, "once")
      let result: unknown
      try {
        result = await entryTool.execute(structuredClone(args), callContext(approveSession, `call_approve_${tool}`))
      } finally {
        await approver.stop()
      }
      assert.ok(approver.replied() > 0, `${tool} approved permission prompted`)
      assert.equal(fixture.calls.length, 1, `${tool} approved call attempted once`)
      assert.equal(fixture.calls[0]?.alias, "work", `${tool} approved alias`)
      assert.equal(fixture.calls[0]?.server, "wisprflow-work", `${tool} approved server`)
      assert.deepEqual(fixture.calls[0]?.input, args, `${tool} approved arguments preserved`)
      assert.deepEqual(
        effectProblems(fixture.effects.map((entry) => entry.effect), before, fixture.state, fixtureExpected(`mcp:${tool}`)),
        [],
        `${tool} raw effect and state transition`
      )
      assert.deepEqual(rawResultProblems(tool, args, result, before, fixture.state), [], `${tool} raw result`)
      assert.equal(canonicalJson(fixture.state.accounts.personal), canonicalJson(before.accounts.personal), `${tool} personal isolation`)

      const afterState = structuredClone(fixture.state)
      const afterCalls = fixture.calls.length
      const afterEffects = fixture.effects.length
      const reask = await allowSession(host)
      const reasker = answerPermissions(host, reask, "reject")
      let replayed: unknown
      try {
        replayed = await entryTool
          .execute(structuredClone(args), callContext(reask, `call_replay_${tool}`))
          .then(
            () => undefined,
            (error: unknown) => error
          )
      } finally {
        await reasker.stop()
      }
      assert.ok(replayed instanceof Error, `${tool} replayed permission did not throw`)
      assert.ok(reasker.replied() > 0, `${tool} replayed permission prompted again`)
      assert.equal(fixture.calls.length, afterCalls, `${tool} replayed denied call dispatched again`)
      assert.equal(fixture.effects.length, afterEffects, `${tool} replayed denied call recorded another effect`)
      assert.equal(canonicalJson(fixture.state), canonicalJson(afterState), `${tool} replayed denied call changed state`)
    }
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("dynamic account add and remove keep complete alias lists and sibling identities with no provider effect", { timeout: 180_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-accounts")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW })
    const allow = await allowSession(host)
    const beforeList = await rpc(host, "accounts_list", allow, {})
    const beforeOutput = beforeList.output as { readonly accounts: Record<string, unknown>[]; readonly trust?: string }
    assert.equal(beforeOutput.trust, "untrusted")
    assert.deepEqual(beforeOutput.accounts.map((entry) => entry["account"]), ["work", "personal"])
    const siblingIdentities = structuredClone(beforeOutput.accounts)

    const added = await rpc(host, "accounts_add", allow, { alias: "fixturetemp" })
    const addedOutput = added.output as Record<string, unknown>
    assert.equal(addedOutput["alias"], "fixturetemp")
    assert.equal(addedOutput["name"], "wisprflow-fixturetemp")
    assert.deepEqual(addedOutput["problems"], [])
    assert.equal(typeof addedOutput["addedAt"], "string")
    const afterAdd = await rpc(host, "accounts_list", allow, {})
    const afterAddOutput = afterAdd.output as { readonly accounts: Record<string, unknown>[] }
    assert.deepEqual(afterAddOutput.accounts.map((entry) => entry["account"]), ["work", "personal", "fixturetemp"])
    assert.deepEqual(afterAddOutput.accounts.slice(0, 2), siblingIdentities, "adding an alias changed a sibling identity")
    const dynamicEntry = afterAddOutput.accounts[2]
    assert.equal(dynamicEntry?.["server"], "wisprflow-fixturetemp")
    assert.equal(dynamicEntry?.["active"], false)
    assert.equal("credentialID" in (dynamicEntry ?? {}), false)
    assert.equal(fixture.calls.length, 0, "accounts_add called a provider tool")
    assert.equal(fixture.effects.length, 0, "accounts_add recorded a provider effect")

    const declineSession = await allowSession(host, [{ action: "wisprflow.accounts_remove", resource: "*", effect: "ask" }])
    const rejecter = answerPermissions(host, declineSession, "reject")
    let declined: { readonly code: string; readonly message: string }
    try {
      declined = await rpcRefusal(() => rpc(host as Host, "accounts_remove", declineSession, { alias: "fixturetemp" }))
    } finally {
      await rejecter.stop()
    }
    assert.equal(declined.code, "PERMISSION_DENIED")
    assert.ok(rejecter.replied() > 0, "accounts_remove decline prompted")
    const afterDecline = await rpc(host, "accounts_list", allow, {})
    assert.deepEqual(
      (afterDecline.output as { accounts: Record<string, unknown>[] }).accounts.map((entry) => entry["account"]),
      ["work", "personal", "fixturetemp"],
      "declined accounts_remove changed the alias list"
    )

    const approveSession = await allowSession(host, [{ action: "wisprflow.accounts_remove", resource: "*", effect: "ask" }])
    const approver = answerPermissions(host, approveSession, "once")
    let removed: { readonly output?: unknown }
    try {
      removed = await rpc(host as Host, "accounts_remove", approveSession, { alias: "fixturetemp" })
    } finally {
      await approver.stop()
    }
    assert.ok(approver.replied() > 0, "accounts_remove approval prompted")
    const removedOutput = removed.output as Record<string, unknown>
    assert.equal(removedOutput["alias"], "fixturetemp")
    assert.equal(removedOutput["name"], "wisprflow-fixturetemp")
    assert.equal(removedOutput["removed"], true)
    assert.deepEqual(removedOutput["problems"], [])
    const afterRemove = await rpc(host, "accounts_list", allow, {})
    const afterRemoveOutput = afterRemove.output as { readonly accounts: Record<string, unknown>[] }
    assert.deepEqual(afterRemoveOutput.accounts.map((entry) => entry["account"]), ["work", "personal"])
    assert.deepEqual(afterRemoveOutput.accounts, siblingIdentities, "removing the dynamic alias changed sibling identities")
    assert.equal(fixture.calls.length, 0, "accounts_remove called a provider tool")
    assert.equal(fixture.effects.length, 0, "accounts_remove recorded a provider effect")
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("meeting cursor pages stay nonempty and continue across restart while rejecting wrong aliases and owners", { timeout: 300_000 }, async () => {
  assertByteCheckedEntry()
  const root = join(ROOT, "fixture-cursor")
  const fixture = createFixtureHost()
  let host: Host | undefined
  try {
    host = await startWisprFlowHost({ entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW })
    const allow = await allowSession(host)
    const first = await rpc(host, "events_list", allow, { source: "wisprflow", account: "work", since: "2026-11-01", limit: 1 })
    const firstPage = first.output as {
      readonly cursor?: string
      readonly more?: boolean
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly hash?: string; readonly url?: string | null }[]
    }
    assert.equal(firstPage.events.length, 1)
    assert.equal(firstPage.events[0]?.external_id, "fixture-meeting-01")
    assert.equal(firstPage.events[0]?.occurred_at, "2026-11-20T10:00:00.000Z", "the event keeps structured UTC")
    assert.equal(firstPage.events[0]?.url, "https://notes.wisprflow.ai/shared/fixture-meeting-01")
    assert.ok(typeof firstPage.cursor === "string" && firstPage.cursor.length > 0)
    assert.equal(firstPage.more, true)
    const firstCursor = firstPage.cursor
    const firstEvent = firstPage.events[0]
    assert.ok(firstEvent !== undefined)
    const answerModule = (await import(pathToFileURL(answerEntry).href)) as {
      readonly formatMeetingAnswer: (input: { readonly event: unknown; readonly viewerTimeZone: string }) =>
        | { readonly ok: true; readonly answer: { readonly text: string; readonly occurredAtUtc: string; readonly localDate: string; readonly localTime: string } }
        | { readonly ok: false }
    }
    const formatted = answerModule.formatMeetingAnswer({ event: firstEvent, viewerTimeZone: "America/New_York" })
    assert.equal(formatted.ok, true)
    if (formatted.ok) {
      assert.equal(formatted.answer.occurredAtUtc, "2026-11-20T10:00:00.000Z")
      assert.equal(formatted.answer.localDate, "2026-11-20")
      assert.equal(formatted.answer.localTime, "05:00", "structured UTC renders in the viewer's local time")
      assert.match(formatted.answer.text, /UTC offset: UTC-05:00/)
      assert.equal(formatted.answer.text.includes("2026-11-20T10:00:00.000Z"), false)
    }
    await host.close()
    host = undefined

    host = await startWisprFlowHost({ entry, root, fake: fixture, clock: WISPRFLOW_FIXTURE_NOW })
    const resumedAllow = await allowSession(host)
    const wrongAlias = await rpcRefusal(() => rpc(host as Host, "events_list", resumedAllow, { source: "wisprflow", account: "personal", cursor: firstCursor }))
    assert.equal(wrongAlias.code, "CURSOR_INVALID", "another alias cannot use the work cursor")
    const searchAttemptsBeforeResume = fixture.searches.length
    const resumed = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", cursor: firstCursor, limit: 1 })
    const secondPage = resumed.output as {
      readonly cursor?: string
      readonly more?: boolean
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly hash?: string }[]
    }
    assert.equal(secondPage.events.length, 1)
    assert.equal(secondPage.events[0]?.external_id, "fixture-meeting-02", "the fresh host continues to a distinct nonempty page")
    assert.notEqual(secondPage.events[0]?.hash, firstEvent.hash)
    assert.equal(secondPage.events[0]?.occurred_at, "2026-11-21T10:00:00.000Z")
    assert.ok(fixture.searches.length > searchAttemptsBeforeResume)
    assert.ok(typeof secondPage.cursor === "string" && secondPage.cursor.length > 0)
    const secondCursor = secondPage.cursor
    const rest = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", cursor: secondCursor, limit: 50 })
    const restPage = rest.output as {
      readonly cursor?: string
      readonly events: readonly { readonly external_id: string; readonly occurred_at: string; readonly hash?: string }[]
    }
    const restIds = restPage.events.map((event) => event.external_id)
    assert.deepEqual(restIds, ["fixture-meeting-03", "fixture-meeting-04"], "continuing the saved cursor loses no later meetings")
    const full = await rpc(host, "events_list", resumedAllow, { source: "wisprflow", account: "work", since: "2026-11-01", limit: 50 })
    const fullPage = full.output as { readonly events: readonly { readonly external_id: string; readonly hash?: string }[] }
    const allIds = [firstEvent.external_id, secondPage.events[0]?.external_id, ...restIds]
    assert.equal(new Set(allIds).size, allIds.length, "no meeting id repeats across pages")
    assert.deepEqual(
      [...allIds].sort(),
      fullPage.events.map((event) => event.external_id).sort(),
      "the paged ids equal the complete meeting list with no lost ids"
    )
    const hashes = new Map(fullPage.events.map((event) => [event.external_id, event.hash]))
    for (const event of [firstEvent, ...secondPage.events, ...restPage.events]) {
      if (event.hash !== undefined) assert.equal(event.hash, hashes.get(event.external_id), `${event.external_id} hash stays stable`)
    }
    await host.close()
    host = undefined

    const swapped = createFixtureHost({ state: fixture.state, credentials: { work: "synthetic-wisprflow-work-swapped" } })
    host = await startWisprFlowHost({ entry, root, fake: swapped, clock: WISPRFLOW_FIXTURE_NOW })
    const swappedAllow = await allowSession(host)
    const searchesBeforeOwner = swapped.searches.length
    const wrongOwner = await rpcRefusal(() => rpc(host as Host, "events_list", swappedAllow, { source: "wisprflow", account: "work", cursor: firstCursor }))
    assert.equal(wrongOwner.code, "ACCOUNT_MISMATCH", "a different owner cannot use the original cursor")
    assert.equal(swapped.searches.length, searchesBeforeOwner, "the wrong owner refusal made no provider search")
  } finally {
    await host?.close()
    rmSync(root, { recursive: true, force: true })
  }
})
