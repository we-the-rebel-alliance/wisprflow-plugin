// The handler table through its real entry: status, probe and events_list, with the contract's own consumer check for
// every page and snapshot, and the account, source and input refusals a caller can cause.
import "../support/data-home.ts"
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { inlineOutputSchema, OUTPUTS } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { createEventLog } from "@we-the-rebel-alliance/plugin-contract/telemetry"
import { ACCOUNTS_SCHEMA } from "../../src/handlers/accounts.ts"
import { handlersFor } from "../../src/handlers/index.ts"
import type { HandlerRuntime } from "../../src/handlers/index.ts"
import { manifest, packageName, version } from "../../src/manifest.ts"
import { createProvider, type ServerStatus } from "../../src/provider/client.ts"
import { DATA_HOME } from "../support/data-home.ts"
import { NOW } from "../support/fake.ts"
import { callFor, fakeHost, run, runtimeFor } from "../support/handlers.ts"

const runtime = runtimeFor()
const EVENTS_SOURCE = findSource(manifest, "wisprflow.meetings")
const LIST_SOURCE = findSource(manifest, "wisprflow.meetings.list")
if (EVENTS_SOURCE === undefined || LIST_SOURCE === undefined) throw new Error("the manifest declares no meetings sources")

/** The log `register` and the account recorder share: the contract's default path, under the temporary data root. */
const LOG = join(DATA_HOME, "opencode", "plugin-data", "wisprflow", "events.jsonl")

/** The account events the log holds, as `type alias state`; the contract's own reader drops an invalid line. */
function accountEvents(): string[] {
  return createEventLog({ path: LOG })
    .read()
    .filter((event) => event.type.startsWith("account."))
    .map((event) => `${event.type} ${String(event.data.account)} ${String(event.data.state)}`)
}

/** One registration's status handler: `register` holds one per method, so its recorder remembers each alias's last state. */
function statusHandlerOf(handlerRuntime: HandlerRuntime) {
  const handler = handlersFor(handlerRuntime).status
  assert.ok(handler !== undefined, "the handlers carry status")
  return handler
}

function codeOf(action: () => Promise<unknown>): Promise<string | undefined> {
  return action().then(
    () => undefined,
    (error: unknown) => (error instanceof SourceError ? error.code : undefined),
  )
}

test("status names the plugin, its host, both accounts and no unguarded agent", async () => {
  const answer = (await run(runtime, "status", {})) as Record<string, unknown>
  assert.equal(answer.name, "wisprflow")
  assert.equal(answer.version, "0.0.0-beta.3")
  assert.equal(answer.state, "ready")
  assert.equal(answer.nextStep, null)
  assert.deepEqual(answer.host, {
    version: "2.6.7",
    range: "2.6.7",
    tested: [],
    note: "OpenCode 2.6.7 is the supported target for wisprflow, and has not been recorded as tested yet.",
  })
  const accounts = answer.accounts as Record<string, unknown>[]
  assert.deepEqual(accounts.map((account) => account.alias), ["work", "personal"])
  assert.deepEqual(accounts.map((account) => account.state), ["ready", "ready"])
  assert.deepEqual(accounts.map((account) => account.server), ["wisprflow-work", "wisprflow-personal"])
  assert.deepEqual(accounts.map((account) => account.credentials), [
    [{ credentialID: "cred-work", active: true }],
    [{ credentialID: "cred-personal", active: true }],
  ])
  assert.deepEqual(accounts.map((account) => (account.owner as Record<string, unknown>).id), ["wisprflow:credential:cred-work", "wisprflow:credential:cred-personal"])
  assert.ok(accounts.every((account) => (account.owner as Record<string, unknown>).verified === false))
  assert.deepEqual(answer.unguardedAgents, [])
})

test("status reports an untested host on any other release", async () => {
  const untested = runtimeFor(fakeHost(), { hostVersion: "2.7.0" })
  const answer = (await run(untested, "status", {})) as Record<string, unknown>
  assert.deepEqual(answer.host, {
    version: "2.7.0",
    range: "2.6.7",
    tested: [],
    note: "OpenCode 2.7.0 is untested with wisprflow; supported target 2.6.7, tested releases: none.",
  })
})

test("status names an agent that no longer holds the generated rules", async () => {
  const answer = (await run(runtime, "status", {}, "work", async () => ({ ok: true, agents: ["build", "reviewer"] }))) as Record<string, unknown>
  assert.deepEqual(answer.unguardedAgents, ["build", "reviewer"])
})

test("an unreadable agent list is a problem, never a false zero", async () => {
  const answer = (await run(runtime, "status", {}, "work", async () => ({ ok: false, error: "the agent list failed at https://example.test/x?token=secret-value" }))) as Record<string, unknown>
  assert.equal(answer.state, "error")
  assert.deepEqual(answer.unguardedAgents, [])
  assert.ok(String(answer.nextStep).includes("https://example.test/x?token=\u2026"))
  assert.ok(!String(answer.nextStep).includes("secret-value"))
})

test("status is needs_sign_in when an alias has no sign-in, and error when an alias is in error", async () => {
  const signedOut = runtimeFor(fakeHost({ signedIn: ["work"] }))
  const missing = (await run(signedOut, "status", {})) as Record<string, unknown>
  assert.equal(missing.state, "needs_sign_in")
  assert.deepEqual((missing.accounts as Record<string, unknown>[]).map((account) => account.state), ["ready", "needs_sign_in"])

  const failed = runtimeFor(fakeHost({ status: { personal: { status: "failed", error: "the server refused the refresh token" } } }))
  const broken = (await run(failed, "status", {})) as Record<string, unknown>
  assert.equal(broken.state, "error")
  assert.ok(String(broken.nextStep).includes("personal"))
})

test("status writes one account event per state change, and none when the state repeats", async () => {
  const signedIn = ["work", "personal"]
  const status = statusHandlerOf(runtimeFor(fakeHost({ signedIn })))
  const call = callFor("work")
  const before = accountEvents().length

  await status.run({}, call)
  assert.deepEqual(accountEvents().slice(before), ["account.signed_in@1 work ready", "account.signed_in@1 personal ready"])

  signedIn.pop() // the personal sign-in goes away
  await status.run({}, call)
  assert.deepEqual(accountEvents().slice(before), [
    "account.signed_in@1 work ready",
    "account.signed_in@1 personal ready",
    "account.signed_out@1 personal needs_sign_in",
  ])

  await status.run({}, call)
  assert.equal(accountEvents().length, before + 3, "a state that repeats writes nothing")
})

test("status writes needs_sign_in for an account that never signed in, from the plugin's own source", async () => {
  const status = statusHandlerOf(runtimeFor(fakeHost({ signedIn: [] })))
  const before = accountEvents().length
  await status.run({}, callFor("work"))
  assert.deepEqual(accountEvents().slice(before), [
    "account.needs_sign_in@1 work needs_sign_in",
    "account.needs_sign_in@1 personal needs_sign_in",
  ])
  const written = createEventLog({ path: LOG })
    .read()
    .filter((event) => event.type.startsWith("account."))
    .slice(before)
  assert.ok(written.length > 0, "the run wrote its account events")
  for (const event of written) {
    assert.equal(event.source, "plugin://wisprflow/0.0.0-beta.3")
    assert.equal(event.traceparent, callFor("work").traceparent, "an account event does not continue the call's trace")
    assert.deepEqual(Object.keys(event.data).sort(), ["account", "state"], "an event carries the alias and the state, and no provider text")
  }
})

test("a server that reconnects writes no second sign-in, and a sign-out after it is still written", async () => {
  const signedIn = ["work"]
  const states: Record<string, ServerStatus> = { personal: { status: "disabled" } }
  const status = statusHandlerOf(runtimeFor(fakeHost({ signedIn, status: states })))
  const before = accountEvents().length
  for (const next of ["connected", "pending", "connected", "pending"] as const) {
    states.work = { status: next }
    await status.run({}, callFor("work"))
  }
  signedIn.pop()
  states.work = { status: "needs_auth" }
  await status.run({}, callFor("work"))
  assert.deepEqual(accountEvents().slice(before), ["account.signed_in@1 work ready", "account.signed_out@1 work needs_sign_in"])
})

test("status reports a pending server as still connecting and writes no account event", async () => {
  const status = statusHandlerOf(runtimeFor(fakeHost({ status: { work: { status: "pending" }, personal: { status: "pending" } }, signedIn: [] })))
  const before = accountEvents().length
  const answer = (await status.run({}, callFor("work"))) as { state: string; nextStep: string | null; accounts: { alias: string; state: string; reason?: string }[] }
  assert.equal(answer.state, "error")
  assert.equal(answer.nextStep, "the work account is in error: the server is still connecting. Ask again in a few seconds.")
  assert.ok(answer.accounts.every((entry) => entry.state === "error" && entry.reason === "the server is still connecting"))
  assert.equal(accountEvents().length, before, "a pending server writes no account event")
})

test("probe answers the account's owner and no content", async () => {
  const answer = (await run(runtime, "probe", {}, "personal")) as Record<string, unknown>
  assert.equal(answer.account, "personal")
  assert.deepEqual(answer.owner, { id: "wisprflow:credential:cred-personal", label: "Wispr Flow (personal)", verified: false })
  assert.equal(answer.trust, "untrusted")
  assert.equal(answer.events, undefined)
  assert.equal(answer.data, undefined)
})

test("probe refuses an unknown source and a signed-out account", async () => {
  assert.equal(await codeOf(() => run(runtime, "probe", { source: "other" })), "SOURCE_UNKNOWN")
  const signedOut = runtimeFor(fakeHost({ signedIn: ["work"] }))
  assert.equal(await codeOf(() => run(signedOut, "probe", {}, "personal")), "NEEDS_SIGN_IN")
})

test("events_list answers a page the consumer's own check accepts", async () => {
  const answer = await run(runtime, "events_list", { source: "wisprflow", since: "2026-11-01" })
  assert.ok(EVENTS_SOURCE !== undefined)
  const accepted = acceptAnswer(EVENTS_SOURCE, "work", answer)
  if (!accepted.ok) throw new Error(accepted.failure.message)
  assert.equal(accepted.kind, "events")
  assert.equal(accepted.page.events.length, 10)
  assert.equal(accepted.page.owner.id, "wisprflow:credential:cred-work")
})

test("events_list answers the meetings list snapshot, which the consumer's own check accepts", async () => {
  const answer = await run(runtime, "events_list", { source: "wisprflow", list: "meetings" })
  assert.ok(LIST_SOURCE !== undefined)
  const accepted = acceptAnswer(LIST_SOURCE, "work", answer)
  if (!accepted.ok) throw new Error(accepted.failure.message)
  assert.equal(accepted.kind, "snapshot")
  const data = accepted.snapshot.data as { items: { id: string }[] }
  assert.equal(data.items[0]?.id, "w-06")
  const checked = OUTPUTS.list.check(data)
  if (!checked.ok) throw new Error(checked.problems.join("; "))
})

test("events_list refuses an unknown source, an invalid limit, an undeclared scope and snapshot extras before any call", async () => {
  const fake = fakeHost()
  const guarded = runtimeFor(fake)
  assert.equal(await codeOf(() => run(guarded, "events_list", { source: "other" })), "SOURCE_UNKNOWN")
  assert.equal(await codeOf(() => run(guarded, "events_list", { limit: 0 })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(guarded, "events_list", { scope: { folders: ["x"] } })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(guarded, "events_list", { list: "meetings", cursor: "x" })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(guarded, "events_list", { list: "meetings", scope: { folders: ["x"] } })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(guarded, "events_list", { list: "meetings", extra: "x" })), "INPUT_INVALID")
  assert.equal(await codeOf(() => run(guarded, "events_list", { list: "other" })), "INPUT_INVALID")
  assert.deepEqual(fake.calls, [], "whole-source reads refuse an undeclared scope before the provider is called")
})

test("events_list refuses a signed-out account before any read", async () => {
  const fake = fakeHost({ signedIn: ["work"] })
  const signedOut = runtimeFor(fake)
  assert.equal(await codeOf(() => run(signedOut, "events_list", { since: "2026-11-01" }, "personal")), "NEEDS_SIGN_IN")
  assert.deepEqual(fake.calls, [])
})

test("events_list keeps two aliases' pages apart", async () => {
  const work = (await run(runtime, "events_list", { since: "2026-11-01" }, "work")) as Record<string, unknown>
  const personal = (await run(runtime, "events_list", { since: "2026-11-01" }, "personal")) as Record<string, unknown>
  assert.equal(work.account, "work")
  assert.equal(personal.account, "personal")
  assert.deepEqual((personal.events as Record<string, unknown>[]).map((event) => event.external_id), ["p-01"])
})

test("accounts_list returns every configured alias with active state without mutating active credentials", async () => {
  let activateCalls = 0
  const states: Record<string, "connected" | "needs_auth"> = {
    default: "connected",
    work: "connected",
    personal: "needs_auth",
  }
  const host = {
    tools: async () => [],
    servers: async () => [
      { name: "wisprflow", status: { status: states.default ?? "needs_auth" }, integrationID: "int-wisprflow" },
      { name: "wisprflow-work", status: { status: states.work ?? "needs_auth" }, integrationID: "int-wisprflow-work" },
      { name: "wisprflow-personal", status: { status: states.personal ?? "needs_auth" }, integrationID: "int-wisprflow-personal" },
    ],
    activeConnection: async (integrationID: string) => {
      if (integrationID === "int-wisprflow" && states.default === "connected") {
        return { type: "credential" as const, id: "cred-default", label: "Wispr Flow (default)", method: "oauth" as const }
      }
      if (integrationID === "int-wisprflow-work" && states.work === "connected") {
        return { type: "credential" as const, id: "cred-work", label: "Wispr Flow (work)", method: "oauth" as const }
      }
      return undefined
    },
    credential: {
      activate: async () => {
        activateCalls += 1
      },
    },
  }
  const plan = accountsOf(manifest, { accounts: { default: {}, work: {}, personal: {} } })
  assert.equal(plan.ok, true)
  if (!plan.ok) return
  const provider = createProvider({ plugin: manifest.plugin.name, packageName, host })
  const multiRuntime: HandlerRuntime = {
    plugin: manifest.plugin.name,
    packageName,
    manifest,
    version,
    hostVersion: "2.6.7",
    accounts: plan.value.accounts,
    accountProblems: [],
    provider,
    clock: () => NOW,
  }

  const answer = (await run(multiRuntime, "accounts_list", {}, "default")) as {
    accounts: Array<{ account: string; server: string; integrationID?: string; credentialID?: string; label?: string; active: boolean }>
    trust: string
  }
  const compiled = inlineOutputSchema(ACCOUNTS_SCHEMA)
  assert.equal(compiled.problem, undefined)
  assert.equal(compiled.check?.(answer).ok, true)
  assert.equal(activateCalls, 0)
  assert.deepEqual(answer, {
    accounts: [
      { account: "default", server: "wisprflow", integrationID: "int-wisprflow", credentialID: "cred-default", label: "Wispr Flow (default)", active: true },
      { account: "work", server: "wisprflow-work", integrationID: "int-wisprflow-work", credentialID: "cred-work", label: "Wispr Flow (work)", active: true },
      { account: "personal", server: "wisprflow-personal", integrationID: "int-wisprflow-personal", active: false },
    ],
    trust: "untrusted",
  })

  // Disconnecting/revoking work affects only work.
  states.work = "needs_auth"
  provider.revoke("work")
  const after = (await run(multiRuntime, "accounts_list", {}, "default")) as typeof answer
  assert.equal(after.accounts[0]?.active, true)
  assert.equal(after.accounts[1]?.active, false)
  assert.equal(after.accounts[1]?.credentialID, undefined)
  assert.equal(after.accounts[2]?.active, false)
})

test("accounts_list refuses extra input fields", async () => {
  assert.equal(await codeOf(() => run(runtime, "accounts_list", { extra: "work" })), "INPUT_INVALID")
})
