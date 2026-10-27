import path from "node:path"
import { canonical, FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import { createOperationsRequestObservation, createRetainedObservationEnvelope, loadRetainedComputeResult, MAX_RETAINED_OBSERVATION_BYTES, verifyRetainedSourceEvidence, type RetainedObservationReceipt } from "@/pilot/governed-compute"
import { computeSubmissionCustodyKey, createReplayOriginalSummary, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES, replayInvocationId, replayResultObservation, validateComputeSubmissionCustody, type InstrumentReplayRequest } from "@/pilot/instrument-replay"
import { PilotObjectStore } from "@/pilot/object-store"
import { isOperationsTransformation } from "@/pilot/operations-compute"
import { readPilotRequest } from "@/pilot/request-json"
import { scalingTransformationCatalog } from "@/scaling/catalog"
import { PostgresComputeStore } from "@/scaling/postgres"
import { POST as submitCompute } from "../compute/route"
import { POST as retainObservation } from "../observations/route"

export const dynamic = "force-dynamic"

/** Explicit execution intent; ordinary compute GET remains a provider-free retained read. */
export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute", "pilot:compute-read", "pilot:observation-retain"])
    const input = await readPilotRequest(request)
    if (Object.keys(input).length !== 2 || !Object.hasOwn(input, "jobId") || !Object.hasOwn(input, "idempotencyKey")) throw new FoundationError("instrument-replay-input", "Replay accepts only jobId and a fresh idempotencyKey.")
    const jobId = identifier(input.jobId, 256), idempotencyKey = identifier(input.idempotencyKey, 128)
    const invocationId = replayInvocationId(principal.tenantId, jobId, idempotencyKey)
    store = new PostgresComputeStore(config.databaseUrl)
    const originalJob = await store.tenantJob(principal.tenantId, jobId)
    if (originalJob.state !== "succeeded" || !originalJob.outputDigest) throw new FoundationError("instrument-replay-pending", "Explicit replay requires a completed original job and retained result.", 409)
    if (originalJob.contractId === "instrumentation.replay-check" || !isOperationsTransformation(originalJob.contractId)) throw new FoundationError("instrument-replay-operation", "Replay supports currently registered local operations and bounded compositions; a replay cannot replay itself.", 409)
    const objects = new PilotObjectStore(config.objectStore)
    const retainedResult = await loadRetainedComputeResult(originalJob, (key) => objects.getJson(principal.tenantId, key))
    let custody: unknown
    try { custody = await objects.getJson(principal.tenantId, computeSubmissionCustodyKey(jobId, originalJob.inputDigest), undefined, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES) }
    catch (error) {
      if (isFoundationError(error) && error.code === "object-not-found") throw new FoundationError("instrument-replay-custody-missing", "This historical job has no retained submission bindings. Its missing source/request digest preimages cannot be reconstructed; replay is refused.", 409)
      throw error
    }
    const submission = validateComputeSubmissionCustody(custody, originalJob)
    await verifyRetainedSourceEvidence(submission, principal.tenantId, (key) => objects.getJson(principal.tenantId, key, undefined, MAX_RETAINED_OBSERVATION_BYTES))
    const originalRequest = submission.parameters.requestEvidence
    if (!originalRequest) throw new FoundationError("instrument-replay-custody-missing", "The original local operation has no separately retained exact request claim.", 409)
    const child = scalingTransformationCatalog(path.resolve(process.cwd())).find((spec) => spec.id === originalJob.contractId)
    if (!child) throw new FoundationError("instrument-replay-operation", "The original operation has no current local implementation.", 409)
    const resultObservationId = `replay-result-${hashCanonical({ jobId, resultDigest: originalJob.outputDigest })}`
    const payload: InstrumentReplayRequest = {
      contract: "instrumentation.replay-check.request.v1", tenantId: principal.tenantId, invocationId,
      inputObservationIds: [...originalJob.inputObservationIds, originalRequest.observationId, resultObservationId].sort(),
      original: { jobId, resultDigest: originalJob.outputDigest, requestObservationId: originalRequest.observationId, resultObservationId,
        payload: structuredClone(submission.payload), summary: createReplayOriginalSummary(retainedResult, submission.payload) },
      currentSoftwareBinding: { contractId: child.id, contractVersion: child.version, sourceDigest: child.sourceDigest,
        imageDigest: null, libraries: child.libraries },
    }
    if (Buffer.byteLength(canonical(payload)) > 58 * 1024) throw new FoundationError("instrument-replay-bounds", "The original input and result exceed the bounded 58 KiB local replay request profile.", 413)
    const resultObservation = replayResultObservation(resultObservationId, principal.tenantId, jobId, originalJob.outputDigest, payload.original.summary)
    const replayRequest = createOperationsRequestObservation(`request-${invocationId}`, principal.tenantId, payload)
    // Validate both retained envelopes before writing either. They remain unadmitted claims.
    createRetainedObservationEnvelope(principal.tenantId, resultObservation)
    createRetainedObservationEnvelope(principal.tenantId, replayRequest)
    const readReceipt = await store.recordReadReceipt({ tenantId: principal.tenantId, subject: principal.subject, surface: "api",
      purpose: "compute-result-inspection", resource: `compute/${jobId}`, decision: "ALLOWED", resultDigest: originalJob.outputDigest,
      resultCount: originalJob.outputObservationIds.length + originalJob.outputArtifactIds.length })
    await store.recordAudit({ tenantId: principal.tenantId, actorId: principal.subject, serviceId: config.serviceId,
      action: "compute.read", resource: jobId, outcome: "allowed",
      detail: { intent: "explicit-replay", invocationId, outputDigest: originalJob.outputDigest, readReceiptHash: readReceipt.receiptHash, admission: "UNADMITTED" } })
    const resultRef = await retain(request, resultObservation)
    const requestRef = await retain(request, replayRequest)
    const sourceEvidence = [...submission.parameters.sourceEvidence, originalRequest, resultRef].map(({ observationId, observationDigest }) => ({ observationId, observationDigest }))
    const enqueued = await submitCompute(internalRequest(request, "/api/pilot/compute", {
      contractId: "instrumentation.replay-check", contractVersion: "instrumentation.replay-check.v1", idempotencyKey, payload,
      sourceEvidence, requestEvidence: { observationId: requestRef.observationId, observationDigest: requestRef.observationDigest },
    }))
    if (!enqueued.ok) return enqueued
    const body = await enqueued.json() as Record<string, unknown>
    const headers = new Headers(enqueued.headers)
    headers.set("x-original-read-receipt-hash", readReceipt.receiptHash)
    return Response.json({ ...body, replay: { invocationId, originalJobId: jobId, originalResultDigest: originalJob.outputDigest,
      originalReadReceiptHash: readReceipt.receiptHash } }, { status: enqueued.status, headers })
  } catch (error) {
    if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: { "cache-control": "no-store" } })
    return Response.json({ error: "instrument-replay-failed", message: "The explicit replay failed closed." }, { status: 500, headers: { "cache-control": "no-store" } })
  } finally { await store?.close() }
}
async function retain(request: Request, observation: Record<string, unknown>): Promise<RetainedObservationReceipt> {
  const response = await retainObservation(internalRequest(request, "/api/pilot/observations", { observation }))
  const value = await response.json() as RetainedObservationReceipt & { error?: string; message?: string }
  if (!response.ok) throw new FoundationError(value.error ?? "instrument-replay-retention", value.message ?? "Replay request retention failed.", response.status)
  return value
}
function internalRequest(source: Request, pathname: string, body: Record<string, unknown>): Request {
  // Forward only identity headers, never the small outer body's Content-Length.
  return new Request(new URL(pathname, source.url), { method: "POST", headers: {
    authorization: source.headers.get("authorization") ?? "", "x-tenant-id": source.headers.get("x-tenant-id") ?? "", "content-type": "application/json",
  }, body: JSON.stringify(body) })
}
function identifier(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length > maximum || !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value)) throw new FoundationError("instrument-replay-input", "Replay requires bounded job and idempotency identities.")
  return value
}
