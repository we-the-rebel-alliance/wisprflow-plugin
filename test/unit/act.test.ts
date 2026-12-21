// The eight write actions through the contract's own `act`, its `register` and a real permission gate.
//
// The per-handler suite proves what each preview and commit does. This suite proves the wiring a host depends on: the
// act id the manifest declares is previewable, the preview answers a fresh planId and the commit method the act names,
// the commit runs once, a second commit of the same planId is answered from what the first recorded rather than
// writing again, and a grant for another account cannot commit the plan. The fake context is the smallest host the
// register needs.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import type { ActGrant, PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { fakeHost, runtimeFor } from "../support/handlers.ts"

const NOW = 1_800_000_000
const CONSUMER = "consumer:test"

type RpcHandler = (input: unknown, context: { readonly signal: AbortSignal; error(type: "failed", message: string, data: { readonly code: string; readonly next: string }): unknown }) => Promise<unknown>

interface TestAgent {
  readonly id: string
  permissions: PermissionRule[]
}

/** The smallest register context an act test needs: one agent, sessions, permission, tools and one RPC host. */
function fakeContext() {
  const agents: TestAgent[] = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] }]
  const sessions = new Map<string, { agent: string; permissions: readonly PermissionRule[] }>()
  let nextSession = 0
  let handlers: Readonly<Record<string, RpcHandler>> | undefined

  const context = {
    options: { access: "all", accounts: { work: {}, personal: {} } },
    agent: {
      async list() {
        return { data: agents }
      },
      async get(input: { readonly agentID: string }) {
        return { data: { permissions: agents.find((agent) => agent.id === input.agentID)?.permissions ?? [] } }
      },
      async transform(callback: (editor: { list(): readonly TestAgent[]; update(id: string, update: (agent: { permissions: PermissionRule[] }) => void): void }) => void) {
        callback({
          list: () => agents,
          update(id, update) {
            const agent = agents.find((held) => held.id === id)
            if (agent !== undefined) update(agent)
          },
        })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(callback: (editor: { namespace(namespace: { name: string; description: string }): void; add(tool: unknown): void }) => void) {
        callback({ namespace: () => {}, add: () => {} })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get(input: { readonly sessionID: string }) {
        const session = sessions.get(input.sessionID)
        if (session === undefined) throw new Error(`no session ${input.sessionID}`)
        return session
      },
    },
    permission: {
      async hook() {
        return { dispose: async () => {} }
      },
      async assert() {},
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register(_definition: unknown, registered: Readonly<Record<string, RpcHandler>>) {
        handlers = registered
        return {
          events: { emit: async () => {} },
          dispose: async () => {
            handlers = undefined
          },
        }
      },
    },
  } as unknown as RegisterContext

  const call = async (method: string, input: unknown): Promise<unknown> => {
    const handler = handlers?.[method]
    if (handler === undefined) throw new Error(`no RPC method ${method}`)
    const result = await handler(input, { signal: new AbortController().signal, error: (_type, message, data) => Object.assign(new Error(message), { data }) })
    if (result instanceof Error) throw result
    return result
  }

  const openSession = (rules: readonly PermissionRule[]) => {
    const sessionID = `act_${++nextSession}`
    sessions.set(sessionID, { agent: "build", permissions: rules })
    return { sessionID, close: async () => void sessions.delete(sessionID) }
  }

  const host: ActHost = {
    openSession: ({ rules }) => Promise.resolve(openSession(rules)),
    async status() {
      const session = openSession([{ action: "*", resource: "*", effect: "allow" }])
      try {
        return await call("status", { sessionID: session.sessionID, input: {} })
      } finally {
        await session.close()
      }
    },
    async call({ method, sessionID, input, grant, consumer }) {
      return call(method, { sessionID, input, ...(grant === undefined ? {} : { grant }), ...(consumer === undefined ? {} : { consumer }) })
    },
  }

  return { context, host }
}

/** One act, with an input each preview accepts, over a host whose writes all answer `ok`. */
const CASES: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
  ["wisprflow.notes-append", "commit_notes_append", { meeting_id: "w-01", text: "## Prep\n\nRead the summary." }],
  ["wisprflow.notes-edit", "commit_notes_edit", { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" }],
  ["wisprflow.folder-create", "commit_folder_create", { name: "Pilot" }],
  ["wisprflow.folder-rename", "commit_folder_rename", { folder_id: "fol-01", name: "Pilot, renamed" }],
  ["wisprflow.folder-add-meeting", "commit_folder_add_meeting", { meeting_id: "w-01", folder_id: "fol-01" }],
  ["wisprflow.folder-remove-meeting", "commit_folder_remove_meeting", { meeting_id: "w-01", folder_id: "fol-01" }],
  ["wisprflow.folder-add-series", "commit_folder_add_series", { folder_id: "fol-01", meeting_id: "w-01", scope: "all" }],
  ["wisprflow.folder-remove-series", "commit_folder_remove_series", { rule_id: "rule-01", past_meetings: "keep" }],
]

test("act previews every write, commits it once, refuses a replay and keeps a plan to its account", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { context, host } = fakeContext()
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  const spent = new Set<string>()
  let number = 0
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const registration = await register(context, manifest, handlersFor(runtime), {
    grant: {
      keys: { keys: { host_test: publicKey } },
      audience: packageName,
      now: () => NOW,
      store: {
        async consume(claims) {
          if (spent.has(claims.jti)) return false
          spent.add(claims.jti)
          return true
        },
      },
    },
  })
  const sign = (action: string, planId: string, account: string): string => {
    const declared = manifest.actions.find((entry) => entry.id === action)
    assert.ok(declared, `${action} is declared`)
    return signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: `wisprflow.${declared.commit}`,
      account,
      act: action,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_${++number}`,
      cfm: true,
    })
  }
  const actGrant = (account: string, action: string): ActGrant => ({ consumer: CONSUMER, action, account, manifestHash: installed.hash })

  try {
    for (const [action, commit, input] of CASES) {
      const before = fake.calls.length
      const preview = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "preview", input })
      assert.equal(preview.ok, true, preview.ok ? "" : `${action}: ${preview.failure.message}`)
      if (!preview.ok) continue
      assert.equal(preview.phase, "preview")
      assert.equal(preview.preview.method, commit, action)
      assert.equal(preview.preview.trust, "untrusted")
      assert.match(preview.preview.planId, /^[A-Za-z0-9_-]+$/)
      assert.equal(fake.calls.length, before, `${action}'s preview called the vendor`)
      const planId = preview.preview.planId

      const committed = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      assert.equal(committed.ok, true, committed.ok ? "" : `${action}: ${committed.failure.message}`)
      if (!committed.ok) continue
      assert.equal(committed.phase, "commit")
      assert.equal(committed.result.trust, "untrusted")
      assert.equal(fake.calls.length, before + 1, `${action}'s commit ran one vendor tool`)
      assert.equal(fake.calls.at(-1)?.tool, manifest.methods[commit]?.operations?.[0], `${action}'s commit ran its own tool`)

      // A plan is used once: a fresh grant for the same planId answers the recorded result, never a second write.
      const replay = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      if (replay.ok) assert.deepEqual(replay.phase === "commit" ? replay.result.output : undefined, committed.result.output, `${action}'s replay answers what its commit recorded`)
      assert.equal(fake.calls.length, before + 1, `${action}'s replay wrote nothing`)

      // A plan belongs to the account its preview was made for, so another account's grant cannot commit it.
      const second = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "preview", input })
      assert.equal(second.ok, true)
      if (!second.ok || second.phase !== "preview") continue
      const crossed = await act(host, { installed, action, grant: actGrant("personal", action), consumer: CONSUMER, phase: "commit", planId: second.preview.planId, grantToken: sign(action, second.preview.planId, "personal") })
      assert.equal(crossed.ok, false, `${action}'s plan is refused for another account`)
      if (!crossed.ok) assert.equal(crossed.failure.code, "ACCOUNT_MISMATCH")
    }
  } finally {
    await registration.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

test("act refuses a commit whose grant is missing, and writes nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { context, host } = fakeContext()
  const { publicKey } = generateKeyPairSync("ed25519")
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const registration = await register(context, manifest, handlersFor(runtime), {
    grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
  })
  const actGrant = (action: string): ActGrant => ({ consumer: CONSUMER, action, account: "work", manifestHash: installed.hash })
  try {
    const action = "wisprflow.folder-create"
    const preview = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "preview", input: { name: "Pilot" } })
    assert.equal(preview.ok, true)
    if (!preview.ok) return
    const before = fake.calls.length
    if (preview.phase !== "preview") return
    const committed = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "commit", planId: preview.preview.planId })
    assert.equal(committed.ok, false, "a commit without its grant is refused")
    // The fenced session allows only the act the grant names, so a commit with no grant is refused before any write.
    if (!committed.ok) assert.equal(committed.failure.code, "PERMISSION_DENIED")
    assert.equal(fake.calls.length, before, "a refused commit wrote nothing")
  } finally {
    await registration.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
