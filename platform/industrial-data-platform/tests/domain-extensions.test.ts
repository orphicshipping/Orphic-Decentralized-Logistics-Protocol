import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { assessPolymerTransfer } from "../src/logistics/polymer-transfer"
import { assessOversizeDossier } from "../src/logistics/oversize-dossier"
import { assessPhysicalEconomy } from "../src/logistics/physical-economy"
import { assessDomainFreightBrokerage } from "../src/logistics/domain-freight-brokerage"
import { domainExtensionsRehearsalCases, domainFreightBrokerageFixture, oversizeDossierFixture, physicalEconomyFixture, polymerTransferFixture } from "../src/pilot/domain-extensions-rehearsal"

function addRef(input: { inputObservationIds: string[]; support: { sourceObservationIds: string[] } }, name: string) {
  const ref = `obs-pilot-${name}`; input.inputObservationIds.push(ref); input.support.sourceObservationIds.push(ref); return [ref]
}

test("polymer transfer retains exact net interval, partial split and quarantined physical stock", () => {
  const input = polymerTransferFixture(), prior = structuredClone(input), r = assessPolymerTransfer(input)
  assert.equal(r.result.status, "REVIEWABLE_DECLARATION")
  assert.equal(r.result.weighing.measuredNetKg, "400.1")
  assert.equal(r.result.weighing.netUncertaintyKg, "0.03")
  assert.equal(r.result.weighing.netLowerKg, "400.07")
  assert.equal(r.result.weighing.netUpperKg, "400.13")
  assert.equal(r.result.splits[0]!.unexplainedDifferenceKg, "0") //1000.3 =400.1+600.1+.05+.03+.02
  assert.equal(r.result.wms[0]!.unexplainedDifferenceKg, "0")
  assert.equal(r.result.wms[0]!.heldKg, "600.1") // Held stock remains physical closing stock.
  assert.equal(r.result.inventoryAuthority, false); assert.equal(r.result.qualityReleaseAuthorized, false)
  assert.deepEqual(input, prior)
})
test("polymer identity cannot borrow another producer lot, grade, specification or facility", () => {
  for (const key of ["producerId", "lotId", "grade", "specificationRevision", "facilityId", "transferId"] as const) {
    const r = polymerTransferFixture(); r.data.moisture[0]![key] = "another-identity"
    assert.throws(() => assessPolymerTransfer(r))
  }
})
test("gross and tare require exact container, scale, calibration and timing bases", () => {
  let r = polymerTransferFixture(); r.data.measurements[1]!.containerId = "other-container"; assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); r.data.measurements[1]!.scaleId = "other-scale"
  let out = assessPolymerTransfer(r); assert.ok(out.result.holds.includes("SCALE_OR_CALIBRATION_BASIS_MISMATCH")); assert.equal(out.result.weighing.measuredNetKg, null)
  r = polymerTransferFixture(); r.data.measurements[0]!.calibrationId = null; out = assessPolymerTransfer(r)
  assert.ok(out.result.holds.includes("SCALE_CALIBRATION_SUPPORT_UNKNOWN_OR_EXPIRED")); assert.equal(out.result.weighing.measuredNetKg, null)
  r = polymerTransferFixture(); r.data.measurements[1]!.measuredAt = "2026-10-29T08:00:00.000Z"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("TARE_OUTSIDE_DECLARED_WINDOW"))
})
test("unknown uncertainty and negative net measurements cannot become exact mass", () => {
  let r = polymerTransferFixture(); r.data.measurements[0]!.quantity.uncertaintyAbs = null
  assert.equal(assessPolymerTransfer(r).result.weighing.measuredNetKg, null)
  r = polymerTransferFixture(); r.data.measurements[0]!.quantity.value = "100"
  const out = assessPolymerTransfer(r)
  assert.equal(out.result.weighing.measuredNetKg, "-900")
  assert.ok(out.result.holds.includes("NET_MASS_INTERVAL_INCLUDES_NEGATIVE"))
  assert.equal(out.result.splits[0]!.declaredVsMeasuredKg, null)
})
test("explicit moisture basis and method cannot be replaced with humidity or another basis", () => {
  let r = polymerTransferFixture(); r.data.moisture[0]!.measurement.unit = "relative-humidity-percent"
  assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); r.data.moisture[0]!.basis = "DRY_MASS"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("MOISTURE_TEST_BASIS_MISMATCH"))
  r = polymerTransferFixture(); r.data.moisture[0]!.methodId = "different-test"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("MOISTURE_TEST_BASIS_MISMATCH"))
})
test("moisture classification retains below, overlapping, above and unknown intervals", () => {
  let r = polymerTransferFixture(); r.data.moisture[0]!.measurement.value = "19"
  assert.equal(assessPolymerTransfer(r).result.moisture[0]!.comparison, "OVERLAPS_LIMIT")
  r.data.moisture[0]!.measurement.value = "23"
  assert.equal(assessPolymerTransfer(r).result.moisture[0]!.comparison, "ABOVE_LIMIT")
  r = polymerTransferFixture(); r.data.qualityProfile.moistureMaxPpm = null
  assert.equal(assessPolymerTransfer(r).result.moisture[0]!.comparison, "UNKNOWN")
  r = polymerTransferFixture(); r.data.moisture = []
  assert.ok(assessPolymerTransfer(r).result.holds.includes("MOISTURE_MISSING_OR_COMPETING"))
})
test("cleaning records preserve unknown prior contents, shared-line residuals and stale procedures", () => {
  let r = polymerTransferFixture(); r.data.cleaning[0]!.previousGrade = null
  assert.ok(assessPolymerTransfer(r).result.holds.includes("PRIOR_CONTENTS_UNKNOWN"))
  r = polymerTransferFixture(); r.data.cleaning[0]!.residual.value = null
  assert.ok(assessPolymerTransfer(r).result.holds.includes("CARRYOVER_UNKNOWN"))
  r = polymerTransferFixture(); r.data.cleaning[0]!.residual.value = "0.01"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("CARRYOVER_EXCEEDS_SUPPLIED_LIMIT"))
  r = polymerTransferFixture(); r.data.cleaning[0]!.procedureRevision = "old-procedure"
  assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); r.data.cleaning[0]!.cleanedAt = "2026-10-28T10:00:00.000Z"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("CLEANING_OUTSIDE_DECLARED_WINDOW"))
})
test("measurement intervals preserve physical support without confusing wet and dry moisture bases", () => {
  let r = polymerTransferFixture(); r.data.measurements[1]!.quantity.uncertaintyAbs = "1001"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("WEIGHING_INTERVAL_INCLUDES_NEGATIVE"))
  r = polymerTransferFixture(); r.data.cleaning[0]!.residual.uncertaintyAbs = "0.002"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("CARRYOVER_INTERVAL_INCLUDES_NEGATIVE"))
  r = polymerTransferFixture(); r.data.moisture[0]!.measurement = { value: "999999", uncertaintyAbs: "2", unit: "mass-ppm" }; r.data.qualityProfile.moistureMaxPpm = "1000000"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("MOISTURE_INTERVAL_OUTSIDE_PHYSICAL_BASIS"))
  r.data.moisture[0]!.basis = "DRY_MASS"; r.data.qualityProfile.moistureBasis = "DRY_MASS"; r.data.qualityProfile.moistureMaxPpm = "1000002"
  assert.equal(assessPolymerTransfer(r).result.status, "REVIEWABLE_DECLARATION") // water/dry mass may exceed one; wet fraction cannot.
})
test("pre-transfer sampling and completed balances cannot borrow another container or future outcome", () => {
  let r = polymerTransferFixture(); r.data.moisture[0]!.sampleLocationId = "other-railcar"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("SAMPLE_SOURCE_CONTAINER_MISMATCH"))
  r = polymerTransferFixture(); r.data.splits[0]!.occurredAt = "2026-10-29T10:59:00.000Z"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("SPLIT_PRECEDES_COMPLETED_TRANSFER"))
  r = polymerTransferFixture(); r.data.wms[0]!.occurredAt = "2026-10-29T10:59:00.000Z"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("WMS_RECORD_PRECEDES_WINDOW_END"))
})
test("partial unloading preserves explicit remainder, samples, heel and unknown loss", () => {
  let r = polymerTransferFixture(); r.data.splits[0]!.lossKg = null
  assert.equal(assessPolymerTransfer(r).result.splits[0]!.unexplainedDifferenceKg, null)
  r = polymerTransferFixture(); r.data.splits[0]!.remainderMassKg = "600"
  assert.equal(assessPolymerTransfer(r).result.splits[0]!.unexplainedDifferenceKg, "0.1")
  r = polymerTransferFixture(); r.data.splits[0]!.remainderBatchId = r.data.splits[0]!.sourceBatchId
  assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); r.data.qualityProfile.quantityToleranceKg = null
  assert.ok(assessPolymerTransfer(r).result.holds.includes("TRANSFER_WEIGHING_COMPARISON_UNKNOWN"))
})
test("WMS comparison keeps source revision and inventory scope explicit without double-subtracting holds", () => {
  let r = polymerTransferFixture(); r.data.wms[0]!.heldKg = "600.100001"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("HELD_STOCK_EXCEEDS_PHYSICAL_CLOSING"))
  r = polymerTransferFixture(); r.data.wms[0]!.closingKg = "599"
  assert.ok(assessPolymerTransfer(r).result.holds.includes("WMS_TRANSFER_DISAGREEMENT"))
  r = polymerTransferFixture(); r.data.wms[0]!.unit = "lb"
  assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); r.data.wms[0]!.scope = "FACILITY"
  assert.throws(() => assessPolymerTransfer(r))
})
test("late cleaning corrections preserve earlier readiness and known-at heads retain history", () => {
  const r = polymerTransferFixture(), original = structuredClone(r.data.cleaning[0]!)
  r.data.cleaning.push({ ...original, id: "late-cleaning", occurrenceId: "late-occurrence", partial: true, receivedAt: "2026-10-29T12:00:00.001Z", supersedesIds: [original.id], sourceObservationIds: addRef(r, "late-cleaning") })
  assert.equal(assessPolymerTransfer(r).result.status, "REVIEWABLE_DECLARATION")
  r.asOf = "2026-10-29T12:00:00.001Z"
  const out = assessPolymerTransfer(r); assert.equal(out.result.status, "HELD")
  assert.deepEqual(out.result.currentIds.cleaning, ["late-cleaning"]); assert.equal(out.result.cleaning.length, 2)
  assert.deepEqual(r.data.cleaning[0], original)
})
test("duplicate occurrences and cross-system WMS corrections refuse", () => {
  let r = polymerTransferFixture(); r.data.measurements.push({ ...r.data.measurements[0]!, id: "renamed-duplicate" })
  assert.throws(() => assessPolymerTransfer(r))
  r = polymerTransferFixture(); const prior = r.data.wms[0]!
  r.data.wms.push({ ...prior, id: "wrong-system", occurrenceId: "wrong-occurrence", sourceSystemId: "other-wms", stockRevision: "r2", supersedesIds: [prior.id], receivedAt: "2026-10-29T11:02:00.000Z" })
  assert.throws(() => assessPolymerTransfer(r))
})

test("oversize dossier has eight independently bound checklist families and no movement authority", () => {
  const input = oversizeDossierFixture(), before = structuredClone(input), r = assessOversizeDossier(input)
  assert.equal(r.result.status, "REVIEWABLE_DECLARED_DOSSIER"); assert.equal(r.result.checklist.length, 8)
  assert.equal(r.result.checklist.every(x => x.evidenceComplete), true)
  assert.equal(r.result.movementAuthorized, false); assert.equal(r.result.permitFilingAuthorized, false)
  assert.equal(r.result.carrierSuitabilityEstablished, false); assert.equal(r.result.statutoryChecklistCompletenessEstablished, false)
  assert.deepEqual(input, before)
})
test("oversize evidence cannot borrow changed carrier, vehicle, load, route or profile revisions", () => {
  for (const key of ["carrierId", "vehicleId", "vehicleRevision", "loadId", "loadRevision", "routeId", "routeRevision", "profileRevision", "issuerId", "scopeId", "jurisdictionId"] as const) {
    const r = oversizeDossierFixture(); r.data.evidence[0]![key] = "another-binding"
    assert.throws(() => assessOversizeDossier(r))
  }
})
test("clearance comparison uses conservative lower support and explicit margin", () => {
  const r = oversizeDossierFixture(); r.data.evidence[1]!.claim.uncertaintyMm = 200
  assert.equal(assessOversizeDossier(r).result.checklist[1]!.evidenceComplete, true) //4500−200=4200+100
  r.data.evidence[1]!.claim.uncertaintyMm = 201
  assert.ok(assessOversizeDossier(r).result.checklist[1]!.reasons.includes("CLEARANCE_INSUFFICIENT_OR_OVERLAPPING"))
  r.data.evidence[1]!.claim.uncertaintyMm = null
  assert.ok(assessOversizeDossier(r).result.checklist[1]!.reasons.includes("CLEARANCE_SUPPORT_UNKNOWN"))
})
test("unknown dimensions, axle support and impossible mass do not clear a dossier", () => {
  let r = oversizeDossierFixture(); r.data.vehicle.loadedHeightMm = null
  assert.equal(assessOversizeDossier(r).result.status, "HELD")
  r = oversizeDossierFixture(); r.data.vehicle.axles[0]!.weightKg = "26000"
  let out = assessOversizeDossier(r)
  assert.ok(out.result.holds.includes("AXLE_SUM_DIFFERS_FROM_LOADED_GROSS"))
  assert.ok(out.result.checklist[2]!.reasons.includes("AXLE_RATING_EXCEEDED:axle-1"))
  r = oversizeDossierFixture(); r.data.evidence[2]!.claim.axleLimits = []
  assert.ok(assessOversizeDossier(r).result.checklist[2]!.reasons.includes("AXLE_RATING_UNKNOWN:axle-1"))
  r = oversizeDossierFixture(); r.data.load.massKg = "60000"; out = assessOversizeDossier(r)
  assert.ok(out.result.holds.includes("PAYLOAD_EXCEEDS_LOADED_GROSS_CLAIM"))
})
test("absolute elevation and generic load ratings cannot masquerade as local passage/vehicle support", () => {
  let r = oversizeDossierFixture(); r.data.evidence[1]!.claim.measurementKind = "ELLIPSOIDAL_ELEVATION"
  assert.throws(() => assessOversizeDossier(r))
  r = oversizeDossierFixture(); r.data.evidence[1]!.claim.referenceId = "different-reference"
  assert.ok(assessOversizeDossier(r).result.checklist[1]!.reasons.includes("CLEARANCE_REFERENCE_MISMATCH"))
  r = oversizeDossierFixture(); r.data.evidence[2]!.claim.ratingBasis = "GENERIC_TONNAGE"
  assert.throws(() => assessOversizeDossier(r))
})
test("permit filed, issued and revoked are separate from dossier completeness", () => {
  let r = oversizeDossierFixture(); r.data.evidence[0]!.claim.status = "FILED"; r.data.evidence[0]!.claim.permitId = null
  let out = assessOversizeDossier(r); assert.equal(out.result.issuerStatuses[0]!.status, "FILED"); assert.equal(out.result.status, "HELD")
  r = oversizeDossierFixture(); r.data.evidence[0]!.validUntil = r.data.movementEnd
  assert.ok(assessOversizeDossier(r).result.checklist[0]!.reasons.includes("REQUIRED_INTERVAL_NOT_COVERED"))
  r = oversizeDossierFixture(); r.data.evidence[0]!.claim.status = "REVOKED_CLAIM"; out = assessOversizeDossier(r)
  assert.ok(out.result.checklist[0]!.reasons.includes("PERMIT_REVOKED_CLAIM"))
})
test("insurance amount, currency, exclusions and identity remain unresolved when unsupported", () => {
  let r = oversizeDossierFixture(); r.data.evidence[6]!.claim.currency = "USD"
  assert.ok(assessOversizeDossier(r).result.checklist[6]!.reasons.includes("INSURANCE_AMOUNT_OR_BASIS_UNKNOWN"))
  r = oversizeDossierFixture(); r.data.evidence[6]!.claim.coverageMinor = 99_999_999
  assert.ok(assessOversizeDossier(r).result.checklist[6]!.reasons.includes("INSURANCE_BELOW_SUPPLIED_MINIMUM"))
  r = oversizeDossierFixture(); r.data.evidence[6]!.claim.cargoExcluded = null
  assert.ok(assessOversizeDossier(r).result.checklist[6]!.reasons.includes("INSURANCE_CARGO_SCOPE_UNRESOLVED"))
  r = oversizeDossierFixture(); r.data.evidence[6]!.claim.carrierId = "other-carrier"
  assert.throws(() => assessOversizeDossier(r))
})
test("physical handoff requires exact assets, seal, parties and acknowledgement", () => {
  let r = oversizeDossierFixture(); r.data.evidence[7]!.claim.assetIds = ["other-machine"]
  assert.ok(assessOversizeDossier(r).result.checklist[7]!.reasons.includes("HANDOFF_IDENTITY_OR_SEAL_MISMATCH"))
  r = oversizeDossierFixture(); r.data.evidence[7]!.claim.acknowledgementId = null
  assert.ok(assessOversizeDossier(r).result.checklist[7]!.reasons.includes("HANDOFF_ACKNOWLEDGEMENT_UNRESOLVED"))
  r = oversizeDossierFixture(); r.data.evidence.push({ ...r.data.evidence[7]!, id: "duplicate-handoff" })
  assert.throws(() => assessOversizeDossier(r))
})
test("future permit correction cannot rewrite past issuer status", () => {
  const r = oversizeDossierFixture(), original = structuredClone(r.data.evidence[0]!)
  r.data.evidence.push({ ...original, id: "revocation", occurrenceId: "revocation-occurrence", supersedesIds: [original.id], receivedAt: "2026-10-29T12:00:00.001Z", sourceObservationIds: addRef(r, "revocation"), claim: { ...original.claim, status: "REVOKED_CLAIM" } })
  assert.equal(assessOversizeDossier(r).result.status, "REVIEWABLE_DECLARED_DOSSIER")
  r.asOf = "2026-10-29T12:00:00.001Z"
  const out = assessOversizeDossier(r); assert.equal(out.result.status, "HELD"); assert.equal(out.result.issuerStatuses[0]!.status, "REVOKED_CLAIM")
  assert.equal(out.result.evidence.length, 9); assert.deepEqual(r.data.evidence[0], original)
})
test("competing permit claims hold; cross-requirement correction refuses", () => {
  let r = oversizeDossierFixture()
  const original = r.data.evidence[0]!
  r.data.evidence.push({ ...original, id: "second-permit", occurrenceId: "second-occurrence", sourceObservationIds: addRef(r, "second-permit") })
  assert.ok(assessOversizeDossier(r).result.checklist[0]!.reasons.includes("COMPETING_CURRENT_CLAIMS"))
  r = oversizeDossierFixture(); r.data.evidence[1]!.supersedesIds = [r.data.evidence[0]!.id]; r.data.evidence[1]!.receivedAt = "2026-10-29T11:02:00.000Z"
  assert.throws(() => assessOversizeDossier(r))
})
test("missing checklist families remain explicit and zero dimensions are held", () => {
  const r = oversizeDossierFixture(); r.data.requirements = r.data.requirements.filter(q => q.kind !== "ESCORT"); r.data.evidence = r.data.evidence.filter(e => e.requirementId !== "requirement-4")
  assert.ok(assessOversizeDossier(r).result.holds.includes("CHECKLIST_KIND_UNSPECIFIED:ESCORT"))
  r.data.vehicle.loadedHeightMm = 0
  assert.ok(assessOversizeDossier(r).result.holds.includes("LOADED_DIMENSION_NONPOSITIVE"))
})

test("physical economy rounds exact decimal cents, allocates once and separates accounting bases", () => {
  const input = physicalEconomyFixture(), prior = structuredClone(input), r = assessPhysicalEconomy(input)
  assert.equal(r.result.status, "REVIEWABLE_DECLARED_ACCOUNTING")
  assert.equal(r.result.rows[0]!.computedTotalMinor, 101) //1.005kg ×100 cents/kg =100.5, rounds away from zero.
  assert.deepEqual(r.result.rows[0]!.allocatedComputedMinor, [{ objectId: "lot-A", amountMinor: 34 }, { objectId: "order-A", amountMinor: 67 }])
  assert.equal(r.result.views.find(v => v.mode === "PLANNED")!.suppliedMarginMinor, 49)
  assert.equal(r.result.views.find(v => v.mode === "OBSERVED_CLAIM")!.suppliedMarginMinor, 100)
  assert.equal(r.result.views.find(v => v.mode === "ESTIMATED")!.suppliedCostMinor, null)
  assert.deepEqual(input, prior); assert.equal(r.result.financialPostingAuthorized, false)
})
test("signed credit rounding and allocation preserve exact totals and stable tie handling", () => {
  const r = physicalEconomyFixture(); r.data.rows[0]!.rateMinor = -100; r.data.rows[0]!.claimedTotalMinor = -101
  const out = assessPhysicalEconomy(r); assert.equal(out.result.rows[0]!.computedTotalMinor, -101)
  assert.deepEqual(out.result.rows[0]!.allocatedComputedMinor, [{ objectId: "lot-A", amountMinor: -34 }, { objectId: "order-A", amountMinor: -67 }])
  r.data.rows[0]!.allocations.reverse()
  assert.deepEqual(assessPhysicalEconomy(r).result.rows[0]!.allocatedComputedMinor, out.result.rows[0]!.allocatedComputedMinor)
})
test("quantity dimensions and rate units cannot silently convert or create fractional item counts", () => {
  let r = physicalEconomyFixture(); r.data.rows[0]!.quantity.unit = "g"
  assert.equal(assessPhysicalEconomy(r).result.rows[0]!.computedTotalMinor, null)
  r = physicalEconomyFixture(); r.data.rows[1]!.quantity.value = "1.1"
  assert.throws(() => assessPhysicalEconomy(r))
  r = physicalEconomyFixture(); r.data.rows[0]!.rateUnit = "item"
  assert.ok(assessPhysicalEconomy(r).result.rows[0]!.reasons.includes("QUANTITY_RATE_DIMENSION_OR_UNIT_MISMATCH"))
})
test("unknown costs and incomplete allocation do not become zero or implied equal shares", () => {
  let r = physicalEconomyFixture(); r.data.rows[0]!.rateMinor = null
  assert.equal(assessPhysicalEconomy(r).result.views[0]!.suppliedMarginMinor, null)
  r = physicalEconomyFixture(); r.data.rows[0]!.allocations[0]!.weightPpm = null
  assert.equal(assessPhysicalEconomy(r).result.rows[0]!.allocatedComputedMinor, null)
  r = physicalEconomyFixture(); r.data.rows[0]!.allocations[0]!.weightPpm = 400000
  assert.throws(() => assessPhysicalEconomy(r))
})
test("changed quote plans do not change observed money and duplicate charges cannot inflate totals", () => {
  const r = physicalEconomyFixture(); r.data.rows[0]!.rateMinor = 200; r.data.rows[0]!.claimedTotalMinor = 201
  assert.equal(assessPhysicalEconomy(r).result.views.find(v => v.mode === "OBSERVED_CLAIM")!.suppliedMarginMinor, 100)
  r.data.rows.push({ ...r.data.rows[0]!, id: "duplicate-charge", occurrenceId: "duplicate-charge-occurrence", sourceObservationIds: addRef(r, "duplicate-charge") })
  const out = assessPhysicalEconomy(r)
  assert.equal(out.result.views[0]!.suppliedCostMinor, null)
  assert.ok(out.result.views[0]!.reasons.includes("COMPETING_CURRENT_CHARGE_CLAIMS"))
})
test("overlapping uniform flows detect a peak missed by whole-window averaging", () => {
  const r = physicalEconomyFixture(); let out = assessPhysicalEconomy(r)
  assert.deepEqual(out.result.capacityAssessments[0]!.segments.map(s => s.requiredMicroUnitsPerHour), [{ numerator: "60000000", denominator: "1" }, { numerator: "100000000", denominator: "1" }, { numerator: "40000000", denominator: "1" }])
  r.data.flows[1]!.quantity.value = "50"; out = assessPhysicalEconomy(r)
  assert.equal(out.result.capacityAssessments[0]!.segments[1]!.status, "DECLARED_CAPACITY_EXCEEDED")
  assert.deepEqual(out.result.capacityAssessments[0]!.segments[1]!.requiredMicroUnitsPerHour, { numerator: "110000000", denominator: "1" })
  assert.equal(out.result.capacityAvailabilityVerified, false)
})
test("flow endpoints are half-open so adjacent flows do not overlap", () => {
  const r = physicalEconomyFixture(); r.data.flows[1]!.windowStart = "2026-10-29T14:00:00.000Z"; r.data.flows[1]!.windowEnd = "2026-10-29T15:00:00.000Z"
  const segments = assessPhysicalEconomy(r).result.capacityAssessments[0]!.segments
  assert.equal(segments.length, 2); assert.ok(segments.every(s => s.flowIds.length === 1 && s.status === "WITHIN_DECLARED_CAPACITY"))
})
test("unknown or mismatched flow/capacity support stays unknown instead of a zero demand", () => {
  let r = physicalEconomyFixture(); r.data.capacities[0]!.ratePerHour = null
  let out = assessPhysicalEconomy(r); assert.ok(out.result.capacityAssessments[0]!.segments.every(s => s.status === "UNKNOWN" && s.requiredMicroUnitsPerHour === null))
  r = physicalEconomyFixture(); r.data.flows[1]!.quantity.value = null
  assert.equal(assessPhysicalEconomy(r).result.capacityAssessments[0]!.segments[1]!.status, "UNKNOWN")
  r = physicalEconomyFixture(); r.data.flows[0]!.quantity.dimension = "COUNT"; r.data.flows[0]!.quantity.unit = "item"
  out = assessPhysicalEconomy(r); assert.ok(out.result.flows[0]!.reasons.includes("CAPACITY_RESOURCE_OR_DIMENSION_MISMATCH"))
})
test("renaming a capacity cannot multiply one resource's available capacity", () => {
  const r = physicalEconomyFixture(), original = r.data.capacities[0]!
  r.data.capacities.push({ ...original, id: "renamed-capacity", occurrenceId: "renamed-occurrence", capacityId: "another-capacity-name", sourceObservationIds: addRef(r, "renamed-capacity") })
  r.data.flows[1]!.capacityId = "another-capacity-name"
  const out = assessPhysicalEconomy(r)
  assert.ok(out.result.capacities.every(c => c.reasons.includes("OVERLAPPING_RESOURCE_CAPACITY_CLAIMS")))
  assert.ok(out.result.capacityAssessments.every(c => c.segments.every(s => s.status === "UNKNOWN")))
})
test("a remedy is an explicit same-basis scenario, not realized cash or a changed observed row", () => {
  let r = physicalEconomyFixture(), out = assessPhysicalEconomy(r)
  assert.equal(out.result.remedies[0]!.projectedNetImprovementMinor, 21)
  assert.equal(out.result.realizedRemedyBenefitEstablished, false)
  r.data.remedies[0]!.baselineCostRowIds = ["actual-cost"]
  assert.throws(() => assessPhysicalEconomy(r))
  r = physicalEconomyFixture(); r.data.remedies[0]!.proposedCostMinor = null; out = assessPhysicalEconomy(r)
  assert.equal(out.result.remedies[0]!.projectedNetImprovementMinor, null)
  assert.equal(out.result.views.find(v => v.mode === "OBSERVED_CLAIM")!.suppliedMarginMinor, 100)
})
test("late cost corrections preserve earlier views and invalidate a remedy tied to the old exact row", () => {
  const r = physicalEconomyFixture(), original = structuredClone(r.data.rows[0]!)
  r.data.rows.push({ ...original, id: "corrected-cost", occurrenceId: "corrected-cost-occurrence", supersedesIds: [original.id], receivedAt: "2026-10-29T12:00:00.001Z", rateMinor: 200, claimedTotalMinor: 201, sourceObservationIds: addRef(r, "corrected-cost") })
  assert.equal(assessPhysicalEconomy(r).result.remedies[0]!.projectedNetImprovementMinor, 21)
  r.asOf = "2026-10-29T12:00:00.001Z"
  const out = assessPhysicalEconomy(r)
  assert.equal(out.result.views[0]!.suppliedCostMinor, 201)
  assert.equal(out.result.remedies[0]!.projectedNetImprovementMinor, null)
  assert.ok(out.result.remedies[0]!.reasons.includes("REMEDY_BASELINE_NOT_CURRENT_OR_SUPPORTED"))
  assert.equal(out.result.rows.length, 5); assert.deepEqual(r.data.rows[0], original)
})
test("future accounting evidence cannot manufacture an earlier populated accounting view", () => {
  const r = physicalEconomyFixture(); for (const row of r.data.rows) row.receivedAt = "2026-10-29T12:00:00.001Z"
  const out = assessPhysicalEconomy(r)
  assert.ok(out.result.holds.includes("NO_ACCOUNTING_ROWS_KNOWN_AT"))
  assert.ok(out.result.views.every(v => v.suppliedCostMinor === null && v.suppliedRevenueMinor === null))
})
test("same-basis corrections cannot turn plans into observations", () => {
  const r = physicalEconomyFixture(); r.data.rows[2]!.supersedesIds = [r.data.rows[0]!.id]; r.data.rows[2]!.receivedAt = "2026-10-29T11:02:00.000Z"
  assert.throws(() => assessPhysicalEconomy(r))
})

test("all new domain methods reject accessors/authority fields and bind canonical receipts without input mutation", () => {
  const entries = [[assessPolymerTransfer, polymerTransferFixture()], [assessDomainFreightBrokerage, domainFreightBrokerageFixture()], [assessOversizeDossier, oversizeDossierFixture()], [assessPhysicalEconomy, physicalEconomyFixture()]] as const
  for (const [fn, input] of entries) {
    const before = structuredClone(input), receipt = fn(input), { contentDigest, ...body } = receipt
    assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(receipt.executionAuthorized, false); assert.equal(receipt.authoritative, false); assert.equal(receipt.standing, "UNADMITTED")
    assert.deepEqual(input, before)
    assert.throws(() => fn({ ...input, dispatchAuthorized: true }))
    let invoked = false; const hostile = { ...input, get dispatch() { invoked = true; return true } }
    assert.throws(() => fn(hostile)); assert.equal(invoked, false)
    const wrong = structuredClone(input); wrong.support.sourceObservationIds = ["unretained"]
    assert.throws(() => fn(wrong))
  }
})
test("rehearsal payloads bind caller tenant and retain all source references", () => {
  const cases = domainExtensionsRehearsalCases("tenant-custom")
  assert.equal(cases.length, 4)
  for (const c of cases) {
    const payload = c.payload as { tenantId: string; inputObservationIds: string[] }
    assert.equal(payload.tenantId, "tenant-custom")
    assert.ok(payload.inputObservationIds.every(id => id.startsWith("obs-pilot-")))
    assert.equal(c.outputKind, "artifact")
  }
})
