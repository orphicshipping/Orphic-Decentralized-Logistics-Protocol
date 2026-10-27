import assert from "node:assert/strict"
import test from "node:test"
import { isFoundationError } from "../src/foundation/canonical"
import { propagateCovariance, validateCovarianceArtifact, type CovarianceArtifact, type CovariancePropagationRequest } from "../src/scientific/covariance-propagation"

function artifact(matrix: number[][]): CovarianceArtifact {
  return { contract: "governed-covariance-artifact.v1", id: "covariance-scale", quantityIds: matrix.map((_, i) => `q${i}`), units: matrix.map((_, i) => `unit-${i}`), frame: "declared-frame", basis: "declared-basis", referenceValues: matrix.map(() => 0), matrix, sourceObservationIds: ["observed-source"], coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null }, assumptions: ["Supplied full covariance; distinct units are caller-declared."] }
}
function request(matrix: number[][], jacobian: number[][] = matrix.map((_, i) => matrix.map((_, j) => Number(i === j)))): CovariancePropagationRequest {
  return { contract: "governed-covariance-propagation.request.v1", operationId: "test-pushforward", operationVersion: "test-pushforward.v1", input: artifact(matrix), jacobian, output: { id: "out", quantityIds: jacobian.map((_, i) => `out${i}`), units: jacobian.map(() => "declared-output-unit"), frame: "declared-frame", basis: "mapped-basis", referenceValues: jacobian.map(() => 0) }, linearizationPoint: matrix.map(() => 0), modelNodeId: "declared-model", modelContentDigest: `sha256:${"a".repeat(64)}` }
}
function code(expected: string) { return (error: unknown) => isFoundationError(error) && error.code === expected }

test("covariance eligibility rejects indefinite matrices independently of physical scale or mixed units", () => {
  for (const scale of [1e-300, 1e-24, 1, 1e24, 1e300]) {
    assert.throws(() => validateCovarianceArtifact(artifact([[scale, 2 * scale], [2 * scale, scale]])), code("covariance-psd"))
    assert.throws(() => validateCovarianceArtifact(artifact([[scale, .9 * scale, .9 * scale], [.9 * scale, scale, -.9 * scale], [.9 * scale, -.9 * scale, scale]])), code("covariance-psd"))
  }
  for (const matrix of [[[1e-300, 2], [2, 1e300]], [[1e300, 2], [2, 1e-300]]]) assert.throws(() => validateCovarianceArtifact(artifact(matrix)), code("covariance-psd"))
})

test("identity propagation preserves tiny, subnormal and maximum finite variances without clipping or average overflow", () => {
  const variances = [Number.MIN_VALUE, 1e-300, 1e-24, 1, 1e300, Number.MAX_VALUE]
  const matrix = variances.map((value, i) => variances.map((_, j) => i === j ? value : 0))
  const before = structuredClone(matrix)
  const receipt = propagateCovariance(request(matrix))
  assert.deepEqual(receipt.output.matrix, before)
  assert.deepEqual(matrix, before)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false)
})

test("dimensionless eligibility preserves singular mixed-unit covariances and quantity permutations", () => {
  const matrices = [[[1e-300, -1], [-1, 1e300]], [[1e300, -1], [-1, 1e-300]], [[4, 2, 0], [2, 1, 0], [0, 0, 0]]]
  for (const matrix of matrices) {
    assert.doesNotThrow(() => validateCovarianceArtifact(artifact(matrix)))
    assert.deepEqual(propagateCovariance(request(matrix)).output.matrix, matrix)
  }
})

test("a zero variance requires an exactly zero row and column at every scale", () => {
  assert.doesNotThrow(() => validateCovarianceArtifact(artifact([[0, 0], [0, 0]])))
  for (const matrix of [[[0, Number.MIN_VALUE], [Number.MIN_VALUE, 1]], [[1, Number.MIN_VALUE], [Number.MIN_VALUE, 0]]]) assert.throws(() => validateCovarianceArtifact(artifact(matrix)), code("covariance-psd"))
  assert.deepEqual(propagateCovariance(request([[0, 0], [0, Number.MIN_VALUE]])).output.matrix, [[0, 0], [0, Number.MIN_VALUE]])
})

test("covariance symmetry is tested in correlation coordinates without repairing the source", () => {
  const matrix = [[1e-24, 0], [5e-25, 1e-24]], before = structuredClone(matrix)
  assert.throws(() => validateCovarianceArtifact(artifact(matrix)), code("covariance-symmetry"))
  assert.deepEqual(matrix, before)
})

test("exact singular cancellation and zero Jacobians remain valid while retaining partiality", () => {
  assert.deepEqual(propagateCovariance(request([[1, -1], [-1, 1]], [[1, 1]])).output.matrix, [[0]])
  assert.deepEqual(propagateCovariance(request([[Number.MIN_VALUE]], [[0]])).output.matrix, [[0]])
  assert.deepEqual(propagateCovariance(request([[Number.MIN_VALUE, Number.MIN_VALUE], [Number.MIN_VALUE, Number.MIN_VALUE]], [[.5, -.5]])).output.matrix, [[0]])
  const partial = request([[1e-24]], [[0]])
  partial.input.coverage = { isPartial: true, absentQuantityIds: ["unobserved-channel"], treatment: "excluded-no-contribution", note: "No missing variance imputed." }
  const receipt = propagateCovariance(partial)
  assert.deepEqual(receipt.output.matrix, [[0]])
  assert.equal(receipt.output.coverage.isPartial, true)
  assert.deepEqual(receipt.output.coverage.absentQuantityIds, ["unobserved-channel"])
})

test("nonrepresentable products and inexact zero covariance are refused instead of manufacturing certainty", () => {
  assert.throws(() => propagateCovariance(request([[Number.MIN_VALUE]], [[.5]])), code("covariance-arithmetic"))
  // Binary64 -1/3 is not the exact rational -1/3. Rounded J*C cancels,
  // but the exact quadratic form of these supplied doubles is positive.
  assert.throws(() => propagateCovariance(request([[1, 3], [3, 9]], [[1, -1 / 3]])), code("covariance-arithmetic"))
  assert.throws(() => propagateCovariance(request([[Number.MAX_VALUE]], [[2]])), (error: unknown) => isFoundationError(error) && ["covariance-number", "covariance-arithmetic"].includes(error.code))
})
