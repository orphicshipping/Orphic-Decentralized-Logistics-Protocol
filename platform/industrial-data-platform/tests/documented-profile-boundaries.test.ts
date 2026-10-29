import assert from "node:assert/strict"
import test from "node:test"
import { documentedCapabilitySemantics, parseDocumentedSemantics, validateDocumentedSemantics } from "../src/capabilities/documented-profiles"
import { calibratedWindowRehearsalCases } from "../src/pilot/calibrated-window-rehearsal"
import { executeCalibratedWindow, type CalibratedWindowRequest } from "../src/scientific/calibrated-window"

test("valid maximum-width raw units retain their composed gain units through capability admission", () => {
  const request = structuredClone(calibratedWindowRehearsalCases()[0].payload) as CalibratedWindowRequest
  request.inputUnit = request.calibration.inputUnit = "a".repeat(128)
  request.outputUnit = request.calibration.outputUnit = "b".repeat(128)
  request.joint.units = ["s", "s", "1", "s", request.inputUnit, request.inputUnit, `${request.outputUnit}/${request.inputUnit}`, request.outputUnit]
  assert.equal(executeCalibratedWindow(request).status, "COMPUTED")
  const profile = documentedCapabilitySemantics("measurement.calibrated-window", request)!
  assert.deepEqual(parseDocumentedSemantics(profile), profile)
  assert.equal(validateDocumentedSemantics("measurement.calibrated-window", profile, request, request.tenantId), true)
  assert.throws(() => validateDocumentedSemantics("measurement.calibrated-window", profile, { ...request, outputUnit: "different" }, request.tenantId))
})
