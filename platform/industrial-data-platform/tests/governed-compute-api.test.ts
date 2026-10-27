import assert from "node:assert/strict"
import test from "node:test"

import { FoundationError, isFoundationError } from "../src/foundation/canonical"
import {
  assertRetainedDecisionMatch,
  bindRetainedDecisionInput,
  createRetainedObservationEnvelope,
  createRetainedDecisionEnvelope,
  governedComputeJobView,
  loadRetainedComputeResult,
  MAX_RETAINED_OBSERVATION_BYTES,
  prepareGovernedComputeSubmission,
  prepareRetainedObservationRequest,
  retainedEnvelopeDigest,
  retainedComputeResultDigest,
  validateRetainedComputeResult,
  verifyRetainedSourceEvidence,
} from "../src/pilot/governed-compute"
import type { ComputeJob } from "../src/scaling/queue"

test("governed covariance submission binds tenant, server digest, and payload lineage", () => {
  const payload = {
    contract: "governed-covariance-propagation.request.v1",
    tenantId: "tenant-attacker",
    input: { sourceObservationIds: ["obs-b", "obs-a", "obs-a"] },
  }
  const submission = prepareGovernedComputeSubmission({
    tenantId: "tenant-a",
    contractId: "uncertainty.covariance-propagate",
    contractVersion: "uncertainty.covariance-propagate.v1",
    idempotencyKey: "covariance-run-1",
    payload,
  })
  assert.deepEqual(submission.inputObservationIds, ["obs-a", "obs-b"])
  assert.equal(submission.payload.tenantId, "tenant-a")
  assert.equal(payload.tenantId, "tenant-attacker", "Tenant binding must not mutate caller-owned input.")
  assert.match(submission.inputDigest, /^[a-f0-9]{64}$/)
  assert.notEqual(prepareGovernedComputeSubmission({ ...submissionInput(payload), tenantId: "tenant-b" }).inputDigest, submission.inputDigest)
  assert.equal("inputDigest" in payload, false, "The server must not trust a caller-supplied digest.")
})

test("governed source references resolve exact tenant-bound retained observations", async () => {
  const observationA = createRetainedObservationEnvelope("tenant-a", { id: "obs-a", value: 11, unit: "hour" })
  const observationB = createRetainedObservationEnvelope("tenant-a", { id: "obs-b", value: 13, unit: "hour" })
  const sourceEvidence = [observationB, observationA].map(({ observationId, observationDigest }) => ({ observationId, observationDigest }))
  const payload = { contract: "governed-covariance-propagation.request.v1", input: { sourceObservationIds: ["obs-a", "obs-b"] } }
  const submission = prepareGovernedComputeSubmission({ ...submissionInput(payload), sourceEvidence })
  assert.deepEqual(submission.parameters.sourceEvidence.map((item) => item.observationId), ["obs-a", "obs-b"])
  const retained = new Map([observationA, observationB].map((item) => [item.objectKey, item]))
  const verified = await verifyRetainedSourceEvidence(submission, "tenant-a", async (key) => retained.get(key))
  assert.deepEqual(verified.map((item) => item.observationId), ["obs-a", "obs-b"])

  const missing = prepareGovernedComputeSubmission({ ...submissionInput(payload), sourceEvidence: sourceEvidence.slice(0, 1) })
  await assert.rejects(
    verifyRetainedSourceEvidence(missing, "tenant-a", async (key) => retained.get(key)),
    (error: unknown) => isFoundationError(error) && error.code === "compute-source-evidence",
  )
  await assert.rejects(
    verifyRetainedSourceEvidence(submission, "tenant-a", async (key) => ({ ...retained.get(key), tenantId: "tenant-b" })),
    (error: unknown) => isFoundationError(error) && error.code === "compute-source-evidence",
  )
  assert.notEqual(
    submission.inputDigest,
    prepareGovernedComputeSubmission({ ...submissionInput(payload), sourceEvidence: [
      sourceEvidence[0],
      { ...sourceEvidence[1], observationDigest: `sha256:${"f".repeat(64)}` },
    ] }).inputDigest,
    "The job input digest must bind retained source evidence digests.",
  )
})

test("observation retention stamps server custody fields and enforces exact bounded input", () => {
  const envelope = prepareRetainedObservationRequest("tenant-a", {
    observation: { id: "obs-retain-1", value: 11, missingField: null },
  })
  assert.equal(envelope.tenantId, "tenant-a")
  assert.equal(envelope.standing, "UNADMITTED")
  assert.equal(envelope.authoritative, false)
  assert.equal(envelope.objectKey, `observations/by-digest/${envelope.observationDigest.slice(7)}.json`)
  assert.throws(
    () => prepareRetainedObservationRequest("tenant-a", { observation: { id: "obs-retain-1" }, tenantId: "tenant-b" }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-source-evidence",
  )
  assert.throws(
    () => prepareRetainedObservationRequest("tenant-a", { observation: { id: "obs-cross-tenant", source: { tenantId: "tenant-b" } } }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-tenant" && error.http === 403,
  )
  for (const authority of [
    { authoritative: true },
    { standing: "ADMITTED" },
    { admission: "ADMITTED" },
    { source: { authoritative: true } },
  ]) {
    assert.throws(
      () => prepareRetainedObservationRequest("tenant-a", { observation: { id: "obs-authority-confusion", ...authority } }),
      (error: unknown) => isFoundationError(error) && error.code === "compute-authority" && error.http === 403,
    )
  }
  assert.doesNotThrow(() => prepareRetainedObservationRequest("tenant-a", {
    observation: { id: "obs-explicit-unadmitted", tenantId: "tenant-a", authoritative: false, standing: "UNADMITTED", admission: "UNADMITTED" },
  }))
  assert.throws(
    () => prepareRetainedObservationRequest("tenant-a", {
      observation: { id: "obs-too-large", value: "x".repeat(MAX_RETAINED_OBSERVATION_BYTES) },
    }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-source-evidence-size" && error.http === 413,
  )
  let nested: Record<string, unknown> = { terminal: true }
  for (let depth = 0; depth < 40; depth += 1) nested = { nested }
  assert.throws(
    () => prepareRetainedObservationRequest("tenant-a", { observation: { id: "obs-too-deep", nested } }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-source-evidence-size" && error.http === 413,
  )
})

test("affine, graph, and settlement submissions derive their complete source lineage", () => {
  const affine = prepareGovernedComputeSubmission({
    tenantId: "tenant-a",
    contractId: "reconciliation.affine-exact",
    contractVersion: "reconciliation.affine-exact.v1",
    idempotencyKey: "affine-run-1",
    payload: {
      contract: "governed-affine-reconciliation.request.v1",
      covariance: { sourceObservationIds: ["obs-scale-b", "obs-scale-a"] },
      constraints: [
        { sourceObservationIds: ["obs-balance"] },
        { sourceObservationIds: ["obs-scale-a", "obs-law"] },
      ],
    },
  })
  assert.deepEqual(affine.inputObservationIds, ["obs-balance", "obs-law", "obs-scale-a", "obs-scale-b"])

  const graph = prepareGovernedComputeSubmission({
    tenantId: "tenant-a",
    contractId: "graph.retrieve-bounded",
    contractVersion: "graph.retrieve-bounded.v1",
    idempotencyKey: "graph-run-1",
    payload: {
      graph: {
        contract: "governed-system-graph.v1",
        tenantId: "tenant-a",
        nodes: [
          { tenantId: "tenant-a", sourceObservationIds: ["obs-rate"] },
          { tenantId: "tenant-a", sourceObservationIds: ["obs-capacity"] },
        ],
        edges: [{ tenantId: "tenant-a", sourceObservationIds: ["obs-rate", "obs-capacity"] }],
      },
      query: { seedNodeIds: ["model"] },
    },
  })
  assert.deepEqual(graph.inputObservationIds, ["obs-capacity", "obs-rate"])

  const kernel = prepareGovernedComputeSubmission({
    tenantId: "tenant-a",
    contractId: "graph.kernel-eligibility",
    contractVersion: "graph.kernel-eligibility.v1",
    idempotencyKey: "kernel-run-1",
    payload: {
      graph: {
        contract: "governed-system-graph.v1",
        tenantId: "tenant-a",
        nodes: [{ tenantId: "tenant-a", sourceObservationIds: ["obs-graph-input"] }],
        edges: [],
      },
      binding: {
        contract: "governed-kernel-binding.v1",
        sourceObservationIds: ["obs-binding-input"],
      },
    },
  })
  assert.deepEqual(kernel.inputObservationIds, ["obs-binding-input", "obs-graph-input"])

  const settlement = prepareGovernedComputeSubmission({
    tenantId: "tenant-a",
    contractId: "decision.settlement-capture",
    contractVersion: "decision.settlement-capture.v1",
    idempotencyKey: "settlement-run-1",
    payload: {
      decision: {
        id: "case-settlement",
        production: "NO-GO",
        admission: "UNADMITTED",
        observations: [
          { id: "obs-booking", smallExponent: 1e-7, largeExponent: 1e21, negativeZero: -0, "évidence": "航運", "𐀀": "surrogate" },
          { id: "obs-pickup" },
          { id: "obs-delivery" },
        ],
      },
      settlement: {
        settlementId: "settlement-1",
        knownAt: "2026-10-27T12:00:00.000Z",
        timeScale: "UTC",
        pickupAt: { sourceIds: ["obs-pickup"] },
        deliveredAt: { sourceIds: ["obs-delivery"] },
        rejected: { sourceIds: ["obs-booking"] },
      },
    },
  })
  assert.deepEqual(settlement.inputObservationIds, ["obs-booking", "obs-delivery", "obs-pickup"])
  assert.equal("decision" in settlement.payload, false)
  assert.equal(settlement.retainedInputs.length, 1)
  const envelope = settlement.retainedInputs[0]!.value
  assert.equal(settlement.retainedInputs[0]!.digest, retainedEnvelopeDigest(envelope))
  assert.equal((settlement.payload as { retainedInputDigest?: string }).retainedInputDigest, settlement.retainedInputs[0]!.digest)
  assert.equal(settlement.payload.decisionEnvelope && (settlement.payload.decisionEnvelope as { decisionDigest: string }).decisionDigest, envelope.decisionDigest)
  assert.deepEqual(assertRetainedDecisionMatch(envelope, structuredClone(envelope), "tenant-a"), envelope)
  assert.throws(
    () => assertRetainedDecisionMatch(envelope, { ...envelope, decisionId: "other-case" }, "tenant-a"),
    (error: unknown) => isFoundationError(error) && error.code === "compute-decision-envelope",
  )
})

test("retained decision envelopes bind tenant, decision bytes, authority, and deterministic object key", () => {
  const decision = {
    id: "case-envelope",
    production: "NO-GO" as const,
    admission: "UNADMITTED" as const,
    observations: [],
  } as never
  const envelope = createRetainedDecisionEnvelope("tenant-a", decision)
  assert.match(envelope.decisionDigest, /^sha256:[a-f0-9]{64}$/)
  assert.equal(envelope.objectKey, `decisions/by-digest/${envelope.decisionDigest.slice(7)}.json`)
  assert.throws(
    () => assertRetainedDecisionMatch(envelope, { ...envelope, tenantId: "tenant-b" }, "tenant-a"),
    (error: unknown) => isFoundationError(error) && error.code === "compute-decision-envelope",
  )
  assert.throws(
    () => createRetainedDecisionEnvelope("tenant-a", { ...(decision as Record<string, unknown>), admission: "ADMITTED" } as never),
    (error: unknown) => isFoundationError(error) && error.code === "compute-authority" && error.http === 403,
  )
})

test("settlement workers reload and compare the immutable decision before execution", async () => {
  const decision = {
    id: "case-retained-worker",
    production: "NO-GO" as const,
    admission: "UNADMITTED" as const,
    observations: [],
  } as never
  const envelope = createRetainedDecisionEnvelope("tenant-a", decision)
  const settlementJob = computeJob({
    contractId: "decision.settlement-capture",
    contractVersion: "decision.settlement-capture.v1",
    payload: { tenantId: "tenant-a", decisionEnvelope: envelope, settlement: {} },
  })
  const reads: string[] = []
  const bound = await bindRetainedDecisionInput(settlementJob, async (tenantId, key) => {
    reads.push(`${tenantId}:${key}`)
    return structuredClone(envelope)
  })
  assert.deepEqual(reads, [`tenant-a:${envelope.objectKey}`])
  assert.deepEqual((bound.payload as { decisionEnvelope: unknown }).decisionEnvelope, envelope)
  await assert.rejects(
    bindRetainedDecisionInput(settlementJob, async () => ({ ...envelope, decision: { ...(decision as Record<string, unknown>), id: "changed" } })),
    (error: unknown) => isFoundationError(error) && error.code === "compute-decision-envelope",
  )
})

test("governed compute refuses unapproved versions and cross-tenant graphs", () => {
  assert.throws(
    () => prepareGovernedComputeSubmission({ ...submissionInput({ contract: "governed-covariance-propagation.request.v1", input: { sourceObservationIds: ["obs-a"] } }), contractVersion: "v2" }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-contract",
  )
  assert.throws(
    () => prepareGovernedComputeSubmission({
      tenantId: "tenant-a",
      contractId: "graph.kernel-eligibility",
      contractVersion: "graph.kernel-eligibility.v1",
      idempotencyKey: "graph-binding-1",
      payload: {
        graph: { contract: "governed-system-graph.v1", tenantId: "tenant-b", nodes: [], edges: [] },
        binding: { contract: "governed-kernel-binding.v1" },
      },
    }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-tenant" && error.http === 403,
  )
  assert.throws(
    () => prepareGovernedComputeSubmission({
      tenantId: "tenant-a",
      contractId: "graph.retrieve-bounded",
      contractVersion: "graph.retrieve-bounded.v1",
      idempotencyKey: "graph-node-tenant-1",
      payload: {
        graph: {
          contract: "governed-system-graph.v1",
          tenantId: "tenant-a",
          nodes: [{ tenantId: "tenant-b", sourceObservationIds: ["obs-private"] }],
          edges: [],
        },
        query: { seedNodeIds: ["model"] },
      },
    }),
    (error: unknown) => isFoundationError(error) && error.code === "compute-tenant" && error.http === 403,
  )
})

test("compute status redacts payload and retained results are bound to the completed job", () => {
  const result = {
    jobId: "job-1",
    contractId: "uncertainty.covariance-propagate",
    contractVersion: "uncertainty.covariance-propagate.v1",
    imageDigest: `sha256:${"a".repeat(64)}`,
    admission: "UNADMITTED" as const,
    value: { contract: "governed-covariance-propagation.receipt.v1", secretFixture: "retained-only" },
  }
  const job = computeJob({ outputDigest: retainedComputeResultDigest(result) })
  const view = governedComputeJobView(job)
  assert.equal(view.admission, "UNADMITTED")
  assert.equal("payload" in view, false)
  assert.equal("idempotencyKey" in view, false)
  assert.equal("parameterDigest" in view, false)
  assert.equal("leaseOwner" in view, false)
  assert.equal("leaseToken" in view, false)
  assert.equal(JSON.stringify(view).includes("secret-payload"), false)
  assert.equal(JSON.stringify(view).includes("internal-error-detail"), false)
  assert.equal(JSON.stringify(view).includes("worker-identity"), false)
  assert.equal(JSON.stringify(view).includes("private-lease-token"), false)
  assert.deepEqual(validateRetainedComputeResult(result, job), result)
  assert.throws(
    () => validateRetainedComputeResult({ ...result, jobId: "other" }, job),
    (error: unknown) => isFoundationError(error) && error.code === "compute-result-integrity",
  )
  assert.throws(
    () => validateRetainedComputeResult({ ...result, imageDigest: "latest" }, job),
    (error: unknown) => isFoundationError(error) && error.code === "compute-result-integrity",
  )
  assert.throws(
    () => governedComputeJobView(computeJob({ contractId: "cost.volume-breakpoint", contractVersion: "cost.volume-breakpoint.v1" })),
    (error: unknown) => isFoundationError(error) && error.code === "compute-contract" && error.http === 403,
  )
  assert.throws(
    () => governedComputeJobView(computeJob({ outputAdmission: "ADMITTED" as never })),
    (error: unknown) => isFoundationError(error) && error.code === "compute-contract" && error.http === 403,
  )
})

test("retained result reads fall back to the legacy fixed key only after a typed object miss", async () => {
  const result = {
    jobId: "job-1",
    contractId: "uncertainty.covariance-propagate",
    contractVersion: "uncertainty.covariance-propagate.v1",
    imageDigest: null,
    admission: "UNADMITTED" as const,
    value: { contract: "governed-covariance-propagation.receipt.v1" },
  }
  const job = computeJob({ outputDigest: retainedComputeResultDigest(result) })
  const currentKey = `compute/${job.id}/results/${job.outputDigest}.json`
  const legacyKey = `compute/${job.id}/result.json`
  const reads: string[] = []
  const loaded = await loadRetainedComputeResult(job, async (key) => {
    reads.push(key)
    if (key === currentKey) throw new FoundationError("object-not-found", "The content-addressed result is absent.", 404)
    if (key === legacyKey) return result
    throw new Error(`Unexpected object key ${key}`)
  })
  assert.deepEqual(loaded, result)
  assert.deepEqual(reads, [currentKey, legacyKey])

  const storageFailure = new FoundationError("object-store", "The object service is unavailable.", 503)
  let failedReads = 0
  await assert.rejects(
    loadRetainedComputeResult(job, async () => {
      failedReads += 1
      throw storageFailure
    }),
    (error: unknown) => error === storageFailure,
  )
  assert.equal(failedReads, 1, "A storage failure must not trigger a read from the legacy key.")
})

function submissionInput(payload: unknown) {
  return {
    tenantId: "tenant-a",
    contractId: "uncertainty.covariance-propagate",
    contractVersion: "uncertainty.covariance-propagate.v1",
    idempotencyKey: "covariance-run-1",
    payload,
  }
}

function computeJob(overrides: Partial<ComputeJob> = {}): ComputeJob {
  return {
    id: "job-1",
    tenantId: "tenant-a",
    contractId: "uncertainty.covariance-propagate",
    contractVersion: "uncertainty.covariance-propagate.v1",
    idempotencyKey: "private-idempotency-key",
    inputDigest: "b".repeat(64),
    parameterDigest: "c".repeat(64),
    inputObservationIds: ["obs-a"],
    payload: { secret: "secret-payload" },
    payloadBytes: 27,
    priority: 0,
    state: "succeeded",
    attempt: 1,
    maxAttempts: 3,
    availableAt: "2026-10-27T12:00:00.000Z",
    leaseOwner: "worker-identity",
    leaseToken: "private-lease-token",
    leaseUntil: null,
    outputDigest: "d".repeat(64),
    outputObservationIds: ["result-1"],
    outputArtifactIds: [],
    outputAdmission: "UNADMITTED",
    errorCode: null,
    errorDetail: "internal-error-detail",
    createdAt: "2026-10-27T12:00:00.000Z",
    updatedAt: "2026-10-27T12:00:01.000Z",
    ...overrides,
  }
}
