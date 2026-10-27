import assert from "node:assert/strict"
import test from "node:test"
import { isFoundationError } from "../src/foundation/canonical"
import { reconcileAffineState, type AffineReconciliationRequest } from "../src/scientific/affine-reconciliation"

function request(matrix: number[][], estimate = matrix.map(() => 0), coefficients = matrix.map((_, i) => Number(i > 0)), rhs = 0): AffineReconciliationRequest {
  return { contract: "governed-affine-reconciliation.request.v1", operationId: "scale-reconcile", operationVersion: "scale-reconcile.v1", candidateId: "candidate", estimate, covariance: { contract: "governed-covariance-artifact.v1", id: "cov-scale", quantityIds: matrix.map((_, i) => `q${i}`), units: matrix.map(() => "kg"), frame: "batch", basis: "supplied", referenceValues: [...estimate], matrix, sourceObservationIds: ["obs"], coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null }, assumptions: ["Supplied synthetic covariance."] }, constraints: [{ id: "constraint", coefficients, rightHandSide: rhs, unit: "kg", exact: true, sourceObservationIds: ["constraint-source"] }], normalizedResidualHoldAbove: 3, outputCovarianceId: "reconciled" }
}
const code = (expected: string) => (error: unknown) => isFoundationError(error) && error.code === expected

test("affine reconciliation preserves an unconstrained tiny variance, including subnormal values", () => {
  for (const variance of [Number.MIN_VALUE, 1e-300, 1e-24, 1e-14]) {
    const receipt = reconcileAffineState(request([[variance, 0, 0], [0, 1, 0], [0, 0, 1]]))
    assert.equal(receipt.status, "ACCEPTED")
    assert.equal(receipt.reconciled!.covariance.matrix[0]![0], variance)
    assert.deepEqual(receipt.reconciled!.covariance.matrix.slice(1).map(row => row.slice(1)), [[.5, -.5], [-.5, .5]])
    assert.equal(receipt.authoritative, false)
  }
})

test("tiny states and corrections remain consistent with the covariance reference values", () => {
  const receipt = reconcileAffineState(request([[1, 0], [0, 1]], [1e-14, 3e-14], [1, 0], 2e-14))
  assert.deepEqual(receipt.reconciled!.estimate, [2e-14, 3e-14])
  assert.deepEqual(receipt.reconciled!.covariance.referenceValues, receipt.reconciled!.estimate)
  assert.deepEqual(receipt.correction, [1e-14, 0])
  assert.deepEqual(receipt.reconciled!.covariance.matrix, [[0, 0], [0, 1]])
  assert.deepEqual(receipt.postResidual, [0])
})

test("small valid innovation covariance is nonsingular and produces the declared correlated posterior", () => {
  const receipt = reconcileAffineState(request([[1e-24, 0], [0, 1e-24]], [1e-14, 1e-14], [1, 1], 3e-14))
  assert.equal(receipt.status, "ACCEPTED")
  const matrix = receipt.reconciled!.covariance.matrix
  assert.deepEqual(matrix, [[5e-25, -5e-25], [-5e-25, 5e-25]])
  assert.ok(Math.abs(receipt.reconciled!.estimate[0]! - 1.5e-14) < 1e-29)
  assert.ok(Math.abs(receipt.normalizedResidual - 5e-5) < 1e-18)
})

test("affine hold and redundant-constraint decisions survive a change in physical scale", () => {
  for (const scale of [1e-24, 1, 1e24]) {
    const draft = request([[scale, 0], [0, scale]], [1, 1], [1, 1], 0)
    const before = structuredClone(draft)
    const held = reconcileAffineState({ ...draft, normalizedResidualHoldAbove: 0 })
    assert.equal(held.status, "HELD"); assert.equal(held.reconciled, null)
    assert.deepEqual(draft, before)
    assert.throws(() => reconcileAffineState({ ...draft, constraints: [...draft.constraints, { ...draft.constraints[0]!, id: "redundant", coefficients: [2, 2], rightHandSide: 0 }] }), code("affine-singular"))
  }
})

test("scaling an exact constraint changes neither normalized residual nor corrected state", () => {
  const baseline = reconcileAffineState(request([[1, 0], [0, 1]], [1, 2], [1, 1], 2))
  for (const scale of [1e-12, 1e12]) {
    const receipt = reconcileAffineState(request([[1, 0], [0, 1]], [1, 2], [scale, scale], 2 * scale))
    assert.equal(receipt.status, "ACCEPTED")
    assert.ok(Math.abs(receipt.normalizedResidual - baseline.normalizedResidual) < 1e-12)
    receipt.reconciled!.estimate.forEach((value, i) => assert.ok(Math.abs(value - baseline.reconciled!.estimate[i]!) < 1e-12))
    assert.deepEqual(receipt.reconciled!.covariance.matrix, [[.5, -.5], [-.5, .5]])
  }
})

test("independent exact constraints preserve legitimate fully constrained zero covariance", () => {
  const draft = request([[3, 0], [0, 7]], [2, 4], [1, 0], 1)
  draft.constraints = [...draft.constraints, { ...draft.constraints[0]!, id: "second", coefficients: [0, 1], rightHandSide: 3 }]
  const receipt = reconcileAffineState(draft)
  assert.deepEqual(receipt.reconciled!.estimate, [1, 3])
  assert.deepEqual(receipt.reconciled!.covariance.matrix, [[0, 0], [0, 0]])
  assert.deepEqual(receipt.postResidual, [0, 0])
})

test("affine reconciliation refuses unavailable finite inversion and invalid covariance without substitute", () => {
  assert.throws(() => reconcileAffineState(request([[Number.MIN_VALUE]], [0], [1], 0)), code("affine-number"))
  assert.throws(() => reconcileAffineState(request([[1e-24, 2e-24], [2e-24, 1e-24]], [0, 0], [1, 1], 0)), code("covariance-psd"))
  const draft = request([[1]], [0], [1], 0)
  assert.throws(() => reconcileAffineState({ ...draft, constraints: [{ ...draft.constraints[0]!, exact: false as never }] }), code("affine-constraint"))
  assert.throws(() => reconcileAffineState(request([[1, 0], [0, 1]], [1, 3], [1, -1 / 3], 0)), code("covariance-arithmetic"))
})
