import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { MAX_RETAINED_OBSERVATION_BYTES, retainedObservationReferences, validateRetainedObservationEnvelope } from "@/pilot/governed-compute"
import { PilotObjectStore } from "@/pilot/object-store"
import { readPilotRequest } from "@/pilot/request-json"
import { PostgresComputeStore } from "@/scaling/postgres"
import { reconstructState, temporalIdentifier } from "@/state/bitemporal"
import { prepareTemporalDraft } from "@/state/temporal-draft"

export const dynamic = "force-dynamic"
const purpose = "temporal-state-inspection"
const headers = { "cache-control": "no-store", vary: "authorization, x-tenant-id, x-read-purpose" }

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:state-write"])
    const draft = prepareTemporalDraft(await readPilotRequest(request, 32_768))
    const objects = new PilotObjectStore(config.objectStore)
    // Every source must already be retained under this authenticated tenant.
    // A missing source leaves no temporal row. Physical truth/admission is not inferred.
    for (const reference of retainedObservationReferences(draft.sourceEvidence)) {
      validateRetainedObservationEnvelope(await objects.getJson(principal.tenantId, reference.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), principal.tenantId, reference)
    }
    store = new PostgresComputeStore(config.databaseUrl)
    const result = await store.appendTemporalClaim({ tenantId: principal.tenantId, subject: principal.subject, draft })
    return Response.json({ ...result, sourceEvidence: draft.sourceEvidence, standing: "UNADMITTED", authoritative: false }, { status: result.duplicate ? 200 : 201, headers })
  } catch (error) { return failed(error) }
  finally { await store?.close() }
}

export async function GET(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:state-read"])
    if (request.headers.get("x-read-purpose") !== purpose) throw new FoundationError("read-purpose", `State reads require the exact ${purpose} purpose.`, 403)
    const query = new URL(request.url).searchParams
    if ([...query.keys()].length !== 3 || ["entityId", "validAt", "knownAt"].some((key) => query.getAll(key).length !== 1)) throw new FoundationError("temporal-query", "State reads require exactly entityId, validAt and knownAt.")
    const entityId = query.get("entityId")
    if (!temporalIdentifier(entityId)) throw new FoundationError("temporal-query", "State reads need a bounded entityId.")
    const scope = { tenantId: principal.tenantId, validAt: query.get("validAt")!, knownAt: query.get("knownAt")! }
    reconstructState([], scope) // Validate timestamps before storage access.
    store = new PostgresComputeStore(config.databaseUrl)
    const records = await store.temporalRecords(principal.tenantId, entityId)
    const history = records.map((record) => record.claim)
    if (history.length === 0) throw new FoundationError("temporal-not-found", "No tenant-bound history exists for this entity.", 404)
    const state = reconstructState(history, scope)
    const resource = `state/entities/${entityId}`
    const sources = new Map(records.map((record) => [record.claim.id, record.sourceEvidence]))
    const sourceEvidence = state.claims.map((claim) => ({ claimId: claim.id, observations: sources.get(claim.id)! }))
    const response = { tenantId: principal.tenantId, entityId, state, sourceEvidence, standing: "UNADMITTED", authoritative: false }
    const resultDigest = hashCanonical(response)
    const receipt = await store.recordReadReceipt({ tenantId: principal.tenantId, subject: principal.subject, surface: "api", purpose,
      resource, decision: "ALLOWED", resultDigest, resultCount: state.claims.length })
    await store.recordAudit({ tenantId: principal.tenantId, actorId: principal.subject, serviceId: config.serviceId,
      action: "state.read", resource, outcome: "allowed", detail: { resultDigest, readReceiptHash: receipt.receiptHash } })
    return Response.json(response, { headers: { ...headers, "x-read-receipt-hash": receipt.receiptHash, "x-result-digest": resultDigest } })
  } catch (error) { return failed(error) }
  finally { await store?.close() }
}

function failed(error: unknown) {
  if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers })
  return Response.json({ error: "temporal-unavailable", message: "The temporal operation failed closed." }, { status: 500, headers })
}
