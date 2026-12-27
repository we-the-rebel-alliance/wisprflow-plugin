// The provider client against a synthetic host: one server and one sign-in per alias, the vendor tool each alias reads
// through, and the contract error the host's states map to.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"
import { test } from "node:test"
import { SourceError, probeResultProblems } from "@we-the-rebel-alliance/plugin-contract/events"
import { createProvider, type Host } from "../../src/provider/client.ts"
import { fakeHost, runtimeFor } from "../support/handlers.ts"
import { NOW, PERSONAL } from "../support/fake.ts"

const providerFor = (host = fakeHost()) => ({ host: host.host, provider: createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host: host.host }), calls: host.calls })

const code = async (action: () => Promise<unknown>) => {
  try {
    await action()
    return undefined
  } catch (error) {
    return error instanceof SourceError ? error.code : String(error)
  }
}

test("the owner is OpenCode's sign-in for the alias's server, and is never verified", async () => {
  const { provider } = providerFor()
  assert.deepEqual(await provider.owner({ account: "work" }), { id: "wisprflow:credential:cred-work", label: "Wispr Flow (work)", verified: false })
  assert.deepEqual(await provider.owner({ account: "personal" }), { id: "wisprflow:credential:cred-personal", label: "Wispr Flow (personal)", verified: false })
})

test("identity returns the stable host credential evidence and never invents a tenant, revision or verification", async () => {
  let label = "Display Label"
  const host: Host = {
    tools: async () => [],
    servers: async () => [{ name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-work" }],
    activeConnection: async () =>
      ({
        type: "credential",
        id: "cred-work",
        label,
        method: "oauth",
        experimental: { identity: "shared-sign-in-name" },
        tenant: "invented-tenant",
        workspace: "invented-workspace",
        revision: "invented-revision",
      }) as never,
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  const first = await provider.identity({ account: "work" })
  assert.deepEqual(first, {
    account: "work",
    credentialID: "wisprflow:credential:cred-work",
    credentialMethod: "oauth",
    sharedSignIn: "shared-sign-in-name",
    tenant: null,
  })
  assert.equal(Object.hasOwn(first, "verified"), false, "no verification is claimed without host evidence")
  label = "Renamed Display Label"
  assert.deepEqual(await provider.identity({ account: "work" }), first, "a mutable display label never changes the binding")
  assert.equal((await provider.owner({ account: "work" })).label, "Renamed Display Label", "the owner label stays display-only")
})

test("a credential without a host sign-in method is rejected rather than accepted with incomplete proof", async () => {
  const host: Host = {
    tools: async () => [],
    servers: async () => [{ name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-work" }],
    activeConnection: async () => ({ type: "credential", id: "cred-work", label: "Wispr Flow (work)" }) as never,
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  assert.equal(await code(() => provider.identity({ account: "work" })), "NEEDS_SIGN_IN")
  assert.equal(await code(() => provider.owner({ account: "work" })), "NEEDS_SIGN_IN")
})

test("probe names the source, the account and the owner, and reads no content or unverified scopes", async () => {
  const { provider } = providerFor()
  const answer = await provider.probe({ account: "personal" })
  assert.deepEqual(answer, {
    source: "wisprflow",
    account: "personal",
    owner: { id: "wisprflow:credential:cred-personal", label: "Wispr Flow (personal)", verified: false },
    trust: "untrusted",
  })
  assert.equal(Object.hasOwn(answer, "scopes"), false, "no provider scope evidence is inferred from sign-in")
  assert.deepEqual(probeResultProblems(answer, { source: "wisprflow", account: "personal" }), [])
})

test("the provider calls the exact account-scoped MCP tool, never a doubled-prefix decoy", async () => {
  const executed: string[] = []
  const host: Host = {
    tools: async () => [
      {
        id: "wisprflow_wisprflow_search_meetings",
        async execute() {
          executed.push("wisprflow_wisprflow_search_meetings")
          throw new Error("the doubled-prefix decoy must not be called")
        },
      },
      {
        id: "wisprflow_search_meetings",
        async execute() {
          executed.push("wisprflow_search_meetings")
          return { output: { meetings: [{ id: "syn-default", title: "Synthetic default", start_time: "2026-11-24T10:00:00Z", attendees: [] }], has_more: false } }
        },
      },
    ],
    servers: async () => [{ name: "wisprflow", status: { status: "connected" }, integrationID: "int-default" }],
    activeConnection: async () => ({ type: "credential", id: "cred-default", label: "Synthetic Default", method: "oauth" }),
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  const page = await provider.page({ account: "default", input: { since: "2026-11-24" }, now: NOW, call: call() })
  assert.deepEqual(page.events.map((event) => event.external_id), ["syn-default"])
  assert.ok(executed.length > 0)
  assert.ok(executed.every((tool) => tool === "wisprflow_search_meetings"), `executed ${executed.join(", ")}`)
})

test("a page reads through the account's own server and tool, and only that account's meetings", async () => {
  const { provider, calls } = providerFor()
  const page = await provider.page({ account: "personal", input: { since: "2026-11-01", limit: 500 }, now: NOW, call: call() })
  assert.deepEqual(page.events.map((event) => event.external_id), PERSONAL.map((meeting) => meeting.id))
  assert.ok(calls.length > 0)
  assert.ok(calls.every((call) => call.alias === "personal"))
  const work = await provider.page({ account: "work", input: { since: "2026-11-01", limit: 2 }, now: NOW, call: call() })
  assert.equal(work.events.length, 2)
  assert.ok(calls.every((entry) => entry.alias === "personal" || entry.alias === "work"))
  assert.ok(calls.some((entry) => entry.alias === "work"))
})

test("a server that needs a sign-in is NEEDS_SIGN_IN, and its account is needs_sign_in in status", async () => {
  const { provider } = providerFor(fakeHost({ status: { work: { status: "needs_auth" } }, signedIn: ["work", "personal"] }))
  assert.equal(await code(() => provider.owner({ account: "work" })), "NEEDS_SIGN_IN")
  assert.equal(await code(() => provider.probe({ account: "work" })), "NEEDS_SIGN_IN")
  assert.deepEqual(await provider.signal({ account: "work" }), { state: "needs_sign_in", server: "wisprflow-work" })
  assert.equal((await provider.signal({ account: "personal" })).state, "ready")
})

test("a pending server is UNAVAILABLE, and status says error instead of ready", async () => {
  const { provider } = providerFor(fakeHost({ status: { work: { status: "pending" } }, signedIn: ["work", "personal"] }))
  await assert.rejects(
    () => provider.owner({ account: "work" }),
    /UNAVAILABLE: the wisprflow-work MCP server is still connecting\. Next step: Ask again in a few seconds\./,
  )
  const signal = await provider.signal({ account: "work" })
  assert.equal(signal.state, "error")
  assert.equal(signal.reason, "the server is still connecting")
  assert.equal((await provider.signal({ account: "personal" })).state, "ready")
})

test("an unknown server status reports its redacted status instead of still connecting and leaves siblings ready", async () => {
  const unknown = providerFor(fakeHost({ status: { work: { status: "degraded" as never } }, signedIn: ["work", "personal"] })).provider
  const ownerMessage = await unknown
    .owner({ account: "work" })
    .then(() => "")
    .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  assert.match(ownerMessage, /^UNAVAILABLE: the wisprflow-work MCP server reported status degraded\./)
  assert.ok(!/still connecting/i.test(ownerMessage))
  const signal = await unknown.signal({ account: "work" })
  assert.equal(signal.state, "error")
  assert.ok(String(signal.reason).includes("reported status degraded"))
  assert.ok(!/still connecting/i.test(String(signal.reason)))
  assert.equal((await unknown.signal({ account: "personal" })).state, "ready")

  const redacted = providerFor(fakeHost({ status: { work: { status: "https://api.wisprflow.ai/status?token=secret-value" as never } }, signedIn: ["work", "personal"] })).provider
  const redactedSignal = await redacted.signal({ account: "work" })
  assert.equal(redactedSignal.state, "error")
  assert.ok(!String(redactedSignal.reason).includes("secret-value"))
  assert.ok(!/still connecting/i.test(String(redactedSignal.reason)))
  assert.equal((await redacted.signal({ account: "personal" })).state, "ready")
})

test("signal fetches host servers and activeConnection once when ready", async () => {
  let serverCalls = 0
  let connectionCalls = 0
  const host: Host = {
    tools: async () => [],
    servers: async () => {
      serverCalls += 1
      return [{ name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-work" }]
    },
    activeConnection: async () => {
      connectionCalls += 1
      return { type: "credential", id: "cred-work", label: "Wispr Flow (work)", method: "oauth" }
    },
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  const signal = await provider.signal({ account: "work" })
  assert.deepEqual(signal, {
    state: "ready",
    owner: { id: "wisprflow:credential:cred-work", label: "Wispr Flow (work)", verified: false },
    server: "wisprflow-work",
    credentials: [{ credentialID: "cred-work", active: true }],
  })
  assert.equal(serverCalls, 1)
  assert.equal(connectionCalls, 1)
})

test("needs_auth names /mcps and opencode mcp auth, and src never sends a person to /connect", async () => {
  const { provider } = providerFor(fakeHost({ status: { work: { status: "needs_auth" } }, signedIn: ["personal"] }))
  await assert.rejects(
    () => provider.owner({ account: "work" }),
    /NEEDS_SIGN_IN: the wisprflow-work MCP server needs a sign-in\. Next step: Open \/mcps, choose wisprflow-work and sign in, or run: opencode mcp auth wisprflow-work/,
  )
  const walk = (dir: string): string[] => {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full))
      else if (entry.name.endsWith(".ts")) out.push(full)
    }
    return out
  }
  for (const file of walk(join(process.cwd(), "src"))) {
    const text = readFileSync(file, "utf8").replaceAll("https://api.wisprflow.ai/connect/mcp", "")
    assert.equal(text.includes("/connect"), false, `${file} must not point to /connect`)
  }
})

test("a failed server is UNAVAILABLE with a redacted reason, and status says error", async () => {
  const { provider } = providerFor(fakeHost({ status: { work: { status: "failed", error: "the sign-in was refused at https://api.wisprflow.ai/callback?token=secret-value" } } }))
  const message = await provider
    .owner({ account: "work" })
    .then(() => "")
    .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  assert.match(message, /^UNAVAILABLE: /)
  assert.ok(!message.includes("secret-value"))
  const signal = await provider.signal({ account: "work" })
  assert.equal(signal.state, "error")
  assert.ok(!String(signal.reason).includes("secret-value"))
})

test("a server that is missing or disabled is UNAVAILABLE, and status reports it", async () => {
  const missing: Host = {
    tools: async () => [],
    servers: async () => [],
    activeConnection: async () => undefined,
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host: missing })
  assert.equal(await code(() => provider.owner({ account: "work" })), "UNAVAILABLE")
  assert.equal((await provider.signal({ account: "work" })).state, "error")
  const disabled = providerFor(fakeHost({ status: { work: { status: "disabled" } } })).provider
  assert.equal(await code(() => disabled.owner({ account: "work" })), "UNAVAILABLE")
})

test("a connected server with no search_meetings is UNAVAILABLE", async () => {
  const host: Host = {
    tools: async () => [],
    servers: async () => [{ name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-wisprflow-work" }],
    activeConnection: async () => ({ type: "credential", id: "cred-work", label: "Wispr Flow (work)", method: "oauth" }),
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  assert.equal(await code(() => provider.page({ account: "work", input: {}, now: NOW, call: call() })), "UNAVAILABLE")
})

test("a tool failure is UNAVAILABLE, with its first line redacted and no second line", async () => {
  const { provider } = providerFor(fakeHost({ fail: { work: "the tool failed at https://files.wisprflow.example/a.png?signature=fake-signature-123\nsecond line" } }))
  const message = await provider
    .page({ account: "work", input: { since: "2026-11-01" }, now: NOW, call: call() })
    .then(() => "")
    .catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
  assert.match(message, /^UNAVAILABLE: /)
  assert.ok(message.includes("https://files.wisprflow.example/a.png?signature=\u2026"))
  assert.ok(!message.includes("fake-signature-123"))
  assert.ok(!message.includes("second line"))
})

test("a read tool returning 401 or unauthorized maps to NEEDS_SIGN_IN with sign-in instructions", async () => {
  for (const reason of ["HTTP 401 Unauthorized", "request needs auth", "session needs sign-in"]) {
    const { provider } = providerFor(fakeHost({ fail: { work: reason } }))
    const error = await provider
      .page({ account: "work", input: { since: "2026-11-01" }, now: NOW, call: call() })
      .then(() => undefined, (caught: unknown) => caught)
    assert.ok(error instanceof SourceError, reason)
    assert.equal(error.code, "NEEDS_SIGN_IN", reason)
    assert.equal(error.next, "Open /mcps, choose wisprflow-work and sign in, or run: opencode mcp auth wisprflow-work", reason)
  }
})

test("a read tool returning 429 maps to RATE_LIMITED with optional clamped Retry-After seconds", async () => {
  const withoutHeader = providerFor(fakeHost({ fail: { work: "HTTP 429 Too Many Requests" } })).provider
  const errNoRetry = await withoutHeader
    .page({ account: "work", input: { since: "2026-11-01" }, now: NOW, call: call() })
    .then(() => undefined, (caught: unknown) => caught)
  assert.ok(errNoRetry instanceof SourceError)
  assert.equal(errNoRetry.code, "RATE_LIMITED")
  assert.equal(errNoRetry.retryAfterSec, undefined)

  for (const [reason, expected, waitText] of [
    ["rate limit exceeded\nRetry-After: 45", 45, "Wait 45 seconds,"],
    ["rate_limit_exceeded\nRetry-After: 1", 1, "Wait 1 second,"],
    ["HTTP 429 retry-after=0", 1, "Wait 1 second,"],
    ["too many requests; retry after 9999", 3600, "Wait 3600 seconds,"],
    ["status 429\nRetry-After: 5", 5, "Wait 5 seconds,"],
  ] as const) {
    const { provider } = providerFor(fakeHost({ fail: { work: reason } }))
    const error = await provider
      .page({ account: "work", input: { since: "2026-11-01" }, now: NOW, call: call() })
      .then(() => undefined, (caught: unknown) => caught)
    assert.ok(error instanceof SourceError, reason)
    assert.equal(error.code, "RATE_LIMITED", reason)
    assert.equal(error.retryAfterSec, expected, reason)
    assert.ok(error.next.startsWith(waitText), `${reason}: expected "${waitText}" in "${error.next}"`)
  }
})

test("stack-trace line numbers like :401: or :429: do not misclassify a generic tool failure", async () => {
  for (const reason of [
    "internal error\n    at handler (/app/client.js:401:12)",
    "internal error\n    at fetch (/app/client.js:429:5)",
  ]) {
    const { provider } = providerFor(fakeHost({ fail: { work: reason } }))
    const error = await provider
      .page({ account: "work", input: { since: "2026-11-01" }, now: NOW, call: call() })
      .then(() => undefined, (caught: unknown) => caught)
    assert.ok(error instanceof SourceError, reason)
    assert.equal(error.code, "UNAVAILABLE", reason)
    assert.equal(error.retryAfterSec, undefined, reason)
  }
})

test("a write tool failing with 401 or 429 stays UNAVAILABLE with no automatic retry guidance", async () => {
  for (const reason of ["HTTP 401 Unauthorized", "HTTP 429 Too Many Requests; Retry-After: 30"]) {
    const { provider } = providerFor(fakeHost({ writeFail: { work: reason } }))
    const error = await provider
      .call({ account: "work", tool: "add_to_meeting_notes", request: { meeting_id: "w-01", text: "## Notes" }, call: call() })
      .then(() => undefined, (caught: unknown) => caught)
    assert.ok(error instanceof SourceError, reason)
    assert.equal(error.code, "UNAVAILABLE", reason)
    assert.equal(error.retryAfterSec, undefined, reason)
    assert.match(error.next, /^Do not retry automatically:/)
  }
})

test("status never throws, even when the host cannot list its servers", async () => {
  const host: Host = {
    tools: async () => [],
    servers: async () => {
      throw new Error("the host is restarting")
    },
    activeConnection: async () => undefined,
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  const signal = await provider.signal({ account: "work" })
  assert.equal(signal.state, "error")
  assert.ok(String(signal.reason).includes("the host is restarting"))
})

test("the runtime the handlers use answers status with both aliases' owners", async () => {
  const runtime = runtimeFor()
  const answer = (await runtime.provider.signal({ account: "work" })) as { state: string; owner?: { id: string } }
  assert.equal(answer.state, "ready")
  assert.equal(answer.owner?.id, "wisprflow:credential:cred-work")
})

test("revoke clears only the targeted alias's cached owner without affecting other aliases", async () => {
  let activeWork: { type: "credential"; id: string; label: string; method: "key" | "oauth" | "external" } | undefined = { type: "credential", id: "cred-work", label: "Work User", method: "oauth" }
  const host: Host = {
    tools: async () => [],
    servers: async () => [
      { name: "wisprflow-work", status: { status: "connected" }, integrationID: "int-wisprflow-work" },
      { name: "wisprflow-personal", status: { status: "connected" }, integrationID: "int-wisprflow-personal" },
    ],
    activeConnection: async (integrationID: string) =>
      integrationID === "int-wisprflow-work" ? activeWork : { type: "credential", id: "cred-personal", label: "Personal User", method: "key" },
  }
  const provider = createProvider({ plugin: "wisprflow", packageName: "@we-the-rebel-alliance/wisprflow-plugin", host })
  await provider.probe({ account: "work" })
  await provider.probe({ account: "personal" })

  activeWork = undefined
  provider.revoke("work")
  const workInfo = await provider.accountInfo({ account: "work" })
  const personalInfo = await provider.accountInfo({ account: "personal" })
  assert.equal(workInfo.active, false)
  assert.equal(workInfo.label, undefined)
  assert.equal(personalInfo.active, true)
  assert.equal(personalInfo.label, "Personal User")
})

/** The call context the provider passes to the vendor tool; the fake ignores all but the signal. */
function call() {
  return { sessionID: "ses_test", agent: "build", messageID: "msg_test", id: "call_test", signal: new AbortController().signal, progress: async () => undefined }
}
