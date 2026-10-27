import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessMovementEvidence, type MovementEvidenceRequest } from "../src/logistics/movement-evidence"
import { searchRouteCandidates, type RouteSearchRequest } from "../src/logistics/route-search"
import { geospatialRehearsalCases } from "../src/pilot/geospatial-rehearsal"
import { OPERATIONS_TRANSFORMATIONS } from "../src/pilot/operations-compute"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { projectGeodeticCoordinates, type GeodeticCoordinatesRequest } from "../src/scientific/geodetic-coordinates"
import { estimateSpatialField, type SpatialEstimationRequest } from "../src/scientific/spatial-estimation"
import { assessSpectralIndices, type SpectralIndicesRequest } from "../src/scientific/spectral-indices"
import { repoRoot } from "./support"

const IDS = ["sensing.spectral-indices", "spatial.geodetic-coordinates", "spatial.kriging-ordinary", "logistics.movement-evidence", "routing.route-search"] as const

function payload<T>(id: typeof IDS[number]): T {
  const item = geospatialRehearsalCases().find((candidate) => candidate.transformationId === id)
  assert.ok(item)
  return item.payload as T
}

test("geospatial rehearsals are five deterministic independent synthetic registered artifact inputs", () => {
  const first = geospatialRehearsalCases()
  const original = structuredClone(first)
  assert.deepEqual(first.map((item) => item.transformationId).sort(), [...IDS].sort())
  assert.deepEqual(geospatialRehearsalCases(), original)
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
    assert.ok(request.inputObservationIds.every((id) => id.startsWith("obs-pilot-")))
  }
  ;(first[0]!.payload as SpectralIndicesRequest).samples[0]!.bands.N!.reflectance!.upper = 0.9
  assert.notDeepEqual(first, original)
  assert.deepEqual(geospatialRehearsalCases(), original)
})

test("spectral rehearsal has independently calculable reflectance bounds and an unavailable absent band", () => {
  const result = assessSpectralIndices(payload<SpectralIndicesRequest>("sensing.spectral-indices"))
  const [ndvi, ndwi, nbr] = result.samples[0]!.indices
  assert.equal(ndvi!.status, "COMPUTED")
  assert.ok(Math.abs(ndvi!.range!.lower - 1 / 3) < 1e-12)
  assert.ok(Math.abs(ndvi!.range!.upper - 0.6) < 1e-12)
  assert.equal(ndwi!.status, "COMPUTED")
  assert.ok(Math.abs(ndwi!.range!.lower + 1 / 3) < 1e-12)
  assert.ok(Math.abs(ndwi!.range!.upper + 1 / 11) < 1e-12)
  assert.equal(nbr!.status, "UNAVAILABLE")
  assert.equal(nbr!.range, null)
  assert.ok(nbr!.reasons.includes("band-absent:S2"))
  assert.equal(result.coverage.completeIndexCount, 2)
  assert.equal(result.coverage.unavailableIndexCount, 1)
  assert.equal(result.coverage.isPartial, true)
  assert.equal(result.coverage.areaCoverageFraction, null)
})

test("geodetic rehearsal preserves ellipsoidal height and has exact equatorial ECEF and local ENU", () => {
  const result = projectGeodeticCoordinates(payload<GeodeticCoordinatesRequest>("spatial.geodetic-coordinates"))
  assert.deepEqual(result.origin!.ecefM, [6_378_137, 0, 0])
  assert.deepEqual(result.samples[0]!.ecefM, [6_378_147, 0, 0])
  assert.deepEqual(result.samples[0]!.enuM, [0, 0, 10])
  assert.equal(result.samples[1]!.status, "UNAVAILABLE")
  assert.equal(result.samples[1]!.ecefM, null)
  assert.equal(result.samples[1]!.enuM, null)
  assert.ok(result.samples[1]!.reasons.includes("ellipsoidal-height-unobserved"))
  assert.equal(result.partial, true)
  assert.equal(result.datumRealizationEstablished, false)
  assert.equal(result.epochPropagationApplied, false)
  assert.equal(result.samples[0]!.coordinateCovarianceM2, null)
})

test("kriging rehearsal estimates the symmetric midpoint and leaves a remote target unsupported", () => {
  const result = estimateSpatialField(payload<SpatialEstimationRequest>("spatial.kriging-ordinary"))
  const midpoint = result.targets[0]!
  assert.equal(midpoint.status, "ESTIMATED")
  assert.ok(Math.abs(midpoint.estimate! - 4) < 1e-12)
  assert.ok(midpoint.neighbors.every((neighbor) => Math.abs(neighbor.weight - 0.5) < 1e-12))
  // Independent two-point ordinary-kriging covariance: c(0)+w'Cw-2w'k.
  const expectedVariance = 4 * (1.5 + 0.5 * Math.exp(-2) - 2 * Math.exp(-1))
  assert.ok(Math.abs(midpoint.conditionalModelVariance! - expectedVariance) < 1e-12)
  assert.equal(result.targets[1]!.status, "UNSUPPORTED")
  assert.equal(result.targets[1]!.estimate, null)
  assert.equal(result.targets[1]!.conditionalModelVariance, null)
  assert.equal(result.coverage.estimatedTargetCount, 1)
  assert.equal(result.coverage.wholeDomainCoverageEstablished, false)
})

test("movement rehearsal normalizes donor units without inventing a waypoint clock or delivery", () => {
  const result = assessMovementEvidence(payload<MovementEvidenceRequest>("logistics.movement-evidence"))
  assert.equal(result.evidenceMode, "simulated")
  assert.equal(result.events[0]!.speedMps, 10)
  assert.deepEqual(result.events[0]!.position, { longitude: 9, latitude: 45, frame: "OGC:CRS84", heightM: null })
  assert.equal(result.events[0]!.horizontalAccuracyM, null)
  assert.equal(result.events[1]!.kind, "waypoint-claim")
  assert.equal(result.events[2]!.deviceId, "pilot-tracker")
  assert.equal(result.events[2]!.vehicleId, "pilot-truck")
  assert.ok(result.events[2]!.sourceObservationIds.includes("obs-pilot-device-binding"))
  assert.equal(result.latestUsableTelemetryReceiptId, "pilot-receipt-3")
  assert.equal(result.events[1]!.deviceAt, null)
  assert.ok(result.events[1]!.reasons.includes("provider-event-clock-unavailable"))
  assert.equal(result.handoff.status, "PARTIAL_CLAIMS")
  assert.deepEqual(result.handoff.claimedWaypointIndices, [0])
  assert.deepEqual(result.handoff.missingWaypointIndices, [1])
  assert.equal(result.handoff.deliveryEstablished, false)
  assert.equal(result.partial, true)
})

test("route rehearsal chooses the lower declared energy path and reports budget exhaustion honestly", () => {
  const request = payload<RouteSearchRequest>("routing.route-search")
  const result = searchRouteCandidates(request)
  assert.equal(result.status, "CANDIDATE")
  assert.deepEqual(result.candidate!.edgeIds, ["ab", "bc"])
  assert.deepEqual(result.candidate!.vertexIds, ["a", "b", "c"])
  assert.equal(result.candidate!.worstCaseWeightedScore, 2)
  assert.deepEqual(result.candidate!.distanceM, { lower: 20, upper: 20 })
  assert.deepEqual(result.candidate!.travelSeconds, { lower: 10, upper: 10 })
  assert.deepEqual(result.candidate!.energyKWh, { lower: 2, upper: 2 })
  assert.equal(result.searchComplete, true)
  assert.equal(result.optimalityEstablished, true)
  assert.equal(result.monetaryCost, null)
  assert.equal(result.commercialMargin, null)
  const limited = searchRouteCandidates({ ...request, budget: { ...request.budget, maxExpandedLabels: 1 } })
  assert.equal(limited.status, "BUDGET_EXHAUSTED")
  assert.equal(limited.searchComplete, false)
  assert.equal(limited.optimalityEstablished, false)
})

test("geospatial receipts bind source identity, declared support limits and nonauthority in their digests", () => {
  const results = [
    assessSpectralIndices(payload<SpectralIndicesRequest>("sensing.spectral-indices")),
    projectGeodeticCoordinates(payload<GeodeticCoordinatesRequest>("spatial.geodetic-coordinates")),
    estimateSpatialField(payload<SpatialEstimationRequest>("spatial.kriging-ordinary")),
    assessMovementEvidence(payload<MovementEvidenceRequest>("logistics.movement-evidence")),
    searchRouteCandidates(payload<RouteSearchRequest>("routing.route-search")),
  ]
  for (const [index, result] of results.entries()) {
    const request = geospatialRehearsalCases()[index]!.payload as { inputObservationIds: string[] }
    const { contentDigest, ...body } = result
    assert.equal(contentDigest.replace(/^sha256:/, ""), hashCanonical(body))
    assert.equal(result.tenantId, "pilot-huron-south")
    assert.deepEqual([...result.sourceObservationIds].sort(), [...request.inputObservationIds].sort())
    assert.equal(result.standing, "UNADMITTED")
    assert.equal(result.authoritative, false)
    assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(result.measurementSupportEstablished, false)
    assert.equal(result.executionAuthorized, false)
  }
})
