// The mcp account wiring: one vendor server per alias, named as the contract names it, and a bad option refused before
// anything is registered.
import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { registerMcpAccounts, type AccountsContext, type WisprFlowAccountsRegistration } from "../../src/accounts.ts"
import { manifest } from "../../src/manifest.ts"
import { MCP_URL, type AccountListEntry } from "../../src/provider/client.ts"

/** A context with the two transforms, capturing the MCP servers a plugin registers. */
function context() {
  const servers = new Map<string, Record<string, unknown>>()
  const fake: AccountsContext = {
    integration: {
      transform: async () => {
        throw new Error("the mcp mechanism must not touch the integration transform")
      },
    },
    mcp: {
      transform: async (callback) => {
        callback({ set: (name: string, config: Record<string, unknown>) => void servers.set(name, config) })
        return { dispose: async () => undefined }
      },
    },
  }
  return { fake, servers }
}

test("the mcp mechanism registers one server per alias, named for the account", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { work: {}, personal: {} } })
  assert.equal(registration.mechanism, "mcp")
  assert.deepEqual(registration.accounts.map((account) => account.name), ["wisprflow-work", "wisprflow-personal"])
  assert.deepEqual(servers.get("wisprflow-work"), { type: "remote", url: MCP_URL, oauth: {} })
  assert.deepEqual(servers.get("wisprflow-personal"), { type: "remote", url: MCP_URL, oauth: {} })
  assert.deepEqual(registration.problems, [])
  await registration.dispose()
})

test("default, work and personal aliases register, resolve and revoke independently", async () => {
  const { fake, servers } = context()
  const revoked: string[] = []
  const registration: WisprFlowAccountsRegistration = await registerMcpAccounts(
    fake,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  assert.deepEqual(registration.problems, [])
  assert.deepEqual([...servers.keys()].sort(), ["wisprflow", "wisprflow-personal", "wisprflow-work"])
  assert.deepEqual(
    registration.accounts.map((account) => account.name),
    ["wisprflow", "wisprflow-work", "wisprflow-personal"],
  )

  const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "default" }), { ok: true, alias: "default" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "work" }), { ok: true, alias: "work" })
  assert.deepEqual(resolveAccount(plan.value.accounts, { account: "personal" }), { ok: true, alias: "personal" })

  await registration.revoke("work")
  await registration.revoke("unknown")
  assert.deepEqual(revoked, ["work"])
  await registration.dispose()
})

test("disconnecting one alias via event stream revokes only that alias", async () => {
  const servers = new Map<string, unknown>()
  const states: Record<"default" | "work" | "personal", "connected" | "needs_auth"> = {
    default: "connected",
    work: "connected",
    personal: "connected",
  }
  const activeCreds: Record<string, { type: "credential"; id: string; label: string; method: "key" | "oauth" | "external" } | undefined> = {
    mcp_default: { type: "credential", id: "cred_default", label: "Default User", method: "oauth" },
    mcp_work: { type: "credential", id: "cred_work", label: "Work User", method: "oauth" },
    mcp_personal: { type: "credential", id: "cred_personal", label: "Personal User", method: "key" },
  }
  let emitEvent: ((event: unknown) => void) | undefined
  let closeEvents: (() => void) | undefined
  const fake: AccountsContext = {
    integration: {
      transform: async () => undefined,
      connection: {
        active: async (integrationID) => activeCreds[integrationID],
      },
    },
    mcp: {
      transform: async (callback) => {
        callback({ set: (name: string, config: unknown) => void servers.set(name, config) })
        return { dispose: async () => undefined }
      },
      list: async () => ({
        data: [
          { name: "wisprflow", status: { status: states.default }, integrationID: "mcp_default" },
          { name: "wisprflow-work", status: { status: states.work }, integrationID: "mcp_work" },
          { name: "wisprflow-personal", status: { status: states.personal }, integrationID: "mcp_personal" },
        ],
      }),
    },
    event: {
      subscribe: ({ signal }) => ({
        async *[Symbol.asyncIterator]() {
          while (signal?.aborted !== true) {
            const next = await new Promise<unknown | undefined>((resolve) => {
              emitEvent = resolve
              closeEvents = () => resolve(undefined)
              signal?.addEventListener("abort", () => resolve(undefined), { once: true })
            })
            if (next === undefined) break
            yield next
          }
        },
      }),
    },
  }

  const revoked: string[] = []
  const registration = await registerMcpAccounts(
    fake,
    manifest,
    { accounts: { default: {}, work: {}, personal: {} } },
    { onRevoke: (alias) => void revoked.push(alias) },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  states.work = "needs_auth"
  activeCreds.mcp_work = undefined
  emitEvent?.({ type: "mcp.status.changed", data: { server: "wisprflow-work" } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  closeEvents?.()
  await registration.dispose()

  assert.deepEqual(revoked, ["work"])
  const sampleEntry: AccountListEntry = { account: "default", server: "wisprflow", active: true }
  assert.equal(sampleEntry.active, true)
})

test("with no accounts option the plugin has one default server", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, {})
  assert.deepEqual(registration.accounts.map((account) => account.alias), ["default"])
  assert.deepEqual(registration.accounts.map((account) => account.name), ["wisprflow"])
  assert.deepEqual(servers.get("wisprflow"), { type: "remote", url: MCP_URL, oauth: {} })
  await registration.dispose()
})

test("an alias named wisprflow derives one server-name prefix and stays distinct from default", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { default: {}, wisprflow: {}, work: {} } })
  assert.deepEqual(registration.problems, [])
  assert.deepEqual(
    registration.accounts.map((account) => [account.alias, account.name]),
    [
      ["default", "wisprflow"],
      ["wisprflow", "wisprflow-wisprflow"],
      ["work", "wisprflow-work"],
    ],
  )
  assert.deepEqual([...servers.keys()].sort(), ["wisprflow", "wisprflow-wisprflow", "wisprflow-work"])
  await registration.dispose()
})

test("a bad alias is reported and registers no server", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { Work: {} } })
  assert.ok(registration.problems.length > 0)
  assert.equal(servers.size, 0)
  await registration.dispose()
})

test("the vendor URL is named once, and no account name is part of it", () => {
  assert.equal(MCP_URL, "https://api.wisprflow.ai/connect/mcp")
})
