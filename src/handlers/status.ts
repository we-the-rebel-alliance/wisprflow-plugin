/**
 * `status`: what a person and an app read before anything else. It carries no content and no credential.
 *
 * The version, host range, accounts and generated rules come from the manifest, the options and the call. `statusAnswer`
 * assembles the contract's shape, including a failed agent list as a problem with an empty list, so nothing is filled
 * after `register` returns.
 *
 * One recorder is built here and given every status list: it writes the account event a state change earns, in the same
 * log `register` writes, and a state that repeats writes nothing. Each record carries the call's trace context, so an
 * account event continues the host's trace instead of starting a root one.
 */
import { accountStatuses, createAccountTelemetry, redactReason, STATUS_SCHEMA, statusAnswer, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { EMPTY } from "./shared.ts"
import type { HandlerRuntime } from "./index.ts"

/** `status`: name, version, host, state, one entry per alias, unguarded agents and a next step. */
export function statusHandler(runtime: HandlerRuntime): MethodHandler {
  const accountEvents = createAccountTelemetry(runtime.manifest, { version: runtime.version })
  return {
    description:
      "Read the plugin version, OpenCode host, each Wispr Flow account alias and sign-in state with any next step; takes no input. Use for Wispr Flow plugin health, not Granola, Plaud or GWS Calendar.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const profiles = runtime.getAccounts?.() ?? runtime.accounts
      const signals: Record<string, AccountSignal> = {}
      const perAlias = await Promise.all(profiles.map(async (account) => [account.alias, await runtime.provider.signal({ account: account.alias })] as const))
      for (const [alias, signal] of perAlias) signals[alias] = signal
      const problems = [...runtime.accountProblems]
      // An account in error makes the plugin not ready, not only that alias; a sign-in need does not.
      const failure = perAlias.find(([, signal]) => signal.state === "error")
      if (failure !== undefined) {
        const reason = failure[1].reason === undefined ? "no reason given" : redactReason(failure[1].reason)
        const next = reason === "the server is still connecting" ? ". Ask again in a few seconds." : ""
        problems.push(`the ${failure[0]} account is in error: ${reason}${next}`)
      }
      const accounts = accountStatuses(profiles, signals)
      await runtime.onStatusChange?.(accounts)
      accountEvents.record(
        accounts.filter((entry) => entry.reason !== "the server is still connecting"),
        {
          traceparent: call.traceparent,
          ...(call.tracestate === undefined ? {} : { tracestate: call.tracestate }),
        },
      )
      return statusAnswer({
        manifest: runtime.manifest,
        version: runtime.version,
        hostVersion: runtime.hostVersion,
        accounts,
        problems,
        unguardedAgents: await call.unguardedAgents(),
      })
    },
  }
}
