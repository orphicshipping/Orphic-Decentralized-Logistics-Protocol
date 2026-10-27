import assert from "node:assert/strict"
import test from "node:test"

import { evaluateUse } from "../src/architecture/rights"
import { hashCanonical } from "../src/foundation/canonical"
import { INVENTORY } from "../src/platform/inventory"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { assessImageryQualification, discoverImageryCatalogueEntries, type ImageryQualificationRequest } from "../src/logistics/imagery-qualification"

function fixture(): ImageryQualificationRequest {
  return {
    contract: "imagery.qualification.request.v1", tenantId: "pilot-huron-south", assessmentId: "pilot-imagery", asOf: "2026-10-27T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-imagery-need", "obs-pilot-imagery-catalogue", "obs-pilot-imagery-metadata"],
    requirement: {
      modality: "optical", maximumGroundSampleDistanceM: 5, requestedBbox: [0, 0, 1, 1],
      requestedInterval: { start: "2026-10-26T00:00:00.000Z", end: "2026-10-27T00:00:00.000Z" },
      maximumCloudFraction: 0.2, use: { operation: "DERIVE", audience: "INTERNAL" }, sourceObservationIds: ["obs-pilot-imagery-need"],
    },
    candidates: [{
      id: "pilot-imagery-source", sourceId: null, discoveryUrl: "https://imagery.example.test/catalogue",
      catalogue: { artifactDigest: `sha256:${"a".repeat(64)}`, label: "Synthetic imagery discovery candidate", sourceObservationIds: ["obs-pilot-imagery-catalogue"] },
      modalities: ["optical"], groundSampleDistanceM: { lower: 1, upper: 2 }, bbox: [-1, -1, 2, 2],
      interval: { start: "2026-10-26T00:00:00.000Z", end: "2026-10-27T00:00:00.000Z" }, cloudFraction: null, partial: true,
      sourceObservationIds: ["obs-pilot-imagery-metadata"],
      rights: { claimStatus: "UNRESOLVED", termsDigest: null, permittedOperations: [], permittedAudiences: [], expiresAt: null, sourceObservationIds: [] },
    }],
  }
}

function completeClaim(): ImageryQualificationRequest {
  const request = fixture()
  const candidate = request.candidates[0]!
  candidate.partial = false
  candidate.cloudFraction = { lower: 0.1, upper: 0.2 }
  candidate.rights = { claimStatus: "CLAIMED_PERMITTED", termsDigest: `sha256:${"b".repeat(64)}`, permittedOperations: ["DERIVE"], permittedAudiences: ["INTERNAL"], expiresAt: "2026-10-28T00:00:00.000Z", sourceObservationIds: ["obs-pilot-imagery-terms"] }
  Object.assign(request, { inputObservationIds: [...request.inputObservationIds, "obs-pilot-imagery-terms"] })
  return request
}

test("imagery rights claims retain exact request custody without claiming reserved authority standing", () => {
  const request = fixture()
  const observation = createOperationsRequestObservation("obs-pilot-imagery-request", request.tenantId, request)
  const retained = createRetainedObservationEnvelope(request.tenantId, observation)
  assert.equal(retained.standing, "UNADMITTED")
  assert.equal(retained.authoritative, false)
  assert.deepEqual(retained.observation.request, request)
  assert.equal(request.candidates[0]!.rights.claimStatus, "UNRESOLVED")
  assert.equal(Object.hasOwn(request.candidates[0]!.rights, "standing"), false)
})

test("imagery metadata compatibility retains unknown cloud, partiality, rights and inventory holds", () => {
  const request = fixture(), before = structuredClone(request), inventoryBefore = structuredClone(INVENTORY)
  const receipt = assessImageryQualification(request), candidate = receipt.candidates[0]!
  assert.equal(candidate.disposition, "HOLD")
  assert.equal(candidate.checks.find((check) => check.dimension === "resolution")?.status, "PASS")
  assert.equal(candidate.checks.find((check) => check.dimension === "spatial-envelope")?.status, "PASS")
  assert.equal(candidate.checks.find((check) => check.dimension === "cloud")?.status, "HOLD")
  assert.equal(candidate.existingUseDecision.decision, "DENIED")
  assert.equal(candidate.grantsPermission, false)
  assert.equal(candidate.actualSpatialCoverageEstablished, false)
  assert.equal(candidate.continuousTemporalCoverageEstablished, false)
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.standing, "UNADMITTED")
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(request)}`)
  assert.deepEqual(receipt.sourceObservationIds, [...request.inputObservationIds].sort())
  assert.deepEqual(assessImageryQualification(request), receipt)
  assert.deepEqual(request, before)
  assert.deepEqual(INVENTORY, inventoryBefore)
})

test("nominal resolution/cloud intervals straddling requirements hold and definite incompatibilities refuse", () => {
  const request = fixture(), candidate = request.candidates[0]!
  candidate.partial = false; candidate.cloudFraction = { lower: 0.1, upper: 0.3 }; candidate.groundSampleDistanceM = { lower: 1, upper: 6 }
  let result = assessImageryQualification(request).candidates[0]!
  assert.equal(result.checks.find((item) => item.dimension === "resolution")?.status, "HOLD")
  assert.equal(result.checks.find((item) => item.dimension === "cloud")?.status, "HOLD")
  candidate.groundSampleDistanceM = { lower: 6, upper: 7 }
  assert.equal(assessImageryQualification(request).candidates[0]!.disposition, "INCOMPATIBLE")
  candidate.groundSampleDistanceM = { lower: 1, upper: 2 }; candidate.modalities = ["sar"]
  result = assessImageryQualification(request).candidates[0]!
  assert.equal(result.disposition, "INCOMPATIBLE")
  assert.equal(result.checks[0]!.reason, "required-modality-not-declared")
})

test("spatial/temporal envelopes may select a candidate but never establish actual contiguous coverage", () => {
  const request = completeClaim(), candidate = request.candidates[0]!
  candidate.bbox = [0.5, 0.5, 1.5, 1.5]
  candidate.interval = { start: "2026-10-26T12:00:00.000Z", end: "2026-10-27T12:00:00.000Z" }
  let result = assessImageryQualification(request).candidates[0]!
  assert.equal(result.checks.find((item) => item.dimension === "spatial-envelope")?.status, "HOLD")
  assert.equal(result.checks.find((item) => item.dimension === "temporal-envelope")?.status, "HOLD")
  candidate.bbox = [1, 1, 2, 2]
  assert.equal(assessImageryQualification(request).candidates[0]!.disposition, "INCOMPATIBLE", "Touching box edges do not imply positive-area coverage.")
  candidate.bbox = null; candidate.interval = null
  result = assessImageryQualification(request).candidates[0]!
  assert.equal(result.disposition, "HOLD")
  assert.equal(result.actualSpatialCoverageEstablished, false)
})

test("declared dataset rights never replace existing policy or mutate source inventory", () => {
  const request = completeClaim(), candidate = request.candidates[0]!
  assert.equal(assessImageryQualification(request).candidates[0]!.disposition, "HOLD", "Untracked discovery remains outside the existing source authority.")
  // A synthetic claim referencing an existing ID tests policy reuse, not factual source identity.
  candidate.sourceId = "fmcsa-company-census"
  const result = assessImageryQualification(request).candidates[0]!
  assert.deepEqual(result.existingUseDecision, evaluateUse(candidate.sourceId, "DERIVE", "INTERNAL"))
  assert.equal(result.disposition, "CANDIDATE_FOR_REVIEW")
  assert.equal(result.existingSourcePolicy!.grantsPermission, false)
  assert.equal(result.existingSourcePolicy!.actions.commercialUse, "refused")
  assert.equal(result.grantsPermission, false)
  request.requirement.use = { operation: "MODEL_TRAINING", audience: "INTERNAL" }
  assert.equal(assessImageryQualification(request).candidates[0]!.existingUseDecision.decision, "DENIED")
  request.requirement.use = { operation: "REDISTRIBUTE", audience: "CUSTOMER" }
  assert.equal(assessImageryQualification(request).candidates[0]!.existingUseDecision.decision, "DENIED")
  candidate.rights.claimStatus = "REFUSED"
  assert.equal(assessImageryQualification(request).candidates[0]!.disposition, "INCOMPATIBLE")
})

test("rights-claim missing terms, expired scope and missing observations remain held", () => {
  const request = completeClaim(), candidate = request.candidates[0]!
  candidate.sourceId = "fmcsa-company-census"
  candidate.rights.expiresAt = request.asOf
  assert.equal(assessImageryQualification(request).candidates[0]!.checks.find((item) => item.dimension === "rights-expiry")?.status, "HOLD")
  candidate.rights.expiresAt = null; candidate.rights.termsDigest = null
  assert.equal(assessImageryQualification(request).candidates[0]!.checks.find((item) => item.dimension === "rights-claim")?.status, "HOLD")
  candidate.rights.termsDigest = `sha256:${"b".repeat(64)}`; candidate.rights.permittedOperations = []
  assert.equal(assessImageryQualification(request).candidates[0]!.checks.find((item) => item.dimension === "rights-scope")?.status, "HOLD")
})

test("discovery reads actual Markdown link convention and preserves duplicate line references without fetching", () => {
  const entries = discoverImageryCatalogueEntries([
    "## 2. Object Detection", "- [**Synthetic SAR**](https://example.test/sar) *(2021)*", "  Description is not structured metadata.",
    "- [**Synthetic SAR**](https://example.test/sar)", "- [Unsafe](javascript:run())", "- [Other](https://example.test/other)",
  ].join("\n"), "obs-pilot-list")
  assert.equal(entries.length, 2)
  assert.equal(entries[0]!.label, "Synthetic SAR")
  assert.deepEqual(entries[0]!.sourceLines, [2, 4])
  assert.equal(entries[0]!.section, "2. Object Detection")
  assert.deepEqual(entries[0]!.sourceObservationIds, ["obs-pilot-list"])
  assert.equal("resolution" in entries[0]!, false)
  assert.equal("rights" in entries[0]!, false)
  assert.match(entries[0]!.id, /^imagery-discovery:[a-f0-9]{64}$/)
  assert.throws(() => discoverImageryCatalogueEntries("- [Unsafe](https://user:pass@example.test)", "obs-pilot-list"), /credential-free/)
  assert.throws(() => discoverImageryCatalogueEntries("x".repeat(128 * 1024 + 1), "obs-pilot-list"), /bounded/)
})

test("imagery contract rejects identity, unit, time, geometry, source and authority confusion", () => {
  const mutations: ((request: ImageryQualificationRequest) => void)[] = [
    (r) => { Object.assign(r, { tenantId: null }) },
    (r) => { Object.assign(r, { authoritative: true }) },
    (r) => { Object.assign(r, { asOf: "2026-02-30T00:00:00.000Z" }) },
    (r) => { Object.assign(r.requirement, { requestedBbox: [170, 0, -170, 1] }) },
    (r) => { Object.assign(r.requirement, { maximumGroundSampleDistanceM: 0 }) },
    (r) => { Object.assign(r.requirement.use, { operation: "EXECUTE" }) },
    (r) => { Object.assign(r.candidates[0]!, { sourceObservationIds: ["unbound"] }) },
    (r) => { Object.assign(r.candidates[0]!, { modalities: ["optical", "optical"] }) },
    (r) => { Object.assign(r.candidates[0]!, { cloudFraction: { lower: 0, upper: 100 } }) },
    (r) => { Object.assign(r.candidates[0]!.catalogue, { artifactDigest: "url-is-not-a-digest" }) },
    (r) => { Object.assign(r.candidates[0]!, { discoveryUrl: "file:///etc/passwd" }) },
    (r) => { Object.assign(r.candidates[0]!, { interval: { start: "2026-10-27T00:00:00.000Z", end: "2026-10-26T00:00:00.000Z" } }) },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => assessImageryQualification(request)) }
})

test("imagery parsing rejects accessors, hidden properties, sparse/extended arrays and cycles before invocation", () => {
  let called = false
  const getter = fixture(); Object.defineProperty(getter, "tenantId", { enumerable: true, get() { called = true; return "pilot-huron-south" } })
  assert.throws(() => assessImageryQualification(getter), /accessors/); assert.equal(called, false)
  const sparse = fixture(); Object.assign(sparse, { candidates: new Array(1) })
  assert.throws(() => assessImageryQualification(sparse), /dense/)
  const disguised = fixture(); const array = new Array(1); Object.assign(array, { extra: disguised.candidates[0] }); Object.assign(disguised, { candidates: array })
  assert.throws(() => assessImageryQualification(disguised), /dense/)
  const hidden = fixture(); Object.defineProperty(hidden, "secret", { enumerable: false, value: 1 })
  assert.throws(() => assessImageryQualification(hidden), /hidden/)
  const cycle = fixture(); Object.assign(cycle.candidates[0]!, { unknown: cycle })
  assert.throws(() => assessImageryQualification(cycle), /acyclic/)
})
