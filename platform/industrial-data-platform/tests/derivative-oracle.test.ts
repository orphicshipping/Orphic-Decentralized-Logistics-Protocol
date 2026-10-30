import assert from "node:assert/strict"
import test from "node:test"
import { checkDeclaredDerivative } from "../src/scientific/derivative-oracle"

const point = [2, 5] as const
const jacobian = [[1, 1]] as const

test("an independent mass-sum reference can match and a supplied matrix cannot qualify itself", () => {
  const matched = checkDeclaredDerivative({ taskId: "mass-sum-2", frame: "plant-mass", time: "2026-10-29T12:00:00.000Z", point, suppliedJacobian: jacobian, evidence: "INDEPENDENT_ORACLE" })
  assert.equal(matched.derivativeCheck, "INDEPENDENT_REFERENCE_MATCH")
  assert.equal(matched.qualifiedDerivativeEvidence, true)
  assert.equal(matched.suppliedMatrixAloneQualified, false)
  assert.equal(matched.fieldQualificationEstablished, false)
  assert.deepEqual(matched.sourceAssociation.coordinates, ["mass-1", "mass-2"])
  assert.deepEqual(matched.finiteDifferenceJacobian, [[1, 1]])

  const supplied = checkDeclaredDerivative({ taskId: "mass-sum-2", frame: "plant-mass", time: "2026-10-29T12:00:00.000Z", point, suppliedJacobian: jacobian, evidence: "SUPPLIED_MATRIX" })
  assert.equal(supplied.qualifiedDerivativeEvidence, false)
  assert.equal(supplied.reason, "SUPPLIED_MATRIX_IS_NOT_DERIVATIVE_EVIDENCE")

  const wrong = checkDeclaredDerivative({ taskId: "mass-sum-2", frame: "plant-mass", time: "2026-10-29T12:00:00.000Z", point, suppliedJacobian: [[1, 0]], evidence: "INDEPENDENT_ORACLE" })
  assert.equal(wrong.derivativeCheck, "UNQUALIFIED")
  assert.equal(wrong.reason, "SUPPLIED_JACOBIAN_DIFFERS_FROM_INDEPENDENT_REFERENCE")
})
