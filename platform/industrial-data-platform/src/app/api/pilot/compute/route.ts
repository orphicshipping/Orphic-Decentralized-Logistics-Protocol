import { FoundationError, hashCanonical, isFoundationError } from "@/foundation/canonical"
import { authenticatePilotRequest } from "@/pilot/auth"
import { loadPilotConfig } from "@/pilot/config"
import {
  governedComputeJobView,
  loadRetainedComputeResult,
  MAX_RETAINED_OBSERVATION_BYTES,
  prepareGovernedComputeSubmission,
  verifyRetainedSourceEvidence,
} from "@/pilot/governed-compute"
import { PilotObjectStore } from "@/pilot/object-store"
import { computeSubmissionCustodyKey, createComputeSubmissionCustody, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES, validateComputeSubmissionCustody } from "@/pilot/instrument-replay"
import { readPilotRequest } from "@/pilot/request-json"
import { exactReadQuery, requirePilotRead } from "@/pilot/read-policy"
import { withDeniedRead } from "@/pilot/read-denial"
import { PostgresComputeStore } from "@/scaling/postgres"

export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute"])
    const raw = await readPilotRequest(request)
    const submission = prepareGovernedComputeSubmission({
      tenantId: principal.tenantId,
      contractId: raw.contractId,
      contractVersion: raw.contractVersion,
      idempotencyKey: raw.idempotencyKey,
      payload: raw.payload,
      sourceEvidence: raw.sourceEvidence,
      requestEvidence: raw.requestEvidence,
    })
    const objects = new PilotObjectStore(config.objectStore)
    const verifiedSources = await verifyRetainedSourceEvidence(
      submission,
      principal.tenantId,
      (key) => objects.getJson(principal.tenantId, key, undefined, MAX_RETAINED_OBSERVATION_BYTES),
    )
    store = new PostgresComputeStore(config.databaseUrl)
    const enqueued = await store.enqueue({
      tenantId: principal.tenantId,
      contractId: submission.contractId,
      contractVersion: submission.contractVersion,
      idempotencyKey: submission.idempotencyKey,
      inputDigest: submission.inputDigest,
      inputObservationIds: submission.inputObservationIds,
      parameters: submission.parameters,
      payload: submission.payload,
    })
    // Admission, quota, idempotency, and transformation checks happen before
    // immutable retained-input writes. Settlement jobs remain input_ready=false
    // and cannot be leased until the exact retained envelope digest is activated.
    const retainedInputs = []
    for (const retained of submission.retainedInputs) {
      retainedInputs.push(await objects.putJson(principal.tenantId, retained.key, retained.value))
    }
    let storedJob = enqueued.job
    if (submission.retainedInputs.length > 0) {
      if (submission.retainedInputs.length !== 1 || retainedInputs.length !== 1) {
        throw new FoundationError("compute-decision-retention", "The settlement contract requires one exact retained decision envelope.", 409)
      }
      if (retainedInputs[0]!.digest !== submission.retainedInputs[0]!.digest) {
        throw new FoundationError("compute-decision-retention", "The immutable retained decision digest does not match the staged request.", 409)
      }
      storedJob = await store.activateRetainedInput({
        tenantId: principal.tenantId,
        jobId: enqueued.job.id,
        idempotencyKey: submission.idempotencyKey,
        inputDigest: submission.inputDigest,
        retainedObjectDigest: retainedInputs[0]!.digest,
      })
    }
    // This immutable copy supplies future explicit replay with the exact digest
    // bindings. It is replay custody, not an additional execution/admission gate.
    // If storage fails after enqueue, retrying the same key recovers this copy.
    const custodyKey = computeSubmissionCustodyKey(storedJob.id, storedJob.inputDigest)
    const custody = await objects.putJson(principal.tenantId, custodyKey, createComputeSubmissionCustody(storedJob, submission))
    validateComputeSubmissionCustody(await objects.getJson(principal.tenantId, custodyKey, undefined, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES), storedJob)
    const job = governedComputeJobView(storedJob)
    await store.recordAudit({
      tenantId: principal.tenantId,
      actorId: principal.subject,
      serviceId: config.serviceId,
      action: "compute.enqueue",
      resource: enqueued.job.id,
      outcome: "allowed",
      detail: {
        contractId: submission.contractId,
        contractVersion: submission.contractVersion,
        inputDigest: submission.inputDigest,
        inputObservationCount: submission.inputObservationIds.length,
        verifiedSourceEvidenceCount: verifiedSources.length,
        retainedInputDigests: retainedInputs.map((item) => item.digest),
        submissionCustodyDigest: custody.digest,
        duplicate: enqueued.duplicate,
        admission: "UNADMITTED",
      },
    })
    return Response.json({ duplicate: enqueued.duplicate, job }, {
      status: enqueued.duplicate ? 200 : 202,
      headers: { "cache-control": "no-store", location: `/api/pilot/compute?jobId=${encodeURIComponent(job.id)}` },
    })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}

export async function GET(request: Request) {
  return withDeniedRead(request,()=>inspect(request))
}
async function inspect(request:Request) {
  let store: PostgresComputeStore | null = null
  try {
    const config = loadPilotConfig()
    const principal = await authenticatePilotRequest(request, config.oidc, ["pilot:compute-read"])
    const query = exactReadQuery(request, ["jobId"], ["include"])
    const jobId = identifier(query.get("jobId"), "jobId")
    const includeResult = include(query.get("include"))
    const purpose = includeResult ? "compute-result-inspection" : "compute-status"
    requirePilotRead(request, includeResult ? "compute-result" : "compute-status")
    store = new PostgresComputeStore(config.databaseUrl)
    const storedJob = await store.tenantJob(principal.tenantId, jobId)
    const job = governedComputeJobView(storedJob)
    let result: unknown = undefined
    if (includeResult) {
      if (storedJob.state !== "succeeded") throw new FoundationError("compute-result-pending", "The tenant-bound compute result is not available.", 409)
      const objects = new PilotObjectStore(config.objectStore)
      result = await loadRetainedComputeResult(storedJob, (key) => objects.getJson(principal.tenantId, key))
    }
    const response = includeResult ? { job, result } : { job }
    const responseDigest = includeResult ? storedJob.outputDigest : hashCanonical(response)
    const receipt = await store.recordReadReceipt({
      tenantId: principal.tenantId,
      subject: principal.subject,
      surface: "api",
      purpose,
      resource: `compute/${jobId}`,
      decision: "ALLOWED",
      resultDigest: responseDigest,
      resultCount: storedJob.outputObservationIds.length + storedJob.outputArtifactIds.length,
    })
    await store.recordAudit({
      tenantId: principal.tenantId,
      actorId: principal.subject,
      serviceId: config.serviceId,
      action: "compute.read",
      resource: jobId,
      outcome: "allowed",
      detail: { state: storedJob.state, includeResult, purpose, outputDigest: storedJob.outputDigest, readReceiptHash: receipt.receiptHash, admission: "UNADMITTED" },
    })
    return Response.json(response, {
      status: 200,
      headers: {
        "cache-control": "no-store",
        "x-read-receipt-hash": receipt.receiptHash,
        ...(responseDigest ? { "x-result-digest": responseDigest } : {}),
        "x-response-canonical-digest": hashCanonical(response),
        vary: "authorization, x-tenant-id, x-read-purpose",
      },
    })
  } catch (error) {
    return failed(error)
  } finally {
    await store?.close()
  }
}

function include(value: string | null): boolean {
  if (value == null || value === "status") return false
  if (value === "result") return true
  throw new FoundationError("compute-input", "include must be status or result.")
}

function identifier(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(value)) throw new FoundationError("compute-input", `${name} must be a bounded identifier.`)
  return value
}

function failed(error: unknown): Response {
  if (isFoundationError(error)) return Response.json({ error: error.code, message: error.message }, { status: error.http, headers: { "cache-control": "no-store" } })
  return Response.json({ error: "compute-failed", message: "The governed compute operation failed closed." }, { status: 500, headers: { "cache-control": "no-store" } })
}
