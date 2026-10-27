import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { decisionExplanationModelDigest, explainDecision, type DecisionExplanationRequest } from "../src/scientific/decision-explanation"

function fixture(): DecisionExplanationRequest {
  const model: DecisionExplanationRequest["model"] = {
    id: "margin-linear", version: "1.0.0", kind: "additive-linear", outputUnit: "USD", intercept: 100,
    terms: [
      { featureId: "delay", inputUnit: "hour", coefficient: -20 },
      { featureId: "volume", inputUnit: "pallet", coefficient: 10 },
    ],
  }
  return {
    contract: "governed-decision-explanation.request.v1",
    tenantId: "tenant-a", explanationId: "explanation-a", model,
    modelContentDigest: decisionExplanationModelDigest(model), baselineId: "baseline-a",
    inputObservationIds: ["baseline-delay", "baseline-volume", "delay-observed", "prediction-observed", "volume-observed"],
    features: [
      { id: "delay", unit: "hour", baselineValue: 1, baselineSourceObservationIds: ["baseline-delay"], value: 3, sourceObservationIds: ["delay-observed"], absenceReason: null, sensitivityDomain: { minimum: 0, maximum: 5 } },
      { id: "volume", unit: "pallet", baselineValue: 5, baselineSourceObservationIds: ["baseline-volume"], value: 8, sourceObservationIds: ["volume-observed"], absenceReason: null, sensitivityDomain: null },
    ],
    reportedPrediction: { value: 120, unit: "USD", sourceObservationIds: ["prediction-observed"] },
    absoluteTolerance: 1e-9,
  }
}

test("additive explanation reconstructs an independently calculated logistics margin and signed sensitivity", () => {
  const request = fixture()
  const original = structuredClone(request)
  const result = explainDecision(request)
  // f(delay, volume) = 100 - 20 * delay + 10 * volume.
  // Baseline (1,5) gives 130; observed (3,8) gives 120.
  assert.equal(result.baselinePrediction, 130)
  assert.deepEqual(result.contributions.map((entry) => entry.contribution), [-40, 30])
  assert.equal(result.knownContributionSum, -10)
  assert.equal(result.reconstructedPrediction, 120)
  assert.equal(result.reconstructionResidual, 0)
  assert.equal(result.consistency, "CONSISTENT")
  assert.deepEqual(result.contributions[0]!.sensitivity, {
    domain: { minimum: 0, maximum: 5 }, predictionChangeFromBaseline: { minimum: -80, maximum: 20 },
  })
  assert.deepEqual(result.sourceObservationIds, ["baseline-delay", "baseline-volume", "delay-observed", "prediction-observed", "volume-observed"])
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(request, original)
  result.contributions[0]!.sourceObservationIds.push("mutated-output")
  assert.deepEqual(request, original)
})

test("missing feature remains unknown even when its coefficient is zero", () => {
  const request = fixture()
  request.model = { ...request.model, terms: [{ ...request.model.terms[0]!, coefficient: 0 }, request.model.terms[1]!] }
  request.modelContentDigest = decisionExplanationModelDigest(request.model)
  request.features = [{ ...request.features[0]!, value: null, sourceObservationIds: [], absenceReason: "sensor dropout" }, request.features[1]!]
  request.inputObservationIds = request.inputObservationIds.filter((id) => id !== "delay-observed")
  const result = explainDecision(request)
  assert.equal(result.contributions[0]!.contribution, null)
  assert.equal(result.reconstructedPrediction, null)
  assert.equal(result.reconstructionResidual, null)
  assert.equal(result.consistency, "PARTIAL")
  assert.deepEqual(result.coverage, { isPartial: true, absentFeatureIds: ["delay"] })
  assert.equal(result.knownSubtotal, 180)
  assert.match(result.limitations.join(" "), /must not be used as a complete prediction/)
})

test("reconstruction discrepancy is retained and never narrated away", () => {
  const request = fixture()
  request.reportedPrediction.value = 117
  const result = explainDecision(request)
  assert.equal(result.reconstructionResidual, -3)
  assert.equal(result.consistency, "INCONSISTENT")
  assert.equal(result.reportedPrediction, 117)
  assert.equal(result.reconstructedPrediction, 120)
  request.absoluteTolerance = 3
  assert.equal(explainDecision(request).consistency, "CONSISTENT")
})

test("content binding rejects coefficient or baseline/model substitutions and keeps request digest sensitive", () => {
  const request = fixture()
  const original = explainDecision(request)
  const changedCoefficient = structuredClone(request)
  changedCoefficient.model.terms = [{ ...changedCoefficient.model.terms[0]!, coefficient: -21 }, changedCoefficient.model.terms[1]!]
  assert.throws(() => explainDecision(changedCoefficient), /digest/)
  const changedBaseline = structuredClone(request)
  changedBaseline.features = [{ ...changedBaseline.features[0]!, baselineValue: 2 }, changedBaseline.features[1]!]
  assert.notEqual(explainDecision(changedBaseline).inputDigest, original.inputDigest)
  const foreignTenant = { ...request, tenantId: "tenant-b" }
  assert.notEqual(explainDecision(foreignTenant).inputDigest, original.inputDigest)
})

test("malformed lineage, duplicate features, wrong units/order, absence contradictions, and invalid domains fail closed", () => {
  const cases: ((value: DecisionExplanationRequest) => unknown)[] = [
    (r) => { r.features = [{ ...r.features[0]!, sourceObservationIds: [] }, r.features[1]!] },
    (r) => { r.features = [{ ...r.features[0]!, baselineSourceObservationIds: [] }, r.features[1]!] },
    (r) => { r.features = [{ ...r.features[0]!, sourceObservationIds: ["same", "same"] }, r.features[1]!] },
    (r) => { r.features = [...r.features].reverse() },
    (r) => { r.features = [{ ...r.features[0]!, unit: "minute" }, r.features[1]!] },
    (r) => { r.features = [{ ...r.features[0]!, absenceReason: "missing" }, r.features[1]!] },
    (r) => { r.features = [{ ...r.features[0]!, value: null }, r.features[1]!] },
    (r) => { r.features = [{ ...r.features[0]!, sensitivityDomain: { minimum: 4, maximum: 3 } }, r.features[1]!] },
    (r) => { r.reportedPrediction.unit = "EUR" },
    (r) => { r.absoluteTolerance = -1 },
    (r) => { r.inputObservationIds = ["foreign-lineage"] },
    (r) => { r.reportedPrediction.value = Number.NaN },
    (r) => { r.model = { ...r.model, terms: [r.model.terms[0]!, r.model.terms[0]!] }; r.modelContentDigest = decisionExplanationModelDigest(r.model) },
  ]
  for (const mutate of cases) {
    const request = fixture()
    assert.throws(() => { mutate(request); explainDecision(request) })
  }
})

test("arithmetic overflow, oversized models, unknown authority fields and getters are refused", () => {
  const overflow = fixture()
  overflow.model = { ...overflow.model, terms: [{ ...overflow.model.terms[0]!, coefficient: Number.MAX_VALUE }, overflow.model.terms[1]!] }
  overflow.modelContentDigest = decisionExplanationModelDigest(overflow.model)
  assert.throws(() => explainDecision(overflow), /overflow/)
  const oversized = fixture()
  oversized.model = { ...oversized.model, terms: Array.from({ length: 129 }, (_, i) => ({ featureId: `feature-${i}`, inputUnit: "count", coefficient: 1 })) }
  assert.throws(() => decisionExplanationModelDigest(oversized.model), /128/)
  const authority = { ...fixture(), authoritative: true }
  assert.throws(() => explainDecision(authority), /exactly/)
  const getter = fixture()
  let executed = false
  Object.defineProperty(getter, "tenantId", { enumerable: true, get() { executed = true; return "tenant-a" } })
  assert.throws(() => explainDecision(getter), /data fields/)
  assert.equal(executed, false)
  const arrayGetter = fixture()
  Object.defineProperty(arrayGetter.features, "0", { enumerable: true, get() { executed = true; return null } })
  assert.throws(() => explainDecision(arrayGetter), /ordered data values/)
  assert.equal(executed, false)
})

test("zero baseline and signed coefficients retain exact semantics with no false causal or SHAP claim", () => {
  const request = fixture()
  request.features = request.features.map((entry) => ({ ...entry, baselineValue: 0 }))
  request.model = { ...request.model, intercept: 0 }
  request.modelContentDigest = decisionExplanationModelDigest(request.model)
  request.reportedPrediction.value = 20
  const result = explainDecision(request)
  assert.equal(result.baselinePrediction, 0)
  assert.deepEqual(result.contributions.map((entry) => entry.contribution), [-60, 80])
  assert.equal(result.reconstructedPrediction, 20)
  assert.match(result.limitations.join(" "), /not SHAP, causal attribution/)
})

test("baseline cancellation cannot certify a wrong prediction even when decomposition matches the reported number", () => {
  const request = fixture()
  request.model = { id: "identity", version: "1.0.0", kind: "additive-linear", outputUnit: "USD", intercept: 0, terms: [{ featureId: "value", inputUnit: "USD", coefficient: 1 }] }
  request.modelContentDigest = decisionExplanationModelDigest(request.model)
  request.features = [{ id: "value", unit: "USD", baselineValue: 1e16, baselineSourceObservationIds: ["baseline-value"], value: 1, sourceObservationIds: ["current-value"], absenceReason: null, sensitivityDomain: null }]
  request.inputObservationIds = ["baseline-value", "current-value", "reported-value"]
  request.reportedPrediction = { value: 0, unit: "USD", sourceObservationIds: ["reported-value"] }
  request.absoluteTolerance = 0
  const receipt = explainDecision(request)
  assert.equal(receipt.reconstructedPrediction, 0)
  assert.equal(receipt.reconstructionResidual, 0)
  assert.equal(receipt.directPrediction, 1)
  assert.equal(receipt.reportedPredictionResidual, -1)
  assert.equal(receipt.decompositionResidual, -1)
  assert.equal(receipt.consistency, "INCONSISTENT")
  request.reportedPrediction.value = 1
  const correctReport = explainDecision(request)
  assert.equal(correctReport.reportedPredictionResidual, 0)
  assert.equal(correctReport.decompositionResidual, -1)
  assert.equal(correctReport.consistency, "INCONSISTENT")
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.match(receipt.limitations.join(" "), /IEEE-754 binary64/)
})

test("direct model evaluation retains low-order terms and partial models stay unchecked", () => {
  const request = fixture()
  request.model = { ...request.model, intercept: 1e16, terms: [{ featureId: "delay", inputUnit: "hour", coefficient: 1 }, { featureId: "volume", inputUnit: "pallet", coefficient: -1 }] }
  request.modelContentDigest = decisionExplanationModelDigest(request.model)
  request.features = [{ ...request.features[0]!, baselineValue: 0, value: 1, sensitivityDomain: null }, { ...request.features[1]!, baselineValue: 0, value: 1e16 }]
  request.reportedPrediction.value = 1
  request.absoluteTolerance = 0
  const receipt = explainDecision(request)
  assert.equal(receipt.directPrediction, 1)
  assert.equal(receipt.reportedPredictionResidual, 0)
  assert.equal(receipt.reconstructedPrediction, 0)
  assert.equal(receipt.consistency, "INCONSISTENT")
  request.features = [{ ...request.features[0]!, value: null, sourceObservationIds: [], absenceReason: "missing" }, request.features[1]!]
  request.inputObservationIds = request.inputObservationIds.filter((id) => id !== "delay-observed")
  const partial = explainDecision(request)
  assert.equal(partial.consistency, "PARTIAL")
  assert.equal(partial.directPrediction, null)
  assert.equal(partial.reportedPredictionResidual, null)
  assert.equal(partial.decompositionResidual, null)
})
