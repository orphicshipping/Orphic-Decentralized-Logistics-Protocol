import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessTruckReplay, type TruckReplayRequest } from "../src/logistics/truck-replay"
import { OPERATIONS_TRANSFORMATIONS } from "../src/pilot/operations-compute"
import { scientificRehearsalCases } from "../src/pilot/scientific-rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { assessEnvironmentalExposure, type EnvironmentalExposureRequest } from "../src/scientific/environmental-exposure"
import { evidenceTableDigest, leftJoinEvidenceTables, type EvidenceTableJoinRequest } from "../src/scientific/evidence-table"
import { transformFrameChain, type FrameTransformRequest } from "../src/scientific/frame-transform"
import { importGraphifyEvidence, type GraphifyImportRequest } from "../src/scientific/graphify-import"
import { repoRoot } from "./support"

const IDS = ["simulation.truck-replay", "graph.import-graphify", "spatial.frame-transform", "transformation.evidence-table-join", "environmental.corridor-exposure"] as const

function payload(id: typeof IDS[number]): unknown {
  const item = scientificRehearsalCases().find((candidate) => candidate.transformationId === id)
  assert.ok(item)
  return item.payload
}

test("scientific rehearsals are deterministic independent synthetic fixtures for five registered artifact contracts", () => {
  const first = scientificRehearsalCases()
  const before = structuredClone(first)
  const second = scientificRehearsalCases()
  assert.deepEqual(first.map((item) => item.transformationId).sort(), [...IDS].sort())
  assert.deepEqual(second, before)
  const catalog = scalingTransformationCatalog(repoRoot)
  for (const item of first) {
    assert.equal(item.outputKind, "artifact")
    const declaration = OPERATIONS_TRANSFORMATIONS[item.transformationId as typeof IDS[number]]
    const registered = catalog.find((candidate) => candidate.id === item.transformationId)
    assert.ok(registered)
    assert.equal(registered.version, declaration.version)
    assert.equal(registered.inputSchema, declaration.inputSchema)
    assert.equal(registered.outputSchema, declaration.outputSchema)
    assert.equal(registered.outputAdmission, "UNADMITTED")
    assert.equal(registered.runtime, "node")
    assert.equal((item.payload as { tenantId: string }).tenantId, "pilot-huron-south")
  }
  ;(first[0]!.payload as TruckReplayRequest).samples[0]!.bumperGapM = null
  assert.deepEqual(scientificRehearsalCases(), before)
})

test("truck scientific rehearsal has independently calculable stopping gap and TTC without field authority", () => {
  const receipt = assessTruckReplay(payload("simulation.truck-replay") as TruckReplayRequest)
  assert.equal(receipt.evidenceMode, "simulated")
  assert.deepEqual(receipt.samples[0]!.requiredGapM, { lower: 24.5, upper: 63 })
  assert.deepEqual(receipt.samples[0]!.gapMarginM, { lower: 7, upper: 55.5 })
  assert.deepEqual(receipt.samples[0]!.constantVelocityTtcSeconds, { lower: 8.75, upper: 20 })
  assert.equal(receipt.samples[0]!.status, "WITHIN_DECLARED_MODEL")
  assert.equal(receipt.coverage.continuousSafetyEstablished, false)
  assert.equal(receipt.fieldSafetyEstablished, false)
})

test("graph scientific rehearsal retains an explicit conflict and holds the unmapped relation", () => {
  const receipt = importGraphifyEvidence(payload("graph.import-graphify") as GraphifyImportRequest)
  assert.equal(receipt.graph.nodes.length, 2)
  assert.equal(receipt.graph.edges.length, 1)
  assert.equal(receipt.graph.edges[0]!.kind, "conflicts-with")
  assert.deepEqual(receipt.conflictEdgeIds, [receipt.graph.edges[0]!.id])
  assert.equal(receipt.heldRelations.length, 1)
  assert.equal(receipt.heldRelations[0]!.relation, "related_to")
  assert.equal(receipt.heldRelations[0]!.reason, "unmapped-relation")
  assert.equal(receipt.partial, true)
  assert.equal(receipt.graph.nodes.every((node) => node.partial), true)
  assert.deepEqual(receipt.unboundSourceFiles, [])
})

test("frame scientific rehearsal preserves transform order, correlated covariance and coordinate missingness", () => {
  const receipt = transformFrameChain(payload("spatial.frame-transform") as FrameTransformRequest)
  assert.deepEqual(receipt.samples[0]!.coordinates, [8, 21, 3])
  const covariance = receipt.samples[0]!.covariance!
  const expected = [[4, -0.2, 0], [-0.2, 1, 0], [0, 0, 9]]
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) assert.ok(Math.abs(covariance[row]![col]! - expected[row]![col]!) < 1e-12)
  assert.deepEqual(receipt.samples[1]!.coordinates, [8, null, 3])
  assert.deepEqual(receipt.samples[1]!.absentCoordinateIndices, [1])
  assert.equal(receipt.samples[1]!.covariance, null)
  assert.equal(receipt.samples[1]!.uncertaintyComplete, false)
  assert.equal(receipt.partial, true)
  assert.equal(receipt.toFrame, "pilot-yard")
})

test("table scientific rehearsal preserves unknown capacity and refuses duplicate-key row multiplication", () => {
  const request = payload("transformation.evidence-table-join") as EvidenceTableJoinRequest
  const receipt = leftJoinEvidenceTables(request)
  assert.equal(receipt.status, "JOINED")
  assert.equal(receipt.rows.length, 1)
  assert.equal(receipt.rows[0]!.cells["left.mass"]!.value, 12)
  assert.equal(receipt.rows[0]!.cells["right.capacity"]!.value, null)
  assert.equal(receipt.rows[0]!.cells["right.capacity"]!.absenceReason, "not-observed")
  assert.equal(receipt.coverage.matchedRows, 1)
  assert.equal(receipt.coverage.missingCells, 1)
  assert.equal(receipt.coverage.isPartial, true)
  const { contentDigest: ignored, ...rightBody } = request.right
  void ignored
  const duplicateRight = { ...rightBody, rows: [...rightBody.rows, { ...rightBody.rows[0]!, id: "duplicate-pilot-yard" }] }
  const held = leftJoinEvidenceTables({ ...request, right: { ...duplicateRight, contentDigest: evidenceTableDigest(duplicateRight) } })
  assert.equal(held.status, "HELD")
  assert.deepEqual(held.rows, [])
  assert.equal(held.diagnostics[0]!.code, "DUPLICATE_RIGHT_KEY")
})

test("environment scientific rehearsal retains missing members and duration coverage without an all-clear", () => {
  const request = payload("environmental.corridor-exposure") as EnvironmentalExposureRequest
  const receipt = assessEnvironmentalExposure(request)
  const sample = receipt.samples[0]!
  assert.equal(sample.durationSeconds, 600)
  assert.equal(sample.availableMemberCount, 1)
  assert.equal(sample.expectedMemberCount, 2)
  assert.equal(sample.status, "UNKNOWN")
  assert.equal(sample.members[0]!.status, "THRESHOLD_UNCERTAIN")
  assert.equal(sample.members[1]!.mask, "missing")
  assert.equal(sample.members[1]!.range, null)
  assert.deepEqual(sample.supportedMemberEnvelope, { lower: 1, upper: 2 })
  assert.equal(receipt.coverage.requestedSeconds, 600)
  assert.equal(receipt.coverage.allMemberSupportedSeconds, 0)
  assert.equal(receipt.coverage.supportedFraction, 0)
  assert.equal(receipt.coverage.isPartial, true)
  assert.equal(receipt.coverage.wholeCorridorCoverageEstablished, false)
})

test("all scientific rehearsal receipts digest-bind declared support limits and unadmitted standing", () => {
  const receipts = [
    assessTruckReplay(payload("simulation.truck-replay") as TruckReplayRequest),
    importGraphifyEvidence(payload("graph.import-graphify") as GraphifyImportRequest),
    transformFrameChain(payload("spatial.frame-transform") as FrameTransformRequest),
    leftJoinEvidenceTables(payload("transformation.evidence-table-join") as EvidenceTableJoinRequest),
    assessEnvironmentalExposure(payload("environmental.corridor-exposure") as EnvironmentalExposureRequest),
  ]
  for (const receipt of receipts) {
    assert.equal(receipt.standing, "UNADMITTED")
    assert.equal(receipt.authoritative, false)
    assert.equal(receipt.executionAuthorized, false)
    assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(receipt.measurementSupportEstablished, false)
    const { contentDigest, ...body } = receipt
    assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.ok(receipt.sourceObservationIds.length > 0)
  }
})
