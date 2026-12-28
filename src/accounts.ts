/**
 * The account wiring for the `mcp` mechanism: one vendor MCP server per alias, through the contract's dynamic accounts
 * manager, plus `options.oauth` validation, per-alias disconnect/revoke cleanup and status-change notifications so
 * disconnecting one alias clears only that alias's state and updates quiet skill registration.
 *
 * OpenCode holds the credentials and keys OAuth per MCP server. This module supplies the server config the vendor
 * needs, named `<plugin>` for `default` and `<plugin>-<alias>` for every other alias. Dynamic accounts persist under
 * `"accounts.dynamic.v1"` in `ctx.storage`. A transform that throws is recorded in `problems` for `status`; it never
 * takes the plugin down.
 */
import {
  accountName,
  createDynamicAccountsManager,
  oauthClientOptions,
  openCodeOAuthConfig,
  type AccountProfile,
  type AccountsRegistration,
  type AccountStorage,
  type DynamicAccountAddInput,
  type DynamicAccountAddOutput,
  type DynamicAccountRemoveInput,
  type DynamicAccountRemoveOutput,
  type DynamicAccountResult,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { MCP_URL } from "./provider/client.ts"

/** The context part registration needs: the two transforms, storage, plus optional reload and event listeners. */
export interface AccountsContext {
  readonly storage: AccountStorage
  readonly integration: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly connection?: {
      readonly active: (integrationID: string) => Promise<{ readonly type: string; readonly id?: string; readonly label?: string } | undefined>
    }
  }
  readonly mcp: {
    readonly transform: (callback: (editor: unknown) => void) => Promise<unknown>
    readonly reload?: (() => Promise<unknown>) | undefined
    readonly list?: () => Promise<{
      readonly data: readonly {
        readonly name: string
        readonly status: { readonly status: string; readonly error?: string }
        readonly integrationID?: string
      }[]
    }>
  }
  readonly event?: {
    readonly subscribe: (options: {
      readonly types?: readonly ("integration.updated" | "mcp.status.changed" | "credential.updated" | "credential.switched")[]
      readonly signal?: AbortSignal
    }) => AsyncIterable<unknown>
  } | undefined
}

/** Account registration result with dynamic account management, per-alias revoke cleanup and lifecycle disposal. */
export interface WisprFlowAccountsRegistration extends AccountsRegistration {
  profiles(): readonly AccountProfile[]
  add(input?: DynamicAccountAddInput): Promise<DynamicAccountResult<DynamicAccountAddOutput>>
  remove(input: DynamicAccountRemoveInput): Promise<DynamicAccountResult<DynamicAccountRemoveOutput>>
  revoke(alias: string): Promise<void>
  dispose(): Promise<void>
}

interface RegisterHooks {
  readonly onRevoke?: (alias: string) => void | Promise<void>
  readonly onStatusChange?: () => void | Promise<void>
}

/** Hard execution deadline in milliseconds for each vendor MCP tool call. */
const EXECUTION_TIMEOUT_MS = 120_000

const WATCHED_EVENTS = ["integration.updated", "mcp.status.changed", "credential.updated", "credential.switched"] as const

/** Register one MCP server per alias, wire dynamic accounts and per-alias revoke cleanup, and return what was registered. */
export async function registerMcpAccounts(
  context: AccountsContext,
  manifest: Manifest,
  options: Readonly<Record<string, unknown>>,
  hooks: RegisterHooks = {},
): Promise<WisprFlowAccountsRegistration> {
  const oauthChecked = oauthClientOptions(options)
  if (!oauthChecked.ok) {
    throw new Error(`OPTIONS_INVALID: ${oauthChecked.problems.join("; ")}. Next step: fix options.oauth.`)
  }
  // Forward the validated oauth options (including clientId when provided) so providers read client metadata from the document.
  const oauth = oauthChecked.value === undefined ? {} : openCodeOAuthConfig(oauthChecked.value)

  const manager = createDynamicAccountsManager(context, {
    manifest,
    options,
    server: (_account, _name) => ({ type: "remote", url: MCP_URL, oauth, timeout: { execution: EXECUTION_TIMEOUT_MS } }),
  })
  const registration = await manager.sync()

  const lastState = new Map<string, { readonly connected: boolean; readonly credentialID?: string }>()
  const currentAliases = () => manager.profiles().map((account) => account.alias)
  const aliasForServer = (serverName: string): string | undefined =>
    currentAliases().find((alias) => accountName(manifest.plugin.name, alias) === serverName)

  const revoke = async (alias: string): Promise<void> => {
    if (!currentAliases().includes(alias)) return
    lastState.delete(alias)
    await hooks.onRevoke?.(alias)
  }

  const checkAlias = async (alias: string): Promise<void> => {
    if (context.mcp.list === undefined) return
    const serverName = accountName(manifest.plugin.name, alias)
    const entry = (await context.mcp.list().catch(() => undefined))?.data.find((item) => item.name === serverName)
    if (entry === undefined) return
    const connected = entry.status.status === "connected"
    let credentialID: string | undefined
    if (entry.integrationID !== undefined && context.integration.connection !== undefined) {
      const active = await context.integration.connection.active(entry.integrationID).catch(() => undefined)
      if (active?.type === "credential" && typeof active.id === "string" && active.id !== "") {
        credentialID = active.id
      }
    }
    const previous = lastState.get(alias)
    lastState.set(alias, { connected, ...(credentialID === undefined ? {} : { credentialID }) })
    if (previous === undefined) return
    const disconnected = previous.connected && (entry.status.status === "needs_auth" || !connected)
    const credentialDropped = previous.credentialID !== undefined && credentialID === undefined
    const credentialReplaced = previous.credentialID !== undefined && credentialID !== undefined && previous.credentialID !== credentialID
    if (disconnected || credentialDropped || credentialReplaced) {
      await hooks.onRevoke?.(alias)
    }
    if (previous.connected !== connected) {
      await hooks.onStatusChange?.()
    }
  }

  const stopped = new AbortController()
  let watchTask: Promise<void> | undefined
  const subscribe = context.event?.subscribe
  if (subscribe !== undefined && context.mcp.list !== undefined) {
    watchTask = (async () => {
      try {
        for (const alias of currentAliases()) {
          if (stopped.signal.aborted) break
          await checkAlias(alias).catch(() => undefined)
        }
        for await (const event of subscribe({ types: [...WATCHED_EVENTS], signal: stopped.signal })) {
          if (stopped.signal.aborted) break
          const fired = event as { readonly type?: string; readonly data?: { readonly server?: string } }
          if (fired.type === "mcp.status.changed" && fired.data?.server !== undefined) {
            const alias = aliasForServer(fired.data.server)
            if (alias !== undefined) await checkAlias(alias).catch(() => undefined)
            continue
          }
          for (const alias of currentAliases()) {
            if (stopped.signal.aborted) break
            await checkAlias(alias).catch(() => undefined)
          }
        }
      } catch {
        // Subscription errors never break plugin lifecycle.
      }
    })()
  }

  return {
    ...registration,
    profiles: () => manager.profiles(),
    async add(input) {
      const result = await manager.add(input)
      if (result.ok) {
        await hooks.onStatusChange?.()
      }
      return result
    },
    async remove(input) {
      const result = await manager.remove(input)
      if (result.ok) {
        lastState.delete(result.value.alias)
        await hooks.onRevoke?.(result.value.alias)
        await hooks.onStatusChange?.()
      }
      return result
    },
    revoke,
    async dispose() {
      stopped.abort()
      await watchTask?.catch(() => undefined)
    },
  }
}
