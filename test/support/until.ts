/**
 * The embedded host's tests wait for the background load, and each one needs the same bound: a plugin becomes active, a
 * skill is registered, a server is listed. This is that wait, once, with the failure's reason kept.
 */
import { setTimeout as sleep } from "node:timers/promises"

/** Poll until `check` answers something truthy, or fail with `what` and the last error after `timeoutMs`. */
export async function until<T>(
  what: string,
  check: () => Promise<T | undefined | false>,
  timeoutMs = 120_000,
  pollMs = 25,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last: unknown
  for (;;) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      last = error
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs} ms waiting until ${what}${last === undefined ? "" : `: ${last instanceof Error ? last.message : String(last)}`}`)
    }
    await sleep(pollMs)
  }
}
