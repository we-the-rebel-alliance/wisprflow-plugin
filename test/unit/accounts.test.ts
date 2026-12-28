// The mcp account wiring: one vendor server per alias, `options.oauth` validation, dynamic accounts via
// `createDynamicAccountsManager`, revoke tracking, quiet-skill status callbacks, and bad options refused cleanly.
import assert from "node:assert/strict"
import { test } from "node:test"
import { accountsOf, createQuietSurface, hasConnectedAccount, resolveAccount, type AccountStorage } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { registerMcpAccounts, type AccountsContext, type WisprFlowAccountsRegistration } from "../../src/accounts.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import { manifest } from "../../src/manifest.ts"
import { MCP_URL, type AccountListEntry } from "../../src/provider/client.ts"
import { callFor, fakeHost, runtimeFor } from "../support/handlers.ts"

function memoryStorage(): AccountStorage {
  const store = new Map<string, unknown>()
  return {
    get: async (key) => store.get(key),
    set: async (key, value) => {
      store.set(key, structuredClone(value))
    },
  }
}

/** A context with storage and the two transforms, capturing the MCP servers a plugin registers and removes. */
function context(storage: AccountStorage = memoryStorage()) {
  const servers = new Map<string, Record<string, unknown>>()
  let reloads = 0
  const fake: AccountsContext = {
    storage,
    integration: {
      transform: async () => {
        throw new Error("the mcp mechanism must not touch the integration transform")
      },
    },
    mcp: {
      transform: async (callback) => {
        callback({
          set: (name: string, config: Record<string, unknown>) => void servers.set(name, config),
          remove: (name: string) => void servers.delete(name),
        })
        return { dispose: async () => undefined }
      },
      reload: async () => {
        reloads += 1
      },
    },
  }
  return { fake, servers, storage, reloads: () => reloads }
}

test("the mcp mechanism registers one server per alias, named for the account", async () => {
  const { fake, servers } = context()
  const registration = await registerMcpAccounts(fake, manifest, { accounts: { work: {}, personal: {} } })
  assert.equal(registration.mechanism, "mcp")
  assert.deepEqual(registration.accounts.map((account) => account.name), ["wisprflow-work", "wisprflow-personal"])
  assert.deepEqual(servers.get("wisprflow-work"), { type: "remote", url: MCP_URL, oauth: {}, timeout: { execution: 120_000 } })
  assert.deepEqual(servers.get("wisprflow-personal"), { type: "remote", url: MCP_URL, oauth: {}, timeout: { execution: 120_000 } })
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
    storage: memoryStorage(),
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
  assert.deepEqual(servers.get("wisprflow"), { type: "remote", url: MCP_URL, oauth: {}, timeout: { execution: 120_000 } })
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

test("options.oauth forwards client_id and redirect_uri when both are passed, redirect_uri alone otherwise, and {} when absent with no secret or port", async () => {
  const dcr = context()
  const dcrReg = await registerMcpAccounts(dcr.fake, manifest, {
    accounts: { work: {} },
    oauth: { redirectUri: "https://app.example.test/connected" },
  })
  assert.deepEqual(dcr.servers.get("wisprflow-work"), {
    type: "remote",
    url: MCP_URL,
    oauth: { redirect_uri: "https://app.example.test/connected" },
    timeout: { execution: 120_000 },
  })
  await dcrReg.dispose()

  const both = context()
  const bothReg = await registerMcpAccounts(both.fake, manifest, {
    accounts: { work: {} },
    oauth: {
      clientId: "https://app.example.test/oauth/client.json",
      redirectUri: "https://app.example.test/connected",
    },
  })
  const bothServer = both.servers.get("wisprflow-work")
  assert.deepEqual(bothServer, {
    type: "remote",
    url: MCP_URL,
    oauth: {
      client_id: "https://app.example.test/oauth/client.json",
      redirect_uri: "https://app.example.test/connected",
    },
    timeout: { execution: 120_000 },
  })
  await bothReg.dispose()

  const absent = context()
  const absentReg = await registerMcpAccounts(absent.fake, manifest, {
    accounts: { work: {} },
  })
  assert.deepEqual(absent.servers.get("wisprflow-work"), {
    type: "remote",
    url: MCP_URL,
    oauth: {},
    timeout: { execution: 120_000 },
  })
  await absentReg.dispose()

  const badSecret = context()
  const secretKey = ["client", "secret"].join("_")
  await assert.rejects(
    registerMcpAccounts(badSecret.fake, manifest, {
      oauth: { redirectUri: "https://app.example.test/connected", [secretKey]: "placeholder" },
    }),
    /OPTIONS_INVALID/,
  )

  const badPort = context()
  await assert.rejects(
    registerMcpAccounts(badPort.fake, manifest, {
      oauth: { redirectUri: "https://app.example.test:8443/connected" },
    }),
    /OPTIONS_INVALID/,
  )
})

test("dynamic accounts add, remove, reload, persist across sync and notify status/revoke hooks", async () => {
  const env = context()
  const revoked: string[] = []
  let statusChanges = 0
  const registration = await registerMcpAccounts(
    env.fake,
    manifest,
    { accounts: { work: {} } },
    {
      onRevoke: (alias) => void revoked.push(alias),
      onStatusChange: () => {
        statusChanges += 1
      },
    },
  )
  assert.deepEqual(registration.profiles().map((account) => account.alias), ["work"])

  const added = await registration.add({ label: "Second account" })
  assert.equal(added.ok, true)
  if (!added.ok) return
  const alias = added.value.alias
  assert.match(alias, /^a[0-9a-f]{12}$/)
  assert.equal(added.value.name, `wisprflow-${alias}`)
  assert.equal(env.servers.has(`wisprflow-${alias}`), true)
  assert.deepEqual(registration.profiles().map((account) => account.alias), ["work", alias])
  assert.ok(env.reloads() >= 2)
  assert.equal(statusChanges, 1)

  const stored = await env.storage.get("accounts.dynamic.v1")
  assert.ok(Array.isArray(stored) && stored.length === 1)

  await registration.revoke(alias)
  assert.deepEqual(revoked, [alias])

  const staticRefused = await registration.remove({ alias: "work" })
  assert.equal(staticRefused.ok, false)
  if (!staticRefused.ok) assert.equal(staticRefused.code, "ACCOUNT_STATIC")

  const removed = await registration.remove({ alias })
  assert.equal(removed.ok, true)
  assert.equal(env.servers.has(`wisprflow-${alias}`), false)
  assert.equal(env.servers.has("wisprflow-work"), true)
  assert.deepEqual(registration.profiles().map((account) => account.alias), ["work"])
  assert.deepEqual(revoked, [alias, alias])
  assert.equal(statusChanges, 2)
  await registration.dispose()

  const reloaded = context(env.storage)
  const synced = await registerMcpAccounts(reloaded.fake, manifest, { accounts: { work: {} } })
  assert.deepEqual(synced.profiles().map((account) => account.alias), ["work"])
  await synced.dispose()
})

test("accounts_add and accounts_remove handlers validate strict input/output and map error codes", async () => {
  const env = context()
  const reg = await registerMcpAccounts(env.fake, manifest, { accounts: { work: {} } })
  const runtime = runtimeFor(fakeHost(), {
    getAccounts: () => reg.profiles(),
    accountsAdd: (input) => reg.add(input),
    accountsRemove: (input) => reg.remove(input),
  })
  const table = handlersFor(runtime)
  const addHandler = table.accounts_add
  const removeHandler = table.accounts_remove
  assert.ok(addHandler !== undefined && removeHandler !== undefined)

  const added = (await addHandler.run({ label: "Added" }, callFor("work"))) as Record<string, unknown>
  assert.equal(added.name, `wisprflow-${String(added.alias)}`)
  assert.equal(added.label, "Added")
  assert.equal("ownerId" in added, false)
  assert.equal(typeof added.addedAt, "string")
  assert.deepEqual(added.problems, [])
  assert.deepEqual(Object.keys(added).sort(), ["addedAt", "alias", "label", "name", "problems"])

  const bareAdded = (await addHandler.run({}, callFor("work"))) as Record<string, unknown>
  assert.equal("label" in bareAdded, false)
  assert.equal("ownerId" in bareAdded, false)
  assert.deepEqual(Object.keys(bareAdded).sort(), ["addedAt", "alias", "name", "problems"])

  const removed = (await removeHandler.run({ alias: String(added.alias) }, callFor("work"))) as Record<string, unknown>
  assert.equal(removed.alias, added.alias)
  assert.equal(removed.name, `wisprflow-${String(added.alias)}`)
  assert.equal(removed.removed, true)
  assert.deepEqual(removed.problems, [])
  assert.deepEqual(Object.keys(removed).sort(), ["alias", "name", "problems", "removed"])

  const bareRemoved = (await removeHandler.run({ alias: String(bareAdded.alias) }, callFor("work"))) as Record<string, unknown>
  assert.equal(bareRemoved.removed, true)

  await assert.rejects(
    () => removeHandler.run({ alias: "missingone" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "ACCOUNT_UNKNOWN",
  )
  await assert.rejects(
    () => removeHandler.run({ alias: "work" }, callFor("work")),
    (error: unknown) => error instanceof SourceError && error.code === "INPUT_INVALID",
  )
  await reg.dispose()
})

test("quiet skills stay unregistered until an account reports ready", async () => {
  let registrations = 0
  let disposals = 0
  const surface = await createQuietSurface({
    connected: hasConnectedAccount([{ state: "needs_sign_in" }]),
    register: async () => {
      registrations += 1
      return () => {
        disposals += 1
      }
    },
  })
  assert.equal(surface.active, false)
  assert.equal(registrations, 0)

  await surface.setConnected(hasConnectedAccount([{ state: "ready" }]))
  assert.equal(surface.active, true)
  assert.equal(registrations, 1)

  await surface.setConnected(hasConnectedAccount([{ state: "needs_sign_in" }]))
  assert.equal(surface.active, false)
  assert.equal(disposals, 1)
  await surface.dispose()
})
