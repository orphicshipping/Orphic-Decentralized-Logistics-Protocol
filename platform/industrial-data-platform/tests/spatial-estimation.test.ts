import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { estimateSpatialField, type SpatialEstimationRequest } from "../src/scientific/spatial-estimation"

function fixture(): SpatialEstimationRequest {
  return {
    contract: "spatial.ordinary-kriging.request.v1", tenantId: "pilot-huron-south", estimationId: "spatial-estimate-1",
    snapshotAt: "2026-10-27T12:00:00.000Z", frame: "yard-metric", coordinateSystem: "local-cartesian-2d", coordinateUnit: "m", valueUnit: "hour",
    inputObservationIds: ["obs-model", "obs-a", "obs-b", "obs-target"],
    model: { id: "exponential-1", covariance: "exponential", processVariance: 4, correlationLengthM: 10, sourceObservationIds: ["obs-model"] },
    observations: [
      { id: "reading-a", positionM: [0, 0], value: 2, noiseVariance: 0, partial: false, conflictsWith: [], sourceObservationIds: ["obs-a"] },
      { id: "reading-b", positionM: [20, 0], value: 6, noiseVariance: 0, partial: false, conflictsWith: [], sourceObservationIds: ["obs-b"] },
    ],
    targets: [{ id: "midpoint", positionM: [10, 0], sourceObservationIds: ["obs-target"] }],
    neighborhood: { radiusM: 30, minNeighbors: 2, maxNeighbors: 2 },
  }
}

function close(actual: number | null, expected: number, tolerance = 1e-10): void {
  assert.notEqual(actual, null)
  assert.ok(Math.abs(actual! - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} differs from ${expected}`)
}

test("ordinary kriging midpoint has symmetric weights and independently derived latent-model variance", () => {
  const result = estimateSpatialField(fixture())
  const target = result.targets[0]!
  assert.equal(target.status, "ESTIMATED")
  close(target.estimate, 4)
  close(target.neighbors[0]!.weight, 0.5)
  close(target.neighbors[1]!.weight, 0.5)
  // Directly compute Var((Z(0)+Z(20))/2 - Z(10)) from the declared covariance.
  close(target.conditionalModelVariance, 4 * (1.5 + 0.5 * Math.exp(-2) - 2 * Math.exp(-1)))
  assert.equal(target.varianceBasis, "latent-field-conditional-on-fixed-covariance-and-independent-declared-noise")
  assert.equal(result.coverage.wholeDomainCoverageEstablished, false)
  assert.equal(result.coverage.isPartial, true)
})

test("noiseless colocated target reproduces the measured value without averaging", () => {
  const request = fixture()
  request.targets[0]!.positionM = [20, 0]
  const target = estimateSpatialField(request).targets[0]!
  assert.equal(target.status, "ESTIMATED")
  close(target.estimate, 6)
  close(target.conditionalModelVariance, 0)
  close(target.neighbors[0]!.weight, 1)
  close(target.neighbors[1]!.weight, 0)
})

test("single-neighbor ordinary mean constraint differs from simple-kriging shrinkage and retains noise variance", () => {
  const request = fixture()
  request.observations = [request.observations[0]!]
  request.observations[0]!.noiseVariance = 1
  request.targets[0]!.positionM = [0, 0]
  request.inputObservationIds = ["obs-model", "obs-a", "obs-target"]
  request.neighborhood = { radiusM: 1, minNeighbors: 1, maxNeighbors: 1 }
  const target = estimateSpatialField(request).targets[0]!
  close(target.estimate, 2)
  close(target.neighbors[0]!.weight, 1)
  close(target.conditionalModelVariance, 1)
})

test("constant fields and covariance scaling preserve unbiased means and scale conditional variance", () => {
  const request = fixture()
  request.observations.forEach((row) => { row.value = 1e12; row.noiseVariance = 0.25 })
  const baseline = estimateSpatialField(request).targets[0]!
  assert.equal(baseline.estimate, 1e12)
  request.model.processVariance *= 50
  request.observations.forEach((row) => { row.noiseVariance! *= 50 })
  const scaled = estimateSpatialField(request).targets[0]!
  assert.equal(scaled.estimate, 1e12)
  close(scaled.conditionalModelVariance, baseline.conditionalModelVariance! * 50)
  scaled.neighbors.forEach((row, i) => close(row.weight, baseline.neighbors[i]!.weight))
})

test("missing, unquantified-noise and conflicting observations remain excluded with complete source lineage", () => {
  const request = fixture()
  request.observations.push(
    { id: "missing-value", positionM: [5, 0], value: null, noiseVariance: 0, partial: true, conflictsWith: [], sourceObservationIds: ["obs-missing"] },
    { id: "missing-noise", positionM: [6, 0], value: 100, noiseVariance: null, partial: true, conflictsWith: [], sourceObservationIds: ["obs-noise"] },
    { id: "conflict", positionM: [7, 0], value: 100, noiseVariance: 0, partial: false, conflictsWith: ["obs-conflicting-claim"], sourceObservationIds: ["obs-conflict"] },
  )
  request.inputObservationIds.push("obs-missing", "obs-noise", "obs-conflict", "obs-conflicting-claim")
  const result = estimateSpatialField(request)
  close(result.targets[0]!.estimate, 4)
  assert.equal(result.targets[0]!.partial, true)
  assert.deepEqual(result.excludedObservations.map((row) => row.reasons), [["value-unobserved"], ["noise-variance-unobserved"], ["unresolved-conflict"]])
  assert.deepEqual(result.sourceObservationIds, [...request.inputObservationIds].sort())
  assert.deepEqual(result.targets[0]!.neighbors.map((row) => row.observationId), ["reading-a", "reading-b"])
})

test("usable partial observations stay usable but do not become complete support", () => {
  const request = fixture()
  request.observations[0]!.partial = true
  const result = estimateSpatialField(request)
  assert.equal(result.targets[0]!.status, "ESTIMATED")
  assert.equal(result.targets[0]!.partial, true)
  assert.equal(result.measurementSupportEstablished, false)
})

test("neighborhood radius boundary and deterministic ties are explicit without global extrapolation", () => {
  const request = fixture()
  request.neighborhood = { radiusM: 10, minNeighbors: 1, maxNeighbors: 1 }
  const result = estimateSpatialField(request)
  const target = result.targets[0]!
  close(target.estimate, 2)
  assert.equal(target.neighborhoodTruncated, true)
  assert.deepEqual(target.neighbors.map((row) => row.observationId), ["reading-a"])
  assert.deepEqual(target.reasons, ["neighborhood-truncated-to-declared-maximum"])
  request.neighborhood.radiusM = 9.999
  const outside = estimateSpatialField(request).targets[0]!
  assert.equal(outside.status, "UNSUPPORTED")
  assert.equal(outside.estimate, null)
  assert.equal(outside.conditionalModelVariance, null)
})

test("unsupported and missing targets produce nulls instead of zero or invented confidence", () => {
  const request = fixture()
  request.targets.push({ id: "outside", positionM: [1_000, 0], sourceObservationIds: ["obs-target"] }, { id: "missing", positionM: null, sourceObservationIds: ["obs-target"] })
  const result = estimateSpatialField(request)
  assert.deepEqual(result.targets.slice(1).map((row) => [row.status, row.estimate, row.conditionalModelVariance]), [["UNSUPPORTED", null, null], ["UNSUPPORTED", null, null]])
  assert.deepEqual(result.targets[2]!.reasons, ["target-position-unobserved"])
  assert.equal(result.coverage.estimatedTargetCount, 1)
  request.observations[0]!.value = 0
  request.targets[0]!.positionM = [0, 0]
  close(estimateSpatialField(request).targets[0]!.estimate, 0)
})

test("numerically singular neighborhoods are held without hidden jitter or arbitrary prediction", () => {
  const request = fixture()
  request.observations[1]!.positionM = [1e-12, 0]
  request.targets[0]!.positionM = [1, 0]
  const result = estimateSpatialField(request)
  assert.equal(result.targets[0]!.status, "HELD")
  assert.deepEqual(result.targets[0]!.reasons, ["neighborhood-numerically-ill-conditioned"])
  assert.equal(result.targets[0]!.estimate, null)
  assert.equal(result.targets[0]!.conditionalModelVariance, null)
  assert.equal(result.numericalPolicy.diagonalJitterApplied, false)
})

test("request/content identity, source claims, nonauthority and inputs remain exact", () => {
  const request = fixture(), before = structuredClone(request)
  const result = estimateSpatialField(request)
  assert.deepEqual(request, before)
  assert.deepEqual(result, estimateSpatialField(request))
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.measurementSupportEstablished, false)
  request.model.correlationLengthM = 11
  assert.notEqual(estimateSpatialField(request).contentDigest, result.contentDigest)
})

test("malformed units, identities, models, duplicates, lineage and numerical bounds fail closed", () => {
  const mutations: Array<(request: SpatialEstimationRequest) => void> = [
    (q) => Object.assign(q, { tenantId: null }),
    (q) => Object.assign(q, { tenantId: ["tenant"] }),
    (q) => Object.assign(q, { coordinateUnit: "degree" }),
    (q) => Object.assign(q, { coordinateSystem: "EPSG:4326" }),
    (q) => Object.assign(q, { authoritative: true }),
    (q) => { q.snapshotAt = "2026-02-30T12:00:00.000Z" },
    (q) => { q.model.processVariance = 0 },
    (q) => { q.model.correlationLengthM = Infinity },
    (q) => Object.assign(q.model, { covariance: "unspecified" }),
    (q) => { q.observations[0]!.noiseVariance = -1 },
    (q) => { q.observations[0]!.value = NaN },
    (q) => { q.observations[1]!.positionM = [0, 0] },
    (q) => { q.observations[1]!.id = q.observations[0]!.id },
    (q) => { q.inputObservationIds.push("unrelated") },
    (q) => { q.inputObservationIds.pop() },
    (q) => { q.neighborhood.maxNeighbors = 33 },
    (q) => { q.neighborhood.minNeighbors = 0 },
    (q) => { q.targets = [] },
    (q) => { q.frame = "" },
  ]
  for (const mutation of mutations) { const request = fixture(); mutation(request); assert.throws(() => estimateSpatialField(request), { name: "FoundationError" }) }
})

test("accessors, sparse arrays, hidden properties and cyclic inputs are refused without running code", () => {
  let touched = false
  const request = fixture()
  Object.defineProperty(request.model, "processVariance", { enumerable: true, get() { touched = true; return 4 } })
  assert.throws(() => estimateSpatialField(request), /Accessors/)
  assert.equal(touched, false)
  const sparse = fixture(); sparse.targets = new Array(2)
  assert.throws(() => estimateSpatialField(sparse), /dense/)
  const hidden = fixture(); Object.defineProperty(hidden, "toJSON", { value() { touched = true; return {} } })
  assert.throws(() => estimateSpatialField(hidden), /hidden/)
  assert.equal(touched, false)
  const cycle = fixture(); Object.assign(cycle.model, { self: cycle })
  assert.throws(() => estimateSpatialField(cycle), /acyclic/)
})
