import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessImageryQualification, type ImageryQualificationRequest } from "../src/logistics/imagery-qualification"
import { geospatialToolkitRehearsalCases } from "../src/pilot/geospatial-toolkit-rehearsal"
import { OPERATIONS_TRANSFORMATIONS } from "../src/pilot/operations-compute"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../src/scientific/crs-projection"
import { assessGeofenceEvidence, type GeofenceEvidenceRequest } from "../src/scientific/geofence-evidence"
import { assessGnssSolution, type GnssSolutionRequest } from "../src/scientific/gnss-solution"
import { repoRoot } from "./support"

const IDS = ["imagery.qualify-candidates", "sensing.gnss-solution", "spatial.geofence-evidence", "spatial.crs-project"] as const

function payload<T>(id: typeof IDS[number]): T {
  const item = geospatialToolkitRehearsalCases().find((candidate) => candidate.transformationId === id)
  assert.ok(item)
  return item.payload as T
}

test("toolkit rehearsals cover four registered deterministic independent bounded artifact inputs", () => {
  const first = geospatialToolkitRehearsalCases()
  const original = structuredClone(first)
  assert.deepEqual(first.map((item) => item.transformationId).sort(), [...IDS].sort())
  assert.deepEqual(geospatialToolkitRehearsalCases(), original)
  const catalog = scalingTransformationCatalog(repoRoot)
  for (const item of first) {
    const declaration = Object.entries(OPERATIONS_TRANSFORMATIONS).find(([id]) => id === item.transformationId)?.[1]
    const spec = catalog.find((candidate) => candidate.id === item.transformationId)
    assert.ok(declaration)
    assert.ok(spec)
    assert.equal(spec.version, declaration.version)
    assert.equal(spec.inputSchema, declaration.inputSchema)
    assert.equal(spec.outputSchema, declaration.outputSchema)
    assert.equal(spec.runtime, "node")
    assert.equal(spec.outputAdmission, "UNADMITTED")
    assert.equal(item.outputKind, "artifact")
    assert.ok(Buffer.byteLength(JSON.stringify(item.payload)) < 60 * 1024)
    const request = item.payload as { tenantId: string; inputObservationIds: string[] }
    assert.equal(request.tenantId, "pilot-huron-south")
    assert.ok(request.inputObservationIds.length > 0)
    assert.ok(request.inputObservationIds.every((id) => id.startsWith("obs-pilot-")))
  }
  ;(first[0]!.payload as ImageryQualificationRequest).requirement.maximumGroundSampleDistanceM = 6
  assert.notDeepEqual(first, original)
  assert.deepEqual(geospatialToolkitRehearsalCases(), original)
})

test("imagery fixture holds discovery despite matching nominal envelopes and cannot grant rights", () => {
  const request = payload<ImageryQualificationRequest>("imagery.qualify-candidates")
  const original = structuredClone(request)
  const result = assessImageryQualification(request)
  const candidate = result.candidates[0]!
  assert.equal(candidate.disposition, "HOLD")
  assert.equal(candidate.grantsPermission, false)
  assert.equal(candidate.actualSpatialCoverageEstablished, false)
  assert.equal(candidate.continuousTemporalCoverageEstablished, false)
  assert.equal(candidate.existingUseDecision.decision, "DENIED")
  assert.equal(candidate.checks.find((check) => check.dimension === "resolution")!.status, "PASS")
  assert.equal(candidate.checks.find((check) => check.dimension === "cloud")!.status, "HOLD")
  assert.equal(candidate.checks.find((check) => check.dimension === "rights-claim")!.status, "HOLD")
  assert.deepEqual(request, original)
})

test("GNSS fixture reconstructs signed-root ENU covariance without relabeling GPST as UTC", () => {
  const result = assessGnssSolution(payload<GnssSolutionRequest>("sensing.gnss-solution"))
  const row = result.rows[0]!
  assert.equal(row.status, "MEETS_DECLARED_POLICY")
  assert.equal(row.quality.label, "fixed")
  assert.equal(row.time!.scale, "GPST")
  assert.equal(row.time!.calendar, "2026-10-27T12:00:00.000000000")
  assert.equal(row.time!.utcInstant, null)
  assert.equal(row.position!.heightReference, "ellipsoidal")
  assert.deepEqual(row.position!.values, [45, 9, 100])
  assert.deepEqual(row.covariance.usableMatrixM2, [[9, -1, 0.25], [-1, 4, 0], [0.25, 0, 16]])
  assert.equal(row.covariance.axisOrder, "ENU")
  const held = result.rows[1]!
  assert.equal(held.status, "HELD")
  assert.equal(held.position!.values[2], null)
  assert.equal(held.covariance.usableMatrixM2, null)
  assert.equal(held.quality.correctionAgeSeconds, null)
  assert.equal(result.coverage.meetsPolicyCount, 1)
  assert.equal(result.coverage.heldCount, 1)
  assert.equal(result.coverage.continuousTrackingEstablished, false)
})

test("Turf fixture distinguishes interior, hole, boundary and absent position without physical-membership claims", () => {
  const result = assessGeofenceEvidence(payload<GeofenceEvidenceRequest>("spatial.geofence-evidence"))
  assert.equal(result.status, "ASSESSED")
  assert.deepEqual(result.samples.map((sample) => sample.relation), ["INSIDE", "OUTSIDE", "BOUNDARY", null])
  assert.deepEqual(result.samples.map((sample) => sample.status), ["ASSESSED", "ASSESSED", "ASSESSED", "UNAVAILABLE"])
  assert.ok(result.samples.every((sample) => sample.physicalMembershipEstablished === false && sample.uncertaintyComplete === false))
  assert.equal(result.coverage.assessedCount, 3)
  assert.equal(result.coverage.unavailableCount, 1)
  assert.equal(result.coverage.wholeTrajectoryCoverageEstablished, false)
})

test("Proj4 fixture agrees with independent spherical Web Mercator equations and preserves absent axes", () => {
  const result = projectCrsCoordinates(payload<CrsProjectionRequest>("spatial.crs-project"))
  const origin = result.samples[0]!
  assert.equal(origin.status, "PROJECTED")
  assert.ok(Math.abs(origin.coordinates![0]!) < 1e-8)
  assert.ok(Math.abs(origin.coordinates![1]!) < 1e-8)
  const radians = Math.PI / 180
  const expected = [6_378_137 * 10 * radians, 6_378_137 * Math.log(Math.tan(Math.PI / 4 + 45 * radians / 2))]
  const reference = result.samples[1]!
  assert.equal(reference.status, "PROJECTED")
  assert.ok(reference.coordinates!.every((value, axis) => Math.abs(value - expected[axis]!) < 1e-6))
  assert.equal(reference.roundTripEstablished, true)
  assert.equal(result.samples[2]!.status, "UNAVAILABLE")
  assert.equal(result.samples[2]!.coordinates, null)
  assert.equal(result.samples[2]!.coordinateCovariance, null)
  assert.equal(result.datumTransformationApplied, false)
  assert.equal(result.verticalTransformationApplied, false)
  assert.equal(result.epochPropagationApplied, false)
})

test("toolkit receipts bind exact source identities, declared support and nonauthority in content digests", () => {
  const receipts = [
    assessImageryQualification(payload<ImageryQualificationRequest>("imagery.qualify-candidates")),
    assessGnssSolution(payload<GnssSolutionRequest>("sensing.gnss-solution")),
    assessGeofenceEvidence(payload<GeofenceEvidenceRequest>("spatial.geofence-evidence")),
    projectCrsCoordinates(payload<CrsProjectionRequest>("spatial.crs-project")),
  ]
  for (const [index, receipt] of receipts.entries()) {
    const request = geospatialToolkitRehearsalCases()[index]!.payload as { inputObservationIds: string[] }
    const { contentDigest, ...body } = receipt
    assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(receipt.inputDigest, `sha256:${hashCanonical(request)}`)
    assert.equal(receipt.standing, "UNADMITTED")
    assert.equal(receipt.authoritative, false)
    assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(receipt.measurementSupportEstablished, false)
    assert.equal(receipt.executionAuthorized, false)
    assert.deepEqual([...receipt.sourceObservationIds].sort(), [...request.inputObservationIds].sort())
  }
})

test("application and immutable worker dependency inventories pin the same qualified geometry releases", () => {
  const expected = { proj4: "2.22.0", "@turf/boolean-point-in-polygon": "7.4.0", "@turf/line-intersect": "7.4.0" }
  for (const relative of ["package.json", "deploy/pilot/workers/package.json"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, relative), "utf8")) as { dependencies: Record<string, string> }
    for (const [name, version] of Object.entries(expected)) assert.equal(manifest.dependencies[name], version, `${relative} must pin ${name}`)
  }
})
