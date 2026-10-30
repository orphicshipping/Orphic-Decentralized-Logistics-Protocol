import assert from "node:assert/strict"
import test from "node:test"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { logisticsInstrumentationExample } from "../src/pilot/logistics-instrumentation-example"
import { executeOperationsTransformation } from "../src/pilot/operations-compute"

test("load-cell calibration feeds a conditional mass estimate and covariance-aware innovation check locally", () => {
  const request = logisticsInstrumentationExample()
  const original = structuredClone(request)
  // The actual retained JSON boundary accepts the complete composition, not just individual fixtures.
  createRetainedObservationEnvelope(request.tenantId, createOperationsRequestObservation("obs-pilot-loadcell-request", request.tenantId, request))
  const result = executeOperationsTransformation("instrumentation.investigate", request, request.tenantId) as {
    steps: { output: { result: Record<string, unknown> }; resolvedInputDigest: string }[]
    executionAuthorized: boolean; standing: string
  }
  const calibrated = result.steps[0]!.output.result
  assert.equal(calibrated.correctedValue, 7)
  assert.ok(Math.abs((calibrated.correctedCovariance as number[][])[0]![0]! - 21.55) < 1e-12)
  const estimated = result.steps[1]!.output.result
  assert.ok(Math.abs((estimated.posteriorMean as number[])[0]! - (6 + 4 / 25.55)) < 1e-12)
  assert.ok(Math.abs((estimated.posteriorCovariance as number[][])[0]![0]! - (4 - 16 / 25.55)) < 1e-12)
  assert.ok(Math.abs(result.steps[2]!.output.result.nis as number - 1 / 25.55) < 1e-12)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.executionAuthorized, false)
  assert.deepEqual(request, original)
})

test("missing physical calibration inputs stop the downstream mass estimate without fabricating a zero", () => {
  const request = logisticsInstrumentationExample()
  const first = request.steps[0]!.payload
  first.jointValues = [null, 2, 1]; first.rawValue = null
  const result = executeOperationsTransformation("instrumentation.investigate", request, request.tenantId) as {
    steps: { id: string; output: { result: Record<string, unknown> } }[]
    incomplete: { status: string; stepId: string; remainingStepIds: string[] }
    executionAuthorized: boolean; standing: string
  }
  assert.deepEqual(result.steps.map(step => step.id), ["calibrate"])
  assert.equal(result.steps[0]!.output.result.correctedValue, null)
  assert.equal(result.steps[0]!.output.result.correctedCovariance, null)
  assert.equal(result.incomplete.status, "REFUSED")
  assert.equal(result.incomplete.stepId, "estimate")
  assert.deepEqual(result.incomplete.remainingStepIds, ["monitor"])
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.standing, "UNADMITTED")
})
