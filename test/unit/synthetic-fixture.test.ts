// The programmatic Wispr Flow synthetic fixture: trusted factory identity, every action commit and raw MCP mutation
// with independent call, result, effect and state checks, exact account/server routing, exact argument validation,
// deterministic tests of every declared raw mutation path, and negative controls for missing, double, wrong-account,
// wrong-operation, wrong-target and stale state claims. The pinned v0.8.3 generic worker is not run here.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { appendFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { test } from "node:test"
import {
  isTrustedSyntheticFixture,
  syntheticProviderFixture,
  type SyntheticEffectInput,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import { canonicalJson, effectProblems, stateProblems } from "../conformance/fixture-checks.ts"
import { createFixtureHost } from "../conformance/fixture-host.ts"
import {
  callWisprFlowMcp,
  createFixture,
  createFixtureState,
  sameJson,
  WISPRFLOW_MCP_TOOLS,
  WISPRFLOW_RAW_MUTATION_ARGUMENTS,
  WISPRFLOW_RAW_MUTATION_TOOLS,
  wisprflowAnswerAsk,
  wisprflowSyntheticFixture,
  type FixtureState
} from "../conformance/synthetic-fixture.ts"

interface AdapterCall {
  readonly result: unknown
  readonly effects: SyntheticEffectInput[]
  readonly state: FixtureState
}

async function callAdapter(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  options: { readonly state?: FixtureState; readonly account?: string; readonly contextAccount?: string; readonly server?: string } = {}
): Promise<AdapterCall> {
  const state = options.state ?? createFixtureState()
  const effects: SyntheticEffectInput[] = []
  const account = options.account ?? "work"
  const context: SyntheticProviderContext = {
    state: state as unknown as Record<string, unknown>,
    account: options.contextAccount ?? account,
    credentials: { work: "synthetic-wisprflow-work", personal: "synthetic-wisprflow-personal" },
    recordEffect(input) {
      effects.push(input)
    }
  }
  const result = await callWisprFlowMcp(
    {
      server: options.server ?? (account === "work" ? "wisprflow-work" : "wisprflow-personal"),
      account,
      tool,
      arguments: structuredClone(args)
    },
    context
  )
  return { result, effects, state }
}

const mutatingTools = Object.entries(manifest.methods)
  .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
  .map(([method]) => method.slice("mcp:".length))
  .sort()

const toolForCommit = (commit: string): string => manifest.methods[commit]?.operations?.[0] ?? ""

function resultProblems(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  result: unknown,
  before: FixtureState,
  after: FixtureState
): string[] {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return ["result is not an object"]
  const answer = result as Record<string, unknown>
  const problems: string[] = []
  const expect = (condition: boolean, message: string) => {
    if (!condition) problems.push(message)
  }
  const work = after.accounts.work
  if (tool === "add_to_meeting_notes" || tool === "edit_meeting_notes") {
    expect(answer["outcome"] === "ok", "note result lacks outcome ok")
    expect(answer["meeting_id"] === args["meeting_id"], "note result meeting_id differs from the call")
    const beforeNotes = before.accounts.work.notes[String(args["meeting_id"])] ?? ""
    const afterNotes = work.notes[String(args["meeting_id"])] ?? ""
    if (tool === "add_to_meeting_notes") {
      expect(answer["meeting_id"] === String(args["meeting_id"]), "append result names the wrong meeting")
      expect(afterNotes === (beforeNotes === "" ? String(args["text"]) : `${beforeNotes}\n${String(args["text"])}`), "append state differs from the call text")
    } else {
      expect(answer["replaced"] === String(args["old_text"]).length, "edit replaced count differs from old_text")
      expect(answer["written"] === String(args["new_text"]).length, "edit written count differs from new_text")
      expect(afterNotes === beforeNotes.replace(String(args["old_text"]), () => String(args["new_text"])), "edit state differs from the replacement")
    }
  } else if (tool === "create_folder") {
    expect(answer["outcome"] === "ok", "create_folder result lacks outcome ok")
    expect(answer["name"] === args["name"], "create_folder result name differs from the call")
    const created = work.folders.find((entry) => entry.id === answer["folder_id"])
    expect(created?.name === args["name"], "created folder is absent or misnamed")
  } else if (tool === "rename_folder") {
    expect(answer["outcome"] === "ok", "rename_folder result lacks outcome ok")
    expect(answer["folder_id"] === args["folder_id"], "rename_folder result names another folder")
    expect(answer["name"] === args["name"], "rename_folder result name differs from the call")
    expect(work.folders.find((entry) => entry.id === args["folder_id"])?.name === args["name"], "renamed folder state differs from the call")
  } else if (tool === "add_meeting_to_folder" || tool === "remove_meeting_from_folder") {
    expect(answer["outcome"] === "ok", `${tool} result lacks outcome ok`)
    expect(answer["meeting_id"] === args["meeting_id"], `${tool} result names another meeting`)
    expect(answer["folder_id"] === args["folder_id"], `${tool} result names another folder`)
    const members = work.folder_members[String(args["folder_id"])] ?? []
    expect(tool === "add_meeting_to_folder" ? members.includes(String(args["meeting_id"])) : !members.includes(String(args["meeting_id"])), `${tool} state differs from the destination`)
  } else if (tool === "add_series_to_folder") {
    expect(answer["outcome"] === "added", "add_series_to_folder result lacks outcome added")
    expect(answer["scope"] === args["scope"], "add_series_to_folder result scope differs from the call")
    expect(answer["folder_id"] === args["folder_id"], "add_series_to_folder result names another folder")
    expect(answer["added_count"] === (typeof args["meeting_id"] === "string" ? 1 : 0), "add_series_to_folder added_count differs from the meeting")
    expect(work.rules.some((rule) => rule.rule_id === answer["rule_id"] && rule.folder_id === args["folder_id"]), "added rule is absent from state")
  } else if (tool === "stop_adding_series_to_folder") {
    expect(answer["stopped"] === true, "stop_adding_series_to_folder result did not stop")
    expect(answer["rule_id"] === args["rule_id"], "stop_adding_series_to_folder result names another rule")
    expect(answer["removed_count"] === 0, "keep must remove no meeting")
    expect(!work.rules.some((rule) => rule.rule_id === args["rule_id"]), "stopped rule remains in state")
  } else {
    problems.push(`no independent result check for ${tool}`)
  }
  return problems
}

test("the fixture is trusted, complete for all sixteen mutation paths and has an injectable factory identity", () => {
  assert.equal(isTrustedSyntheticFixture(wisprflowSyntheticFixture), true)
  assert.equal(isTrustedSyntheticFixture({ ...wisprflowSyntheticFixture }), false)
  assert.equal(wisprflowSyntheticFixture.plugin, manifest.plugin.name)
  assert.deepEqual(wisprflowSyntheticFixture.accounts.map((entry) => entry.alias), ["work", "personal"])
  for (const account of wisprflowSyntheticFixture.accounts) assert.match(account.credential ?? "", /^synthetic-/)

  const commits = manifest.actions.map((action) => action.commit).sort()
  assert.equal(commits.length, 8)
  assert.equal(mutatingTools.length, 8)
  assert.deepEqual(WISPRFLOW_RAW_MUTATION_TOOLS, mutatingTools)
  const effectKeys = Object.keys(wisprflowSyntheticFixture.expectedEffects).sort()
  assert.deepEqual(effectKeys, [...commits, ...mutatingTools.map((tool) => `mcp:${tool}`)].sort())
  assert.equal(effectKeys.length, 16)
  for (const action of manifest.actions) {
    const input = wisprflowSyntheticFixture.inputs[action.preview]
    assert.ok(input !== undefined, `${action.id} preview input`)
    assert.equal(wisprflowSyntheticFixture.expectedEffects[action.commit]?.operation, `wisprflow.${toolForCommit(action.commit)}`)
    assert.equal(wisprflowSyntheticFixture.expectedEffects[action.commit]?.account, "work")
    assert.ok((wisprflowSyntheticFixture.expectedEffects[action.commit]?.target ?? "").length > 0)
  }
  for (const tool of mutatingTools) {
    assert.ok(wisprflowSyntheticFixture.inputs[`plan_${tool}`] === undefined)
    assert.equal(wisprflowSyntheticFixture.expectedEffects[`mcp:${tool}`]?.operation, `wisprflow.${tool}`)
    assert.equal(wisprflowSyntheticFixture.expectedEffects[`mcp:${tool}`]?.account, "work")
    assert.ok(WISPRFLOW_RAW_MUTATION_ARGUMENTS[tool] !== undefined, tool)
  }
  assert.deepEqual(
    Object.keys(wisprflowSyntheticFixture.expectedEffects).sort(),
    [...commits, ...mutatingTools.map((tool) => `mcp:${tool}`)].sort()
  )
  assert.ok(wisprflowSyntheticFixture.inputs["events_list"] !== undefined)
  assert.ok(wisprflowSyntheticFixture.inputs["probe"] !== undefined)
  assert.deepEqual(wisprflowSyntheticFixture.inputs["accounts_add"], { alias: "fixturetemp" })
  assert.deepEqual(wisprflowSyntheticFixture.inputs["accounts_remove"], { alias: "fixturetemp" })
  for (const value of Object.values(wisprflowSyntheticFixture.expectedEffects)) {
    const transition = value.state
    assert.ok(Object.hasOwn(transition, "before") !== Object.hasOwn(transition, "after") || !sameJson(transition["before"], transition["after"]), `${value.operation} must change state`)
  }

  const seen: SyntheticProviderFixtureSpec[] = []
  const factory = (spec: SyntheticProviderFixtureSpec) => {
    seen.push(spec)
    return syntheticProviderFixture(spec)
  }
  const injected = createFixture(factory, {
    options: { oauth: { redirectUri: "https://fixture.example.test/connected" } },
    mcpStatus: { "wisprflow-work": { status: "needs_auth", error: "Synthetic sign-in required" } }
  })
  assert.equal(isTrustedSyntheticFixture(injected), true)
  assert.equal(seen.length, 1)
  assert.deepEqual((seen[0] as unknown as Record<string, unknown>)["options"], { oauth: { redirectUri: "https://fixture.example.test/connected" } })
  assert.deepEqual((seen[0] as unknown as Record<string, unknown>)["mcpStatus"], { "wisprflow-work": { status: "needs_auth", error: "Synthetic sign-in required" } })
  const plain = createFixture()
  assert.equal(isTrustedSyntheticFixture(plain), true)
  assert.equal(plain.plugin, manifest.plugin.name)
  assert.equal(seen.length, 1, "calling with the default factory does not reach the recording factory")
  assert.equal(Object.hasOwn(seen[0] ?? {}, "access"), false)
})

test("fixture factory controls stay opt-in, reject authority fields and validate controlled status", () => {
  assert.equal(isTrustedSyntheticFixture(createFixture()), true)
  const plainSpec: SyntheticProviderFixtureSpec[] = []
  const fixture = createFixture((spec) => {
    plainSpec.push(spec)
    return syntheticProviderFixture(spec)
  })
  assert.equal(isTrustedSyntheticFixture(fixture), true)
  const baseline = plainSpec[0] as unknown as Record<string, unknown>
  assert.ok(baseline !== undefined)
  assert.equal(Object.hasOwn(baseline, "options"), false)
  assert.equal(Object.hasOwn(baseline, "mcpStatus"), false)
  for (const reserved of ["access", "accounts", "allowUntestedHost", "execution"]) {
    assert.throws(
      () => createFixture({ options: { [reserved]: "x" } }),
      /reserved/
    )
  }
  assert.throws(() => createFixture({ mcpStatus: { work: { status: "failed" } as never } }), /needs only status and a one-line error/)
  assert.throws(() => createFixture({ mcpStatus: { work: { status: "connected", error: "x" } as never } }), /only status/)
  assert.throws(() => createFixture({ mcpStatus: { work: { status: "unknown" as never } } }), /status is invalid/)
  const withStatus = createFixture(syntheticProviderFixture, { mcpStatus: { "wisprflow-work": { status: "connected" } } })
  assert.equal(isTrustedSyntheticFixture(withStatus), true)
})

test("createFixture rejects mismatched, zero-input, plain and uncertain factories over an immutable pre-factory expectation", async () => {
  const rejected: readonly [string, (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture, RegExp][] = [
    [
      "another plugin",
      () => syntheticProviderFixture({ plugin: "other" }),
      /plugin/
    ],
    [
      "zero inputs",
      (spec) => syntheticProviderFixture({ ...spec, inputs: {} }),
      /inputs/
    ],
    [
      "zero fields",
      () => syntheticProviderFixture({ plugin: manifest.plugin.name }),
      /accounts/
    ],
    [
      "changed state",
      (spec) => syntheticProviderFixture({ ...spec, state: {} }),
      /state/
    ],
    [
      "changed expected effects",
      (spec) => syntheticProviderFixture({ ...spec, expectedEffects: {} }),
      /expectedEffects/
    ],
    [
      "plain object",
      () => ({ ...wisprflowSyntheticFixture }) as SyntheticProviderFixture,
      /frozen/
    ],
    [
      "no value",
      () => undefined as unknown as SyntheticProviderFixture,
      /object fixture value/
    ],
    [
      "undeclared uncertain",
      (spec) => syntheticProviderFixture({ ...spec, uncertain: { method: "commit_notes_append" } }),
      /uncertain/
    ]
  ]
  for (const [label, factory, pattern] of rejected) {
    assert.throws(() => createFixture(factory), pattern, label)
  }
  const descriptorMutations: readonly [string, (value: SyntheticProviderFixture) => unknown][] = [
    ["null accounts", (value) => Object.freeze({ ...value, accounts: null })],
    [
      "hidden uncertain",
      (value) => {
        const copy = { ...value }
        Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "extra" }) })
        return Object.freeze(copy)
      }
    ],
    ["extra field", (value) => Object.freeze({ ...value, extra: null })],
    [
      "symbol field",
      (value) => {
        const copy = { ...value }
        Object.defineProperty(copy, Symbol("extra"), { value: true })
        return Object.freeze(copy)
      }
    ],
    ["extra undefined", (value) => Object.freeze({ ...value, uncertain: undefined })],
    ["mutable state", (value) => Object.freeze({ ...value, state: { ...value.state } })],
    ["nested undefined", (value) => Object.freeze({ ...value, inputs: Object.freeze({ ...value.inputs, extra: undefined }) })],
    [
      "accessor",
      (value) => {
        const copy = { ...value }
        Object.defineProperty(copy, "plugin", { get: () => manifest.plugin.name, enumerable: true })
        return Object.freeze(copy)
      }
    ],
    ["wrong kind", (value) => Object.freeze({ ...value, kind: "replacement" })],
    ["wrong options", (value) => Object.freeze({ ...value, options: Object.freeze({ unrelated: true }) })],
    ["wrong mcpStatus", (value) => Object.freeze({ ...value, mcpStatus: Object.freeze({ unrelated: true }) })]
  ]
  for (const [label, mutate] of descriptorMutations) {
    assert.throws(
      () =>
        createFixture((spec) => {
          const value = syntheticProviderFixture(spec)
          return mutate(value) as SyntheticProviderFixture
        }),
      /SYNTHETIC_FIXTURE_INVALID/,
      label
    )
  }
  for (const mutate of [
    (spec: SyntheticProviderFixtureSpec) => {
      ;(spec as unknown as Record<string, unknown>)["plugin"] = "other"
    },
    (spec: SyntheticProviderFixtureSpec) => {
      ;(spec as unknown as Record<string, unknown>)["answerAsk"] = () => "deny"
    },
    (spec: SyntheticProviderFixtureSpec) => {
      const mcp = (spec as unknown as Record<string, unknown>)["mcp"] as Record<string, unknown>
      mcp["call"] = async () => undefined
    }
  ]) {
    assert.throws(
      () =>
        createFixture((spec) => {
          mutate(spec)
          return syntheticProviderFixture(spec)
        }),
      Error,
      "a factory cannot mutate the frozen spec data or callbacks"
    )
  }

  const specs: SyntheticProviderFixtureSpec[] = []
  const fixtures = [0, 1].map(() =>
    createFixture((spec) => {
      specs.push(spec)
      return syntheticProviderFixture(spec)
    })
  )
  const firstSpec = specs[0] as unknown as Record<string, unknown>
  const secondSpec = specs[1] as unknown as Record<string, unknown>
  assert.ok(firstSpec !== undefined && secondSpec !== undefined)
  const firstFixture = fixtures[0]
  const secondFixture = fixtures[1]
  assert.ok(firstFixture !== undefined && secondFixture !== undefined)
  assert.notEqual(firstFixture, secondFixture, "independent factory calls return independent trusted fixtures")
  assert.notEqual(firstSpec, secondSpec, "each factory call receives its own captured spec")
  assert.notEqual(firstSpec["state"], secondSpec["state"], "each spec carries its own independent state")
  assert.equal(canonicalJson(firstFixture), canonicalJson(secondFixture), "both instances expose identical fixture data")
  assert.equal(canonicalJson(firstSpec), canonicalJson(secondSpec), "both specs carry identical full expectations")
  for (const spec of [firstSpec, secondSpec]) {
    assert.equal(Object.isFrozen(spec), true, "the spec is frozen before the factory runs")
    assert.equal(Object.isFrozen(spec["state"]), true, "the spec state is deep-frozen")
    assert.equal(Object.isFrozen(spec["inputs"]), true, "the spec inputs are deep-frozen")
    assert.equal(Object.isFrozen(spec["expectedEffects"]), true, "the spec expectedEffects are deep-frozen")
    assert.equal(Object.isFrozen(spec["mcp"]), true, "the spec mcp declaration is frozen")
    assert.equal((spec["mcp"] as Record<string, unknown>)["call"], callWisprFlowMcp)
    assert.equal(spec["answerAsk"], wisprflowAnswerAsk)
  }
  assert.equal(firstSpec["answerAsk"], secondSpec["answerAsk"], "instances share the same answerAsk callback identity")
  assert.equal(
    (firstSpec["mcp"] as Record<string, unknown>)["call"],
    (secondSpec["mcp"] as Record<string, unknown>)["call"],
    "instances share the same mcp.call callback identity"
  )
  assert.equal(
    canonicalJson((firstSpec["mcp"] as Record<string, unknown>)["tools"]),
    canonicalJson((secondSpec["mcp"] as Record<string, unknown>)["tools"]),
    "instances declare the same MCP tools"
  )
  assert.equal(firstFixture.plugin, manifest.plugin.name)
  assert.equal(isTrustedSyntheticFixture(firstFixture), true)
  assert.equal(isTrustedSyntheticFixture(secondFixture), true)

  const runCall = async (spec: Record<string, unknown>, text: string) => {
    const state = createFixtureState()
    const effects: SyntheticEffectInput[] = []
    const call = (spec["mcp"] as { readonly call: typeof callWisprFlowMcp }).call
    const result = await call(
      { server: "wisprflow-work", account: "work", tool: "add_to_meeting_notes", arguments: { meeting_id: "fixture-meeting-01", text } },
      {
        state: state as unknown as Record<string, unknown>,
        account: "work",
        credentials: { work: "synthetic-wisprflow-work", personal: "synthetic-wisprflow-personal" },
        recordEffect(effect) {
          effects.push(effect)
        }
      }
    )
    return { result, effects, note: state.accounts.work.notes["fixture-meeting-01"] }
  }
  const firstCall = await runCall(firstSpec, "## Captured callback instance one")
  const secondCall = await runCall(secondSpec, "## Captured callback instance one")
  assert.deepEqual(firstCall, secondCall, "the mcp.call callbacks behave identically across independent instances")
  assert.deepEqual(firstCall.effects, [
    { operation: "wisprflow.add_to_meeting_notes", account: "work", target: "fixture-meeting-01", detail: { tool: "add_to_meeting_notes" } }
  ])
  for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
    assert.equal(
      (firstSpec["answerAsk"] as typeof wisprflowAnswerAsk)({ action: "wisprflow.commit_notes_append", resources: ["*"], probe }),
      "approve"
    )
    assert.equal(
      (secondSpec["answerAsk"] as typeof wisprflowAnswerAsk)({ action: "wisprflow.commit_notes_append", resources: ["*"], probe }),
      "approve"
    )
  }
  assert.equal(
    (firstSpec["answerAsk"] as typeof wisprflowAnswerAsk)({ action: "wisprflow.commit_notes_append", resources: ["*"], probe: "refusal" }),
    "deny"
  )
})

test("the fixture lists all 26 vendor tools with the manifest's eight mutation classifications", () => {
  const declared = Object.keys(manifest.methods)
    .filter((method) => method.startsWith("mcp:"))
    .map((method) => method.slice("mcp:".length))
    .sort()
  assert.equal(declared.length, 26)
  assert.deepEqual(WISPRFLOW_MCP_TOOLS.map((tool) => tool.name).sort(), declared)
  assert.deepEqual(
    WISPRFLOW_MCP_TOOLS.filter((tool) => tool.mutating === true)
      .map((tool) => tool.name)
      .sort(),
    mutatingTools
  )
  for (const tool of WISPRFLOW_MCP_TOOLS) {
    const method = manifest.methods[`mcp:${tool.name}`]
    assert.ok(method !== undefined)
    assert.equal(tool.mutating, method.class !== "read", tool.name)
    if (tool.mutating === true) assert.ok(tool.arguments !== undefined, `${tool.name} has arguments`)
  }
})

test("the adapter applies every action commit and raw MCP mutation with independent result, effect and state checks", async () => {
  const initial = createFixtureState()
  for (const action of manifest.actions) {
    const input = wisprflowSyntheticFixture.inputs[action.preview]
    assert.ok(input !== undefined)
    const tool = toolForCommit(action.commit)
    const call = await callAdapter(tool, input)
    const expected = wisprflowSyntheticFixture.expectedEffects[action.commit]
    assert.deepEqual(effectProblems(call.effects, initial, call.state, expected), [], action.id)
    assert.deepEqual(resultProblems(tool, input, call.result, initial, call.state), [], action.id)
    assert.equal(canonicalJson(call.state.accounts.personal), canonicalJson(initial.accounts.personal), `${action.id} personal isolation`)
    assert.equal(canonicalJson(call.state.meetings), canonicalJson(initial.meetings), `${action.id} meetings untouched`)
    assert.equal(canonicalJson(call.state.upcoming), canonicalJson(initial.upcoming), `${action.id} upcoming untouched`)
    assert.equal(canonicalJson(call.state.scratchpad), canonicalJson(initial.scratchpad), `${action.id} scratchpad untouched`)
  }
  for (const tool of WISPRFLOW_RAW_MUTATION_TOOLS) {
    const input = WISPRFLOW_RAW_MUTATION_ARGUMENTS[tool]
    assert.ok(input !== undefined)
    const call = await callAdapter(tool, input)
    const expected = wisprflowSyntheticFixture.expectedEffects[`mcp:${tool}`]
    assert.deepEqual(effectProblems(call.effects, initial, call.state, expected), [], `mcp:${tool}`)
    assert.deepEqual(resultProblems(tool, input, call.result, initial, call.state), [], `mcp:${tool}`)
    assert.equal(canonicalJson(call.state.accounts.personal), canonicalJson(initial.accounts.personal), `mcp:${tool} personal isolation`)
    assert.equal(canonicalJson(call.state.meetings), canonicalJson(initial.meetings), `mcp:${tool} meetings untouched`)
  }
})

test("the adapter rejects wrong servers, aliases, tools, extra arguments and wrong payloads without effects or state changes", async () => {
  const base = createFixtureState()
  const attempts: readonly (readonly [string, Readonly<Record<string, unknown>>, Parameters<typeof callAdapter>[2]])[] = [
    ["add_to_meeting_notes", WISPRFLOW_RAW_MUTATION_ARGUMENTS["add_to_meeting_notes"] ?? {}, { server: "foreign-work" }],
    ["add_to_meeting_notes", WISPRFLOW_RAW_MUTATION_ARGUMENTS["add_to_meeting_notes"] ?? {}, { account: "personal", contextAccount: "work", server: "wisprflow-personal" }],
    ["create_folder", WISPRFLOW_RAW_MUTATION_ARGUMENTS["create_folder"] ?? {}, { account: "nobodyhere", server: "wisprflow-nobodyhere" }],
    ["unknown_tool", {}, {}],
    ["add_to_meeting_notes", { ...(WISPRFLOW_RAW_MUTATION_ARGUMENTS["add_to_meeting_notes"] ?? {}), rogue: "x" }, {}],
    ["add_to_meeting_notes", { meeting_id: "fixture-meeting-02" }, {}],
    ["add_to_meeting_notes", { meeting_id: "fixture-personal-01", text: "Wrong alias target" }, {}],
    ["add_to_meeting_notes", { meeting_id: "fixture-meeting-unknown", text: "Unknown meeting" }, {}],
    ["add_to_meeting_notes", { calendar_id: "fixture-calendar-unknown", text: "Unknown calendar" }, {}],
    ["edit_meeting_notes", { meeting_id: "fixture-personal-01", old_text: "Fixture", new_text: "Changed" }, {}],
    ["edit_meeting_notes", { meeting_id: "fixture-meeting-02", old_text: "fixture", new_text: 42 }, {}],
    ["add_meeting_to_folder", { meeting_id: "fixture-personal-01", folder_id: "fol-01" }, {}],
    ["remove_meeting_from_folder", { meeting_id: "fixture-meeting-unknown", folder_id: "fol-01" }, {}],
    ["add_series_to_folder", { folder_id: "fol-01", calendar_id: "fixture-calendar-unknown", scope: "all" }, {}],
    ["add_series_to_folder", { folder_id: "fol-01", meeting_id: "fixture-personal-01", scope: "all" }, {}],
    ["stop_adding_series_to_folder", { folder_id: "fol-01", meeting_id: "fixture-personal-01", past_meetings: "keep" }, {}],
    ["stop_adding_series_to_folder", { folder_id: "fol-01", calendar_id: "fixture-calendar-unknown", past_meetings: "keep" }, {}],
    ["create_folder", { folder_id: "fol-01", name: "wrong payload" }, {}],
    ["rename_folder", { folder_id: "fol-01" }, {}],
    ["stop_adding_series_to_folder", { rule_id: "rule-01", folder_id: "fol-01", past_meetings: "keep" }, {}],
    ["stop_adding_series_to_folder", { folder_id: "fol-01", meeting_id: "fixture-meeting-03", past_meetings: "remove_added" }, {}]
  ]
  for (const [tool, args, options] of attempts) {
    const state = structuredClone(base)
    const before = canonicalJson(state)
    let effects = 0
    const context: SyntheticProviderContext = {
      state: state as unknown as Record<string, unknown>,
      account: options?.contextAccount ?? options?.account ?? "work",
      credentials: { work: "synthetic-wisprflow-work", personal: "synthetic-wisprflow-personal" },
      recordEffect() {
        effects += 1
      }
    }
    await assert.rejects(
      () =>
        callWisprFlowMcp(
          {
            server: options?.server ?? "wisprflow-work",
            account: options?.account ?? "work",
            tool,
            arguments: structuredClone(args)
          },
          context
        ),
      /UNAVAILABLE:/,
      `${tool} ${JSON.stringify(args).slice(0, 100)}`
    )
    assert.equal(effects, 0, `${tool} recorded an effect on a refused call`)
    assert.equal(canonicalJson(state), before, `${tool} changed state on a refused call`)
  }
})

test("the adapter preserves caller values, isolates personal routing and separates attempts from effects for no-ops", async () => {
  const exactText = "  Exact caller text\nwith spacing  "
  const preserved = await callAdapter("add_to_meeting_notes", { meeting_id: "fixture-meeting-02", text: exactText })
  assert.equal(preserved.state.accounts.work.notes["fixture-meeting-02"], `Fixture meeting two notes.\n${exactText}`)
  assert.equal(preserved.effects.length, 1)
  const exactName = "  Exact folder name  "
  const renamed = await callAdapter("rename_folder", { folder_id: "fol-01", name: exactName })
  assert.equal(renamed.state.accounts.work.folders[0]?.name, exactName)
  assert.equal(renamed.state.accounts.personal.folders[0]?.name, "Fixture Personal")

  const initial = createFixtureState()
  const personal = await callAdapter(
    "add_to_meeting_notes",
    { meeting_id: "fixture-personal-01", text: "Fixture personal appended." },
    { account: "personal", server: "wisprflow-personal" }
  )
  assert.deepEqual(personal.effects, [
    {
      operation: "wisprflow.add_to_meeting_notes",
      account: "personal",
      target: "fixture-personal-01",
      detail: { tool: "add_to_meeting_notes" }
    }
  ])
  assert.equal(canonicalJson(personal.state.accounts.work), canonicalJson(initial.accounts.work))
  assert.match(personal.state.accounts.personal.notes["fixture-personal-01"] ?? "", /Fixture personal appended\.$/)

  const calendarNote = await callAdapter("add_to_meeting_notes", { calendar_id: "fixture-calendar-01", text: "Fixture calendar note." })
  assert.equal(calendarNote.state.accounts.work.notes["fixture-calendar-01"], "Fixture calendar note.")
  assert.deepEqual(calendarNote.effects, [
    {
      operation: "wisprflow.add_to_meeting_notes",
      account: "work",
      target: "fixture-calendar-01",
      detail: { tool: "add_to_meeting_notes" }
    }
  ])

  const repeated = await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-03", folder_id: "fol-01" })
  assert.deepEqual(repeated.effects, [], "an already-present membership is a no-op with no effect")
  assert.equal((repeated.result as Record<string, unknown>)["already_in_folder"], true)
  assert.equal(canonicalJson(repeated.state), canonicalJson(createFixtureState()), "the no-op left state unchanged")
})

test("notes edits preserve literal Markdown replacement metacharacters", async () => {
  const initial = createFixtureState()
  const before = initial.accounts.work.notes["fixture-meeting-01"] ?? ""
  const newText = "Literal $& and $$ and $1 and $` and $' end"
  const call = await callAdapter("edit_meeting_notes", {
    meeting_id: "fixture-meeting-01",
    old_text: "Fixture meeting one",
    new_text: newText
  })
  const expected = before.replace("Fixture meeting one", () => newText)
  assert.equal(call.state.accounts.work.notes["fixture-meeting-01"], expected)
  assert.match(expected, /Literal \$& and \$\$ and \$1 and \$` and \$' end/)
  assert.deepEqual(call.result, { outcome: "ok", meeting_id: "fixture-meeting-01", replaced: 19, written: newText.length })
  assert.deepEqual(call.effects, [
    {
      operation: "wisprflow.edit_meeting_notes",
      account: "work",
      target: "fixture-meeting-01",
      detail: { tool: "edit_meeting_notes" }
    }
  ])
  assert.deepEqual(call.state.accounts.personal, initial.accounts.personal)
})

test("series remove_all removes only the selected series and keeps unrelated folder meetings", async () => {
  const added = await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-01", folder_id: "fol-01" })
  assert.deepEqual(added.state.accounts.work.folder_members["fol-01"], ["fixture-meeting-01", "fixture-meeting-03", "fixture-meeting-04"])
  const before = structuredClone(added.state)
  const removedAll = await callAdapter("stop_adding_series_to_folder", { rule_id: "rule-01", past_meetings: "remove_all" }, { state: added.state })
  assert.deepEqual(removedAll.result, {
    stopped: true,
    rule_id: "rule-01",
    folder_id: "fol-01",
    scope: "from_this",
    starts_from: "2026-01-01T00:00:00Z",
    removed_count: 2,
    unchecked_count: 0
  })
  const expectedWork = structuredClone(before.accounts.work)
  expectedWork.rules = []
  expectedWork.folder_members["fol-01"] = ["fixture-meeting-01"]
  assert.deepEqual(removedAll.state.accounts.work, expectedWork, "remove_all changed only the selected series membership and rule")
  assert.deepEqual(removedAll.state.accounts.personal, before.accounts.personal)
  assert.deepEqual(removedAll.state.meetings, before.meetings)
  assert.deepEqual(removedAll.state.upcoming, before.upcoming)
  assert.deepEqual(removedAll.state.scratchpad, before.scratchpad)
  assert.deepEqual(removedAll.effects, [
    {
      operation: "wisprflow.stop_adding_series_to_folder",
      account: "work",
      target: "rule-01",
      detail: { tool: "stop_adding_series_to_folder" }
    }
  ])

  const removedAdded = await callAdapter("stop_adding_series_to_folder", { rule_id: "rule-01", past_meetings: "remove_added" })
  assert.equal((removedAdded.result as Record<string, unknown>)["removed_count"], 1)
  assert.deepEqual(removedAdded.state.accounts.work.folder_members["fol-01"], ["fixture-meeting-04"], "remove_added removes only meetings the rule added")
})

test("shared series filing covers every series meeting and remove_all works without a rule", async () => {
  const state = createFixtureState()
  const created = await callAdapter("create_folder", { name: "Fixture Shared Series" }, { state })
  const folderId = (created.result as Record<string, unknown>)["folder_id"]
  assert.equal(folderId, "fol-02")
  const added = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", scope: "all" }, { state })
  assert.deepEqual(added.result, {
    outcome: "added",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "all",
    added_count: 2,
    starts_from: "2026-01-01T00:00:00Z"
  })
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-03", "fixture-meeting-04"])
  const sharedRule = state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")
  assert.deepEqual(sharedRule, {
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "all",
    starts_from: "2026-01-01T00:00:00Z",
    meeting_id: "fixture-meeting-03",
    added: ["fixture-meeting-03", "fixture-meeting-04"]
  })

  const beforeExisting = structuredClone(state)
  const existing = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-04", scope: "all" }, { state })
  assert.deepEqual(existing.result, {
    outcome: "ok",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "all",
    added_count: 0,
    already_on: true,
    starts_from: "2026-01-01T00:00:00Z"
  })
  assert.deepEqual(existing.effects, [], "finding the shared rule recorded no second effect")
  assert.deepEqual(state, beforeExisting, "finding the shared rule left the complete state unchanged")

  await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-01", folder_id: "fol-02" }, { state })
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-01", "fixture-meeting-03", "fixture-meeting-04"])
  const stopped = await callAdapter("stop_adding_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-04", past_meetings: "keep" }, { state })
  assert.equal((stopped.result as Record<string, unknown>)["rule_id"], "rule-02")
  assert.equal((stopped.result as Record<string, unknown>)["stopped"], true)
  assert.deepEqual(state.accounts.work.rules.map((rule) => rule.rule_id), ["rule-01"])
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-01", "fixture-meeting-03", "fixture-meeting-04"])

  const beforeNoRule = structuredClone(state)
  const removed = await callAdapter("stop_adding_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", past_meetings: "remove_all" }, { state })
  assert.deepEqual(removed.result, { stopped: false, removed_count: 2, unchecked_count: 0 })
  const expectedWork = structuredClone(beforeNoRule.accounts.work)
  expectedWork.folder_members["fol-02"] = ["fixture-meeting-01"]
  assert.deepEqual(state.accounts.work, expectedWork, "no-rule remove_all changed only the selected series memberships in that folder")
  assert.deepEqual(state.accounts.personal, beforeNoRule.accounts.personal)
  assert.deepEqual(state.meetings, beforeNoRule.meetings)
  assert.deepEqual(state.upcoming, beforeNoRule.upcoming)
  assert.deepEqual(state.scratchpad, beforeNoRule.scratchpad)
  assert.deepEqual(removed.effects, [
    {
      operation: "wisprflow.stop_adding_series_to_folder",
      account: "work",
      target: "fol-02",
      detail: { tool: "stop_adding_series_to_folder" }
    }
  ])
})

test("series rules record only newly filed meetings and preserve manual memberships on remove_added", async () => {
  const state = createFixtureState()
  const created = await callAdapter("create_folder", { name: "Fixture Manual Series" }, { state })
  assert.equal((created.result as Record<string, unknown>)["folder_id"], "fol-02")
  await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-04", folder_id: "fol-02" }, { state })
  const added = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", scope: "all" }, { state })
  assert.deepEqual(added.result, {
    outcome: "added",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "all",
    added_count: 1,
    starts_from: "2026-01-01T00:00:00Z"
  })
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-03", "fixture-meeting-04"])
  assert.deepEqual(state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.added, ["fixture-meeting-03"])
  const removed = await callAdapter("stop_adding_series_to_folder", { rule_id: "rule-02", past_meetings: "remove_added" }, { state })
  assert.equal((removed.result as Record<string, unknown>)["removed_count"], 1)
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-04"], "remove_added preserved the manually filed meeting")

  const fresh = createFixtureState()
  const second = await callAdapter("create_folder", { name: "Fixture From This" }, { state: fresh })
  assert.equal((second.result as Record<string, unknown>)["folder_id"], "fol-02")
  const fromThis = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-04", scope: "from_this" }, { state: fresh })
  assert.deepEqual(fromThis.result, {
    outcome: "added",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "from_this",
    added_count: 1,
    starts_from: "2026-11-23T10:00:00.000Z"
  })
  assert.deepEqual(fresh.accounts.work.folder_members["fol-02"], ["fixture-meeting-04"])
  assert.deepEqual(fresh.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.added, ["fixture-meeting-04"])
})

test("series rule identity is folder plus series regardless of scope", async () => {
  const state = createFixtureState()
  await callAdapter("create_folder", { name: "Fixture Shared Identity" }, { state })
  const first = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", scope: "from_this" }, { state })
  assert.deepEqual(first.result, {
    outcome: "added",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "from_this",
    added_count: 2,
    starts_from: "2026-11-22T10:00:00.000Z"
  })
  const before = structuredClone(state)
  const wider = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", scope: "all" }, { state })
  assert.deepEqual(wider.result, {
    outcome: "ok",
    rule_id: "rule-02",
    folder_id: "fol-02",
    scope: "all",
    added_count: 0,
    already_on: true,
    starts_from: "2026-11-22T10:00:00.000Z"
  })
  assert.equal(state.accounts.work.rules.filter((rule) => rule.folder_id === "fol-02").length, 1, "the same folder and series remains one rule")
  assert.equal(state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.scope, "all")
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], before.accounts.work.folder_members["fol-02"])
})

test("provider reads reflect folder memberships and actual series recurrence", async () => {
  const state = createFixtureState()
  const initial = structuredClone(state)
  const searched = await callAdapter("search_meetings", { since: "2026-11-01T00:00:00.000Z", until: "2026-12-01T00:00:00.000Z", limit: 50 }, { state })
  const searchResult = searched.result as { readonly meetings: readonly { readonly id: string; readonly folders: unknown }[] }
  assert.deepEqual(
    searchResult.meetings.find((meeting) => meeting.id === "fixture-meeting-03")?.folders,
    [{ id: "fol-01", name: "Fixture Pilot" }],
    "search_meetings reports the folders a meeting belongs to"
  )
  assert.equal(searchResult.meetings.find((meeting) => meeting.id === "fixture-meeting-02")?.folders, null)

  for (const [meetingId, expectedIds] of [
    ["fixture-meeting-01", ["fixture-meeting-01"]],
    ["fixture-meeting-02", ["fixture-meeting-02"]],
    ["fixture-meeting-03", ["fixture-meeting-04", "fixture-meeting-03"]],
    ["fixture-meeting-04", ["fixture-meeting-04", "fixture-meeting-03"]]
  ] as const) {
    const series = await callAdapter("list_meeting_series", { meeting_id: meetingId }, { state })
    const result = series.result as {
      readonly recurring: boolean
      readonly meetings: readonly { readonly id: string; readonly folders: unknown }[]
      readonly has_more: boolean
    }
    assert.equal(result.recurring, true, `${meetingId} is part of a recurring series`)
    assert.equal(result.has_more, false)
    assert.deepEqual(result.meetings.map((meeting) => meeting.id), expectedIds, `${meetingId} occurrences are newest first and include the selected meeting`)
    for (const meeting of result.meetings) {
      assert.deepEqual(
        meeting.folders,
        meeting.id === "fixture-meeting-03" || meeting.id === "fixture-meeting-04" ? [{ id: "fol-01", name: "Fixture Pilot" }] : null,
        `${meeting.id} occurrence folders`
      )
    }
  }
  const personalSeries = await callAdapter(
    "list_meeting_series",
    { meeting_id: "fixture-personal-01" },
    { account: "personal", server: "wisprflow-personal" }
  )
  assert.deepEqual(personalSeries.result, { recurring: false, reason: "no_calendar_event", meetings: [], has_more: false })
  await assert.rejects(() => callAdapter("list_meeting_series", { meeting_id: "fixture-meeting-unknown" }, { state }), /UNAVAILABLE:/)
  assert.deepEqual(state, initial, "provider reads changed no complete fixture state")

  await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-01", folder_id: "fol-01" }, { state })
  const getMeeting = await callAdapter("get_meeting", { meeting_id: "fixture-meeting-01" }, { state })
  assert.deepEqual((getMeeting.result as { readonly folders: unknown }).folders, [{ id: "fol-01", name: "Fixture Pilot" }])
  const sharedLink = await callAdapter("resolve_share_link", { url: "https://notes.wisprflow.ai/shared/fixture-meeting-01" }, { state })
  assert.deepEqual((sharedLink.result as { readonly folders: unknown }).folders, [{ id: "fol-01", name: "Fixture Pilot" }])
  const seriesAfterAdd = await callAdapter("list_meeting_series", { meeting_id: "fixture-meeting-01" }, { state })
  assert.deepEqual((seriesAfterAdd.result as { readonly meetings: readonly { readonly folders: unknown }[] }).meetings[0]?.folders, [{ id: "fol-01", name: "Fixture Pilot" }])
  const folderMeetings = await callAdapter("list_folder_meetings", { folder_id: "fol-01", limit: 2 }, { state })
  const firstFolderPage = folderMeetings.result as {
    readonly meetings: readonly { readonly id: string; readonly folders: unknown }[]
    readonly has_more: boolean
    readonly next_cursor?: string
  }
  assert.deepEqual(firstFolderPage.meetings.map((meeting) => meeting.id), ["fixture-meeting-04", "fixture-meeting-03"], "folder meetings are newest first and paginated")
  assert.equal(firstFolderPage.has_more, true)
  const nextFolderPage = await callAdapter("list_folder_meetings", { folder_id: "fol-01", limit: 2, cursor: firstFolderPage.next_cursor }, { state })
  assert.deepEqual((nextFolderPage.result as { readonly meetings: readonly { readonly id: string }[] }).meetings.map((meeting) => meeting.id), ["fixture-meeting-01"])
})

test("removing a rule-filed meeting clears rule ownership so a manual readd survives remove_added", async () => {
  const state = createFixtureState()
  await callAdapter("remove_meeting_from_folder", { meeting_id: "fixture-meeting-04", folder_id: "fol-01" }, { state })
  await callAdapter("create_folder", { name: "Fixture Ownership" }, { state })
  const added = await callAdapter("add_series_to_folder", { folder_id: "fol-02", meeting_id: "fixture-meeting-03", scope: "from_this" }, { state })
  assert.equal((added.result as Record<string, unknown>)["rule_id"], "rule-02")
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-03", "fixture-meeting-04"])
  assert.deepEqual(state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.added, ["fixture-meeting-03", "fixture-meeting-04"])
  const listedRules = await callAdapter("list_series_rules", { folder_id: "fol-02" }, { state })
  assert.deepEqual((listedRules.result as { readonly rules: readonly Record<string, unknown>[] }).rules, [
    {
      rule_id: "rule-02",
      folder_id: "fol-02",
      folder_name: "Fixture Ownership",
      scope: "from_this",
      starts_from: "2026-11-22T10:00:00.000Z",
      meeting_id: "fixture-meeting-03"
    }
  ])

  await callAdapter("remove_meeting_from_folder", { meeting_id: "fixture-meeting-04", folder_id: "fol-02" }, { state })
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-03"])
  assert.deepEqual(state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.added, ["fixture-meeting-03"], "removal cleared rule ownership of the removed meeting")
  const removedMeeting = await callAdapter("get_meeting", { meeting_id: "fixture-meeting-04" }, { state })
  assert.equal((removedMeeting.result as { readonly folders: unknown }).folders, null)
  const removedSeries = await callAdapter("list_meeting_series", { meeting_id: "fixture-meeting-04" }, { state })
  assert.equal((removedSeries.result as { readonly meetings: readonly { readonly folders: unknown }[] }).meetings[0]?.folders, null)

  await callAdapter("add_meeting_to_folder", { meeting_id: "fixture-meeting-04", folder_id: "fol-02" }, { state })
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-03", "fixture-meeting-04"])
  assert.deepEqual(state.accounts.work.rules.find((rule) => rule.rule_id === "rule-02")?.added, ["fixture-meeting-03"], "manual readd did not claim rule ownership")
  const folderAfterReadd = await callAdapter("list_folder_meetings", { folder_id: "fol-02" }, { state })
  assert.deepEqual((folderAfterReadd.result as { readonly meetings: readonly { readonly id: string }[] }).meetings.map((meeting) => meeting.id), ["fixture-meeting-04", "fixture-meeting-03"])
  const searchAfterReadd = await callAdapter("search_meetings", { since: "2026-11-01T00:00:00.000Z", until: "2026-12-01T00:00:00.000Z", limit: 50 }, { state })
  const searchAfterReaddResult = searchAfterReadd.result as { readonly meetings: readonly { readonly id: string; readonly folders: unknown }[] }
  assert.deepEqual(searchAfterReaddResult.meetings.find((meeting) => meeting.id === "fixture-meeting-04")?.folders, [{ id: "fol-02", name: "Fixture Ownership" }])

  const removed = await callAdapter("stop_adding_series_to_folder", { rule_id: "rule-02", past_meetings: "remove_added" }, { state })
  assert.equal((removed.result as Record<string, unknown>)["removed_count"], 1)
  assert.deepEqual(state.accounts.work.folder_members["fol-02"], ["fixture-meeting-04"], "remove_added deleted only the rule-filed meeting and kept the manual readd")
  assert.deepEqual(state.accounts.work.rules.map((rule) => rule.rule_id), ["rule-01"])
  const folderAfterRemove = await callAdapter("list_folder_meetings", { folder_id: "fol-02" }, { state })
  assert.deepEqual((folderAfterRemove.result as { readonly meetings: readonly { readonly id: string }[] }).meetings.map((meeting) => meeting.id), ["fixture-meeting-04"])
  const rulesAfterRemove = await callAdapter("list_series_rules", { folder_id: "fol-02" }, { state })
  assert.deepEqual((rulesAfterRemove.result as { readonly rules: readonly unknown[] }).rules, [])
  const getAfterRemove = await callAdapter("get_meeting", { meeting_id: "fixture-meeting-04" }, { state })
  assert.deepEqual((getAfterRemove.result as { readonly folders: unknown }).folders, [{ id: "fol-02", name: "Fixture Ownership" }])
})

test("the effect and state-check helpers catch missing, double, wrong and stale claims", async () => {
  const initial = createFixtureState()
  const call = await callAdapter("rename_folder", WISPRFLOW_RAW_MUTATION_ARGUMENTS["rename_folder"] ?? {})
  const expected = wisprflowSyntheticFixture.expectedEffects["mcp:rename_folder"]
  assert.deepEqual(effectProblems(call.effects, initial, call.state, expected), [])
  const effect = call.effects[0]
  assert.ok(effect !== undefined)
  assert.match(effectProblems([], initial, call.state, expected).join(" "), /not exactly one/)
  assert.match(effectProblems([effect, effect], initial, call.state, expected).join(" "), /not exactly one/)
  assert.match(effectProblems([{ ...effect, operation: "wisprflow.wrong" }], initial, call.state, expected).join(" "), /operation/)
  assert.match(effectProblems([{ ...effect, account: "personal" }], initial, call.state, expected).join(" "), /account/)
  assert.match(effectProblems([{ ...effect, target: "another-folder" }], initial, call.state, expected).join(" "), /target/)
  assert.match(effectProblems(call.effects, initial, initial, expected).join(" "), /unchanged/)
  const tampered = structuredClone(call.state)
  const tamperedFolder = tampered.accounts.work.folders[0]
  if (tamperedFolder === undefined) throw new Error("the fixture folder is missing")
  tamperedFolder.name = "Tampered"
  assert.match(effectProblems(call.effects, initial, tampered, expected).join(" "), /after entity differs/)
  const extra = structuredClone(call.state)
  extra.accounts.work.notes["fixture-meeting-01"] = "Changed outside the path"
  assert.match(effectProblems(call.effects, initial, extra, expected).join(" "), /outside/)
  assert.match(stateProblems(initial, initial, expected).join(" "), /unchanged/)
  assert.match(stateProblems(initial, call.state, undefined).join(" "), /no expected effect/)
  assert.deepEqual(stateProblems(initial, call.state, expected), [])
})

test("the fixture answerAsk approves ordinary, approval, repeat and uncertain probes and denies refusal", () => {
  assert.equal(wisprflowAnswerAsk({ action: "wisprflow.commit_notes_append", resources: ["*"], probe: "refusal" }), "deny")
  for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
    assert.equal(wisprflowAnswerAsk({ action: "wisprflow.commit_notes_append", resources: ["*"], probe }), "approve")
  }
})


test("the fixture host records every ordered attempt, refused calls before and after a write, and explicit null input", async () => {
  const fixture = createFixtureHost()
  const tools = await fixture.host.tools()
  const tool = (id: string) => {
    const found = tools.find((entry) => entry.id === id)
    if (found === undefined) throw new Error(`the fixture host has no tool ${id}`)
    return found
  }
  const call = (id: string, input: unknown) => tool(id).execute(input, {})
  const initialState = structuredClone(fixture.state)

  await call("wisprflow-work_search_meetings", {})
  assert.deepEqual(fixture.state, initialState)
  await assert.rejects(() => call("wisprflow-work_add_to_meeting_notes", { meeting_id: "fixture-personal-01", text: "Foreign meeting" }), /UNAVAILABLE:/)
  assert.deepEqual(fixture.state, initialState, "the foreign-meeting refusal left the complete state unchanged")
  assert.deepEqual(fixture.effects, [])
  await assert.rejects(
    () => call("wisprflow-personal_add_to_meeting_notes", { meeting_id: "fixture-meeting-01", text: "Foreign meeting" }),
    /UNAVAILABLE:/
  )
  assert.deepEqual(fixture.state, initialState, "the wrong-alias refusal left the complete state unchanged")
  assert.deepEqual(fixture.effects, [])
  await assert.rejects(() => call("wisprflow-work_search_meetings", null), /UNAVAILABLE:/)
  assert.deepEqual(fixture.state, initialState, "the null-input refusal left the complete state unchanged")
  assert.deepEqual(fixture.effects, [])
  await assert.rejects(() => call("wisprflow-work_rename_folder", { folder_id: "missing-folder", name: "Wrong target" }), /UNAVAILABLE:/)
  assert.deepEqual(fixture.state, initialState, "the missing-folder refusal left the complete state unchanged")
  assert.deepEqual(fixture.effects, [])

  await call("wisprflow-work_rename_folder", { folder_id: "fol-01", name: "Fixture Pilot Renamed Trace" })
  const afterWriteState = structuredClone(fixture.state)
  const expectedWriteState = structuredClone(initialState)
  const writtenFolder = expectedWriteState.accounts.work.folders[0]
  if (writtenFolder === undefined) throw new Error("the fixture folder is missing")
  writtenFolder.name = "Fixture Pilot Renamed Trace"
  assert.deepEqual(afterWriteState, expectedWriteState, "the write changed exactly the target folder and no other state")
  assert.deepEqual(fixture.effects, [
    {
      alias: "work",
      tool: "rename_folder",
      input: { folder_id: "fol-01", name: "Fixture Pilot Renamed Trace" },
      effect: {
        operation: "wisprflow.rename_folder",
        account: "work",
        target: "fol-01",
        detail: { tool: "rename_folder" }
      }
    }
  ])

  await assert.rejects(
    () => call("wisprflow-work_add_to_meeting_notes", { meeting_id: "fixture-meeting-unknown", text: "Refused after write" }),
    /UNAVAILABLE:/
  )
  assert.deepEqual(fixture.state, afterWriteState, "the refusal after the write left the complete state unchanged")
  assert.equal(fixture.effects.length, 1, "the refusal after the write recorded no effect")

  assert.deepEqual(
    fixture.calls,
    [
      { alias: "work", server: "wisprflow-work", tool: "search_meetings", input: {}, ok: true },
      {
        alias: "work",
        server: "wisprflow-work",
        tool: "add_to_meeting_notes",
        input: { meeting_id: "fixture-personal-01", text: "Foreign meeting" },
        ok: false,
        error: "UNAVAILABLE: fixture work has no meeting fixture-personal-01"
      },
      {
        alias: "personal",
        server: "wisprflow-personal",
        tool: "add_to_meeting_notes",
        input: { meeting_id: "fixture-meeting-01", text: "Foreign meeting" },
        ok: false,
        error: "UNAVAILABLE: fixture personal has no meeting fixture-meeting-01"
      },
      {
        alias: "work",
        server: "wisprflow-work",
        tool: "search_meetings",
        input: null,
        ok: false,
        error: "UNAVAILABLE: the fixture call arguments must be an object"
      },
      {
        alias: "work",
        server: "wisprflow-work",
        tool: "rename_folder",
        input: { folder_id: "missing-folder", name: "Wrong target" },
        ok: false,
        error: "UNAVAILABLE: the fixture has no folder missing-folder"
      },
      {
        alias: "work",
        server: "wisprflow-work",
        tool: "rename_folder",
        input: { folder_id: "fol-01", name: "Fixture Pilot Renamed Trace" },
        ok: true
      },
      {
        alias: "work",
        server: "wisprflow-work",
        tool: "add_to_meeting_notes",
        input: { meeting_id: "fixture-meeting-unknown", text: "Refused after write" },
        ok: false,
        error: "UNAVAILABLE: fixture work has no meeting fixture-meeting-unknown"
      }
    ],
    "the host traces every ordered attempt with refusals before and after the write and explicit null preserved"
  )
  assert.equal(fixture.calls[3]?.input, null, "an explicit null input is not rewritten as an empty object")
  assert.deepEqual(
    fixture.searches.map((entry) => entry.input),
    [{}, null],
    "search attempts keep the same ordered inputs including null"
  )
  assert.equal(fixture.effects.length, 1, "only the one successful change recorded an effect")
  assert.equal(fixture.state.accounts.work.folders[0]?.name, "Fixture Pilot Renamed Trace")
  assert.equal(fixture.state.accounts.personal.folders[0]?.name, "Fixture Personal")
})

interface ObservedSerialized {
  readonly plugin: string
  readonly accounts: readonly unknown[]
  readonly state: Readonly<Record<string, unknown>>
  readonly inputs: Readonly<Record<string, unknown>>
  readonly expectedEffects: Readonly<Record<string, unknown>>
  readonly mcpTools: readonly unknown[]
  readonly hasFetch: boolean
  readonly hasAnswerAsk: boolean
  readonly hasMcp: boolean
  readonly hasMcpCall: boolean
}

interface ObservedFixture {
  readonly serialized: ObservedSerialized
  readonly adapters: Readonly<Record<string, unknown>>
}

function fixtureReference(spec: SyntheticProviderFixtureSpec): { readonly serialized: ObservedSerialized; readonly adapters: Readonly<Record<string, unknown>> } {
  return {
    serialized: {
      plugin: spec.plugin,
      accounts: structuredClone(spec.accounts ?? []),
      state: structuredClone(spec.state ?? {}),
      inputs: structuredClone(spec.inputs ?? {}),
      expectedEffects: structuredClone(spec.expectedEffects ?? {}),
      mcpTools: structuredClone(spec.mcp?.tools ?? []),
      hasFetch: spec.fetch !== undefined,
      hasAnswerAsk: spec.answerAsk !== undefined,
      hasMcp: spec.mcp !== undefined,
      hasMcpCall: spec.mcp?.call !== undefined
    },
    adapters: {
      ...(spec.fetch === undefined ? {} : { fetch: spec.fetch }),
      ...(spec.answerAsk === undefined ? {} : { answerAsk: spec.answerAsk }),
      ...(spec.mcp?.call === undefined ? {} : { mcpCall: spec.mcp.call })
    }
  }
}

test("separately loaded public factories prove real adapters, tools and substitution boundaries", async () => {
  const require = createRequire(import.meta.url)
  const contractDist = dirname(require.resolve("@we-the-rebel-alliance/plugin-contract/conformance"))
  const scratchDirectories: string[] = []
  const loadKit = async (label: string, instrument: boolean) => {
    const scratch = mkdtempSync(join(tmpdir(), `wisprflow-contract-${label}-`))
    scratchDirectories.push(scratch)
    const copy = join(scratch, "dist")
    cpSync(contractDist, copy, { recursive: true })
    const chunks = join(copy, "chunks")
    const files = readdirSync(chunks).filter((name) => name.endsWith(".js")).map((name) => join(chunks, name))
    const entries = files.filter((file) => readFileSync(file, "utf8").includes("function serializeSyntheticFixture("))
    assert.equal(entries.length, 1)
    if (instrument) appendFileSync(entries[0] as string, "\nexport { serializeSyntheticFixture as observeRealFixture }\n")
    const mod = (await import(pathToFileURL(join(copy, "conformance.js")).href)) as {
      readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
      readonly isTrustedSyntheticFixture: (value: unknown) => boolean
    }
    const observe: ((fixture: unknown) => ObservedFixture) | undefined = instrument
      ? ((await import(pathToFileURL(entries[0] as string).href)) as {
          readonly observeRealFixture: (fixture: unknown) => ObservedFixture
        }).observeRealFixture
      : undefined
    return { mod, observe }
  }
  const clean = await loadKit("clean", false)
  const probe = await loadKit("probe", true)
  try {
    assert.notEqual(clean.mod.syntheticProviderFixture, syntheticProviderFixture)
    assert.notEqual(probe.mod.syntheticProviderFixture, syntheticProviderFixture)
    assert.ok(probe.observe !== undefined)

    interface Invocation {
      readonly calls: number[]
      readonly spec: SyntheticProviderFixtureSpec
      readonly answerAsk: SyntheticProviderFixtureSpec["answerAsk"]
      readonly mcpCall: NonNullable<NonNullable<SyntheticProviderFixtureSpec["mcp"]>["call"]> | undefined
      readonly tools: readonly unknown[]
    }
    const build = (
      produce: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
    ): { readonly fixture: SyntheticProviderFixture; readonly invocation: Invocation } => {
      let invocation: Invocation | undefined
      const calls: number[] = []
      const fixture = createFixture(function (spec: SyntheticProviderFixtureSpec) {
        calls.push(arguments.length)
        invocation = {
          calls,
          spec,
          answerAsk: spec.answerAsk,
          mcpCall: spec.mcp?.call,
          tools: structuredClone(spec.mcp?.tools ?? [])
        }
        return produce(spec)
      })
      if (invocation === undefined) throw new Error("the factory was not called")
      return { fixture, invocation }
    }

    const cleanBuilt = build((spec) => clean.mod.syntheticProviderFixture(spec))
    assert.deepEqual(cleanBuilt.invocation.calls, [1], "the supplied factory is called once with one argument")
    assert.equal(clean.mod.isTrustedSyntheticFixture(cleanBuilt.fixture), true)
    assert.equal(isTrustedSyntheticFixture(cleanBuilt.fixture), false, "the matching module owns trust for a separate graph")
    assert.equal(canonicalJson(cleanBuilt.fixture), canonicalJson(wisprflowSyntheticFixture))
    assert.equal(cleanBuilt.invocation.answerAsk, wisprflowAnswerAsk)
    assert.equal(cleanBuilt.invocation.mcpCall, callWisprFlowMcp)
    assert.deepEqual(cleanBuilt.invocation.tools, WISPRFLOW_MCP_TOOLS)
    assert.equal(Object.isFrozen(cleanBuilt.invocation.spec), true)
    assert.throws(() => probe.observe?.(cleanBuilt.fixture), /SYNTHETIC_FIXTURE_UNTRUSTED/)

    let probeReference: ReturnType<typeof fixtureReference> | undefined
    const probeBuilt = build((spec) => {
      probeReference = fixtureReference(spec)
      return probe.mod.syntheticProviderFixture(spec)
    })
    assert.deepEqual(probeBuilt.invocation.calls, [1])
    assert.equal(probe.mod.isTrustedSyntheticFixture(probeBuilt.fixture), true)
    assert.equal(isTrustedSyntheticFixture(probeBuilt.fixture), false)
    if (probeReference === undefined) throw new Error("the probe factory captured no reference")
    const reference: ReturnType<typeof fixtureReference> = probeReference
    const observeProbe: (fixture: unknown) => ObservedFixture = probe.observe
    const observed: ObservedFixture = observeProbe(probeBuilt.fixture)
    assert.deepEqual(observed.serialized, reference.serialized, "the real retained serialized data equals the pre-factory reference")
    assert.equal(observed.adapters["answerAsk"], probeBuilt.invocation.answerAsk, "the real retained answerAsk is the original reference")
    assert.equal(observed.adapters["mcpCall"], probeBuilt.invocation.mcpCall, "the real retained mcp.call is the original reference")
    assert.deepEqual(Object.keys(observed.adapters).sort(), ["answerAsk", "mcpCall"])
    assert.equal(observed.adapters["answerAsk"], wisprflowAnswerAsk)
    assert.equal(observed.adapters["mcpCall"], callWisprFlowMcp)

    const answerAsk = observed.adapters["answerAsk"] as typeof wisprflowAnswerAsk
    assert.equal(await answerAsk({ action: `${manifest.plugin.name}.unknown_probe`, resources: ["unknown:*"], probe: "refusal" }), "deny")
    assert.equal(await answerAsk({ action: `${manifest.plugin.name}.unknown_probe`, resources: ["unknown:*"], probe: "normal" }), "approve")
    const mcpCall = observed.adapters["mcpCall"] as typeof callWisprFlowMcp
    const contextFor = (state: FixtureState, effects: SyntheticEffectInput[]): SyntheticProviderContext => ({
      state: state as unknown as Record<string, unknown>,
      account: "work",
      credentials: { work: "synthetic-wisprflow-work", personal: "synthetic-wisprflow-personal" },
      recordEffect(effect) {
        effects.push(effect)
      }
    })
    const readState = createFixtureState()
    const readEffects: SyntheticEffectInput[] = []
    const readResult = await mcpCall(
      { server: "wisprflow-work", account: "work", tool: "search_meetings", arguments: {} },
      contextFor(readState, readEffects)
    )
    assert.ok(typeof readResult === "object" && readResult !== null)
    assert.deepEqual(readState, createFixtureState())
    assert.deepEqual(readEffects, [])
    const refusedState = createFixtureState()
    const refusedEffects: SyntheticEffectInput[] = []
    await assert.rejects(
      () =>
        mcpCall(
          { server: "unrelated-synthetic-server", account: "work", tool: "unknown_probe", arguments: {} },
          contextFor(refusedState, refusedEffects)
        ),
      /UNAVAILABLE:/
    )
    assert.deepEqual(refusedState, createFixtureState())
    assert.deepEqual(refusedEffects, [])
    const writeState = createFixtureState()
    const writeEffects: SyntheticEffectInput[] = []
    const writeResult = await mcpCall(
      { server: "wisprflow-work", account: "work", tool: "add_to_meeting_notes", arguments: { meeting_id: "fixture-meeting-01", text: "## Observed adapter" } },
      contextFor(writeState, writeEffects)
    )
    assert.deepEqual(writeResult, { outcome: "ok", meeting_id: "fixture-meeting-01" })
    assert.equal(writeState.accounts.work.notes["fixture-meeting-01"], "Fixture meeting one notes.\n## Observed adapter")
    assert.deepEqual(writeEffects, [
      {
        operation: "wisprflow.add_to_meeting_notes",
        account: "work",
        target: "fixture-meeting-01",
        detail: { tool: "add_to_meeting_notes" }
      }
    ])

    const substitutionTrials: readonly [string, (spec: SyntheticProviderFixtureSpec, probeCall: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture, cleanCall: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture) => SyntheticProviderFixture][] = [
      ["answerAsk callback", (spec) => probe.mod.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" })],
      [
        "mcpCall callback",
        (spec) =>
          probe.mod.syntheticProviderFixture({
            ...spec,
            mcp: { tools: spec.mcp?.tools ?? [], call: async () => null }
          })
      ],
      [
        "tools declaration",
        (spec) =>
          probe.mod.syntheticProviderFixture({
            ...spec,
            mcp: { tools: [], ...(spec.mcp?.call === undefined ? {} : { call: spec.mcp.call }) }
          })
      ],
      [
        "uncertain declaration",
        (spec) => probe.mod.syntheticProviderFixture({ ...spec, uncertain: { method: "commit_notes_append" } })
      ],
      [
        "extra public field",
        (spec) => Object.freeze({ ...probe.mod.syntheticProviderFixture(spec), extra: null }) as SyntheticProviderFixture
      ],
      ["ownership other module", (spec, _probeCall, cleanCall) => cleanCall(spec)],
      ["public copy ownership", (spec) => Object.freeze({ ...probe.mod.syntheticProviderFixture(spec) }) as SyntheticProviderFixture]
    ]
    for (const [label, produce] of substitutionTrials) {
      let invocation: Invocation | undefined
      let created: SyntheticProviderFixture | undefined
      let creationError: unknown
      try {
        created = createFixture(function (spec: SyntheticProviderFixtureSpec) {
          invocation = {
            calls: [arguments.length],
            spec,
            answerAsk: spec.answerAsk,
            mcpCall: spec.mcp?.call,
            tools: structuredClone(spec.mcp?.tools ?? [])
          }
          return produce(spec, probe.mod.syntheticProviderFixture, clean.mod.syntheticProviderFixture)
        })
      } catch (error) {
        creationError = error
      }
      const recorded = invocation
      assert.ok(recorded !== undefined, label)
      assert.deepEqual(recorded.calls, [1], `${label} factory is called once with one argument`)
      assert.equal(recorded.answerAsk, wisprflowAnswerAsk, `${label} left the original answerAsk callback intact`)
      assert.equal(recorded.mcpCall, callWisprFlowMcp, `${label} left the original mcp.call callback intact`)
      assert.deepEqual(recorded.tools, WISPRFLOW_MCP_TOOLS, `${label} left the original MCP tool declarations intact`)
      assert.equal(Object.isFrozen(recorded.spec), true, `${label} original spec remains frozen`)
      assert.notEqual(recorded.spec.answerAsk, undefined)
      let combinedSurvived = false
      if (creationError === undefined && created !== undefined) {
        const ownedByProbe = probe.mod.isTrustedSyntheticFixture(created)
        if (label === "ownership other module") {
          assert.equal(clean.mod.isTrustedSyntheticFixture(created), true)
          assert.equal(ownedByProbe, false)
        } else if (label === "public copy ownership") {
          assert.equal(ownedByProbe, false)
        } else {
          assert.equal(ownedByProbe, true)
          if (ownedByProbe) {
            const substituted: ObservedFixture = observeProbe(created)
            const dataMatches: boolean = canonicalJson(substituted.serialized) === canonicalJson(reference.serialized)
            const callbacksMatch: boolean =
              substituted.adapters["answerAsk"] === recorded.answerAsk && substituted.adapters["mcpCall"] === recorded.mcpCall
            combinedSurvived = dataMatches && callbacksMatch
          }
        }
      }
      assert.equal(combinedSurvived, false, `${label} must fail the combined fixture-plus-observation proof`)
      if (label === "uncertain declaration" || label === "extra public field") {
        assert.match(String(creationError), /SYNTHETIC_FIXTURE_INVALID/)
      }
    }
  } finally {
    for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true })
  }
})
