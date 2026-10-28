import type { Pool } from "pg"
import { setTimeout as delay } from "node:timers/promises"

/** Only generated rehearsal databases. Never terminate another connection to
 * hide incomplete fixture shutdown; wait for owned clients to finish instead. */
export async function dropLocalRehearsalDatabase(admin: Pool, database: string): Promise<void> {
  if (!/^(?:(?:temporal|product)_(?:api_)?|recovery_(?:source|target)_)[a-f0-9]{32}$|^orphic_workflow(?:_store)?_[a-f0-9]{12}$/.test(database)) throw new Error("Refusing to drop a database outside the generated rehearsal namespace.")
  for (let attempt = 0; attempt < 100; attempt++) {
    const connections = await admin.query("SELECT 1 FROM pg_stat_activity WHERE datname=$1 LIMIT 1", [database])
    if (connections.rowCount === 0) { await admin.query(`DROP DATABASE IF EXISTS "${database}"`); return }
    await delay(25)
  }
  throw new Error("Rehearsal connections did not close; the isolated database was retained for diagnosis.")
}
