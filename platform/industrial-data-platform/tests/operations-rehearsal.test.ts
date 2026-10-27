import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessBookingHandoff, type BookingHandoffRequest } from "../src/logistics/booking-handoff"
import { assessSupplyChainRisk, type SupplyChainRiskRequest } from "../src/logistics/donor-risk"
import { assessFleetDispatch, type FleetDispatchRequest } from "../src/logistics/fleet-dispatch"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { OPERATIONS_TRANSFORMATIONS } from "../src/pilot/operations-compute"
import { projectCameraToGround, type BevProjectionRequest } from "../src/scientific/bev-projection"
import { explainDecision, type DecisionExplanationRequest } from "../src/scientific/decision-explanation"

function payload<T>(transformationId: string): T {
  const item = operationsRehearsalCases().find((candidate) => candidate.transformationId === transformationId)
  assert.ok(item, `${transformationId} needs a fixture`)
  assert.equal(item.outputKind, "artifact")
  return item.payload as T
}

test("operation rehearsals are deterministic, bounded, synthetic and independent across calls", () => {
  const first = operationsRehearsalCases()
  const second = operationsRehearsalCases()
  assert.deepEqual(first.map(item => item.transformationId).sort(), Object.keys(OPERATIONS_TRANSFORMATIONS).sort())
  assert.deepEqual(first, second)
  assert.equal(new Set(first.map((item) => item.transformationId)).size, first.length)
  for (const item of first) {
    assert.equal(item.outputKind, "artifact")
    assert.ok(Buffer.byteLength(JSON.stringify(item.payload)) < 60 * 1024)
    const value = item.payload as { tenantId: string; inputObservationIds: string[] }
    assert.equal(value.tenantId, "pilot-huron-south")
    assert.ok(value.inputObservationIds.length > 0)
    assert.ok(value.inputObservationIds.every((id) => id.startsWith("obs-pilot-")))
    value.inputObservationIds.push("synthetic-mutation")
  }
  assert.notEqual(hashCanonical(first), hashCanonical(second))
  assert.deepEqual(operationsRehearsalCases(), second)
})

test("risk rehearsal calculates interval cover while retaining missing supplier evidence", () => {
  const request = payload<SupplyChainRiskRequest>("logistics.supply-chain-risk")
  const original = structuredClone(request)
  const result = assessSupplyChainRisk(request)
  assert.deepEqual(result.stockCoverDays, { lower: 10, upper: 15, unit: "day" })
  assert.deepEqual(result.bufferDays, { lower: 3, upper: 10, unit: "day" })
  assert.deepEqual(result.evidence.missing, ["supplierReliabilityRatio"])
  assert.equal(result.riskLevel, "UNKNOWN")
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.executionAllowed, false)
  assert.deepEqual(result, assessSupplyChainRisk(request))
  assert.deepEqual(request, original)
})

test("booking rehearsal preserves absent provider, signature, amount and authorization as a dry run", () => {
  const request = payload<BookingHandoffRequest>("booking.intent-check")
  const original = structuredClone(request)
  const result = assessBookingHandoff(request)
  assert.equal(result.signatureIntegrity, "MISSING")
  assert.equal(result.amountAtomic, null)
  assert.equal(result.reviewable, false)
  assert.equal(result.partial, true)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.bookingStatus, "dry-run")
  assert.equal(result.standing, "UNADMITTED")
  assert.ok(result.holds.includes("provider-unobserved"))
  assert.ok(result.holds.includes("offer-unobserved"))
  assert.deepEqual(result, assessBookingHandoff(request))
  assert.deepEqual(request, original)
})

test("fleet rehearsal distinguishes a robust candidate from unconfirmed capacity without dispatch authority", () => {
  const request = payload<FleetDispatchRequest>("fleet.dispatch-feasibility")
  const original = structuredClone(request)
  const result = assessFleetDispatch(request)
  assert.deepEqual(result.rankedCandidateIds, ["pilot-synthetic-truck"])
  assert.equal(result.assessments[0]!.status, "FEASIBLE")
  assert.equal(result.assessments[0]!.completionLatestAt, "2026-10-27T13:05:00.000Z")
  assert.equal(result.assessments[0]!.worstCaseDutyMinutes, 65)
  assert.equal(result.assessments[1]!.status, "INCOMPLETE")
  assert.equal(result.assessments[1]!.completionLatestAt, null)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.deepEqual(result, assessFleetDispatch(request))
  assert.deepEqual(request, original)
})

test("explanation rehearsal retains unknown feature contributions rather than fabricating a complete prediction", () => {
  const request = payload<DecisionExplanationRequest>("decision.explain-additive")
  const original = structuredClone(request)
  const result = explainDecision(request)
  assert.equal(result.baselinePrediction, 130)
  assert.equal(result.knownSubtotal, 90)
  assert.deepEqual(result.contributions.map((item) => item.contribution), [-40, null])
  assert.equal(result.consistency, "PARTIAL")
  assert.equal(result.reconstructedPrediction, null)
  assert.equal(result.reconstructionResidual, null)
  assert.equal(result.authoritative, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.deepEqual(result, explainDecision(request))
  assert.deepEqual(request, original)
})

test("camera rehearsal projects calibrated geometry and keeps occlusion and dropout unavailable", () => {
  const request = payload<BevProjectionRequest>("sensing.camera-ground")
  const original = structuredClone(request)
  const result = projectCameraToGround(request)
  assert.deepEqual(result.samples[0]!.groundHypothesisM, [11, 18, 0])
  assert.deepEqual(result.samples.map((item) => item.reason), [null, "occluded", "missing"])
  assert.equal(result.coverage.projectedCount, 1)
  assert.equal(result.coverage.unavailableCount, 2)
  assert.equal(result.coverage.areaCoverageFraction, null)
  assert.equal(result.samples[1]!.groundHypothesisM, null)
  assert.equal(result.samples[2]!.groundHypothesisM, null)
  assert.equal(result.executionAuthorized, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.deepEqual(result, projectCameraToGround(request))
  assert.deepEqual(request, original)
})
