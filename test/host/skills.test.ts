// The shipped bundle in the real embedded OpenCode 2.6.7 host: every `skills/<name>/SKILL.md` the package ships is
// registered after the plugin loads, and the doors are wired (the plugin tools, the default access rules on every
// built-in agent, and the status method over RPC). Run by `npm run test:host`.
import "../support/data-home.ts"
import { ROOT } from "./isolate.ts"
import { until } from "../support/until.ts"
import assert from "node:assert/strict"
import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { after, before, describe, test } from "node:test"
import { parse } from "yaml"
import { OpenCode } from "@opencode/sdk"
import type { OpenCodeClient } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import { rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { createHostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.ts"

/** The SDK's own `Interface` resolves to `any` through its self-referential namespace, so name what this test calls. */
type Client = Omit<OpenCodeClient, "plugin"> & {
  readonly plugin: ((plugin: Plugin.Plugin) => Promise<void>) & OpenCodeClient["plugin"]
  readonly close: () => Promise<void>
}

const root = fileURLToPath(new URL("../..", import.meta.url))
const VERSION = "2.6.7"
/** The skills the package ships, read from the files rather than from the plugin's own loader. */
function expectedSkills(): { name: string; description: string }[] {
  const directory = join(root, "skills")
  const found = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.ok(found.length > 0, "the package ships at least one skills/<name>/SKILL.md")
  return found.map((name) => {
    const text = readFileSync(join(directory, name, "SKILL.md"), "utf8")
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text)?.[1]
    assert.ok(front !== undefined, `skills/${name}/SKILL.md has front matter`)
    const fields = parse(front) as { name?: unknown; description?: unknown }
    assert.equal(fields.name, name, `skills/${name}/SKILL.md names itself ${name}`)
    assert.equal(typeof fields.description, "string", `skills/${name}/SKILL.md has a description`)
    const description = fields.description as string
    assert.notEqual(description.trim(), "", `skills/${name}/SKILL.md has a non-empty description`)
    assert.doesNotMatch(description.trim(), /^[>|][+-]?\d*$/, `skills/${name}/SKILL.md has a real description, not a block marker`)
    return { name, description }
  })
}

/** The status answer, as the contract's §11 shape carries it. */
interface StatusAnswer {
  readonly name: string
  readonly version: string
  readonly host: { readonly version: string; readonly range: string; readonly tested: readonly string[] }
  readonly state: string
  readonly accounts: readonly { readonly alias: string; readonly state: string }[]
  readonly unguardedAgents: readonly string[]
}

const holds = (rules: readonly { action: string; resource: string; effect: string }[], rule: { action: string; resource: string; effect: string }) =>
  rules.some((held) => held.action === rule.action && held.resource === rule.resource && held.effect === rule.effect)

after(() => rmSync(ROOT, { recursive: true, force: true }))

describe("the built bundle in the embedded OpenCode 2.6.7 host", () => {
  const work = join(ROOT, "work")
  const location = { directory: work }
  // A second, real plugin lends its setup context: the tests read the host's own tool list, which the client does not expose.
  const probes = new Map<string, Plugin.Context>()
  let client: Client

  before(
    async () => {
      mkdirSync(work, { recursive: true })
      // The project is an empty temp directory, never the repository: OpenCode discovers <project>/skills/ by itself,
      // so a repo-root project would pass this test even with the plugin's registration removed.
      assert.deepEqual(readdirSync(work), [], "the project directory is empty")
      assert.equal(existsSync(join(work, "skills")), false, "the project has no skills/ to discover")
      assert.equal(existsSync(join(ROOT, "skills")), false, "the temp git root has no skills/ either")
      const shipped = (await import(pathToFileURL(join(root, "dist", "index.js")).href)) as {
        default: { id: string; setup: (context: Plugin.Context, register?: unknown) => Promise<unknown> | unknown }
      }
      assert.equal(shipped.default.id, "wisprflow", "the bundle exports the plugin")
      const hostRegister = createHostRegistration({
        authenticateInvocation(request) {
          return { sessionID: request.claimedSessionID, agent: "build", consumer: "build" }
        },
      }).register
      const shippedPlugin = {
        id: shipped.default.id,
        setup: (context: Plugin.Context) => shipped.default.setup(context, hostRegister),
      }
      const probe = Plugin.define({ id: "wisprflow.host-test.probe", setup: (ctx) => void probes.set(ctx.location.directory, ctx) })
      client = await OpenCode.create({
        plugins: [shippedPlugin as Plugin.Plugin, probe],
        // An embedded host reports "unknown" unless told, and the plugin's host guard refuses that.
        app: { version: VERSION },
        config: {
          content: JSON.stringify({
            // Keep the built-in local providers from probing their default ports.
            providers: { lmstudio: { settings: { baseURL: "" } }, ollama: { settings: { baseURL: "" } }, vllm: { settings: { baseURL: "" } } },
          }),
          directory: join(ROOT, "config"),
          project: false,
          claude: false,
        },
        database: { path: join(ROOT, "opencode.db") },
        models: { fetch: false },
        fs: { filewatcher: false },
        // The vendor's MCP server needs a sign-in this test does not have; the request is refused here, so none leaves.
        fetch: (input: Request | string | URL, init?: RequestInit) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return globalThis.fetch(input, init)
          return Promise.reject(new Error(`the host test blocked a fetch to ${url.origin}`))
        },
        log: { level: "error", emit: () => {} },
      })
      // Plugins load in the background: wait, with a bound, for this one to be active before reading its skills.
      await until("the Wispr Flow plugin is active", async () => {
        const { data } = await client.plugin.list({ location })
        const entry = data.find((plugin) => plugin.id === "wisprflow")
        if (entry?.state?.status === "failed") throw new Error(`the Wispr Flow plugin failed: ${entry.state.error}`)
        return entry?.state?.status === "active"
      })
      await until("the probe plugin has loaded", async () => probes.get(work))
    },
    { timeout: 180_000 },
  )

  after(async () => {
    await client?.close().catch(() => undefined)
    rmSync(ROOT, { recursive: true, force: true })
  })

  test("every shipped skill is registered", { timeout: 30_000 }, async () => {
    const expected = expectedSkills()
    const { data } = await client.skill.list({ location })
    const listed = new Map(data.map((skill) => [skill.id, skill]))
    for (const expectedSkill of expected) {
      const { name, description } = expectedSkill
      const skill = listed.get(name)
      assert.ok(skill, `skills/${name}/SKILL.md is registered as ${name}; the host lists ${[...listed.keys()].join(", ") || "nothing"}`)
      assert.equal(skill.name, name)
      assert.equal(skill.description, description, `${name} keeps the description its SKILL.md declares`)
      assert.notEqual(skill.description.trim(), "", `${name} has a non-empty description`)
      assert.doesNotMatch(skill.description, /^[>|][+-]?\d*$/, `${name} has a real description, not a block marker`)
      assert.ok(skill.content.length > 0, `${name} keeps its content`)
      assert.ok(skill.path.endsWith(`/skills/${name}/SKILL.md`), `${name} keeps its file, not another skill's: ${skill.path}`)
    }
    const expectedNames = expected.map((skill) => skill.name)
    assert.deepEqual([...listed.keys()].filter((id) => expectedNames.includes(id)).sort(), expectedNames)
  })

  test("the plugin tools and the default access rules are on every built-in agent", { timeout: 30_000 }, async () => {
    const context = probes.get(work)
    assert.ok(context, "the probe plugin's context")
    const tools = (await context.tool.list()).map((tool) => tool.id).filter((id) => id.startsWith("wisprflow_"))
    // Every declared method is an agent tool: the five reads, the eight plans and the eight commits.
    const declared = Object.keys(manifest.methods).filter((name) => !name.startsWith("mcp:"))
    assert.deepEqual(
      tools.sort(),
      declared.map((name) => `wisprflow_${name}`).sort(),
      "every method the manifest declares is an agent tool",
    )

    // Every built-in agent that holds the generated rules.
    const agents = (await client.agent.list({ location })).data
    const base = (permissions: readonly { action: string; resource: string; effect: string }[]) =>
      permissions.some((rule) => rule.action === "*" && rule.resource === "*" && rule.effect === "allow")
    const guarded = agents.filter((agent) => base(agent.permissions))
    assert.deepEqual(
      guarded.map((agent) => agent.id).sort(),
      ["build", "compaction", "explore", "general", "plan", "summary", "title"],
    )
    const generated = rulesFor(manifest, "all", ["default"])
    // One generated rule per method: the five reads, the eight plans, the eight commits and the 26 pass-through tools.
    const rules = Object.keys(manifest.methods).length
    assert.equal(rules, 47)
    assert.equal(generated.length, rules, "every method has one generated access rule")
    for (const agent of guarded) {
      for (const rule of generated) assert.ok(holds(agent.permissions, rule), `${agent.id} holds ${rule.action} ${rule.effect}`)
      // The two contact reads ask at every level: an ask effect narrows a read, and no level turns it into a deny.
      for (const tool of ["get_participant_contacts", "get_meeting_participants_enriched"]) {
        assert.ok(holds(agent.permissions, { action: `wisprflow_${tool}`, resource: "*", effect: "ask" }), `${agent.id} asks before ${tool}`)
      }
      for (const tool of [
        "add_to_meeting_notes",
        "edit_meeting_notes",
        "create_folder",
        "rename_folder",
        "add_meeting_to_folder",
        "remove_meeting_from_folder",
        "add_series_to_folder",
        "stop_adding_series_to_folder",
      ]) {
        assert.ok(holds(agent.permissions, { action: `wisprflow_${tool}`, resource: "*", effect: "ask" }), `${agent.id} hook-guards raw MCP mutation ${tool}`)
      }
      for (const method of ["commit_folder_rename", "commit_folder_add_meeting", "commit_folder_remove_meeting", "commit_folder_add_series", "commit_folder_remove_series"]) {
        assert.ok(holds(agent.permissions, { action: `wisprflow.${method}`, resource: "*", effect: "ask" }), `${agent.id} asks before non-local ${method}`)
      }
    }
  })

  test("the status method answers over the contract's one RPC id", { timeout: 30_000 }, async () => {
    const session = await client.session.create({ location, agent: "build" })
    const answer = await client.rpc.call({ rpcID: "wisprflow", method: "status", input: { sessionID: session.id, input: {} }, location })
    const status = answer.output as StatusAnswer
    assert.ok(status, "status answers")
    assert.equal(status.name, "wisprflow")
    assert.equal(status.version, "0.0.0-beta.1")
    assert.deepEqual(status.host, {
      version: VERSION,
      range: "2.6.7",
      tested: [],
      note: `OpenCode ${VERSION} is the supported target for wisprflow, and has not been recorded as tested yet.`,
    })
    assert.deepEqual(
      status.accounts.map((account) => account.alias),
      ["default"],
    )
    assert.deepEqual(status.unguardedAgents, [])
  })
})
