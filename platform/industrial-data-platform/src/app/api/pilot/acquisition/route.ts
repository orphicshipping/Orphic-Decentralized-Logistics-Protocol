import { isFoundationError } from "@/foundation/canonical"
import { acquisitionBroker } from "@/pilot/acquisition-broker"
import { acquisitionId, requireAcquisitionController } from "@/pilot/acquisition-control"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { withDeniedRead } from "@/pilot/read-denial"
import { exactReadQuery, PILOT_READ_HEADERS, requireReadPurpose } from "@/pilot/read-policy"
import { readPilotRequest } from "@/pilot/request-json"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"
export async function POST(request: Request) {
  try {
    const config = loadPilotConfig(), principal = await authenticatePilotRequest(request, config.oidc, [])
    const result = await acquisitionBroker(config, principal, await readPilotRequest(request, 128 * 1024))
    return Response.json(result, { headers: PILOT_READ_HEADERS })
  } catch (error) { return failed(error) }
}
export async function GET(request: Request) { return withDeniedRead(request, () => inspect(request)) }
async function inspect(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig(), principal = await authenticatePilotRequest(request, config.oidc, ["pilot:acquisition-read"])
    requireReadPurpose(request, "acquisition-status-inspection")
    const planId = acquisitionId(exactReadQuery(request, ["planId"]).get("planId"))
    const scopedServiceId = principal.acquisitionPlanId === undefined ? null : requireAcquisitionController(principal, planId)
    store = new PostgresComputeStore(config.databaseUrl)
    const result = await store.acquisitionControl<{ value: unknown; readReceiptHash: string; resultDigest: string; auditEventHash: string }>(principal.tenantId, principal.subject, scopedServiceId, "status", { planId })
    return Response.json(result.value, { headers: { ...PILOT_READ_HEADERS, "x-read-receipt-hash": result.readReceiptHash, "x-result-digest": result.resultDigest, "x-read-audit-hash": result.auditEventHash } })
  } catch (error) { return failed(error) }
  finally { await store?.close() }
}
function failed(error: unknown) {
  return Response.json({ error: isFoundationError(error) ? error.code : "acquisition-unavailable", message: isFoundationError(error) ? error.message : "The acquisition operation failed closed; immutable partial captures may remain." }, { status: isFoundationError(error) ? error.http : 500, headers: PILOT_READ_HEADERS })
}
