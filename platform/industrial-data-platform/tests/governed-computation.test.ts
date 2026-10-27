import assert from "node:assert/strict"
import test from "node:test"

import { FoundationError, isFoundationError } from "../src/foundation/canonical"
import { reconcileAffineState } from "../src/scientific/affine-reconciliation"
import {
  propagateCovariance,
  validateCovarianceArtifact,
  type CovarianceArtifact,
} from "../src/scientific/covariance-propagation"
import {
  assessKernelEligibility,
  kernelDeclarationDigest,
  retrieveSystemSubgraph,
  validateSystemGraph,
  type KernelBinding,
  type SystemGraph,
} from "../src/scientific/system-graph"

const digest = (character: string) => `sha256:${character.repeat(64)}`

const GRAPH: SystemGraph = {
  contract: "governed-system-graph.v1",
  tenantId: "tenant-huron",
  nodes: [
    { id: "obs-rate", tenantId: "tenant-huron", kind: "observation", contentDigest: digest("1"), sourceObservationIds: ["obs-rate"], partial: true, attributes: { amount: 240, capacity: null } },
    { id: "model-margin", tenantId: "tenant-huron", kind: "model", contentDigest: digest("2"), sourceObservationIds: ["obs-rate"], partial: true, attributes: { contract: "margin.v1" } },
    { id: "projection-margin", tenantId: "tenant-huron", kind: "transformation", contentDigest: digest("3"), sourceObservationIds: ["obs-rate"], partial: true, attributes: { standing: "UNADMITTED" } },
  ],
  edges: [
    { id: "edge-input", tenantId: "tenant-huron", kind: "input-to", from: "obs-rate", to: "model-margin", sourceObservationIds: ["obs-rate"], attributes: {} },
    { id: "edge-output", tenantId: "tenant-huron", kind: "output-of", from: "projection-margin", to: "model-margin", sourceObservationIds: ["obs-rate"], attributes: {} },
  ],
}

test("bounded graph retrieval is deterministic, tenant-safe, and non-authoritative", () => {
  validateSystemGraph(GRAPH)
  const retrieved = retrieveSystemSubgraph(GRAPH, {
    seedNodeIds: ["model-margin"], direction: "both", maxDepth: 2, maxNodes: 2,
  })
  assert.deepEqual(retrieved.nodes.map((node) => node.id), ["model-margin", "obs-rate"])
  assert.deepEqual(retrieved.edges.map((edge) => edge.id), ["edge-input"])
  assert.equal(retrieved.truncated, true)
  assert.equal(retrieved.standing, "UNADMITTED")
  assert.equal(retrieved.authoritative, false)
  assert.equal(retrieveSystemSubgraph(GRAPH, { seedNodeIds: ["model-margin"], direction: "both", maxDepth: 2, maxNodes: 2 }).graphDigest, retrieved.graphDigest)
  assert.throws(
    () => validateSystemGraph({ ...GRAPH, nodes: [{ ...GRAPH.nodes[0]!, tenantId: "other" }, ...GRAPH.nodes.slice(1)] }),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-tenant",
  )
  assert.throws(
    () => validateSystemGraph({ ...GRAPH, nodes: [{ ...GRAPH.nodes[0]!, sourceObservationIds: [] }, ...GRAPH.nodes.slice(1)] }),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-lineage",
  )
})

test("graph validation rejects malformed queries and cyclic attributes before hashing", () => {
  assert.throws(
    () => retrieveSystemSubgraph(GRAPH, { seedNodeIds: ["model-margin"], direction: "sideways", maxDepth: 1, maxNodes: 10 } as never),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-query",
  )
  const attributes: Record<string, unknown> = {}
  attributes.self = attributes
  assert.throws(
    () => validateSystemGraph({ ...GRAPH, nodes: [{ ...GRAPH.nodes[0]!, attributes: attributes as never }, ...GRAPH.nodes.slice(1)] }),
    (error: unknown) => isFoundationError(error) && error.code === "system-graph-json",
  )
})

test("kernel eligibility binds current ordered inputs without authorizing execution", () => {
  const declarationDigest = kernelDeclarationDigest(GRAPH, "model-margin", ["obs-rate"])
  const binding: KernelBinding = {
    contract: "governed-kernel-binding.v1",
    operationId: "margin.project",
    operationVersion: "margin.project.v1",
    targetNodeId: "model-margin",
    declarationDigest,
    orderedInputNodeIds: ["obs-rate"],
    orderedInputDigests: [digest("1")],
    sourceObservationIds: ["obs-rate"],
    runtimeDigest: digest("a"),
  }
  const eligible = assessKernelEligibility(GRAPH, binding)
  assert.equal(eligible.status, "ELIGIBLE")
  assert.equal(eligible.executionAuthorized, false)
  assert.equal(eligible.admissionGranted, false)
  const stale = assessKernelEligibility(GRAPH, { ...binding, orderedInputDigests: [digest("f")] })
  assert.equal(stale.status, "NOT_ELIGIBLE")
  assert.deepEqual(stale.reasons, ["input obs-rate digest is stale"])
})

const completeCovariance: CovarianceArtifact = {
  contract: "governed-covariance-artifact.v1",
  id: "cov-readings",
  quantityIds: ["reading-1", "reading-2", "reading-3"],
  units: ["hour", "hour", "hour"],
  frame: "facility-clock",
  basis: "shared-offset-plus-independent-reading",
  referenceValues: [4, 4, 4],
  matrix: [[1.09, 1, 1], [1, 1.09, 1], [1, 1, 1.09]],
  sourceObservationIds: ["obs-clock", "obs-reading-1", "obs-reading-2", "obs-reading-3"],
  coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null },
  assumptions: ["shared clock offset is correlated across all readings"],
}

test("covariance pushforward preserves correlation, order, and local limitations", () => {
  const receipt = propagateCovariance({
    contract: "governed-covariance-propagation.request.v1",
    operationId: "delay.mean-covariance",
    operationVersion: "delay.mean-covariance.v1",
    input: completeCovariance,
    jacobian: [[1 / 3, 1 / 3, 1 / 3]],
    output: { id: "cov-mean-delay", quantityIds: ["mean-delay"], units: ["hour"], frame: "facility-clock", basis: "arithmetic-mean", referenceValues: [4] },
    linearizationPoint: [4, 4, 4],
    modelNodeId: "model-mean-delay",
    modelContentDigest: digest("b"),
  })
  assert.ok(Math.abs(receipt.output.matrix[0]![0]! - 1.03) < 1e-12)
  assert.equal(receipt.method, "first-order-jacobian-pushforward")
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.authoritative, false)
  assert.match(receipt.limitations[0]!, /nonlinear models/)
})

test("partial covariance remains partial instead of manufacturing zero uncertainty", () => {
  const partial: CovarianceArtifact = {
    ...completeCovariance,
    id: "cov-partial",
    coverage: { isPartial: true, absentQuantityIds: ["capacity-confirmation"], treatment: "excluded-no-contribution", note: "Capacity confirmation was not observed." },
  }
  const receipt = propagateCovariance({
    contract: "governed-covariance-propagation.request.v1",
    operationId: "delay.mean-covariance",
    operationVersion: "delay.mean-covariance.v1",
    input: partial,
    jacobian: [[1 / 3, 1 / 3, 1 / 3]],
    output: { id: "cov-partial-mean", quantityIds: ["mean-delay"], units: ["hour"], frame: "facility-clock", basis: "partial-arithmetic-mean", referenceValues: [4] },
    linearizationPoint: [4, 4, 4],
    modelNodeId: "model-mean-delay",
    modelContentDigest: digest("c"),
  })
  assert.equal(receipt.output.coverage.isPartial, true)
  assert.deepEqual(receipt.output.coverage.absentQuantityIds, ["capacity-confirmation"])
  assert.match(receipt.output.coverage.note ?? "", /not represented as zero variance/)
  assert.throws(
    () => validateCovarianceArtifact({ ...completeCovariance, matrix: [[1, 2, 0], [2, 1, 0], [0, 0, 1]] }),
    (error: unknown) => isFoundationError(error) && error.code === "covariance-psd",
  )
  assert.throws(
    () => validateCovarianceArtifact({ ...completeCovariance, matrix: [[-5e-11, 0, 0], [0, 1, 0], [0, 0, 1]] }),
    (error: unknown) => isFoundationError(error) && error.code === "covariance-psd",
  )
  assert.throws(
    () => propagateCovariance({
      contract: "governed-covariance-propagation.request.v1",
      operationId: "delay.mean-covariance",
      operationVersion: "delay.mean-covariance.v1",
      input: completeCovariance,
      jacobian: [[1 / 3, 1 / 3, 1 / 3]],
      output: { id: "cov-invalid-reference", quantityIds: ["mean-delay"], units: ["hour"], frame: "facility-clock", basis: "arithmetic-mean", referenceValues: [4] },
      linearizationPoint: [3, 4, 4],
      modelNodeId: "model-mean-delay",
      modelContentDigest: digest("d"),
    }),
    (error: unknown) => isFoundationError(error) && error.code === "covariance-linearization",
  )
})

test("exact affine reconciliation retains the candidate and obeys the hold policy", () => {
  const candidate: CovarianceArtifact = {
    contract: "governed-covariance-artifact.v1",
    id: "cov-mass-candidate",
    quantityIds: ["stream-a", "stream-b"],
    units: ["kg", "kg"],
    frame: "batch-17",
    basis: "weigh-scale",
    referenceValues: [62, 41],
    matrix: [[4, 0], [0, 4]],
    sourceObservationIds: ["obs-scale-a", "obs-scale-b"],
    coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null },
    assumptions: ["scale errors are independent for this fixture"],
  }
  const baseRequest = {
    contract: "governed-affine-reconciliation.request.v1" as const,
    operationId: "mass-balance.reconcile",
    operationVersion: "mass-balance.reconcile.v1",
    candidateId: "candidate-batch-17",
    estimate: [62, 41],
    covariance: candidate,
    constraints: [{ id: "mass-total", coefficients: [1, 1], rightHandSide: 100, unit: "kg", exact: true as const, sourceObservationIds: ["obs-batch-total"] }],
    normalizedResidualHoldAbove: 2,
    outputCovarianceId: "cov-mass-reconciled",
  }
  const accepted = reconcileAffineState(baseRequest)
  assert.equal(accepted.status, "ACCEPTED")
  assert.deepEqual(accepted.candidateRetained.estimate, [62, 41])
  assert.deepEqual(accepted.reconciled?.estimate, [60.5, 39.5])
  assert.deepEqual(accepted.correction, [-1.5, -1.5])
  assert.deepEqual(accepted.reconciled?.covariance.matrix, [[2, -2], [-2, 2]])
  assert.deepEqual(accepted.postResidual, [0])
  assert.equal(accepted.normalizedResidual, 1.125)
  assert.equal(accepted.standing, "UNADMITTED")
  const held = reconcileAffineState({ ...baseRequest, normalizedResidualHoldAbove: 1 })
  assert.equal(held.status, "HELD")
  assert.equal(held.reconciled, null)
  assert.equal(held.correction, null)
  assert.throws(
    () => reconcileAffineState({ ...baseRequest, estimate: [61, 42] }),
    (error: unknown) => isFoundationError(error) && error.code === "affine-reference",
  )
  assert.throws(
    () => reconcileAffineState({ ...baseRequest, constraints: [{ ...baseRequest.constraints[0]!, unit: "lb" }] }),
    (error: unknown) => isFoundationError(error) && error.code === "affine-unit",
  )
})

test("affine reconciliation refuses redundant constraints instead of adding jitter", () => {
  const covariance: CovarianceArtifact = {
    ...completeCovariance,
    id: "cov-two",
    quantityIds: ["a", "b"], units: ["kg", "kg"], referenceValues: [1, 1], matrix: [[1, 0], [0, 1]],
  }
  assert.throws(
    () => reconcileAffineState({
      contract: "governed-affine-reconciliation.request.v1",
      operationId: "mass.reconcile",
      operationVersion: "v1",
      candidateId: "candidate",
      estimate: [1, 1],
      covariance,
      constraints: [
        { id: "one", coefficients: [1, 1], rightHandSide: 2, unit: "kg", exact: true, sourceObservationIds: ["obs-law"] },
        { id: "duplicate", coefficients: [2, 2], rightHandSide: 4, unit: "kg", exact: true, sourceObservationIds: ["obs-law"] },
      ],
      normalizedResidualHoldAbove: 2,
      outputCovarianceId: "output",
    }),
    (error: unknown) => error instanceof FoundationError && error.code === "affine-singular",
  )
})
