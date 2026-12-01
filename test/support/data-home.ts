/**
 * The contract writes its event log under `XDG_DATA_HOME`, and a status read writes the account events. A test file
 * imports this first, so the log lands in a temporary directory: a test run never writes into the person's own log, and
 * a test can read the file the run wrote.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after } from "node:test"

/** The temporary data root this test file writes under. */
export const DATA_HOME = mkdtempSync(join(tmpdir(), "wisprflow-data-"))
process.env.XDG_DATA_HOME = DATA_HOME
after(() => rmSync(DATA_HOME, { recursive: true, force: true }))
