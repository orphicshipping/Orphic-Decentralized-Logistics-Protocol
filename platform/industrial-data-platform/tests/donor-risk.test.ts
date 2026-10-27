import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessSupplyChainRisk, SUPPLY_CHAIN_RISK_REQUEST, validateSupplyChainRiskRequest, type RiskMetric, type SupplyChainRiskRequest } from "../src/logistics/donor-risk"

const timestamp = "2026-10-27T12:00:00.000Z"
function metric(value: number, unit: string, id: string, upper = value): RiskMetric {
  return { lower: value, upper, unit, observedAt: timestamp, sourceObservationIds: [id], partial: false, conflictsWith: [] }
}
function request(): SupplyChainRiskRequest {
  return {
    contract: SUPPLY_CHAIN_RISK_REQUEST, tenantId: "tenant-a", assessmentId: "risk-a", asOf: timestamp, quantityUnit: "pallet",
    inputObservationIds: ["obs-inventory", "obs-demand", "obs-lead", "obs-delay", "obs-supplier"],
    metrics: {
      inventoryUnits: metric(100, "pallet", "obs-inventory", 120),
      demandUnitsPerDay: metric(8, "pallet/day", "obs-demand", 10),
      leadTimeDays: metric(4, "day", "obs-lead", 5),
      transitDelayDays: metric(1, "day", "obs-delay", 2),
      supplierReliabilityRatio: metric(0.95, "ratio", "obs-supplier", 0.98),
    },
    policy: { maxEvidenceAgeHours: 24, warningBufferDays: 2, criticalBufferDays: 0, supplierReliabilityMinimum: 0.9 },
  }
}

test("risk calculates independent interval bounds and preserves non-execution authority", () => {
  const input = request()
  const before = JSON.stringify(input)
  const output = assessSupplyChainRisk(input)
  assert.deepEqual(output.stockCoverDays, { lower: 10, upper: 15, unit: "day" })
  assert.deepEqual(output.replenishmentDays, { lower: 5, upper: 7, unit: "day" })
  assert.deepEqual(output.bufferDays, { lower: 3, upper: 10, unit: "day" })
  assert.deepEqual(output.dimensions, { replenishment: "LOW", supplier: "LOW" })
  assert.equal(output.riskLevel, "LOW")
  assert.equal(output.standing, "UNADMITTED")
  assert.equal(output.authoritative, false)
  assert.equal(output.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(output.measurementSupportEstablished, false)
  assert.equal(output.executionAllowed, false)
  assert.equal(output.humanApprovalRequired, true)
  assert.equal(JSON.stringify(input), before)
  const { contentDigest, ...receipt } = output
  assert.equal(contentDigest, hashCanonical(receipt))
  assert.equal(output.requestDigest, hashCanonical(input))
})

test("risk identifies threshold crossing with evidence-linked explanations", () => {
  const input = request()
  input.metrics.inventoryUnits = metric(20, "pallet", "obs-inventory", 24)
  const output = assessSupplyChainRisk(input)
  assert.equal(output.riskLevel, "HIGH")
  assert.deepEqual(output.bufferDays, { lower: -5, upper: -2, unit: "day" })
  assert.equal(output.reasons[0].code, "buffer-critical")
  assert.match(output.reasons[0].explanation, /critical threshold 0 day/)
  assert.deepEqual(output.reasons[0].sourceObservationIds, ["obs-delay", "obs-demand", "obs-inventory", "obs-lead"])
  assert.deepEqual(output.operatorRecommendations, ["review-replenishment-options"])
})

test("risk does not interpret unknown transit delay as zero or issue all-clear", () => {
  const input = request()
  delete input.metrics.transitDelayDays
  input.inputObservationIds = input.inputObservationIds.filter((id) => id !== "obs-delay")
  const output = assessSupplyChainRisk(input)
  assert.equal(output.replenishmentDays, null)
  assert.equal(output.bufferDays, null)
  assert.equal(output.dimensions.replenishment, "UNKNOWN")
  assert.equal(output.riskLevel, "UNKNOWN")
  assert.deepEqual(output.evidenceNeeds, [{ metric: "transitDelayDays", reason: "missing" }])
})

test("partial inputs remain visible and cannot produce a LOW all-clear", () => {
  const input = request()
  input.metrics.inventoryUnits!.partial = true
  const output = assessSupplyChainRisk(input)
  assert.equal(output.riskLevel, "UNKNOWN")
  assert.deepEqual(output.evidence.partial, ["inventoryUnits"])
  assert.deepEqual(output.stockCoverDays, { lower: 10, upper: 15, unit: "day" })
  assert.deepEqual(output.operatorRecommendations, ["resolve-evidence"])
})

test("partial observed subset cannot establish a whole-population shortage", () => {
  const input = request()
  input.metrics.inventoryUnits = { ...metric(20, "pallet", "obs-inventory", 24), partial: true }
  const output = assessSupplyChainRisk(input)
  assert.equal(output.dimensions.replenishment, "WATCH")
  assert.equal(output.riskLevel, "UNKNOWN")
  assert.match(output.reasons[0].explanation, /complete-population shortage/)
  assert.deepEqual(output.operatorRecommendations, ["resolve-evidence", "review-replenishment-options"])
})

test("stale metrics and linked conflicts are retained but excluded from numeric inference", () => {
  const input = request()
  input.metrics.inventoryUnits!.observedAt = "2026-10-25T12:00:00.000Z"
  input.metrics.supplierReliabilityRatio!.conflictsWith = ["obs-other-supplier"]
  input.inputObservationIds.push("obs-other-supplier")
  const output = assessSupplyChainRisk(input)
  assert.equal(output.stockCoverDays, null)
  assert.equal(output.dimensions.supplier, "UNKNOWN")
  assert.equal(output.riskLevel, "UNKNOWN")
  assert.deepEqual(output.evidence.stale, ["inventoryUnits"])
  assert.deepEqual(output.evidence.conflicting, ["supplierReliabilityRatio"])
  assert.ok(output.sourceObservationIds.includes("obs-other-supplier"))
})

test("risk handles zero demand without invented finite coverage or infinity", () => {
  const input = request()
  input.metrics.demandUnitsPerDay = metric(0, "pallet/day", "obs-demand", 10)
  const output = assessSupplyChainRisk(input)
  assert.equal(output.stockCoverDays, null)
  assert.equal(output.riskLevel, "UNKNOWN")
  assert.equal(output.reasons[0].code, "demand-includes-zero")
  assert.ok(output.evidenceNeeds.some((need) => need.reason === "positive-demand-required"))
  assert.ok(!JSON.stringify(output).includes("Infinity"))
})

test("an interval near buffer or supplier thresholds gives WATCH rather than a probability", () => {
  const input = request()
  input.metrics.transitDelayDays = metric(4, "day", "obs-delay", 5)
  input.metrics.supplierReliabilityRatio = metric(0.85, "ratio", "obs-supplier", 0.95)
  const output = assessSupplyChainRisk(input)
  assert.deepEqual(output.dimensions, { replenishment: "WATCH", supplier: "WATCH" })
  assert.equal(output.riskLevel, "WATCH")
  assert.ok(output.reasons.some((reason) => reason.code === "supplier-interval-straddles-minimum"))
})

test("known supplier HIGH is retained even while another dimension lacks evidence", () => {
  const input = request()
  delete input.metrics.transitDelayDays
  input.inputObservationIds = input.inputObservationIds.filter((id) => id !== "obs-delay")
  input.metrics.supplierReliabilityRatio = metric(0.7, "ratio", "obs-supplier", 0.8)
  const output = assessSupplyChainRisk(input)
  assert.equal(output.riskLevel, "HIGH")
  assert.equal(output.evidence.complete, false)
  assert.deepEqual(output.operatorRecommendations, ["resolve-evidence", "review-supplier-options"])
})

test("risk threshold equality uses specified strict comparisons and exact age is fresh", () => {
  const input = request()
  input.metrics.inventoryUnits = metric(90, "pallet", "obs-inventory")
  input.metrics.demandUnitsPerDay = metric(10, "pallet/day", "obs-demand")
  input.metrics.leadTimeDays = metric(5, "day", "obs-lead")
  input.metrics.transitDelayDays = metric(2, "day", "obs-delay")
  input.metrics.supplierReliabilityRatio = metric(0.9, "ratio", "obs-supplier")
  input.metrics.inventoryUnits.observedAt = "2026-10-26T12:00:00.000Z"
  assert.equal(assessSupplyChainRisk(input).riskLevel, "LOW")
})

test("risk rejects unit, numerical, clock, policy, authority and lineage confusion", () => {
  const mutations: ((input: SupplyChainRiskRequest) => void)[] = [
    (input) => { input.metrics.inventoryUnits!.unit = "container" },
    (input) => { input.metrics.inventoryUnits!.lower = -1 },
    (input) => { input.metrics.inventoryUnits!.upper = Number.NaN },
    (input) => { input.metrics.inventoryUnits!.lower = 121 },
    (input) => { input.metrics.supplierReliabilityRatio!.upper = 1.1 },
    (input) => { input.metrics.inventoryUnits!.observedAt = "2026-10-28T12:00:00.000Z" },
    (input) => { input.metrics.inventoryUnits!.observedAt = "2026-02-30T12:00:00.000Z" },
    (input) => { input.policy.warningBufferDays = -1 },
    (input) => { input.policy.maxEvidenceAgeHours = 0 },
    (input) => { input.policy.criticalBufferDays = 3 },
    (input) => { input.inputObservationIds.push("unreferenced") },
    (input) => { input.metrics.inventoryUnits!.sourceObservationIds = [] },
    (input) => { input.metrics.inventoryUnits!.conflictsWith = ["obs-inventory"] },
    (input) => { Object.assign(input, { authority: "ACCEPTED" }) },
    (input) => { Object.assign(input.metrics, { unboundedField: "secret" }) },
  ]
  for (const mutate of mutations) {
    const input = request()
    mutate(input)
    assert.throws(() => validateSupplyChainRiskRequest(input), { code: "supply-chain-risk-invalid" })
  }
})

test("risk refuses computation overflow and object accessors", () => {
  const input = request()
  input.metrics.demandUnitsPerDay!.lower = Number.MIN_VALUE
  assert.throws(() => assessSupplyChainRisk(input), /overflowed/)
  let accessed = false
  const malicious = request()
  Object.defineProperty(malicious, "asOf", { get() { accessed = true; return timestamp } })
  assert.throws(() => validateSupplyChainRiskRequest(malicious), /accessors/)
  assert.equal(accessed, false)
})
