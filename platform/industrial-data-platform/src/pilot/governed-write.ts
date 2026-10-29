import { bindWorkflowSubmission, WORKFLOW_MARKER, type WorkflowComputeBinding, type WorkflowEnqueueFence } from "./workflow-compute-binding"
import { FoundationError } from "../foundation/canonical"
import type { PilotPrincipal } from "./auth"
import type { PilotConfig } from "./config"
import { MAX_RETAINED_OBSERVATION_BYTES, prepareGovernedComputeSubmission, verifyRetainedSourceEvidence, governedComputeJobView, prepareRetainedObservationRequest, validateRetainedObservationEnvelope, loadRetainedComputeResult, type RetainedObservationReceipt } from "./governed-compute"
import { PilotObjectStore } from "./object-store"
import { computeSubmissionCustodyKey, createComputeSubmissionCustody, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES, validateComputeSubmissionCustody } from "./instrument-replay"
import { PostgresComputeStore } from "../scaling/postgres"
import { CAPABILITY_JOB_CONTRACT } from "../capabilities/catalog"
import { CAPABILITY_MARKER } from "../capabilities/execution"
import { prepareCapabilitySubmission } from "../capabilities/submission"
import { resolveConfiguredCapabilityImplementation } from "../capabilities/runtime-catalog"
import { SHIPMENT_DISPOSITION_REQUEST, SHIPMENT_DISPOSITION_OBSERVATION, parseShipmentDisposition, prepareShipmentDisposition } from "../logistics/shipment-disposition"

/** Shared application writes. Only authenticated, explicitly authorized route
 * controllers call these; source retention, queue admission and audit remain
 * the existing authorities. This module neither mints nor promotes identities. */
export async function submitPilotCompute(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>, workflow?: WorkflowComputeBinding, workflowFence?: WorkflowEnqueueFence) {
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    const objects = new PilotObjectStore(config.objectStore)
    if (raw.contract !== CAPABILITY_JOB_CONTRACT && raw.payload && typeof raw.payload === "object" && Object.hasOwn(raw.payload, CAPABILITY_MARKER)) {
      throw new FoundationError("capability-binding", "Capability bindings must be prepared from immutable request references by the capability adapter.", 409)
    }
    if (raw.payload && typeof raw.payload === "object" && Object.hasOwn(raw.payload, WORKFLOW_MARKER)) throw new FoundationError("workflow-compute-binding", "Workflow child bindings are server-owned.", 409)
    let submission = raw.contract === CAPABILITY_JOB_CONTRACT ? await prepareCapabilitySubmission({
      tenantId: principal.tenantId, raw,
      resolveImplementation: (id, version, implementationId, implementationVersion) => resolveConfiguredCapabilityImplementation(process.cwd(), id, version, process.env,
        { id: implementationId, version: implementationVersion }),
      load: key => objects.getJson(principal.tenantId, key, undefined, MAX_RETAINED_OBSERVATION_BYTES),
    }) : prepareGovernedComputeSubmission({
      tenantId: principal.tenantId,
      contractId: raw.contractId,
      contractVersion: raw.contractVersion,
      idempotencyKey: raw.idempotencyKey,
      payload: raw.payload,
      sourceEvidence: raw.sourceEvidence,
      requestEvidence: raw.requestEvidence,
    })
    const verifiedSources = await verifyRetainedSourceEvidence(
      submission,
      principal.tenantId,
      (key) => objects.getJson(principal.tenantId, key, undefined, MAX_RETAINED_OBSERVATION_BYTES),
    )
    if (workflow) submission = bindWorkflowSubmission(submission, workflow)
    const enqueued = await store.enqueue({
      tenantId: principal.tenantId,
      contractId: submission.contractId,
      contractVersion: submission.contractVersion,
      idempotencyKey: submission.idempotencyKey,
      inputDigest: submission.inputDigest,
      inputObservationIds: submission.inputObservationIds,
      parameters: submission.parameters,
      payload: submission.payload,
      ...(workflow ? {workflowFence} : {}),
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
    return { duplicate: enqueued.duplicate, job }
  } finally { await store.close() }
}

export async function retainPilotObservation(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>) {
  if (raw.contract === SHIPMENT_DISPOSITION_REQUEST) return retainShipmentDisposition(config, principal, raw)
  if (raw.observation && typeof raw.observation === "object" && "contract" in raw.observation && raw.observation.contract === SHIPMENT_DISPOSITION_OBSERVATION) {
    throw new FoundationError("shipment-disposition", "Operator dispositions must be created through the authenticated exact-result contract.", 403)
  }
  return retainObservation(config, principal, raw)
}

async function retainShipmentDisposition(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>) {
  const request = parseShipmentDisposition(raw)
  if (!["pilot:observation-retain", "pilot:compute-read"].every(role => principal.roles.includes(role))) throw new FoundationError("forbidden", "Disposition requires current observation-retain and compute-read permissions.", 403)
  if (request.priorDisposition && !principal.roles.includes("pilot:observation-read")) throw new FoundationError("forbidden", "A correction requires permission to inspect its predecessor.", 403)
  const store = new PostgresComputeStore(config.databaseUrl), objects = new PilotObjectStore(config.objectStore)
  try {
    const job = await store.tenantJob(principal.tenantId, request.jobId)
    if (job.state !== "succeeded" || job.outputDigest !== request.resultDigest || job.contractId !== "logistics.shipment-exception") throw new FoundationError("shipment-disposition", "The exact successful shipment-exception result is required.", 409)
    const result = await loadRetainedComputeResult(job, key => objects.getJson(principal.tenantId, key))
    const submission = validateComputeSubmissionCustody(await objects.getJson(principal.tenantId, computeSubmissionCustodyKey(job.id, job.inputDigest), undefined, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES), job)
    const prior = request.priorDisposition && validateRetainedObservationEnvelope(await objects.getJson(principal.tenantId, request.priorDisposition.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), principal.tenantId, request.priorDisposition)
    if (prior) {
      // The existing SQL read policy requires a matching successful retention
      // audit. An orphaned immutable object is not a completed predecessor.
      await store.recordReadReceipt({ tenantId: principal.tenantId, subject: principal.subject, surface: "api", purpose: "observation-inspection",
        resource: `observations/${prior.observationId}/${prior.observationDigest.slice(7)}`, decision: "ALLOWED", resultDigest: prior.observationDigest.slice(7), resultCount: 1 })
    }
    const observation = prepareShipmentDisposition(raw, principal, job, result, submission, prior)
    return await retainObservation(config, principal, { observation })
  } finally { await store.close() }
}

async function retainObservation(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>) {
  const store = new PostgresComputeStore(config.databaseUrl)
  try {
    const envelope = prepareRetainedObservationRequest(principal.tenantId, raw)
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
    const audit = await store.recordAudit({
      tenantId: principal.tenantId,
      actorId: principal.subject,
      serviceId: config.serviceId,
      action: "observation.retain",
      resource: envelope.objectKey,
      outcome: "succeeded",
      detail: receipt,
    })
    return { ...receipt, auditEventHash: audit.eventHash }
  } finally { await store.close() }
}
