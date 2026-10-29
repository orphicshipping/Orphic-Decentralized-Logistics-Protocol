import { test } from "node:test"
import assert from "node:assert/strict"
import { assessMaterialGenealogy } from "../src/logistics/material-genealogy"
import { assessSupplierDossier } from "../src/logistics/supplier-dossier"
import { assessEquipmentReview, equipmentEpochDigest } from "../src/logistics/equipment-review"
import { equipmentReviewFixture, materialGenealogyFixture, supplierDossierFixture } from "../src/pilot/industrial-evidence-rehearsal"
import { hashCanonical } from "../src/foundation/canonical"

test("industrial genealogy retains exact decimal 0.3 = 0.1 + 0.2 and immutable inputs", () => {
  const input = materialGenealogyFixture(), original = structuredClone(input), receipt = assessMaterialGenealogy(input)
  assert.equal(receipt.result.status, "ASSESSABLE_DECLARATION")
  assert.equal(receipt.result.events[1]!.unexplainedDifferenceKg, "0")
  assert.equal(receipt.result.events[1]!.balance, "BALANCED_DECLARATION")
  assert.equal(receipt.result.measuredConservationEstablished, false)
  assert.deepEqual(input, original)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})
test("missing loss is unknown and nonzero declared loss is never silently balanced", () => {
  const input = materialGenealogyFixture(); input.data.events[1]!.lossKg = null
  const missing = assessMaterialGenealogy(input)
  assert.equal(missing.result.events[1]!.unexplainedDifferenceKg, null)
  assert.equal(missing.result.status, "HELD")
  input.data.events[1]!.lossKg = "0.000001"
  assert.equal(assessMaterialGenealogy(input).result.events[1]!.unexplainedDifferenceKg, "-0.000001")
})
test("late quality hold reaches already packed descendants and preserves earlier known-at view", () => {
  const input = materialGenealogyFixture()
  input.data.qualityEvents.push({ id: "moisture-hold", lotId: "supplier-lot", kind: "HOLD", reason: "MOISTURE_UNRESOLVED", supersedes: null, occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T11:01:00.000Z", partial: false, sourceObservationIds: input.inputObservationIds, conflictsWith: [] })
  const current = assessMaterialGenealogy(input)
  assert.ok(current.result.batches.find(b => b.id === "package-A")!.holds.includes("QUALITY:moisture-hold"))
  assert.ok(current.result.batches.find(b => b.id === "package-B")!.holds.includes("QUALITY:moisture-hold"))
  input.asOf = "2026-10-29T10:30:00.000Z"
  const prior = assessMaterialGenealogy(input)
  assert.equal(prior.result.status, "ASSESSABLE_DECLARATION")
  assert.equal(prior.result.qualityEvents[0]!.included, false)
})
test("quality corrections append; future and competing resolutions cannot erase holds", () => {
  const input = materialGenealogyFixture(), q = { id: "hold", lotId: "supplier-lot", kind: "HOLD", reason: "CONTAMINATION", supersedes: null as string | null, occurredAt: "2026-10-29T10:05:00.000Z", receivedAt: "2026-10-29T10:06:00.000Z", partial: false, sourceObservationIds: input.inputObservationIds, conflictsWith: [] as string[] }
  input.data.qualityEvents.push(q, { ...q, id: "resolution", kind: "RESOLUTION_CLAIM", supersedes: "hold", occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T11:01:00.000Z" })
  assert.equal(assessMaterialGenealogy(input).result.status, "ASSESSABLE_DECLARATION")
  input.data.qualityEvents.push({ ...input.data.qualityEvents[1]!, id: "competing-resolution" })
  const result = assessMaterialGenealogy(input)
  assert.equal(result.result.status, "HELD")
  assert.equal(result.result.qualityEvents.length, 3)
  assert.equal(result.result.qualityReleaseAuthorized, false)
})
test("a complete appended correction can resolve a partial resolution without deleting history", () => {
  const r = materialGenealogyFixture(), common = { lotId: "supplier-lot", reason: "MOISTURE", sourceObservationIds: r.inputObservationIds, conflictsWith: [] as string[] }
  r.data.qualityEvents.push(
    { ...common, id: "hold", kind: "HOLD", supersedes: null, occurredAt: "2026-10-29T10:00:00.000Z", receivedAt: "2026-10-29T10:01:00.000Z", partial: false },
    { ...common, id: "partial-resolution", kind: "RESOLUTION_CLAIM", supersedes: "hold", occurredAt: "2026-10-29T10:10:00.000Z", receivedAt: "2026-10-29T10:11:00.000Z", partial: true },
  )
  assert.equal(assessMaterialGenealogy(r).result.status, "HELD")
  r.data.qualityEvents.push({ ...common, id: "corrected-resolution", kind: "RESOLUTION_CLAIM", supersedes: "partial-resolution", occurredAt: "2026-10-29T10:20:00.000Z", receivedAt: "2026-10-29T10:21:00.000Z", partial: false })
  const result = assessMaterialGenealogy(r)
  assert.equal(result.result.status, "ASSESSABLE_DECLARATION")
  assert.equal(result.result.qualityEvents.length, 3)
  assert.equal(result.result.qualityEvents.find(q => q.id === "partial-resolution")!.partial, true)
})
test("genealogy rejects double consumption, unbound source, unsupported units and grade substitution", () => {
  let r = materialGenealogyFixture(); r.data.events.push({ ...r.data.events[1]!, id: "double-spend" }); assert.throws(() => assessMaterialGenealogy(r))
  r = materialGenealogyFixture(); r.data.events[1]!.sourceObservationIds = ["unretained"]; assert.throws(() => assessMaterialGenealogy(r))
  r = materialGenealogyFixture(); r.data.massUnit = "lb"; assert.throws(() => assessMaterialGenealogy(r))
  r = materialGenealogyFixture(); r.data.lots[1]!.grade = "substitute"; assert.throws(() => assessMaterialGenealogy(r))
})
test("genealogy validates DAG before computation and does not manufacture unknown mass", () => {
  let r = materialGenealogyFixture(); r.data.events[0]!.outputs[0]!.massKg = null; r.data.events[1]!.inputs[0]!.massKg = null
  const result = assessMaterialGenealogy(r)
  assert.equal(result.result.batches.find(b => b.id === "supplier-lot")!.massKg, null)
  assert.equal(result.result.events[1]!.balance, "UNKNOWN")
  r = materialGenealogyFixture(); r.data.events[1]!.outputs[0]!.lotId = "supplier-lot"; assert.throws(() => assessMaterialGenealogy(r))
  r = materialGenealogyFixture(); r.data.events[0]!.receivedAt = "2026-10-29T13:00:00.000Z"
  assert.ok(assessMaterialGenealogy(r).result.events[1]!.reasons.includes("ORIGIN_NOT_KNOWN_AT"))
})
test("genealogy operation order does not change canonical assessment or invent stock", () => {
  const a = materialGenealogyFixture(), b = structuredClone(a); b.data.events.reverse()
  assert.deepEqual(assessMaterialGenealogy(a).result, assessMaterialGenealogy(b).result)
  assert.equal(assessMaterialGenealogy(a).result.inventoryAuthority, false)
})
test("merge, transfer, repack and process consumption retain exact batch lineage", () => {
  const r = materialGenealogyFixture(), binding = r.data.lots[0]!, template = r.data.events[1]!
  for (const id of ["merged", "transferred", "repacked"]) r.data.lots.push({ ...binding, id })
  r.data.events.push(
    { ...template, id: "merge", kind: "MERGE", occurredAt: "2026-10-29T10:10:00.000Z", receivedAt: "2026-10-29T10:11:00.000Z", inputs: [{ lotId: "package-A", massKg: "0.1" }, { lotId: "package-B", massKg: "0.2" }], outputs: [{ lotId: "merged", massKg: "0.3" }] },
    { ...template, id: "transfer", kind: "TRANSFER", occurredAt: "2026-10-29T10:20:00.000Z", receivedAt: "2026-10-29T10:21:00.000Z", inputs: [{ lotId: "merged", massKg: "0.3" }], outputs: [{ lotId: "transferred", massKg: "0.3" }] },
    { ...template, id: "repack", kind: "REPACK", occurredAt: "2026-10-29T10:30:00.000Z", receivedAt: "2026-10-29T10:31:00.000Z", inputs: [{ lotId: "transferred", massKg: "0.3" }], outputs: [{ lotId: "repacked", massKg: "0.299999" }], lossKg: "0.000001" },
    { ...template, id: "consume", kind: "CONSUME", occurredAt: "2026-10-29T10:40:00.000Z", receivedAt: "2026-10-29T10:41:00.000Z", inputs: [{ lotId: "repacked", massKg: "0.299999" }], outputs: [], withdrawnKg: "0.299999" },
  )
  const result = assessMaterialGenealogy(r)
  assert.equal(result.result.status, "ASSESSABLE_DECLARATION")
  assert.ok(result.result.events.slice(1).every(e => e.unexplainedDifferenceKg === "0"))
  assert.equal(result.result.batches.find(b => b.id === "repacked")!.consumedBy, "consume")
})
test("bounded decimal mass refuses exponent notation, under-resolution and invented zero", () => {
  for (const mass of ["1e-400", "0.0000001", "-1", "Infinity", "1000000000"]) {
    const r = materialGenealogyFixture(); r.data.events[0]!.outputs[0]!.massKg = mass
    assert.throws(() => assessMaterialGenealogy(r))
  }
})
test("supplier dossier provides review readiness with four distinct bound source occurrences", () => {
  const r = assessSupplierDossier(supplierDossierFixture())
  assert.equal(r.result.status, "READY_FOR_ENGINEERING_REVIEW")
  assert.equal(r.result.qualityReleaseAuthorized, false)
  assert.equal(r.executionAuthorized, false)
  assert.equal(r.result.mode, "SYNTHETIC")
  assert.equal(r.result.supplierId, "supplier-A")
  assert.equal(r.result.supplierIdentityAuthenticated, false)
})
test("supplier evidence cannot move to another supplier or case under matching lot and order identifiers", () => {
  for (const key of ["supplierId", "caseId"] as const) {
    const changedCase = supplierDossierFixture(); changedCase.data[key] = "another-identity"
    assert.throws(() => assessSupplierDossier(changedCase))
    const changedEvidence = supplierDossierFixture(); changedEvidence.data.evidence[0]![key] = "another-identity"
    assert.throws(() => assessSupplierDossier(changedEvidence))
    const missing = supplierDossierFixture()
    Reflect.deleteProperty(missing.data.evidence[0]!, key)
    assert.throws(() => assessSupplierDossier(missing))
  }
})
test("missing certificate, partial quality and unknown validity retain explicit missing support", () => {
  let input = supplierDossierFixture(); input.data.evidence.shift()
  assert.ok(assessSupplierDossier(input).result.parts[0]!.missingKinds.includes("MATERIAL_CERTIFICATE"))
  input = supplierDossierFixture(); input.data.evidence[3]!.partial = true
  assert.equal(assessSupplierDossier(input).result.status, "HELD")
  input = supplierDossierFixture(); input.data.evidence[0]!.validUntil = null
  assert.ok(assessSupplierDossier(input).result.evidence[0]!.reasons.includes("VALIDITY_UNKNOWN"))
})
test("supplier source reuse, mixed modes, duplicate shot/cavity and changed bindings reject", () => {
  let r = supplierDossierFixture(); r.data.evidence[1]!.sourceObservationIds = r.data.evidence[0]!.sourceObservationIds; assert.throws(() => assessSupplierDossier(r))
  r = supplierDossierFixture(); r.data.evidence[0]!.mode = "OBSERVED_CLAIM"; assert.throws(() => assessSupplierDossier(r))
  r = supplierDossierFixture(); r.data.parts.push({ ...r.data.parts[0]!, serialId: "part-002" }); assert.throws(() => assessSupplierDossier(r))
  r = supplierDossierFixture(); r.data.evidence[0]!.machineId = "other-press"; assert.throws(() => assessSupplierDossier(r))
})
test("supplier expiry and received-time boundaries are exact", () => {
  const r = supplierDossierFixture(); r.data.evidence[0]!.validUntil = r.asOf
  assert.ok(assessSupplierDossier(r).result.evidence[0]!.reasons.includes("EVIDENCE_EXPIRED"))
  r.data.evidence[0]!.validUntil = "2026-10-30T00:00:00.000Z"; r.data.evidence[0]!.receivedAt = "2026-10-29T12:00:00.001Z"
  assert.ok(assessSupplierDossier(r).result.evidence[0]!.reasons.includes("EVIDENCE_AFTER_AS_OF"))
})
test("later received supplier evidence cannot pollute an earlier known-at assessment", () => {
  for (let i = 0; i < 4; i++) {
    const r = supplierDossierFixture(), before = assessSupplierDossier(r), ref = "obs-pilot-later-supplier"
    r.inputObservationIds = [...r.inputObservationIds, ref]
    r.support.sourceObservationIds = [...r.support.sourceObservationIds, ref]
    r.data.evidence.push({ ...r.data.evidence[i]!, id: "later-evidence", occurrenceId: "later-occurrence", sourceObservationIds: [ref], receivedAt: "2026-10-29T12:00:00.001Z", partial: true })
    const earlier = assessSupplierDossier(r)
    assert.equal(earlier.result.status, before.result.status)
    assert.deepEqual(earlier.result.parts[0]!.duplicatedKinds, [])
    assert.deepEqual(earlier.result.parts[0]!.excludedEvidenceIds, ["later-evidence"])
    assert.equal(earlier.result.evidence.find(e => e.id === "later-evidence")!.included, false)
    r.asOf = "2026-10-29T12:00:00.001Z"
    const known = assessSupplierDossier(r)
    assert.equal(known.result.status, "HELD")
    assert.deepEqual(known.result.parts[0]!.duplicatedKinds, [r.data.evidence[i]!.kind])
    assert.equal(known.result.evidence.find(e => e.id === "later-evidence")!.included, true)
    assert.equal(known.result.evidence.length, 5)
  }
})
test("equipment repairs invalidate prior epoch reviews and unknown costs stay null", () => {
  const r = equipmentReviewFixture(), before = assessEquipmentReview(r)
  assert.equal(before.result.status, "CURRENT_REVIEW_CLAIMS")
  assert.equal(before.result.cost.amountMinor, null)
  r.data.events.push({ ...r.data.events[0]!, id: "repair", commandId: "repair-command", generation: 1, kind: "REPAIR", conditionRevision: "condition-r2", occurredAt: "2026-10-29T10:00:00.000Z", receivedAt: "2026-10-29T10:01:00.000Z" })
  const after = assessEquipmentReview(r)
  assert.equal(after.result.status, "HELD")
  assert.ok(after.result.reviews[0]!.reasons.includes("EQUIPMENT_EPOCH_CHANGED"))
  assert.notEqual(after.result.currentEpochDigest, before.result.currentEpochDigest)
  assert.equal(after.result.dispatchAuthorized, false)
  r.data.reviews.push({ ...r.data.reviews[0]!, id: "post-repair-review", supersedesReviewIds: [r.data.reviews[0]!.id], epochDigest: equipmentEpochDigest(before.result.currentEpochDigest, r.data.events[1]),
    reviewedAt: "2026-10-29T10:02:00.000Z", receivedAt: "2026-10-29T10:03:00.000Z" })
  const reReviewed = assessEquipmentReview(r)
  assert.equal(reReviewed.result.status, "CURRENT_REVIEW_CLAIMS")
  assert.equal(reReviewed.result.reviews.length, 2)
  assert.deepEqual(r.data.reviews[0], equipmentReviewFixture().data.reviews[0])
})
test("future-received appended review cannot alter an earlier known-at disposition", () => {
  const r = equipmentReviewFixture(), before = assessEquipmentReview(r)
  r.data.reviews.push({ ...r.data.reviews[0]!, id: "future-review", supersedesReviewIds: [r.data.reviews[0]!.id], decision: "HOLD", reviewedAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T12:00:00.001Z" })
  const earlier = assessEquipmentReview(r)
  assert.equal(earlier.result.status, before.result.status)
  assert.equal(earlier.result.reviews.length, 2)
  assert.deepEqual(earlier.result.scopeAssessments, before.result.scopeAssessments)
})
test("supplier evidence cannot silently follow a changed part revision", () => {
  const r = supplierDossierFixture(); r.data.parts[0]!.partRevision = "part-r2"
  assert.throws(() => assessSupplierDossier(r))
})
test("conflicting review heads hold until an explicit append-only correction resolves both", () => {
  const r = equipmentReviewFixture(), first = r.data.reviews[0]!
  r.data.reviews.push({ ...first, id: "disagreeing-review", decision: "HOLD", reviewedAt: "2026-10-29T09:10:00.000Z", receivedAt: "2026-10-29T09:11:00.000Z" })
  const conflict = assessEquipmentReview(r)
  assert.equal(conflict.result.status, "HELD")
  assert.ok(conflict.result.scopeAssessments[0]!.reasons.includes("COMPETING_CURRENT_REVIEW_HEADS"))
  r.data.reviews.push({ ...first, id: "resolution", supersedesReviewIds: [first.id, "disagreeing-review"], reviewedAt: "2026-10-29T09:20:00.000Z", receivedAt: "2026-10-29T09:21:00.000Z" })
  const resolved = assessEquipmentReview(r)
  assert.equal(resolved.result.status, "CURRENT_REVIEW_CLAIMS")
  assert.deepEqual(resolved.result.scopeAssessments[0]!.activeReviewIds, ["resolution"])
  assert.equal(resolved.result.reviews.length, 3)
})
test("required review scopes remain explicit and corrections cannot cross scope", () => {
  const r = equipmentReviewFixture(); r.data.requiredScopes.push("MOVE")
  assert.equal(assessEquipmentReview(r).result.status, "HELD")
  r.data.reviews.push({ ...r.data.reviews[0]!, id: "move", scope: "MOVE", supersedesReviewIds: [r.data.reviews[0]!.id], reviewedAt: "2026-10-29T09:10:00.000Z", receivedAt: "2026-10-29T09:11:00.000Z" })
  assert.throws(() => assessEquipmentReview(r))
})
test("future material operations do not change earlier known-at status", () => {
  const r = materialGenealogyFixture(); r.asOf = "2026-10-29T09:30:00.000Z"
  const withFuture = assessMaterialGenealogy(r)
  const receiptOnly = structuredClone(r); receiptOnly.data.events.pop(); receiptOnly.data.lots.splice(1)
  assert.equal(withFuture.result.status, assessMaterialGenealogy(receiptOnly).result.status)
  assert.deepEqual(withFuture.result.excludedEventIds, ["pack"])
  assert.equal(withFuture.result.events.length, 2)
})
test("exact equipment commands are idempotent, conflicting reuse and generation gaps reject", () => {
  let r = equipmentReviewFixture()
  const epoch = assessEquipmentReview(r).result.currentEpochDigest
  r.data.events.push(structuredClone(r.data.events[0]!))
  const duplicate = assessEquipmentReview(r)
  assert.equal(duplicate.result.currentEpochDigest, epoch); assert.equal(duplicate.result.events.length, 1)
  assert.deepEqual(duplicate.result.duplicateCommandIds, ["baseline-command"])
  r.data.events[1]!.conditionRevision = "tampered"; assert.throws(() => assessEquipmentReview(r))
  r = equipmentReviewFixture(); r.data.events[0]!.generation = 1; assert.throws(() => assessEquipmentReview(r))
})
test("equipment historical known-at views exclude later repairs and late review claims", () => {
  const r = equipmentReviewFixture(), epoch = assessEquipmentReview(r).result.currentEpochDigest
  r.data.events.push({ ...r.data.events[0]!, id: "repair", commandId: "repair-command", generation: 1, kind: "REPAIR", occurredAt: "2026-10-29T11:00:00.000Z", receivedAt: "2026-10-29T13:00:00.000Z" })
  assert.equal(assessEquipmentReview(r).result.currentEpochDigest, epoch)
  r.data.reviews[0]!.receivedAt = "2026-10-29T12:00:00.001Z"
  assert.ok(assessEquipmentReview(r).result.reviews[0]!.reasons.includes("REVIEW_AFTER_AS_OF"))
})
test("every relevant equipment change invalidates review and expiry is inclusive", () => {
  for (const kind of ["REPAIR", "CONFIGURATION", "CALIBRATION", "CONDITION", "CUSTODY"]) {
    const r = equipmentReviewFixture()
    r.data.events.push({ ...r.data.events[0]!, id: "changed", commandId: "change-command", generation: 1, kind, occurredAt: "2026-10-29T10:00:00.000Z", receivedAt: "2026-10-29T10:01:00.000Z" })
    assert.ok(assessEquipmentReview(r).result.reviews[0]!.reasons.includes("EQUIPMENT_EPOCH_CHANGED"))
  }
  const r = equipmentReviewFixture(); r.data.reviews[0]!.validUntil = r.asOf
  assert.ok(assessEquipmentReview(r).result.reviews[0]!.reasons.includes("REVIEW_EXPIRED"))
})
test("all industrial entrypoints reject extra authority fields and retain tenant/source custody", () => {
  const cases = [[assessMaterialGenealogy, materialGenealogyFixture()], [assessSupplierDossier, supplierDossierFixture()], [assessEquipmentReview, equipmentReviewFixture()]] as const
  for (const [fn, request] of cases) {
    assert.throws(() => fn({ ...request, authorize: true }))
    assert.throws(() => fn({ ...request, inputObservationIds: ["wrong-source"] }))
    const receipt = fn(request)
    assert.equal(receipt.tenantId, request.tenantId); assert.equal(receipt.standing, "UNADMITTED")
    assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.authoritative, false)
  }
})
