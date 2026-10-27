import { loadPilotConfig } from "@/pilot/config"
import { isPilotDraining } from "@/pilot/lifecycle"
import { PilotObjectStore } from "@/pilot/object-store"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET() {
  if (isPilotDraining()) {
    return Response.json({ status: "draining", mode: "shadow", authority: "none" }, { status: 503, headers: { "cache-control": "no-store" } })
  }
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    store = new PostgresComputeStore(config.databaseUrl)
    const objects = new PilotObjectStore(config.objectStore)
    await Promise.all([store.pool.query("SELECT 1"), objects.health()])
    return Response.json({ status: "ready", mode: "shadow", authority: "append-only-journal" }, { status: 200, headers: { "cache-control": "no-store" } })
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } })
  } finally {
    await store?.close()
  }
}
