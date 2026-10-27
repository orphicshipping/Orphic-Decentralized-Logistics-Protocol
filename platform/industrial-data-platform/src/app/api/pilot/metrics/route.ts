import { timingSafeEqual } from "node:crypto"

import { loadPilotConfig } from "@/pilot/config"
import { PilotTelemetry } from "@/pilot/telemetry"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const authorization = request.headers.get("authorization")
    const candidate = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : request.headers.get("x-metrics-token")
    if (!matches(candidate, config.metricsToken)) return new Response("forbidden\n", { status: 403 })
    store = new PostgresComputeStore(config.metricsDatabaseUrl)
    const telemetry = new PilotTelemetry()
    const counts = await store.stateCounts()
    for (const [state, count] of Object.entries(counts)) telemetry.gauge("pilot_compute_jobs", count, { state })
    const costs = await store.monthlyComputeCosts()
    for (const row of costs) telemetry.gauge("pilot_monthly_compute_cost_microusd", row.microusd, { tenant: row.tenantId })
    return new Response(telemetry.prometheus(), { status: 200, headers: { "content-type": "text/plain; version=0.0.4" } })
  } catch {
    return new Response("pilot_metrics_unavailable 1\n", { status: 503 })
  } finally {
    await store?.close()
  }
}

function matches(candidate: string | null, expected: string): boolean {
  if (!candidate) return false
  const left = Buffer.from(candidate)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}
