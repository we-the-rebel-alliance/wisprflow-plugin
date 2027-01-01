/**
 * A Host over the fixture's mutable state for the embedded OpenCode 2.6.7 callback tests.
 *
 * The provider calls every vendor tool through this host, exactly as `src/provider/client.ts` calls the host in
 * production. Each execution is recorded as an attempt with its alias, server, tool and caller arguments; the fixture
 * adapter records a separate effect only when a valid mutation changed state. The server list includes the two static
 * fixture aliases and a signed-out `fixturetemp` entry so the dynamic account proof can inspect the complete alias list.
 */
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { SyntheticEffectInput } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.ts"
import type { ConnectionInfo, Host, ServerInfo, ToolInfo } from "../../src/provider/client.ts"
import { WISPRFLOW_FIXTURE_ALIASES, callWisprFlowMcp, createFixtureState, WISPRFLOW_MCP_TOOLS, type FixtureState } from "./synthetic-fixture.ts"

type Alias = (typeof WISPRFLOW_FIXTURE_ALIASES)[number]

export interface FixtureAttempt {
  readonly alias: string
  readonly server: string
  readonly tool: string
  readonly input: unknown
  ok: boolean
  error?: string | undefined
}

export interface FixtureEffectRecord {
  readonly alias: string
  readonly tool: string
  readonly input: unknown
  readonly effect: SyntheticEffectInput
}

export interface FixtureHost {
  readonly host: Host
  readonly state: FixtureState
  readonly calls: FixtureAttempt[]
  readonly searches: { readonly alias: string; readonly input: unknown }[]
  readonly effects: FixtureEffectRecord[]
  resetState(): void
  resetEvidence(): void
}

export interface FixtureHostOptions {
  readonly state?: FixtureState
  readonly credentials?: Partial<Record<Alias, string>>
}

export function createFixtureHost(options: FixtureHostOptions = {}): FixtureHost {
  const state = options.state ?? createFixtureState()
  const credentialIds: Record<Alias, string> = {
    work: options.credentials?.work ?? "synthetic-wisprflow-work",
    personal: options.credentials?.personal ?? "synthetic-wisprflow-personal"
  }
  const calls: FixtureAttempt[] = []
  const searches: { readonly alias: string; readonly input: unknown }[] = []
  const effects: FixtureEffectRecord[] = []
  const cloneInput = (value: unknown): unknown => {
    try {
      return structuredClone(value)
    } catch {
      return value
    }
  }
  const serverOf = (alias: string) => accountName(manifest.plugin.name, alias)
  const fixtureTools: readonly ToolInfo[] = WISPRFLOW_FIXTURE_ALIASES.flatMap((alias) =>
    WISPRFLOW_MCP_TOOLS.map((tool) => ({
      id: `${serverOf(alias)}_${tool.name}`,
      async execute(input: unknown): Promise<unknown> {
        const inputValue = cloneInput(input)
        const attempt: FixtureAttempt = {
          alias,
          server: serverOf(alias),
          tool: tool.name,
          input: inputValue,
          ok: false
        }
        calls.push(attempt)
        if (tool.name === "search_meetings") searches.push({ alias, input: inputValue })
        try {
          const result = await callWisprFlowMcp(
            { server: serverOf(alias), account: alias, tool: tool.name, arguments: inputValue as Record<string, unknown> },
            {
              state: state as unknown as Record<string, unknown>,
              account: alias,
              credentials: { work: credentialIds.work, personal: credentialIds.personal },
              recordEffect(effect) {
                effects.push({ alias, tool: tool.name, input: inputValue, effect })
              }
            }
          )
          attempt.ok = true
          return { output: result }
        } catch (error) {
          attempt.error = error instanceof Error ? error.message : String(error)
          throw error
        }
      }
    }))
  )
  const servers = (): ServerInfo[] => [
    ...WISPRFLOW_FIXTURE_ALIASES.map((alias) => ({
      name: serverOf(alias),
      status: { status: "connected" as const },
      integrationID: `int-${serverOf(alias)}`
    })),
    {
      name: serverOf("fixturetemp"),
      status: { status: "needs_auth" as const },
      integrationID: `int-${serverOf("fixturetemp")}`
    }
  ]
  const host: Host = {
    tools: async () => fixtureTools,
    servers: async () => servers(),
    activeConnection: async (integrationID: string): Promise<ConnectionInfo | undefined> => {
      const alias = WISPRFLOW_FIXTURE_ALIASES.find((candidate) => integrationID === `int-${serverOf(candidate)}`)
      if (alias === undefined) return undefined
      return { type: "credential", id: credentialIds[alias], label: `Wispr Flow (${alias})`, method: "oauth" }
    }
  }
  return {
    host,
    state,
    calls,
    searches,
    effects,
    resetState() {
      const fresh = createFixtureState()
      for (const key of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[key]
      Object.assign(state, fresh)
    },
    resetEvidence() {
      calls.splice(0, calls.length)
      searches.splice(0, searches.length)
      effects.splice(0, effects.length)
    }
  }
}
