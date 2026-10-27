import { isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import {
  MAX_RETAINED_OBSERVATION_BYTES,
  prepareRetainedObservationRequest,
  validateRetainedObservationEnvelope,
  type RetainedObservationReceipt,
} from "@/pilot/governed-compute"
import { PilotObjectStore } from "@/pilot/object-store"
import { readPilotRequest } from "@/pilot/request-json"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:observation-retain"])
    const envelope = prepareRetainedObservationRequest(principal.tenantId, await readPilotRequest(request))
    const objects = new PilotObjectStore(config.objectStore)
    const retained = await objects.putJson(principal.tenantId, envelope.objectKey, envelope)
    validateRetainedObservationEnvelope(
      await objects.getJson(principal.tenantId, envelope.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES),
      principal.tenantId,
      envelope,
    )
    const receipt: RetainedObservationReceipt = {
      observationId: envelope.observationId,
      observationDigest: envelope.observationDigest,
      objectKey: envelope.objectKey,
      retainedObjectDigest: retained.digest,
      duplicate: retained.duplicate,
      standing: "UNADMITTED",
      authoritative: false,
    }
    store = new PostgresComputeStore(config.databaseUrl)
    const audit = await store.recordAudit({
      tenantId: principal.tenantId,
      actorId: principal.subject,
      serviceId: config.serviceId,
      action: "observation.retain",
      resource: envelope.objectKey,
      outcome: "succeeded",
      detail: receipt,
    })
    return Response.json({ ...receipt, auditEventHash: audit.eventHash }, {
      status: retained.duplicate ? 200 : 201,
      headers: {
        "cache-control": "no-store",
        "x-observation-digest": envelope.observationDigest,
        vary: "authorization, x-tenant-id",
      },
    })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}
function failed(error: unknown): Response {
  if (isFoundationError(error)) {
    return Response.json({ error: error.code, message: error.message }, {
      status: error.http,
      headers: { "cache-control": "no-store" },
    })
  }
  return Response.json({ error: "observation-retention-failed", message: "The observation retention operation failed closed." }, {
    status: 500,
    headers: { "cache-control": "no-store" },
  })
}
