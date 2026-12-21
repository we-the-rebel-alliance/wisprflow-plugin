/**
 * The provider client: Wispr Flow's MCP server, its tools and the sign-in OpenCode holds for each account.
 *
 * This is the only file that names a vendor address. The vendor's MCP server holds the credentials; OpenCode registers
 * one server per alias (`wisprflow`, `wisprflow-<alias>`) and keys OAuth by server, so this module only says which
 * server and tool belong to an alias, reads the sign-in through the public host APIs, and maps a failure to the
 * contract's error table. Nothing here keeps a token, a cache or a cursor: the consumer owns the cursor.
 */
import { accountName, redactReason, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { probeResult, SourceError, type EventsListResult, type EventsOwner, type ProbeResult } from "@we-the-rebel-alliance/plugin-contract/events"
import { listEvents, meetingsList, resultData, SOURCE, type MeetingsList, type Search } from "./meetings.ts"
import { upcomingMeetings, type AgendaSnapshot } from "./calendar.ts"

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

/** The sign-in OpenCode holds for one integration: a credential, with a stable id and a display label. */
export interface ConnectionInfo {
  readonly type: string
  readonly id?: string
  readonly label?: string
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
  /** Run one of Wispr Flow's own tools for an account, as the calling session's agent. */
  call(input: { readonly account: string; readonly tool: string; readonly request: Record<string, unknown>; readonly call: CallContext }): Promise<unknown>
  /** The signed-in owner of one account, and no content. */
  probe(input: { readonly account: string }): Promise<ProbeResult>
  /** The owner every page and probe names. */
  owner(input: { readonly account: string }): Promise<EventsOwner>
  /** One account's state for `status`; never throws. */
  signal(input: { readonly account: string }): Promise<AccountSignal>
  /** Non-secret account summary for `accounts_list`, without mutating active credentials. */
  accountInfo(input: { readonly account: string }): Promise<AccountListEntry>
  /** Clear any cached per-alias state when an alias is disconnected/revoked, without affecting other aliases. */
  revoke(alias: string): void
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const SIGN_IN = (name: string) => `Run /connect and sign the ${name} MCP server in, then try again.`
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
  if (server.status.status !== "connected") {
    throw new SourceError({ code: "UNAVAILABLE", what: `the ${name} MCP server is still connecting`, next: "Call again in a few seconds." })
  }
  return server
}

/**
 * OpenCode's sign-in for one alias's server. The owner is unverified and says so: Wispr Flow names no account, so its
 * id is always the credential's own id, which a new sign-in changes, and its label, for display only, the credential's
 * label. A label does not identify a connection and can be renamed, so it never becomes the id.
 */
async function ownerFor(host: Host, name: string): Promise<EventsOwner> {
  const server = await serverFor(host, name, "Check your network, then read the plugin's status.")
  const connection = server.integrationID === undefined ? undefined : await host.activeConnection(server.integrationID).catch(() => undefined)
  if (connection?.type !== "credential" || typeof connection.id !== "string" || connection.id === "") {
    throw new SourceError({ code: "NEEDS_SIGN_IN", what: `OpenCode holds no ${name} sign-in`, next: SIGN_IN(name) })
  }
  return { id: `wisprflow:credential:${encodeURIComponent(connection.id)}`, label: labelOf(connection.label), verified: false }
}

/** One vendor tool this plugin reads or writes through, and the account it runs as. */
function toolFor(host: Host, name: string, call: CallContext, tool: string): Search {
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
    try {
      const result = await found.execute(input, {
        sessionID: call.sessionID,
        agent: call.agent,
        messageID: call.messageID,
        id: call.id,
        signal: call.signal,
        progress: call.progress,
      })
      return resultData(result as { readonly output?: unknown; readonly content?: unknown })
    } catch (error) {
      if (call.signal.aborted || error instanceof SourceError) throw error
      const line = redactReason(reasonOf(error).split(/\r?\n/, 1)[0] ?? "no reason given")
      throw new SourceError({
        code: "UNAVAILABLE",
        what: `${tool} failed: ${line}`,
        next: "Call again; if it keeps failing, read the plugin's status.",
      })
    }
  }
}

/** The one vendor tool `events_list` reads through, and the account it runs as. */
const searcherFor = (host: Host, name: string, call: CallContext): Search => toolFor(host, name, call, "search_meetings")

/**
 * The provider for `plugin`, whose id binds every cursor, and `packageName`, which every page names. `host` is the
 * public API the plugin runs against.
 */
export function createProvider(options: { readonly plugin: string; readonly packageName: string; readonly host: Host }): Provider {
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
      return listEvents(searcherFor(options.host, nameOf(account), call), owner, account, options.packageName, input, now)
    },

    async list({ account, input, now, call }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return meetingsList(searcherFor(options.host, nameOf(account), call), account, input, now)
    },

    async calendar({ account, now, call }) {
      return upcomingMeetings(toolFor(options.host, nameOf(account), call, "list_upcoming_meetings"), account, now)
    },

    async call({ account, tool, request, call: context }) {
      return toolFor(options.host, nameOf(account), context, tool)(request)
    },

    async probe({ account }) {
      const owner = await ownerFor(options.host, nameOf(account))
      knownOwners.set(account, owner)
      return probeResult({ source: SOURCE, account, owner })
    },

    async signal({ account }) {
      const name = nameOf(account)
      try {
        const owner = await ownerFor(options.host, name)
        knownOwners.set(account, owner)
        return { state: "ready", owner }
      } catch (error) {
        if (error instanceof SourceError && error.code === "NEEDS_SIGN_IN") return { state: "needs_sign_in" }
        return { state: "error", reason: redactReason(reasonOf(error)) }
      }
    },

    async accountInfo({ account }) {
      const serverName = nameOf(account)
      const server = (await options.host.servers().catch(() => [])).find((entry) => entry.name === serverName)
      const integrationID = typeof server?.integrationID === "string" && server.integrationID !== "" ? server.integrationID : undefined
      const connection = integrationID === undefined ? undefined : await options.host.activeConnection(integrationID).catch(() => undefined)
      const credentialID = connection?.type === "credential" && typeof connection.id === "string" && connection.id !== "" ? connection.id : undefined
      const cached = knownOwners.get(account)
      const label = credentialID !== undefined ? labelOf(connection?.label) : cached?.label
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
