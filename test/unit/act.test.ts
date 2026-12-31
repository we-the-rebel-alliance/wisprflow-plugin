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
import { createHostExecution, openExecutionJournal } from "@we-the-rebel-alliance/plugin-contract/execution"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { createHostRegistration, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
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
  const emitted: Array<{ readonly event: string; readonly data: unknown }> = []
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
      async transform(callback: (editor: { list(): readonly unknown[]; update(id: string, change: (tool: unknown) => void): void; namespace(namespace: { name: string; description: string }): void; add(tool: unknown): void }) => void) {
        callback({ list: () => [], update: () => {}, namespace: () => {}, add: () => {} })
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
          events: {
            emit: async (event: string, data: unknown) => {
              emitted.push({ event, data })
            },
          },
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

  return { context, host, emitted }
}

/** A trusted host registration with a durable execution journal; the tests keep their own signed grant wiring. */
function trustedRegistration(root: string, expiresAt = Date.now() + 86_400_000) {
  const journal = openExecutionJournal({ path: join(root, "execution.sqlite") })
  const execution = createHostExecution({
    journal,
    authorize() {
      return {
        operationId: "op_wisprflow_test_1",
        package: packageName,
        principal: { actor: { kind: "agent" as const, id: "agt_test" } },
        credential: "credential:test",
        policyVersion: "policy:test:1",
        authority: { policy: "test" },
        authorityExpiresAt: expiresAt,
        targets: { target: "wisprflow.actions" },
      }
    },
  })
  return {
    registration: createHostRegistration({
      execution,
      authenticateInvocation(request) {
        return { sessionID: request.claimedSessionID, agent: "build", consumer: request.claimedConsumer ?? CONSUMER }
      },
    }),
    close: () => journal.close(),
  }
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
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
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
      const previewCalls = fake.calls.slice(before)
      assert.ok(previewCalls.every((call) => call.tool === "list_folders" || call.tool === "list_series_rules"), `${action}'s preview called no write tool`)
      const planId = preview.preview.planId
      const afterPreview = fake.calls.length

      const committed = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      assert.equal(committed.ok, true, committed.ok ? "" : `${action}: ${committed.failure.message}`)
      if (!committed.ok) continue
      assert.equal(committed.phase, "commit")
      assert.equal(committed.result.trust, "untrusted")
      const commitCalls = fake.calls.slice(afterPreview)
      const commitWrites = commitCalls.filter((call) => call.tool !== "list_folders" && call.tool !== "list_series_rules")
      assert.equal(commitWrites.length, 1, `${action}'s commit ran one vendor write tool`)
      assert.equal(commitWrites[0]?.tool, manifest.methods[commit]?.operations?.[0], `${action}'s commit ran its own tool`)
      const afterCommit = fake.calls.length

      // A plan is used once: a fresh grant for the same planId answers the recorded result, never a second write.
      const replay = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "commit", planId, grantToken: sign(action, planId, "work") })
      if (replay.ok) assert.deepEqual(replay.phase === "commit" ? replay.result.output : undefined, committed.result.output, `${action}'s replay answers what its commit recorded`)
      assert.equal(fake.calls.length, afterCommit, `${action}'s replay wrote nothing`)

      // A plan belongs to the account its preview was made for, so another account's grant cannot commit it.
      const crossInput =
        action === "wisprflow.folder-remove-series"
          ? { folder_id: "fol-01", meeting_id: "w-01", past_meetings: "keep" }
          : input
      const second = await act(host, { installed, action, grant: actGrant("work", action), consumer: CONSUMER, phase: "preview", input: crossInput })
      assert.equal(second.ok, true, second.ok ? "" : `${action}: ${second.failure.message}`)
      if (!second.ok || second.phase !== "preview") continue
      const crossed = await act(host, { installed, action, grant: actGrant("personal", action), consumer: CONSUMER, phase: "commit", planId: second.preview.planId, grantToken: sign(action, second.preview.planId, "personal") })
      assert.equal(crossed.ok, false, `${action}'s plan is refused for another account`)
      if (!crossed.ok) assert.equal(crossed.failure.code, "ACCOUNT_MISMATCH")
    }
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("an ambiguous commit failure leaves the plan spent, reports the uncertainty and never retries", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost({ writeFailAfter: { work: "the connection dropped after the request was sent" } })
  const runtime = runtimeFor(fake)
  const { context, host } = fakeContext()
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  let number = 0
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
    grant: {
      keys: { keys: { host_test: publicKey } },
      audience: packageName,
      now: () => NOW,
      store: { async consume() { return true } },
    },
  })
  const action = "wisprflow.folder-add-meeting"
  const actGrant: ActGrant = { consumer: CONSUMER, action, account: "work", manifestHash: installed.hash }
  const sign = (planId: string): string =>
    signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: "wisprflow.commit_folder_add_meeting",
      account: "work",
      act: action,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_${++number}`,
      cfm: true,
    })
  try {
    const preview = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "preview", input: { meeting_id: "w-01", folder_id: "fol-01" } })
    assert.equal(preview.ok, true)
    if (!preview.ok || preview.phase !== "preview") return
    const planId = preview.preview.planId
    const committed = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(committed.ok, false, "an ambiguous write failure is not success")
    if (!committed.ok) {
      assert.equal(committed.failure.code, "UNAVAILABLE")
      assert.match(committed.failure.next, /Do not retry automatically/)
      assert.match(committed.failure.message, /outcome could not be confirmed/)
    }
    const writesAfterFailure = fake.calls.filter((call) => call.tool === "add_meeting_to_folder")
    assert.equal(writesAfterFailure.length, 1, "the commit ran once")
    assert.deepEqual([...(fake.state.memberships.work?.get("fol-01") ?? [])], ["w-01"], "the provider effect is visible in state")

    const replay = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(replay.ok, false, "the spent plan cannot replay an uncertain write")
    if (!replay.ok) assert.equal(replay.failure.code, "PLAN_USED")
    assert.equal(fake.calls.filter((call) => call.tool === "add_meeting_to_folder").length, 1, "no automatic retry reached the provider")
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("act runs an unhosted commit through ctx.permission.assert under allow-by-default, and writes nothing when the person declines", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { context, host } = fakeContext()
  const { publicKey } = generateKeyPairSync("ed25519")
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
    grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
  })
  const actGrant = (action: string): ActGrant => ({ consumer: CONSUMER, action, account: "work", manifestHash: installed.hash })
  const asks: Array<Record<string, unknown>> = []
  const allowAssert = context.permission.assert.bind(context.permission)
  const permission = context.permission as unknown as { assert: (request: Record<string, unknown>) => Promise<void> }
  try {
    permission.assert = async (request) => {
      asks.push(request)
      await allowAssert(request as never)
    }
    const action = "wisprflow.folder-create"
    const preview = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "preview", input: { name: "Pilot" } })
    assert.equal(preview.ok, true)
    if (!preview.ok || preview.phase !== "preview") return
    const before = fake.calls.length
    const committed = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "commit", planId: preview.preview.planId })
    assert.equal(committed.ok, true, committed.ok ? "" : committed.failure.message)
    assert.ok(fake.calls.slice(before).some((call) => call.tool === "create_folder"), "the unhosted commit wrote once")
    const gate = asks.findLast((request) => request["action"] === "wisprflow.commit_folder_create")
    assert.ok(gate !== undefined, "the commit passed through ctx.permission.assert")
    const metadata = gate["metadata"] as { required?: unknown; input?: { planId?: unknown; account?: unknown } }
    assert.notEqual(metadata.required, true, "allow-by-default does not force a fresh question under all")
    assert.equal(metadata.input?.planId, preview.preview.planId)
    assert.equal(metadata.input?.account, "work")
    assert.equal(Object.hasOwn(gate, "save"), false, "an RPC call never saves an answer")

    const second = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "preview", input: { name: "Second" } })
    assert.equal(second.ok, true)
    if (!second.ok || second.phase !== "preview") return
    const afterCommit = fake.calls.length
    permission.assert = async () => {
      throw new Error("PermissionRejected: person declined")
    }
    const denied = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "commit", planId: second.preview.planId })
    assert.equal(denied.ok, false, "a declined commit is refused")
    if (!denied.ok) assert.equal(denied.failure.code, "PERMISSION_DENIED")
    assert.equal(fake.calls.length, afterCommit, "a refused commit wrote nothing")

    permission.assert = allowAssert as (request: Record<string, unknown>) => Promise<void>
    const badArgs = { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "commit" as const, planId: second.preview.planId, ["grant" + "Token"]: ["not", "a", "grant"].join("-") }
    const bad = await act(host, badArgs as Parameters<typeof act>[1])
    assert.equal(bad.ok, false, "a bad host-supplied grant still fails closed")
    if (!bad.ok) assert.equal(bad.failure.code, "GRANT_INVALID")
    assert.equal(fake.calls.length, afterCommit, "a bad grant wrote nothing")
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("every commit and accounts_remove refuse a declined permission ask with zero writes and no changed event", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost()
  let dynamicHandlerRan = false
  const runtime = runtimeFor(fake, {
    async accountsRemove() {
      dynamicHandlerRan = true
      throw new Error("the declined accounts_remove handler must not run")
    },
  })
  const { context, host, emitted } = fakeContext()
  const { publicKey } = generateKeyPairSync("ed25519")
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
    grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
  })
  const permission = context.permission as unknown as { assert: (request: Record<string, unknown>) => Promise<void> }
  const allowAssert = context.permission.assert.bind(context.permission)
  const actGrant = (action: string): ActGrant => ({ consumer: CONSUMER, action, account: "work", manifestHash: installed.hash })
  let deniedAction: string | undefined
  try {
    permission.assert = async (request) => {
      if (deniedAction !== undefined && String(request["action"]) === deniedAction) {
        throw new Error("PermissionRejected: synthetic person declined")
      }
      await allowAssert(request as never)
    }
    for (const [action, commit, input] of CASES) {
      const preview = await act(host, { installed, action, grant: actGrant(action), consumer: CONSUMER, phase: "preview", input })
      assert.equal(preview.ok, true, preview.ok ? "" : `${action}: ${preview.failure.message}`)
      if (!preview.ok || preview.phase !== "preview") continue
      const callsAfterPreview = fake.calls.length
      const changedAfterPreview = emitted.filter((entry) => entry.event === "changed").length
      deniedAction = `wisprflow.${commit}`
      const denied = await act(host, {
        installed,
        action,
        grant: actGrant(action),
        consumer: CONSUMER,
        phase: "commit",
        planId: preview.preview.planId,
      })
      deniedAction = undefined
      assert.equal(denied.ok, false, `${commit} refuses a declined ask`)
      if (!denied.ok) assert.equal(denied.failure.code, "PERMISSION_DENIED", commit)
      assert.equal(fake.calls.length, callsAfterPreview, `${commit} made no provider call after the declined ask`)
      assert.equal(emitted.filter((entry) => entry.event === "changed").length, changedAfterPreview, `${commit} emitted no changed event`)
    }

    const session = await host.openSession({ rules: [{ action: "*", resource: "*", effect: "allow" }], title: "Synthetic accounts remove refusal" })
    try {
      deniedAction = "wisprflow.accounts_remove"
      const refused = await host.call({ package: packageName, method: "accounts_remove", sessionID: session.sessionID, input: { alias: "studio" } }).catch((error: unknown) => error)
      deniedAction = undefined
      assert.ok(refused instanceof Error)
      const code = (refused as Error & { data?: { code?: string }; code?: string }).data?.code ?? (refused as Error & { code?: string }).code
      assert.equal(code, "PERMISSION_DENIED")
      assert.equal(dynamicHandlerRan, false, "accounts_remove did not run after the declined ask")
      assert.equal(emitted.filter((entry) => entry.event === "changed").length, 0)
    } finally {
      await session.close()
    }
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("commit_notes_edit declined by the person writes nothing and emits no changed event", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost()
  const runtime = runtimeFor(fake)
  const { context, host, emitted } = fakeContext()
  const { publicKey } = generateKeyPairSync("ed25519")
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
    grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
  })
  const permission = context.permission as unknown as { assert: (request: Record<string, unknown>) => Promise<void> }
  const action = "wisprflow.notes-edit"
  const actGrant: ActGrant = { consumer: CONSUMER, action, account: "work", manifestHash: installed.hash }
  const notesBefore = fake.state.notes.work?.get("w-01")
  try {
    const preview = await act(host, {
      installed,
      action,
      grant: actGrant,
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_id: "w-01", old_text: "Kickoff", new_text: "Kickoff, renamed" },
    })
    assert.equal(preview.ok, true)
    if (!preview.ok || preview.phase !== "preview") return
    const asks: string[] = []
    permission.assert = async (request) => {
      const name = String(request["action"])
      asks.push(name)
      if (name === "wisprflow.commit_notes_edit") throw new Error("PermissionRejected: person declined")
    }
    const denied = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId: preview.preview.planId })
    assert.equal(denied.ok, false, "a declined notes edit is refused")
    if (!denied.ok) assert.equal(denied.failure.code, "PERMISSION_DENIED")
    assert.ok(asks.includes("wisprflow.commit_notes_edit"), "commit_notes_edit asked before refusing")
    assert.equal(fake.calls.filter((call) => call.tool === "edit_meeting_notes").length, 0, "declining writes nothing")
    assert.equal(fake.state.notes.work?.get("w-01"), notesBefore, "declining leaves the independent notes store unchanged")
    assert.equal(emitted.filter((entry) => entry.event === "changed").length, 0, "declining emits no changed event")
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("an applied-then-lost notes append stays spent across a restart, keeps one passage, and a deliberate new append is separate", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost({ writeFailAfter: { work: "the connection dropped after the request was sent" } })
  const runtime = runtimeFor(fake)
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  let number = 0
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const action = "wisprflow.notes-append"
  const actGrant: ActGrant = { consumer: CONSUMER, action, account: "work", manifestHash: installed.hash }
  const sign = (planId: string): string =>
    signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: "wisprflow.commit_notes_append",
      account: "work",
      act: action,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_restart_${++number}`,
      cfm: true,
    })
  const authorityExpiresAt = Date.now() + 86_400_000
  const start = async () => {
    const session = fakeContext()
    const trusted = trustedRegistration(root, authorityExpiresAt)
    const registration = await trusted.registration.register(session.context, manifest, handlersFor(runtime), {
      grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
    })
    let closed = false
    return {
      ...session,
      async close() {
        if (closed) return
        closed = true
        await registration.dispose()
        trusted.close()
      },
    }
  }
  const firstText = "## Prep\n\nSynthetic appended passage."
  const secondText = "## Follow-up\n\nA deliberately new passage."
  let open: Awaited<ReturnType<typeof start>> | undefined
  try {
    open = await start()
    const preview = await act(open.host, {
      installed,
      action,
      grant: actGrant,
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_id: "w-01", text: firstText },
    })
    assert.equal(preview.ok, true)
    if (!preview.ok || preview.phase !== "preview") return
    const planId = preview.preview.planId
    const lost = await act(open.host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(lost.ok, false, "an applied append whose reply is lost is not success")
    if (!lost.ok) {
      assert.equal(lost.failure.code, "UNAVAILABLE")
      assert.match(lost.failure.next, /Do not retry automatically/)
    }
    const afterLoss = fake.state.notes.work?.get("w-01") ?? ""
    assert.equal(afterLoss.split(firstText).length - 1, 1, "the provider applied the append once before losing the reply")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1)
    assert.equal(open.emitted.filter((entry) => entry.event === "changed").length, 0)
    await open.close()
    open = undefined
    delete fake.state.failAfter.work

    open = await start()
    const replay = await act(open.host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(replay.ok, false, "the spent plan cannot append again after a restart")
    if (!replay.ok) assert.equal(replay.failure.code, "PLAN_USED")
    assert.equal(fake.state.notes.work?.get("w-01"), afterLoss, "the restart replay leaves the notes and one passage alone")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1, "no ambiguous append reached the provider again")
    assert.equal(open.emitted.filter((entry) => entry.event === "changed").length, 0)

    const next = await act(open.host, {
      installed,
      action,
      grant: actGrant,
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_id: "w-01", text: secondText },
    })
    assert.equal(next.ok, true)
    if (!next.ok || next.phase !== "preview") return
    const committed = await act(open.host, {
      installed,
      action,
      grant: actGrant,
      consumer: CONSUMER,
      phase: "commit",
      planId: next.preview.planId,
      grantToken: sign(next.preview.planId),
    })
    assert.equal(committed.ok, true, committed.ok ? "" : committed.failure.message)
    const finalNotes = fake.state.notes.work?.get("w-01") ?? ""
    assert.equal(finalNotes.split(firstText).length - 1, 1, "the first appended passage remains once")
    assert.equal(finalNotes.split(secondText).length - 1, 1, "the deliberately new append is a separate passage")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 2, "only the new preview's commit ran a new write")
    assert.equal(open.emitted.filter((entry) => entry.event === "changed").length, 1, "only the successful new commit emitted changed")
  } finally {
    await open?.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test("commit_notes_append with an unknown outcome is not sent a second time", async () => {
  const root = mkdtempSync(join(tmpdir(), "wisprflow-act-"))
  const fake = fakeHost({ writeFailAfter: { work: "the connection dropped after the request was sent" } })
  const runtime = runtimeFor(fake)
  const { context, host, emitted } = fakeContext()
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  let number = 0
  const installed = { package: packageName, version, directory: root, manifest, hash: manifestHash(manifest) }
  const trusted = trustedRegistration(root)
  const registration = await trusted.registration.register(context, manifest, handlersFor(runtime), {
    grant: { keys: { keys: { host_test: publicKey } }, audience: packageName, now: () => NOW, store: { async consume() { return true } } },
  })
  const action = "wisprflow.notes-append"
  const actGrant: ActGrant = { consumer: CONSUMER, action, account: "work", manifestHash: installed.hash }
  const sign = (planId: string): string =>
    signGrant({
      key: privateKey,
      kid: "host_test",
      audience: packageName,
      consumer: CONSUMER,
      capability: "wisprflow.commit_notes_append",
      account: "work",
      act: action,
      manifest: installed.hash,
      input: { planId },
      iat: NOW,
      exp: NOW + 60,
      jti: `grant_append_${++number}`,
      cfm: true,
    })
  try {
    const preview = await act(host, {
      installed,
      action,
      grant: actGrant,
      consumer: CONSUMER,
      phase: "preview",
      input: { meeting_id: "w-01", text: "example-append-note" },
    })
    assert.equal(preview.ok, true)
    if (!preview.ok || preview.phase !== "preview") return
    const planId = preview.preview.planId
    const first = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(first.ok, false, "an unknown append outcome is not success")
    if (!first.ok) {
      assert.equal(first.failure.code, "UNAVAILABLE")
      assert.match(first.failure.next, /Do not retry automatically/)
    }
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1, "the first attempt ran once")
    assert.equal(emitted.filter((entry) => entry.event === "changed").length, 0, "no changed event on unknown outcome")

    const second = await act(host, { installed, action, grant: actGrant, consumer: CONSUMER, phase: "commit", planId, grantToken: sign(planId) })
    assert.equal(second.ok, false, "a second commit for the spent plan is refused")
    if (!second.ok) assert.equal(second.failure.code, "PLAN_USED")
    assert.equal(fake.calls.filter((call) => call.tool === "add_to_meeting_notes").length, 1, "no second append reached the provider")
  } finally {
    await registration.dispose()
    trusted.close()
    rmSync(root, { recursive: true, force: true })
  }
})
