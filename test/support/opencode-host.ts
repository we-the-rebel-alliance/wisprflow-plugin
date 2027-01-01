/**
 * A real embedded OpenCode 2.6.7 host with a synthetic Wispr Flow vendor on the other side.
 *
 * The shipped plugin bundle runs its own setup, accounts, provider, handlers and default contract registration unchanged:
 * the host calls setup with one argument, exactly as the packed OpenCode host does, so the plugin opens its own durable
 * journal under `XDG_DATA_HOME`. Only the host's vendor-facing reads are replaced with the stateful synthetic provider
 * in `handlers.ts`: its tool list, MCP server status, active sign-in and permission/tool plumbing stay the real embedded
 * host. A fresh host in the same test process reuses the plugin's durable execution journal, so a restart is a real
 * reload of the plugin rather than an in-memory replay.
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { OpenCode } from "@opencode/sdk"
import { Plugin } from "@opencode/plugin"
import type { Host } from "../../src/provider/client.ts"
import { fakeHost, OPTIONS } from "./handlers.ts"
import { until } from "./until.ts"

/** The supported host release every host-route test pins. */
export const HOST_VERSION = "2.6.7"

interface Emitted {
  readonly event: string
  readonly data: Readonly<Record<string, unknown>>
}

interface HostClient {
  readonly plugin: {
    list(input: { location: { directory: string } }): Promise<{ data: readonly { id?: string; state?: { status?: string; error?: string } }[] }>
  }
  readonly session: {
    create(input: { location: { directory: string }; agent: string; permissions?: readonly Record<string, unknown>[] }): Promise<{ id: string }>
  }
  readonly rpc: {
    call(input: {
      rpcID: string
      method: string
      input: Readonly<Record<string, unknown>>
      location: { directory: string }
    }): Promise<{ output?: unknown }>
  }
  readonly permission: {
    list(input: { sessionID: string }): Promise<
      readonly {
        readonly id: string
        readonly sessionID: string
        readonly action: string
        readonly resources: readonly string[]
        readonly save?: readonly string[]
        readonly metadata?: Readonly<Record<string, unknown>>
        readonly source?: Readonly<Record<string, unknown>>
        readonly message?: string
      }[]
    >
    reply(input: { sessionID: string; requestID: string; decision: string; message?: string }): Promise<void>
  }
  readonly skill: {
    list(input: { location: { directory: string } }): Promise<{ data: readonly { id?: string; name?: string; content?: string }[] }>
  }
  readonly mcp: {
    list(input: { location: { directory: string } }): Promise<{ data: readonly { name?: string; status?: { status?: string } }[] }>
  }
  close(): Promise<void>
}

let sequence = 0

/** Start one embedded host with the bundle at `entry`, wired to `fake` as its vendor. */
export async function startWisprFlowHost<F extends { readonly host: Host } = ReturnType<typeof fakeHost>>(options: {
  readonly entry: string
  readonly root: string
  readonly fake?: F
  /** Fix only the plugin runtime's captured clock during setup for a deterministic fixture, then restore Date.now. */
  readonly clock?: number
  /** Override the plugin options for a test; the existing suite keeps the two-account default. */
  readonly options?: Readonly<Record<string, unknown>>
  /** Expose the fake host's tool entries to the contract tool transform so raw MCP wrappers can be exercised. */
  readonly exposeHostTools?: boolean
  /** Reuse one OpenCode storage directory for a durable reopen instead of allocating a fresh one. */
  readonly storageKey?: string
}): Promise<{
  readonly client: HostClient
  readonly directory: string
  readonly fake: F
  readonly emitted: Emitted[]
  readStorage(key: string): Promise<unknown>
  close(): Promise<void>
}> {
  const fake = options.fake ?? (fakeHost() as unknown as F)
  const base = join(options.root, options.storageKey ?? `opencode-${++sequence}`)
  const directory = join(base, "work")
  const config = join(base, "config")
  mkdirSync(directory, { recursive: true })
  mkdirSync(config, { recursive: true })
  const emitted: Emitted[] = []
  let capturedStorage: { readonly get: (key: string) => Promise<unknown> } | undefined
  const shipped = (await import(pathToFileURL(options.entry).href)) as {
    default: { id: string; setup: (context: never, register?: unknown) => Promise<unknown> | unknown }
  }
  const wrapped = Plugin.define({
    id: shipped.default.id,
    async setup(context) {
      capturedStorage = (context as unknown as { readonly storage?: { readonly get: (key: string) => Promise<unknown> } }).storage
      const proxied = new Proxy(context, {
        get(target, key, receiver) {
          if (key === "options") return options.options ?? OPTIONS
          if (key === "tool") {
            const tool = {
              ...target.tool,
              list: async () => await fake.host.tools(),
              ...(options.exposeHostTools === true
                ? {
                    transform: async (callback: (editor: Record<string, unknown>) => unknown) => {
                      const hosted = await fake.host.tools()
                      return target.tool.transform((realEditor) => {
                        const fakeEntries = [...hosted]
                        const editor = {
                          list: () => [...realEditor.list(), ...fakeEntries],
                          get: (id: string) => fakeEntries.find((entry) => entry.id === id) ?? realEditor.get(id),
                          add: (entry: unknown) => (realEditor.add as unknown as (entry: unknown) => unknown)(entry),
                          update: (id: string, update: (entry: unknown) => void) => {
                            const fake = fakeEntries.find((entry) => entry.id === id)
                            if (fake !== undefined) update(fake)
                            else (realEditor.update as unknown as (id: string, update: (entry: unknown) => void) => unknown)(id, update)
                          },
                          remove: (id: string) => {
                            const index = fakeEntries.findIndex((entry) => entry.id === id)
                            if (index >= 0) fakeEntries.splice(index, 1)
                            else (realEditor.remove as unknown as (id: string) => unknown)(id)
                          },
                          namespace: (entry: unknown) => (realEditor.namespace as unknown as (entry: unknown) => unknown)(entry)
                        }
                        return callback(editor)
                      })
                    }
                  }
                : {})
            }
            return tool
          }
          if (key === "mcp") return { ...target.mcp, list: async () => ({ data: await fake.host.servers() }) }
          if (key === "integration") {
            return {
              ...target.integration,
              connection: {
                ...target.integration.connection,
                active: async (integrationID: string) => await fake.host.activeConnection(integrationID),
              },
            }
          }
          if (key === "rpc") {
            return new Proxy(target.rpc, {
              get(rpcTarget, field) {
                if (field === "register") {
                  return async (definition: unknown, handlers: unknown) => {
                    const registration = await rpcTarget.register(definition as never, handlers as never)
                    return new Proxy(registration, {
                      get(reg, member) {
                        if (member === "events" && reg.events !== undefined) {
                          return new Proxy(reg.events, {
                            get(events, field) {
                              if (field === "emit") {
                                return async (event: string, data: Readonly<Record<string, unknown>>) => {
                                  emitted.push({ event, data })
                                  const emit = (events as { emit?: (name: string, value: Readonly<Record<string, unknown>>) => Promise<unknown> }).emit
                                  return await emit?.(event, data)
                                }
                              }
                              const value = Reflect.get(events, field)
                              return typeof value === "function" ? value.bind(events) : value
                            },
                          })
                        }
                        const value = Reflect.get(reg, member)
                        return typeof value === "function" ? value.bind(reg) : value
                      },
                    })
                  }
                }
                const value = Reflect.get(rpcTarget, field)
                return typeof value === "function" ? value.bind(rpcTarget) : value
              },
            })
          }
          return Reflect.get(target, key, receiver)
        },
      })
      // One argument, as the real OpenCode loader calls setup; the contract's default registrar and journal are used.
      if (options.clock === undefined) return shipped.default.setup(proxied as never) as Promise<void>
      const realNow = Date.now
      Date.now = () => options.clock as number
      try {
        return (await shipped.default.setup(proxied as never)) as Promise<void>
      } finally {
        Date.now = realNow
      }
    },
  })
  const client = (await OpenCode.create({
    plugins: [wrapped as Plugin.Plugin],
    app: { version: "2.6.7" },
    config: {
      content: JSON.stringify({
        providers: { lmstudio: { settings: { baseURL: "" } }, ollama: { settings: { baseURL: "" } }, vllm: { settings: { baseURL: "" } } },
      }),
      directory: config,
      project: false,
      claude: false,
    },
    database: { path: join(base, "opencode.db") },
    models: { fetch: false },
    fs: { filewatcher: false },
    fetch: (input: Request | string | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return globalThis.fetch(input, init)
      return Promise.reject(new Error(`the host test blocked a fetch to ${url.origin}`))
    },
    log: { level: "error", emit: () => {} },
  })) as unknown as HostClient
  try {
    await until("the Wispr Flow plugin is active", async () => {
      const { data } = await client.plugin.list({ location: { directory } })
      const entry = data.find((plugin) => plugin.id === "wisprflow")
      if (entry?.state?.status === "failed") throw new Error(`the Wispr Flow plugin failed: ${entry.state.error ?? "no reason"}`)
      return entry?.state?.status === "active"
    })
  } catch (error) {
    await client.close().catch(() => undefined)
    throw error
  }
  return {
    client,
    directory,
    fake,
    emitted,
    async readStorage(key: string): Promise<unknown> {
      if (capturedStorage === undefined) throw new Error("the embedded host exposes no plugin storage")
      return await capturedStorage.get(key)
    },
    async close() {
      await client.close().catch(() => undefined)
    },
  }
}

/** The refusal code an RPC call or a permission reply carried, for tests that expect a refusal. */
export async function rpcRefusal(call: () => Promise<unknown>): Promise<{ readonly code: string; readonly message: string }> {
  try {
    await call()
  } catch (error) {
    const value = error as { readonly code?: unknown; readonly message?: unknown; readonly data?: { readonly code?: unknown } }
    const code = typeof value.data?.code === "string" ? value.data.code : typeof value.code === "string" ? value.code : "UNAVAILABLE"
    return { code, message: typeof value.message === "string" ? value.message : String(error) }
  }
  return { code: "OK", message: "the call answered successfully" }
}
