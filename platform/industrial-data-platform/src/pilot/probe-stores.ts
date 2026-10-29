import { Pool } from "pg"
import { FoundationError } from "../foundation/canonical"
import { PostgresComputeStore } from "../scaling/postgres"
import { isPilotDraining, registerPilotDrainCleanup } from "./lifecycle"

type Purpose = "health" | "metrics"
type Entry = { url: string; store: PostgresComputeStore; closing?: Promise<void> }

/** Ephemeral clients only; health and metrics never share a credential/pool slot. */
export class PilotProbeStores {
  private readonly entries = new Map<Purpose, Entry>()
  private draining = false

  constructor(private readonly create = (url: string) => {
    const pool = new Pool({
    connectionString: url, max: 2, connectionTimeoutMillis: 1500,
    query_timeout: 3000, statement_timeout: 2500, idleTimeoutMillis: 10_000,
    maxLifetimeSeconds: 300, allowExitOnIdle: true,
    })
    pool.on("error", () => process.stderr.write("pilot probe idle database client failed\n"))
    return new PostgresComputeStore(pool)
  }) {}

  async get(purpose: Purpose, url: string): Promise<PostgresComputeStore> {
    if (this.draining) throw new FoundationError("probe-draining", "The probe clients are draining.", 503)
    if (purpose !== "health" && purpose !== "metrics") throw new FoundationError("probe-purpose", "Unknown probe purpose.", 503)
    const prior = this.entries.get(purpose)
    if (prior) {
      if (prior.url === url && !prior.closing) return prior.store
      // Finish closing the previous credential before allocating its successor.
      // Concurrent rotations serialize through the same retained entry.
      await this.closeEntry(purpose, prior)
      return this.get(purpose, url)
    }
    const store = this.create(url)
    this.entries.set(purpose, { url, store })
    return store
  }

  async close(): Promise<void> {
    this.draining = true
    await Promise.all([...this.entries].map(([purpose,entry]) => this.closeEntry(purpose,entry)))
  }

  private closeEntry(purpose: Purpose, entry: Entry): Promise<void> {
    entry.closing ??= entry.store.close().then(() => {
      if (this.entries.get(purpose) === entry) this.entries.delete(purpose)
    })
    // A failed close stays retained and refuses replacement, rather than losing
    // ownership of a potentially live pool or publishing its connection string.
    return entry.closing
  }
}

const key = Symbol.for("orphic.pilot.probe-stores")
const processGlobal = globalThis as typeof globalThis & { [key]?: PilotProbeStores }
if (!processGlobal[key]) {
  processGlobal[key] = new PilotProbeStores()
  registerPilotDrainCleanup(() => processGlobal[key]!.close())
}

export function getPilotProbeStore(purpose: Purpose, url: string): Promise<PostgresComputeStore> {
  if (isPilotDraining()) return Promise.reject(new FoundationError("probe-draining", "The process is draining.", 503))
  return processGlobal[key]!.get(purpose,url)
}
