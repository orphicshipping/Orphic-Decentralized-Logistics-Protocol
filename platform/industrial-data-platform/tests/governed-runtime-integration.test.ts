import assert from "node:assert/strict"
import test from "node:test"

import { COPPER_CANDIDATE } from "../src/decision/example"
import { observe } from "../src/decision/observation"
import type { OperationalSettlement } from "../src/decision/settlement"
import { openCase } from "../src/decision/workflow"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { executeTransformation } from "../src/pilot/runtime-handlers"
import { createRetainedDecisionEnvelope } from "../src/pilot/governed-compute"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { graphDigest, kernelDeclarationDigest, type SystemGraph } from "../src/scientific/system-graph"
import { repoRoot } from "./support"

const digest = (character: string) => `sha256:${character.repeat(64)}`
const graph: SystemGraph = {
  contract: "governed-system-graph.v1",
  tenantId: "tenant-a",
  nodes: [
    { id: "obs-rate", tenantId: "tenant-a", kind: "observation", contentDigest: digest("1"), sourceObservationIds: ["source-evidence"], partial: true, attributes: { amount: 240, capacity: null } },
    { id: "model-margin", tenantId: "tenant-a", kind: "model", contentDigest: digest("2"), sourceObservationIds: ["source-evidence"], partial: true, attributes: { contract: "margin.v1" } },
  ],
  edges: [
    { id: "edge-input", tenantId: "tenant-a", kind: "input-to", from: "obs-rate", to: "model-margin", sourceObservationIds: ["source-evidence"], attributes: {} },
  ],
}

test("catalogued graph transformations dispatch through the supervised Node runtime", async () => {
  const retrievalSpec = registered("graph.retrieve-bounded")
  const retrieved = await executeTransformation(job(retrievalSpec, {
    tenantId: "tenant-a",
    graph,
    query: { seedNodeIds: ["model-margin"], direction: "both", maxDepth: 1, maxNodes: 10 },
  }), retrievalSpec, new AbortController().signal)
  assert.equal((retrieved.value as { contract: string }).contract, "governed-system-graph.retrieval.v1")
  assert.deepEqual(retrieved.observationIds, [])
  assert.match(retrieved.artifactIds[0]!, /^artifact:graph\.retrieve-bounded:[a-f0-9]{64}$/)

  const eligibilitySpec = registered("graph.kernel-eligibility")
  const binding = {
    contract: "governed-kernel-binding.v1" as const,
    operationId: "margin.project",
    operationVersion: "margin.project.v1",
    targetNodeId: "model-margin",
    declarationDigest: kernelDeclarationDigest(graph, "model-margin", ["obs-rate"]),
    orderedInputNodeIds: ["obs-rate"],
    orderedInputDigests: [digest("1")],
    sourceObservationIds: ["source-evidence"],
    runtimeDigest: digest("a"),
  }
  const eligible = await executeTransformation(job(eligibilitySpec, {
    tenantId: "tenant-a",
    graph,
    binding,
  }), eligibilitySpec, new AbortController().signal)
  assert.deepEqual(eligible.value, {
    contract: "governed-kernel-eligibility.v1",
    status: "ELIGIBLE",
    operationId: "margin.project",
    operationVersion: "margin.project.v1",
    targetNodeId: "model-margin",
    graphDigest: graphDigest(graph),
    bindingDigest: `sha256:${hashCanonical(binding)}`,
    declarationDigest: kernelDeclarationDigest(graph, "model-margin", ["obs-rate"]),
    runtimeDigest: digest("a"),
    sourceObservationIds: ["source-evidence"],
    reasons: [],
    executionAuthorized: false,
    admissionGranted: false,
    standing: "UNADMITTED",
    authoritative: false,
  })
})

test("settlement capture dispatches as an unadmitted transformation with real output lineage", async () => {
  const source = observe({
    id: "source-evidence",
    subject: "shipment-17",
    predicate: "operations-record",
    value: "retained",
    presence: "present",
    unit: null,
    acquisitionId: "operations-17",
    distributors: ["operations"],
    digest: "1".repeat(64),
    observationTime: "2026-09-01T00:00:00.000Z",
    observationScale: "UTC",
    receiptTime: "2026-09-03T00:00:00.000Z",
    frame: null,
    uncertainty: "fixture",
  })
  const decision = openCase("case-settlement", COPPER_CANDIDATE, [source])
  const field = <T>(value: T) => ({ presence: "observed" as const, value, sourceIds: [source.id], uncertainty: "retained operational record" })
  const settlement: OperationalSettlement = {
    settlementId: "settlement-17",
    knownAt: "2026-09-03T00:00:00.000Z",
    timeScale: "UTC",
    pickupAt: field("2026-09-01T14:00:00.000Z"),
    deliveredAt: field("2026-09-02T18:00:00.000Z"),
    originArrivedAt: field("2026-09-01T13:45:00.000Z"),
    originDepartedAt: field("2026-09-01T14:15:00.000Z"),
    destinationArrivedAt: field("2026-09-02T17:45:00.000Z"),
    destinationDepartedAt: field("2026-09-02T18:30:00.000Z"),
    carrierInvoice: field({ amount: 1_500, currency: "CAD" }),
    accessorialCost: field({ amount: 100, currency: "CAD" }),
    shipperRevenue: field({ amount: 2_200, currency: "CAD" }),
    damageCost: field({ amount: 0, currency: "CAD" }),
    rejected: field(0),
  }
  const spec = registered("decision.settlement-capture")
  const decisionEnvelope = createRetainedDecisionEnvelope("tenant-a", decision)
  const result = await executeTransformation(job(spec, { tenantId: "tenant-a", decisionEnvelope, settlement }), spec, new AbortController().signal)
  const capture = result.value as { contract: string; tenantId: string; standing: string; authoritative: boolean; recordedObservationIds: string[] }
  assert.equal(capture.contract, "decision.operational-settlement.v1")
  assert.equal(capture.tenantId, "tenant-a")
  assert.equal(capture.standing, "UNADMITTED")
  assert.equal(capture.authoritative, false)
  assert.deepEqual(result.observationIds, capture.recordedObservationIds)
  assert.equal(result.observationIds.length, 4)
})

test("the Node runtime refuses oversized transformation output before retention", async () => {
  const spec = registered("cost.volume-breakpoint")
  await assert.rejects(
    executeTransformation(job(spec, {
      id: "oversized",
      volume: 1,
      volumeUnit: "t",
      currency: "USD",
      tiers: [{ upTo: null, rate: 1, sourceObservationId: "source-evidence", coverage: "complete" }],
      assumptions: ["x".repeat(8 * 1024 * 1024)],
      applicability: "output-boundary-rehearsal",
    }), spec, new AbortController().signal),
    (error: unknown) => isFoundationError(error) && error.code === "worker-output-limit",
  )
})

function registered(id: string): RegisteredTransformation {
  const registry = new TransformationRegistry()
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === id)
  assert.ok(candidate, `Missing catalog entry ${id}.`)
  return registry.register(candidate).spec
}

function job(spec: RegisteredTransformation, payload: unknown): ComputeJob {
  const now = "2026-10-27T12:00:00.000Z"
  return {
    id: `job-${spec.id}`,
    tenantId: "tenant-a",
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: `run-${spec.id}`,
    inputDigest: "b".repeat(64),
    parameterDigest: "c".repeat(64),
    inputObservationIds: ["source-evidence"],
    payload,
    payloadBytes: 1,
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 3,
    availableAt: now,
    leaseOwner: "worker-node",
    leaseToken: "worker-node-token",
    leaseUntil: "2026-10-27T12:01:15.000Z",
    outputDigest: null,
    outputObservationIds: [],
    outputArtifactIds: [],
    outputAdmission: "UNADMITTED",
    errorCode: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  }
}
