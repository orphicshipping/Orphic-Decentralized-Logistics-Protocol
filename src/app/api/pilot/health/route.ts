import { loadPilotConfig } from "@/pilot/config"
import { PilotObjectStore } from "@/pilot/object-store"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET() {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    store = new PostgresComputeStore(config.databaseUrl)
    const objects = new PilotObjectStore(config.objectStore)
    await Promise.all([store.pool.query("SELECT 1"), objects.health()])
    return Response.json({ status: "ready", mode: "shadow", authority: "append-only-journal" }, { status: 200 })
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 })
  } finally {
    await store?.close()
  }
}
