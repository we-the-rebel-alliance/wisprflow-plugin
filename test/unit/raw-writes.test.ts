// The shared MCP action allowance: action-backed pass-through writes are narrowed to ask in the manifest so the
// kit's shared guard asks on every direct raw call, while a commit's own fresh inner call id runs without a second question.
import assert from "node:assert/strict"
import { test } from "node:test"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createMcpActionAllowance, register, type McpActionAllowance, type McpActionRoute, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest } from "../../src/manifest.ts"
import { createProvider, type Host } from "../../src/provider/client.ts"
import { runtimeFor } from "../support/handlers.ts"

const actionFor = (alias: string, tool: string): string => toolAction(alias === "default" ? "wisprflow" : `wisprflow-${alias}`, tool)

const ROUTES: Readonly<Record<string, string>> = {
  add_to_meeting_notes: "wisprflow.notes-append",
  edit_meeting_notes: "wisprflow.notes-edit",
  create_folder: "wisprflow.folder-create",
  rename_folder: "wisprflow.folder-rename",
  add_meeting_to_folder: "wisprflow.folder-add-meeting",
  remove_meeting_from_folder: "wisprflow.folder-remove-meeting",
  add_series_to_folder: "wisprflow.folder-add-series",
  stop_adding_series_to_folder: "wisprflow.folder-remove-series",
}

const GUARDED_RAW_WRITES: readonly string[] = Object.keys(ROUTES)

const allowanceFor = (aliases: readonly string[]): McpActionAllowance =>
  createMcpActionAllowance({ plugin: manifest.plugin.name, aliases, manifest, routes: ROUTES })

interface EvaluateEvent {
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type?: string; readonly messageID?: string; readonly id?: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

async function hookHost(): Promise<{ evaluate: (event: EvaluateEvent) => void | Promise<void>; dispose: () => Promise<void> }> {
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
  const evaluators: ((event: EvaluateEvent) => void | Promise<void>)[] = []
  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get() {
        return { data: { permissions: agents[0]?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): readonly (typeof agents)[number][]; update(id: string, change: (agent: { permissions: unknown[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update: (id, change) => {
            const agent = agents.find((candidate) => candidate.id === id)
            if (agent !== undefined) change(agent)
          },
        })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback: (editor: { list(): readonly unknown[]; update(id: string, change: (tool: unknown) => void): void; namespace(values: unknown): void; add(tool: unknown): void }) => void) {
        callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [] }
      },
    },
    permission: {
      async hook(name: string, callback: (event: EvaluateEvent) => void | Promise<void>) {
        if (name === "evaluate") evaluators.push(callback)
        return {
          dispose: async () => {
            const index = evaluators.indexOf(callback)
            if (index !== -1) evaluators.splice(index, 1)
          },
        }
      },
      async assert() {},
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register() {
        return { events: { emit: async () => {} }, dispose: async () => {} }
      },
    },
  } as unknown as RegisterContext
  const allowance = allowanceFor(["work", "personal"])
  const registration = await register(context, manifest, handlersFor(runtimeFor()), { mcpGuard: allowance })
  assert.ok(evaluators.length >= 1, "the shared guard installs at least one evaluate hook")
  const evaluate = async (event: EvaluateEvent): Promise<void> => {
    for (const callback of evaluators) await callback(event)
  }
  return { evaluate, dispose: registration.dispose }
}

const eventFor = (alias: string, tool: string, id: string, effect: "allow" | "deny" | "ask" = "ask"): EvaluateEvent => ({
  sessionID: "ses_test",
  action: actionFor(alias, tool),
  resources: ["*"],
  metadata: { input: {} },
  source: { type: "tool", messageID: "msg_test", id },
  effect,
})

const expectAsked = (event: EvaluateEvent, route: McpActionRoute | undefined): void => {
  assert.equal(event.effect, "ask")
  assert.equal(event.metadata?.["required"], true)
  assert.ok(route?.plan !== undefined && route.commit !== undefined)
}

test("a direct raw Wispr Flow action write asks every time, even when a rule allows it", async () => {
  assert.deepEqual([...GUARDED_RAW_WRITES].sort(), [
    "add_meeting_to_folder",
    "add_series_to_folder",
    "add_to_meeting_notes",
    "create_folder",
    "edit_meeting_notes",
    "remove_meeting_from_folder",
    "rename_folder",
    "stop_adding_series_to_folder",
  ])
  const allowance = allowanceFor(["default", "work", "personal"])
  for (const alias of ["default", "work", "personal"]) {
    for (const tool of GUARDED_RAW_WRITES) {
      const route = allowance.routeFor(actionFor(alias, tool))
      assert.ok(route !== undefined)
      assert.ok(allowance.actions.includes(actionFor(alias, tool)))
    }
  }
  const { evaluate, dispose } = await hookHost()
  try {
    for (const alias of ["work", "personal"]) {
      for (const tool of GUARDED_RAW_WRITES) {
        const route = allowance.routeFor(actionFor(alias, tool))
        const event = eventFor(alias, tool, "call_direct", "allow")
        await evaluate(event)
        expectAsked(event, route)
      }
    }
  } finally {
    await dispose()
  }
})

test("the guard ignores reads, plugin methods and unrelated tools", async () => {
  const { evaluate, dispose } = await hookHost()
  try {
    const untouched: EvaluateEvent[] = [
      eventFor("work", "search_meetings", "call_read", "allow"),
      { ...eventFor("work", "search_meetings", "call_commit"), action: "wisprflow.commit_folder_rename", effect: "ask" },
      { ...eventFor("work", "search_meetings", "call_plan"), action: "wisprflow.plan_folder_rename", effect: "allow" },
      { ...eventFor("work", "search_meetings", "call_other"), action: "github_create_issue", effect: "ask" },
    ]
    for (const event of untouched) {
      const effect = event.effect
      await evaluate(event)
      assert.equal(event.effect, effect)
    }
  } finally {
    await dispose()
  }
})

test("a matched inner call is allowed only for the dispatched tool id, and the allowance does not leak", async () => {
  const allowance = allowanceFor(["default", "work", "personal"])
  const expected = actionFor("work", "rename_folder")
  const release = allowance.dispatch("call_inner", expected)
  assert.equal(allowance.allows("call_inner", expected), true)
  assert.equal(allowance.allows("call_inner", actionFor("work", "create_folder")), false)
  assert.equal(allowance.allows("call_inner", actionFor("default", "rename_folder")), false)
  release()
  assert.equal(allowance.allows("call_inner", expected), false)

  const { evaluate, dispose } = await hookHost()
  try {
    const allowed = eventFor("work", "rename_folder", "call_inner")
    const wrongTool = eventFor("work", "create_folder", "call_inner")
    const wrongAlias = eventFor("personal", "rename_folder", "call_inner")
    const releaseHook = allowance.dispatch("call_inner", expected)
    await evaluate(allowed)
    await evaluate(wrongTool)
    await evaluate(wrongAlias)
    assert.equal(allowed.effect, "allow")
    expectAsked(wrongTool, allowance.routeFor(actionFor("work", "create_folder")))
    expectAsked(wrongAlias, allowance.routeFor(actionFor("personal", "rename_folder")))
    releaseHook()
    const after = eventFor("work", "rename_folder", "call_inner")
    await evaluate(after)
    expectAsked(after, allowance.routeFor(expected))
  } finally {
    await dispose()
  }
})

test("a commit runs its vendor tool under a fresh call_<uuid> id while the outer id stays refused", async () => {
  const allowance = allowanceFor(["work"])
  const action = actionFor("work", "rename_folder")
  let seen = ""
  let allowedDuring = false
  const host: Host = {
    tools: async () => [
      {
        id: action,
        execute: async (_input: unknown, context: unknown) => {
          seen = (context as { id?: string }).id ?? ""
          allowedDuring = allowance.allows(seen, action)
          return { output: { outcome: "renamed", folder_id: "fol-1" } }
        },
      },
    ],
    servers: async () => [{ name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-work" }],
    activeConnection: async () => ({ type: "credential", id: "cred-work", label: "Work", method: "oauth" }),
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host, mcpAllowance: allowance })
  const call = { sessionID: "ses_1", agent: "build", messageID: "msg_1", id: "call_outer", signal: new AbortController().signal, progress: async () => undefined }
  const answer = await provider.call({ account: "work", tool: "rename_folder", request: { folder_id: "fol-1", name: "New" }, call })
  assert.deepEqual(answer, { outcome: "renamed", folder_id: "fol-1" })
  assert.match(seen, /^call_[0-9a-f-]{36}$/)
  assert.notEqual(seen, "call_outer")
  assert.equal(allowedDuring, true)
  assert.equal(allowance.allows(seen, action), false)
  assert.equal(allowance.allows("call_outer", action), false)
})

test("the manifest keeps action-backed rows asking and no ask gap on own methods", () => {
  const checked = checkManifest(manifest)
  assert.equal(checked.ok, true, checked.ok ? "" : checked.problems.join("; "))
  for (const action of manifest.actions) {
    assert.equal(manifest.methods[action.commit]?.effect, action.effects.includes("local") && action.id !== "wisprflow.folder-rename" ? manifest.methods[action.commit]?.effect : "ask", action.commit)
    const tool = GUARDED_RAW_WRITES.find((name) => (manifest.methods[action.commit]?.operations ?? []).includes(name))
    assert.ok(tool !== undefined, `${action.id} names a guarded raw write`)
    assert.equal(manifest.methods[`mcp:${tool}`]?.effect, "ask", `${tool} raw tool asks so the guard can refuse direct calls`)
  }
  for (const [name, method] of Object.entries(manifest.methods)) {
    if (name.startsWith("mcp:")) {
      if (method.class === "read") continue
      assert.equal(method.effect, "ask", `${name} is an action-backed ask`)
      continue
    }
    const commits = method.commits !== undefined
    const askCommit = manifest.actions.some((action) => action.commit === name && !action.effects.includes("local"))
    if (commits && askCommit) assert.equal(method.effect, "ask", `${name} asks the host`)
    else if (name === "accounts_add" || name === "accounts_remove") assert.equal(method.effect, "ask", `${name} asks the host before mutating accounts`)
    else if (method.plans === true || commits) assert.equal(method.effect, undefined, `${name} keeps no unneeded narrowing`)
    else assert.equal(method.effect, undefined, `${name} own read has no narrowing`)
  }
})
