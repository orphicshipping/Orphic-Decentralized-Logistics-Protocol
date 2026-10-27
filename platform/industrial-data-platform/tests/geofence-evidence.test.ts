import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessGeofenceEvidence, geofenceGeometryDigest, type GeofenceEvidenceRequest, type GeofenceGeometry, type RetainedGeofence } from "../src/scientific/geofence-evidence"

const at = "2026-10-27T12:00:00.000Z"
function fixture(): GeofenceEvidenceRequest {
  const geofence: Omit<RetainedGeofence, "contentDigest"> = {
    id: "yard-fence", geometry: { type: "Polygon", coordinates: [
      [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
      [[1, 1], [1, 3], [3, 3], [3, 1], [1, 1]],
    ] }, validFrom: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z", partial: false, sourceObservationIds: ["obs-fence"],
  }
  return {
    contract: "spatial.geofence-evidence.request.v1", tenantId: "tenant-a", assessmentId: "yard-inspection", asOf: at,
    frame: "OGC:CRS84", inputObservationIds: ["obs-fence", "obs-position"], geofence: { ...geofence, contentDigest: geofenceGeometryDigest(geofence) },
    samples: [[0.5, 0.5], [2, 2], [0, 2], [1, 2], [5, 2], null].map((coordinates, index) => ({
      id: `point-${index}`, coordinates: coordinates as [number, number] | null, observedAt: at, horizontalUncertaintyM: null,
      partial: false, conflictsWith: [], sourceObservationIds: ["obs-position"],
    })), policy: { maxObservationAgeSeconds: 60 },
  }
}
function replaceGeometry(request: GeofenceEvidenceRequest, geometry: GeofenceGeometry): void {
  const body = fenceBody(request.geofence)
  request.geofence = { ...body, geometry, contentDigest: geofenceGeometryDigest({ ...body, geometry }) }
}
function fenceBody(fence: RetainedGeofence): Omit<RetainedGeofence, "contentDigest"> {
  return { id: fence.id, geometry: fence.geometry, validFrom: fence.validFrom, validUntil: fence.validUntil, partial: fence.partial, sourceObservationIds: fence.sourceObservationIds }
}

test("real scoped Turf kernels distinguish shell interior, holes and both boundary types", () => {
  const request = fixture(), original = structuredClone(request)
  const receipt = assessGeofenceEvidence(request)
  assert.equal(receipt.status, "ASSESSED")
  assert.deepEqual(receipt.samples.map((sample) => sample.relation), ["INSIDE", "OUTSIDE", "BOUNDARY", "BOUNDARY", "OUTSIDE", null])
  assert.equal(receipt.samples[5]!.status, "UNAVAILABLE")
  assert.equal(receipt.coverage.assessedCount, 5)
  assert.equal(receipt.coverage.unavailableCount, 1)
  assert.equal(receipt.coverage.isPartial, true)
  assert.deepEqual(receipt.kernel, { pointInPolygon: "@turf/boolean-point-in-polygon@7.4.0", lineIntersect: "@turf/line-intersect@7.4.0" })
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(receipt.measurementSupportEstablished, false)
  assert.equal(receipt.authoritative, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.standing, "UNADMITTED")
  assert.ok(receipt.samples.every((sample) => sample.physicalMembershipEstablished === false && sample.uncertaintyComplete === false))
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(request)}`)
  assert.deepEqual(assessGeofenceEvidence(request), receipt)
  assert.deepEqual(request, original)
})

test("partial source geometry and point support remain partial without losing declared membership", () => {
  const request = fixture()
  request.samples = [request.samples[0]!]
  request.samples[0]!.partial = true
  request.samples[0]!.horizontalUncertaintyM = 50
  const receipt = assessGeofenceEvidence(request)
  assert.equal(receipt.samples[0]!.status, "PARTIAL")
  assert.equal(receipt.samples[0]!.relation, "INSIDE")
  assert.equal(receipt.samples[0]!.horizontalUncertaintyM, 50)
  const fence = fenceBody(request.geofence)
  fence.partial = true
  request.geofence = { ...fence, contentDigest: geofenceGeometryDigest(fence) }
  assert.equal(assessGeofenceEvidence(request).coverage.isPartial, true)
})

test("missing clocks, stale/future points and conflicts cannot be classified as usable membership", () => {
  const request = fixture()
  request.samples = [0, 1, 2, 3].map((index) => ({ ...structuredClone(request.samples[0]!), id: `time-${index}` }))
  request.samples[0]!.observedAt = null
  request.samples[1]!.observedAt = "2026-10-27T11:58:59.999Z"
  request.samples[2]!.observedAt = "2026-10-27T12:00:00.001Z"
  request.samples[3]!.conflictsWith = ["obs-conflict"]
  request.inputObservationIds.push("obs-conflict")
  const receipt = assessGeofenceEvidence(request)
  assert.deepEqual(receipt.samples.map((sample) => sample.relation), [null, null, null, null])
  assert.ok(receipt.samples[0]!.reasons.includes("observation-time-unobserved"))
  assert.ok(receipt.samples[1]!.reasons.includes("observation-stale"))
  assert.ok(receipt.samples[2]!.reasons.includes("observation-after-assessment"))
  assert.ok(receipt.samples[3]!.sourceObservationIds.includes("obs-conflict"))
  request.samples[1]!.observedAt = "2026-10-27T11:59:00.000Z"
  assert.equal(assessGeofenceEvidence(request).samples[1]!.relation, "INSIDE")
})

test("geofence validity is half-open and never converts an expired boundary into membership", () => {
  const request = fixture()
  request.asOf = request.geofence.validUntil
  const receipt = assessGeofenceEvidence(request)
  assert.equal(receipt.status, "HELD")
  assert.ok(receipt.reasons.includes("geofence-outside-declared-validity"))
  assert.ok(receipt.samples.every((sample) => sample.relation === null))
  request.asOf = request.geofence.validFrom
  request.samples = [request.samples[0]!]; request.samples[0]!.observedAt = request.asOf
  assert.equal(assessGeofenceEvidence(request).samples[0]!.relation, "INSIDE")
})

test("a current geofence cannot retrospectively classify observations outside its own half-open validity", () => {
  const request = fixture()
  const body = fenceBody(request.geofence)
  body.validFrom = at
  body.validUntil = "2026-10-27T12:00:40.000Z"
  request.geofence = { ...body, contentDigest: geofenceGeometryDigest(body) }
  request.asOf = "2026-10-27T12:00:30.000Z"
  request.samples = [request.samples[0]!]
  request.samples[0]!.observedAt = "2026-10-27T11:59:59.999Z"
  const before = assessGeofenceEvidence(request)
  assert.equal(before.status, "ASSESSED", "The boundary is current at assessment time.")
  assert.equal(before.samples[0]!.relation, null)
  assert.ok(before.samples[0]!.reasons.includes("geofence-not-valid-at-observation"))
  request.samples[0]!.observedAt = at
  assert.equal(assessGeofenceEvidence(request).samples[0]!.relation, "INSIDE")
  request.samples[0]!.observedAt = body.validUntil
  const atEnd = assessGeofenceEvidence(request)
  assert.equal(atEnd.samples[0]!.relation, null)
  assert.ok(atEnd.samples[0]!.reasons.includes("geofence-not-valid-at-observation"))
  assert.ok(atEnd.samples[0]!.reasons.includes("observation-after-assessment"))
})

test("invalid rings, orphan/nested holes and self-intersection are held rather than silently repaired", () => {
  const invalid: GeofenceGeometry[] = [
    { type: "Polygon", coordinates: [[[0, 0], [2, 2], [0, 2], [2, 0], [0, 0]]] },
    { type: "Polygon", coordinates: [[[0, 0], [3, 0], [0, 2], [2, 2], [0, 0]]] },
    { type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2]]] },
    { type: "Polygon", coordinates: [[[0, 0], [2, 0], [1, 0], [2, 2], [0, 0]]] },
    { type: "Polygon", coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[5, 1], [6, 1], [6, 2], [5, 2], [5, 1]]] },
    { type: "Polygon", coordinates: [[[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]], [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]], [[1.5, 1.5], [2, 1.5], [2, 2], [1.5, 2], [1.5, 1.5]]] },
  ]
  for (const geometry of invalid) {
    const request = fixture(); replaceGeometry(request, geometry)
    const receipt = assessGeofenceEvidence(request)
    assert.equal(receipt.status, "HELD", JSON.stringify(geometry))
    assert.ok(receipt.reasons.length > 0)
    assert.ok(receipt.samples.every((sample) => sample.relation === null))
  }
})

test("disjoint MultiPolygon membership is supported while touching/overlapping parts are held", () => {
  const request = fixture()
  const left = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]
  const right = [[[3, 0], [4, 0], [4, 1], [3, 1], [3, 0]]]
  replaceGeometry(request, { type: "MultiPolygon", coordinates: [left, right] })
  request.samples = [{ ...request.samples[0]!, coordinates: [3.5, 0.5] }]
  assert.equal(assessGeofenceEvidence(request).samples[0]!.relation, "INSIDE")
  replaceGeometry(request, { type: "MultiPolygon", coordinates: [left, [[[0.5, 0.5], [2, 0.5], [2, 2], [0.5, 2], [0.5, 0.5]]]] })
  assert.equal(assessGeofenceEvidence(request).status, "HELD")
  replaceGeometry(request, { type: "MultiPolygon", coordinates: [left, [[[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]]]] })
  assert.equal(assessGeofenceEvidence(request).status, "HELD")
})

test("antimeridian, polar and large extents are explicitly held with no global/geodesic claim", () => {
  for (const coordinates of [
    [[[179, 0], [-179, 0], [-179, 1], [179, 1], [179, 0]]],
    [[[0, 80], [1, 80], [1, 81], [0, 81], [0, 80]]],
    [[[0, 0], [20, 0], [20, 1], [0, 1], [0, 0]]],
  ]) {
    const request = fixture(); replaceGeometry(request, { type: "Polygon", coordinates })
    assert.ok(assessGeofenceEvidence(request).reasons.includes("unsupported-polar-antimeridian-or-large-extent"))
  }
})

test("coordinates, authority, tenant, digest, lineage and structural bounds are exact", () => {
  const mutations: ((request: GeofenceEvidenceRequest) => void)[] = [
    (request) => { Object.assign(request, { tenantId: null }) },
    (request) => { Object.assign(request, { authoritative: true }) },
    (request) => { Object.assign(request, { frame: "EPSG:4326" }) },
    (request) => { request.samples[0]!.coordinates = [181, 0] },
    (request) => { request.samples[0]!.horizontalUncertaintyM = -1 },
    (request) => { request.samples[0]!.coordinates = [0, NaN] },
    (request) => { request.inputObservationIds.push("unbound") },
    (request) => { request.samples.push(structuredClone(request.samples[0]!)) },
    (request) => { request.geofence.geometry.coordinates[0]![0] = [99, 99] },
    (request) => { Object.assign(request.geofence.geometry, { bbox: [0, 0, 0, 0] }) },
    (request) => { request.geofence.validUntil = request.geofence.validFrom },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => assessGeofenceEvidence(request)) }
})

test("accessors, hidden/sparse arrays, cycles and malformed geometry do not execute user code", () => {
  let calls = 0
  const getter = fixture(); Object.defineProperty(getter, "tenantId", { enumerable: true, get() { calls++; return "tenant-a" } })
  assert.throws(() => assessGeofenceEvidence(getter), /accessors/); assert.equal(calls, 0)
  const sparse = fixture(); sparse.samples = new Array(2)
  assert.throws(() => assessGeofenceEvidence(sparse), /dense/)
  const cycle = fixture(); Object.assign(cycle.samples[0]!, { extra: cycle })
  assert.throws(() => assessGeofenceEvidence(cycle), /acyclic/)
  const hidden = fixture(); Object.defineProperty(hidden.samples, "hidden", { value: "x" })
  assert.throws(() => assessGeofenceEvidence(hidden), /dense/)
})
