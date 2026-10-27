import { loadPilotReviewerConfig } from "@/pilot/config"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET() {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotReviewerConfig()
    store = new PostgresComputeStore(config.databaseUrl)
    await store.pool.query("SELECT 1")
    return Response.json({ status: "ready", authority: "review-only" }, { status: 200, headers: { "cache-control": "no-store" } })
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } })
  } finally {
    await store?.close()
  }
}
