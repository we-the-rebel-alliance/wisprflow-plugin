/**
 * The provider client: Wispr Flow's MCP server, its tools and the sign-in OpenCode holds for each account.
 *
 * This is the only file that names a vendor address. The vendor's MCP server holds the credentials; OpenCode registers
 * one server per alias (`wisprflow`, `wisprflow-<alias>`) and keys OAuth by server, so this module only says which
 * server and tool belong to an alias, reads the sign-in through the public host APIs, and maps a failure to the
 * contract's error table. Nothing here keeps a token, a cache or a cursor: the consumer owns the cursor.
 */
import { randomUUID } from "node:crypto"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName, redactReason, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { probeResult, SourceError, type EventsListResult, type EventsOwner, type ProbeResult } from "@we-the-rebel-alliance/plugin-contract/events"
import { listEvents, meetingsList, resultData, SOURCE, type MeetingsList, type Search } from "./meetings.ts"
import type { McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { upcomingMeetings, type AgendaSnapshot } from "./calendar.ts"
import { foldersSnapshot, scratchpadSnapshot, seriesSnapshot, type ListSnapshot } from "./lists.ts"

/** Wispr Flow's MCP server, exactly this string: with a trailing slash its sign-in does not start. */
export const MCP_URL = "https://api.wisprflow.ai/connect/mcp"

/** The server's status, as OpenCode reports it. */
export interface ServerStatus {
  readonly status: "connected" | "pending" | "disabled" | "failed" | "needs_auth"
  readonly error?: string
}

/** One registered MCP server, as the host lists it. */
export interface ServerInfo {
  readonly name: string
  readonly status: ServerStatus
  readonly integrationID?: string
}

/** One host connection status, with the exact OpenCode 2.6.7 shape. */
interface ConnectionStatus {
  readonly status: "needs_auth"
  readonly message: string
  readonly url?: string
}

/** One credential connection, with the exact OpenCode 2.6.7 fields. */
interface CredentialConnectionInfo {
  readonly type: "credential"
  readonly id: string
  readonly label: string
  readonly method: "key" | "oauth" | "external"
  readonly status?: ConnectionStatus
  /** Experimental: the shared sign-in this credential belongs to, shared by every integration that uses it. Never a tenant. */
  readonly experimental?: {
    readonly identity?: string
  }
}

/** One environment connection, which has no credential id or method to bind a plan to. */
interface EnvironmentConnectionInfo {
  readonly type: "env"
  readonly name: string
  readonly status?: ConnectionStatus
}

/** The sign-in OpenCode 2.6.7 exposes for one integration: a credential or an environment connection. */
export type ConnectionInfo = CredentialConnectionInfo | EnvironmentConnectionInfo

/** The sign-in methods the host's credential connection carries. */
type CredentialMethod = CredentialConnectionInfo["method"]

/**
 * The stable host evidence a mutation preview captures and its commit rechecks. The mutable display label is not
 * binding evidence. OpenCode 2.6.7 exposes no credential revision and no tenant, so `tenant` is always null and no
 * verification of either is claimed; a shared sign-in from `experimental.identity` is recorded as itself, not a tenant.
 */
export interface AccountIdentity {
  readonly account: string
  readonly credentialID: string
  readonly credentialMethod: CredentialMethod
  readonly sharedSignIn: string | null
  readonly tenant: null
}

/** One tool the host has registered, including the vendor server's own. */
export interface ToolInfo {
  readonly id: string
  execute(input: unknown, context: unknown): Promise<unknown>
}

/** The host calls the provider reads. A real setup passes OpenCode's own; a test passes its own. */
export interface Host {
  tools(): Promise<readonly ToolInfo[]>
  servers(): Promise<readonly ServerInfo[]>
  activeConnection(integrationID: string): Promise<ConnectionInfo | undefined>
}

/** What the provider needs from one handler call: the vendor tool runs as this session and agent. */
interface CallContext {
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
  readonly signal: AbortSignal
  progress(update?: Readonly<Record<string, unknown>>): Promise<void>
}

/** One configured account's non-secret summary for `accounts_list`. */
export interface AccountListEntry {
  readonly account: string
  readonly server: string
  readonly integrationID?: string
  readonly credentialID?: string
  readonly label?: string
  readonly active: boolean
}

export interface Provider {
  /** One account's page of meetings, oldest first. */
  page(input: { readonly account: string; readonly input: unknown; readonly now: number; readonly call: CallContext }): Promise<EventsListResult>
  /** One account's meetings as the registry's `list` snapshot. */
  list(input: { readonly account: string; readonly input: Record<string, unknown>; readonly now: number; readonly call: CallContext }): Promise<MeetingsList>
  /** One account's upcoming meetings as the registry's `agenda` snapshot. */
  calendar(input: { readonly account: string; readonly now: number; readonly call: CallContext }): Promise<AgendaSnapshot>
  /** One account's folders as the registry's `list` snapshot. */
  folders(input: { readonly account: string; readonly now: number; readonly call: CallContext }): Promise<ListSnapshot>
  /** One account's Scratchpad notes as the registry's `list` snapshot. */
  scratchpad(input: { readonly account: string; readonly now: number; readonly call: CallContext }): Promise<ListSnapshot>
  /** One account's folder series rules as the registry's `list` snapshot. */
  series(input: { readonly account: string; readonly now: number; readonly call: CallContext }): Promise<ListSnapshot>
  /**
   * Run one of Wispr Flow's own tools for an account, as the calling session's agent. A write passes `verify`, which
   * runs after the host resolves the server and tool and before dispatch.
   */
  call(input: { readonly account: string; readonly tool: string; readonly request: Record<string, unknown>; readonly call: CallContext; readonly verify?: () => Promise<void> }): Promise<unknown>
  /** The signed-in owner of one account, and no content. */
  probe(input: { readonly account: string }): Promise<ProbeResult>
  /** The owner every page and probe names. */
  owner(input: { readonly account: string }): Promise<EventsOwner>
  /** One account's state for `status`; never throws. */
  signal(input: { readonly account: string }): Promise<AccountSignal>
  /** Non-secret account summary for `accounts_list`, without mutating active credentials. */
  accountInfo(input: { readonly account: string }): Promise<AccountListEntry>
  /** The stable host credential evidence for one alias, without content, a revision or an invented tenant. */
  identity(input: { readonly account: string }): Promise<AccountIdentity>
  /** Clear any cached per-alias state when an alias is disconnected/revoked, without affecting other aliases. */
  revoke(alias: string): void
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const SIGN_IN = (name: string) => `Open /mcps, choose ${name} and sign in, or run: opencode mcp auth ${name}`
const SERVER_UP = "Restart OpenCode; if the server stays missing, read the plugin's status for its next step."

/** One non-empty line for an owner's label: control characters become spaces, and it is cut to the contract's 200. */
function labelOf(value: string | undefined): string {
  const clean = (value ?? "").replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim()
  return clean === "" ? "Wispr Flow sign-in" : clean.slice(0, 200)
}

/**
 * One alias's registered server, or the contract error its state earns. One path answers both the owner read and the
 * vendor tool call, so the two can never disagree about what a state means. `retry` is the next step a failure names.
 */
async function serverFor(host: Host, name: string, retry: string): Promise<ServerInfo> {
  const server = (await host.servers()).find((entry) => entry.name === name)
  if (server === undefined) {
    throw new SourceError({ code: "UNAVAILABLE", what: `the ${name} MCP server is not registered`, next: SERVER_UP })
  }
  if (server.status.status === "needs_auth") {
    throw new SourceError({ code: "NEEDS_SIGN_IN", what: `the ${name} MCP server needs a sign-in`, next: SIGN_IN(name) })
  }
  if (server.status.status === "failed") {
    throw new SourceError({
      code: "UNAVAILABLE",
      what: `the ${name} MCP server could not connect: ${redactReason(server.status.error ?? "no reason given")}`,
      next: retry,
    })
  }
  if (server.status.status === "disabled") {
    throw new SourceError({ code: "UNAVAILABLE", what: `the ${name} MCP server is disabled`, next: `Enable ${name} in /mcps, or remove its disabled setting.` })
  }
  if (server.status.status === "pending") {
    throw new SourceError({ code: "UNAVAILABLE", what: `the ${name} MCP server is still connecting`, next: "Ask again in a few seconds." })
  }
  if (server.status.status !== "connected") {
    throw new SourceError({ code: "UNAVAILABLE", what: `the ${name} MCP server reported status ${redactReason(String(server.status.status))}`, next: retry })
  }
  return server
}

/**
 * OpenCode's sign-in for one alias's server, in the exact 2.6.7 connection shape. The owner is unverified and says so:
 * Wispr Flow names no account, so its id is the credential's stable id and its label is display-only. The label is
 * mutable, so it is never part of the binding. The credential method and any shared sign-in are stable host evidence;
 * OpenCode exposes no credential revision and no tenant, so no verified tenant or revision is inferred or invented.
 * A credential connection without its id or method is unavailable proof, so it is refused as no complete sign-in.
 */
interface OwnerDetails {
  readonly owner: EventsOwner
  readonly credentialID: string
  readonly credentialMethod: CredentialMethod
  readonly sharedSignIn: string | null
}

const CREDENTIAL_METHODS = ["key", "oauth", "external"] as const

async function ownerDetails(host: Host, name: string): Promise<OwnerDetails> {
  const server = await serverFor(host, name, "Check your network, then read the plugin's status.")
  const connection = server.integrationID === undefined ? undefined : await host.activeConnection(server.integrationID).catch(() => undefined)
  if (connection?.type !== "credential" || typeof connection.id !== "string" || connection.id.trim() === "") {
    throw new SourceError({ code: "NEEDS_SIGN_IN", what: `OpenCode holds no ${name} sign-in`, next: SIGN_IN(name) })
  }
  if (typeof connection.method !== "string" || !(CREDENTIAL_METHODS as readonly string[]).includes(connection.method)) {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: `OpenCode holds no complete ${name} sign-in: the credential method is unavailable`,
      next: SIGN_IN(name),
    })
  }
  const rawShared = connection.experimental?.identity
  if (rawShared !== undefined && typeof rawShared !== "string") {
    throw new SourceError({
      code: "NEEDS_SIGN_IN",
      what: `OpenCode holds no complete ${name} sign-in: the shared sign-in identity is malformed`,
      next: SIGN_IN(name),
    })
  }
  const sharedSignIn = typeof rawShared === "string" && rawShared.trim() !== "" ? rawShared.trim() : null
  return {
    owner: { id: `wisprflow:credential:${encodeURIComponent(connection.id)}`, label: labelOf(connection.label), verified: false },
    credentialID: connection.id,
    credentialMethod: connection.method as CredentialMethod,
    sharedSignIn,
  }
}

async function ownerFor(host: Host, name: string): Promise<EventsOwner> {
  return (await ownerDetails(host, name)).owner
}

/** The vendor tools that change state: an error after dispatch leaves the outcome uncertain, never retried. */
const WRITE_TOOLS = new Set([
  "add_to_meeting_notes",
  "edit_meeting_notes",
  "create_folder",
  "rename_folder",
  "add_meeting_to_folder",
  "remove_meeting_from_folder",
  "add_series_to_folder",
  "stop_adding_series_to_folder",
])

/** What a write failure tells the person to do: its outcome may be unknown, so no automatic retry. */
const WRITE_FAILED_NEXT = "Do not retry automatically: the change may or may not have been applied. Check the folder, meeting or rule state, then ask the person before a new preview."

/** Errors from read tools that indicate the server sign-in is missing or rejected. */
const AUTH_ERROR = /needs? (?:auth|sign-in)|needs_sign_in|unauthori[sz]ed|(?<!:)\b401\b(?!:)/i
/** Errors from read tools that indicate the provider asked the caller to slow down. */
const RATE_LIMIT_ERROR = /(?<!:)\b429\b(?!:)|too many requests|rate[-_ ]limit/i
/** Optional Retry-After delay in seconds inside a rate-limit error message. */
const RETRY_AFTER = /retry[- ]after[:= ]+(\d+)/i

/** One vendor tool this plugin reads or writes through, and the account it runs as. */
function toolFor(host: Host, name: string, call: CallContext, tool: string, verify?: () => Promise<void>, mcpAllowance?: McpActionAllowance): Search {
  let found: ToolInfo | undefined
  return async (input) => {
    call.signal.throwIfAborted()
    await serverFor(host, name, "Call again; if it keeps failing, read the plugin's status.")
    found ??= (await host.tools()).find((entry) => entry.id === `${name}_${tool}`)
    if (found === undefined) {
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `the ${name} MCP server lists no ${tool}`,
        next: "A policy or an account setting may turn the server's tools off; check the plugin's status.",
      })
    }
    if (verify !== undefined) {
      await verify()
      call.signal.throwIfAborted()
    }
    const innerId = `call_${randomUUID()}`
    const release = mcpAllowance?.dispatch(innerId, toolAction(name, tool))
    try {
      const result = await found.execute(input, {
        sessionID: call.sessionID,
        agent: call.agent,
        messageID: call.messageID,
        id: innerId,
        signal: call.signal,
        progress: call.progress,
      })
      return resultData(result as { readonly output?: unknown; readonly content?: unknown })
    } catch (error) {
      if (call.signal.aborted || error instanceof SourceError) throw error
      const raw = reasonOf(error)
      const line = redactReason(raw.split(/\r?\n/, 1)[0] ?? "no reason given")
      if (WRITE_TOOLS.has(tool)) {
        throw new SourceError({
          code: "UNAVAILABLE",
          what: `${tool} failed: ${line}`,
          next: WRITE_FAILED_NEXT,
        })
      }
      if (AUTH_ERROR.test(raw)) {
        throw new SourceError({
          code: "NEEDS_SIGN_IN",
          what: `the ${name} MCP server needs a sign-in`,
          next: SIGN_IN(name),
        })
      }
      if (RATE_LIMIT_ERROR.test(raw)) {
        const match = RETRY_AFTER.exec(raw)
        const retryAfterSec = match === null ? undefined : Math.min(3600, Math.max(1, Number.parseInt(match[1] ?? "1", 10)))
        throw new SourceError({
          code: "RATE_LIMITED",
          what: `${tool} was rate limited: ${line}`,
          next:
            retryAfterSec === undefined
              ? "Wait a minute, then retry with fewer, narrower calls."
              : `Wait ${retryAfterSec} second${retryAfterSec === 1 ? "" : "s"}, then retry with fewer, narrower calls.`,
          ...(retryAfterSec === undefined ? {} : { retryAfterSec }),
        })
      }
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `${tool} failed: ${line}`,
        next: "Call again; if it keeps failing, read the plugin's status.",
      })
    } finally {
      release?.()
    }
  }
}

/** The one vendor tool `events_list` reads through, and the account it runs as. */
const searcherFor = (host: Host, name: string, call: CallContext, mcpAllowance?: McpActionAllowance): Search => toolFor(host, name, call, "search_meetings", undefined, mcpAllowance)

/**
 * The provider for `plugin`, whose id binds every cursor, and `packageName`, which every page names. `host` is the
 * public API the plugin runs against.
 */
export function createProvider(options: { readonly plugin: string; readonly packageName: string; readonly host: Host; readonly mcpAllowance?: McpActionAllowance }): Provider {
  const nameOf = (account: string) => accountName(options.plugin, account)
  const knownOwners = new Map<string, EventsOwner>()

  return {
    async owner({ account }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return owner
    },

    async page({ account, input, now, call }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return listEvents(searcherFor(options.host, nameOf(account), call, options.mcpAllowance), owner, account, options.packageName, input, now)
    },

    async list({ account, input, now, call }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return meetingsList(searcherFor(options.host, nameOf(account), call, options.mcpAllowance), account, input, now)
    },

    async calendar({ account, now, call }) {
      return upcomingMeetings(toolFor(options.host, nameOf(account), call, "list_upcoming_meetings", undefined, options.mcpAllowance), account, now)
    },

    async folders({ account, now, call }) {
      return foldersSnapshot(toolFor(options.host, nameOf(account), call, "list_folders", undefined, options.mcpAllowance), account, now)
    },

    async scratchpad({ account, now, call }) {
      return scratchpadSnapshot(toolFor(options.host, nameOf(account), call, "search_scratchpad_notes", undefined, options.mcpAllowance), account, now)
    },

    async series({ account, now, call }) {
      return seriesSnapshot(toolFor(options.host, nameOf(account), call, "list_series_rules", undefined, options.mcpAllowance), account, now)
    },

    async call({ account, tool, request, call: context, verify }) {
      return toolFor(options.host, nameOf(account), context, tool, verify, options.mcpAllowance)(request)
    },

    async probe({ account }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return probeResult({ source: SOURCE, account, owner })
    },

    async signal({ account }) {
      const name = nameOf(account)
      try {
        const details = await ownerDetails(options.host, name)
        knownOwners.set(account, details.owner)
        return {
          state: "ready",
          owner: details.owner,
          server: name,
          credentials: [{ credentialID: details.credentialID, active: true }],
        }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") return { state: "needs_sign_in", server: name }
        const raw = reasonOf(error)
        if (/is still connecting/i.test(raw)) return { state: "error", server: name, reason: "the server is still connecting" }
        return { state: "error", server: name, reason: redactReason(raw) }
      }
    },

    async identity({ account }) {
      const details = await ownerDetails(options.host, nameOf(account))
      return {
        account,
        credentialID: details.owner.id,
        credentialMethod: details.credentialMethod,
        sharedSignIn: details.sharedSignIn,
        tenant: null,
      }
    },

    async accountInfo({ account }) {
      const serverName = nameOf(account)
      const server = (await options.host.servers().catch(() => [])).find((entry) => entry.name === serverName)
      const integrationID = typeof server?.integrationID === "string" && server.integrationID !== "" ? server.integrationID : undefined
      const connection = integrationID === undefined ? undefined : await options.host.activeConnection(integrationID).catch(() => undefined)
      const credential = connection?.type === "credential" ? connection : undefined
      const credentialID = typeof credential?.id === "string" && credential.id !== "" ? credential.id : undefined
      const cached = knownOwners.get(account)
      const label = credentialID !== undefined ? labelOf(credential?.label) : cached?.label
      const active = server?.status.status === "connected" && credentialID !== undefined
      return {
        account,
        server: serverName,
        ...(integrationID === undefined ? {} : { integrationID }),
        ...(credentialID === undefined ? {} : { credentialID }),
        ...(label === undefined ? {} : { label }),
        active,
      }
    },

    revoke(alias: string) {
      knownOwners.delete(alias)
    },
  }
}
