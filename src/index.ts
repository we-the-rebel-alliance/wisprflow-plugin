/**
 * The plugin's one entry: `Plugin.define({ id, setup })`, the host gate, the accounts, the skills and one `register` call.
 *
 * `register` wires doors 1 to 3 from `handlers`, resolves accounts, generates the access rules and builds the one bus
 * writer from the manifest's events; it does not register skills, so `readSkills` reads `skills/<name>/SKILL.md` and
 * `registerSkills` adds them. This file never calls `ctx.tool`, `ctx.rpc` or `ctx.permission` itself; the host
 * functions it passes to the provider are reads (`ctx.tool.list`, `ctx.mcp.list`, the active sign-in), not door code.
 */
import { Plugin } from "@opencode/plugin"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { assertHost, createMcpActionAllowance, register, type HostRegistration } from "@we-the-rebel-alliance/plugin-contract/register"
import { registerMcpAccounts } from "./accounts.ts"
import { handlersFor } from "./handlers/index.ts"
import { manifest, packageName, version } from "./manifest.ts"
import { createProvider, type ConnectionInfo, type Host, type ServerInfo, type ToolInfo } from "./provider/client.ts"
import { readSkills, registerSkills } from "./skills.ts"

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
    const mcpAllowance = createMcpActionAllowance({
      plugin: manifest.plugin.name,
      aliases: plan.value.accounts.map((account) => account.alias),
      manifest,
      routes: {
        add_to_meeting_notes: "wisprflow.notes-append",
        edit_meeting_notes: "wisprflow.notes-edit",
        create_folder: "wisprflow.folder-create",
        rename_folder: "wisprflow.folder-rename",
        add_meeting_to_folder: "wisprflow.folder-add-meeting",
        remove_meeting_from_folder: "wisprflow.folder-remove-meeting",
        add_series_to_folder: "wisprflow.folder-add-series",
        stop_adding_series_to_folder: "wisprflow.folder-remove-series",
      },
    })
    const provider = createProvider({ plugin: manifest.plugin.name, packageName, host, mcpAllowance })
    const accountRegistration = await registerMcpAccounts(context, manifest, options, {
      onRevoke: (alias) => provider.revoke(alias),
    })

    const handlers = handlersFor({
      plugin: manifest.plugin.name,
      packageName,
      manifest,
      version,
      hostVersion: context.app.version,
      accounts: plan.value.accounts,
      accountProblems: accountRegistration.problems,
      provider,
      clock: Date.now,
    })

    const registration = await (hostRegister ?? register)(context, manifest, handlers, { telemetry: { version }, mcpGuard: mcpAllowance })
    const skillRegistration = await registerSkills(context, skills)
    return async () => {
      await accountRegistration.dispose()
      await skillRegistration.dispose()
      await registration.dispose()
    }
  },
})
