/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, the skills and one `register` call.
 *
 * `register` wires doors 1 to 3 from `handlers`, resolves accounts, generates the access rules and builds the one bus
 * writer from the manifest's events; it does not register skills, so `readSkills` reads `skills/<name>/SKILL.md` and
 * `registerSkills` adds them. This file never calls `ctx.tool`, `ctx.rpc` or `ctx.permission` itself; the host
 * functions it passes to the provider are reads (`ctx.tool.list`, `ctx.mcp.list`, the active sign-in), not door code.
 */
import { Plugin } from "@opencode/plugin"
import {
  accountsOf,
  accountStatuses,
  createQuietSurface,
  hasConnectedAccount,
  type AccountSignal,
  type QuietSurface,
} from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  assertHost,
  createMcpActionAllowance,
  register,
  type HostRegistration,
  type McpActionAllowance,
} from "@we-the-rebel-alliance/plugin-contract/register"
import { registerMcpAccounts } from "./accounts.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { createProvider, type ConnectionInfo, type Host, type ServerInfo, type ToolInfo } from "./provider/client.ts"
import { readSkills, registerSkills } from "./skills.ts"

const ACTION_ROUTES = {
  add_to_meeting_notes: "wisprflow.notes-append",
  edit_meeting_notes: "wisprflow.notes-edit",
  create_folder: "wisprflow.folder-create",
  rename_folder: "wisprflow.folder-rename",
  add_meeting_to_folder: "wisprflow.folder-add-meeting",
  remove_meeting_from_folder: "wisprflow.folder-remove-meeting",
  add_series_to_folder: "wisprflow.folder-add-series",
  stop_adding_series_to_folder: "wisprflow.folder-remove-series",
} as const

/** Wrap `createMcpActionAllowance` so dynamically added account aliases receive action-allowance tracking immediately. */
function dynamicMcpAllowance(getAliases: () => readonly string[]): McpActionAllowance {
  let cachedKey = ""
  let cached: McpActionAllowance | undefined
  const current = (): McpActionAllowance => {
    const aliases = getAliases()
    const key = JSON.stringify([...aliases].sort())
    if (cached === undefined || key !== cachedKey) {
      cachedKey = key
      cached = createMcpActionAllowance({
        plugin: manifest.plugin.name,
        aliases,
        manifest,
        routes: ACTION_ROUTES,
      })
    }
    return cached
  }
  return {
    dispatch: (callId, action) => current().dispatch(callId, action),
    allows: (callId, action) => current().allows(callId, action),
    routeFor: (actionOrTool) => current().routeFor(actionOrTool),
    get actions() {
      return current().actions
    },
  }
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(context, hostRegister?: HostRegistration["register"]) {
    assertHost(context, manifest)

    const options = context.options ?? {}
    const plan = accountsOf(manifest, options)
    if (!plan.ok) throw new Error(`OPTIONS_INVALID: ${plan.problems.join("; ")}. Next step: fix the plugin's accounts option.`)

    // Read before the synchronous transform: a broken file fails setup instead of leaving the plugin without its skills.
    const skills = readSkills()

    // The vendor's MCP server holds the credentials: one server per alias, named <plugin> or <plugin>-<alias>.
    const host: Host = {
      tools: async () => (await context.tool.list()) as unknown as readonly ToolInfo[],
      servers: async () => (await context.mcp.list()).data as unknown as readonly ServerInfo[],
      activeConnection: async (integrationID) => (await context.integration.connection.active(integrationID)) as ConnectionInfo | undefined,
    }
    let liveAliases = () => plan.value.accounts.map((account) => account.alias)
    const mcpAllowance = dynamicMcpAllowance(() => liveAliases())
    const provider = createProvider({ plugin: manifest.plugin.name, packageName, host, mcpAllowance })

    let skillSurface: QuietSurface | undefined
    const readStatuses = async () => {
      const profiles = accountRegistration.profiles()
      const signals: Record<string, AccountSignal> = {}
      const perAlias = await Promise.all(profiles.map(async (account) => [account.alias, await provider.signal({ account: account.alias })] as const))
      for (const [alias, signal] of perAlias) signals[alias] = signal
      return accountStatuses(profiles, signals)
    }
    const syncSkills = async () => {
      if (skillSurface === undefined) return
      await skillSurface.setConnected(hasConnectedAccount(await readStatuses()))
    }

    const accountRegistration = await registerMcpAccounts(context, manifest, options, {
      onRevoke: (alias) => provider.revoke(alias),
      onStatusChange: () => syncSkills(),
    })
    liveAliases = () => accountRegistration.profiles().map((account) => account.alias)

    const handlers = handlersFor({
      plugin: manifest.plugin.name,
      packageName,
      manifest,
      version,
      hostVersion: context.app.version,
      accounts: accountRegistration.profiles(),
      getAccounts: () => accountRegistration.profiles(),
      onStatusChange: async (accounts) => {
        if (skillSurface === undefined) return
        await skillSurface.setConnected(hasConnectedAccount(accounts))
      },
      accountsAdd: (input) => accountRegistration.add(input),
      accountsRemove: (input) => accountRegistration.remove(input),
      accountProblems: accountRegistration.problems,
      provider,
      clock: Date.now,
    })

    const registration = await (hostRegister ?? register)(context, manifest, handlers, {
      telemetry: { version },
      mcpGuard: mcpAllowance,
      getAccounts: () => accountRegistration.profiles(),
    })

    skillSurface = await createQuietSurface({
      connected: hasConnectedAccount(await readStatuses()),
      register: async () => {
        const reg = await registerSkills(context, skills)
        return () => reg.dispose()
      },
    })

    return async () => {
      await accountRegistration.dispose()
      await skillSurface.dispose()
      await registration.dispose()
    }
  },
})
