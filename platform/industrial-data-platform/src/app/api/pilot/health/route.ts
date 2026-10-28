import { loadPilotConfig } from "@/pilot/config"
import { isPilotDraining } from "@/pilot/lifecycle"
import { PilotObjectStore } from "@/pilot/object-store"
import { getPilotProbeStore } from "@/pilot/probe-stores"

export const dynamic = "force-dynamic"

export async function GET() {
  if (isPilotDraining()) {
    return Response.json({ status: "draining", mode: "shadow", authority: "none" }, { status: 503, headers: { "cache-control": "no-store" } })
  }
  try {
    const config = loadPilotConfig()
    const store = await getPilotProbeStore("health", config.databaseUrl)
    const objects = new PilotObjectStore(config.objectStore)
    await Promise.all([store.pool.query("SELECT 1"), objects.health()])
    return Response.json({ status: "ready", mode: "shadow", authority: "append-only-journal" }, { status: 200, headers: { "cache-control": "no-store" } })
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } })
  }
}
