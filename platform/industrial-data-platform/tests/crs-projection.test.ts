import assert from "node:assert/strict"
import test from "node:test"
import proj4 from "proj4"

import { hashCanonical } from "../src/foundation/canonical"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../src/scientific/crs-projection"

function fixture(): CrsProjectionRequest {
  return {
    contract: "spatial.crs-project.request.v1", tenantId: "pilot-huron-south", projectionId: "pilot-crs-projection",
    sourceCrs: "OGC:CRS84", targetCrs: "EPSG:3857", inputObservationIds: ["obs-pilot-point"],
    samples: [{ id: "point-a", coordinates: [10, 45], partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-point"] }],
  }
}
function close(actual: number, expected: number, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} beyond ${tolerance}`)
}

test("actual pinned proj4 projects CRS84 longitude/latitude by the independent spherical Web Mercator formula", () => {
  const request = fixture(), original = structuredClone(request)
  const result = projectCrsCoordinates(request)
  assert.deepEqual(result.library, { name: "proj4", version: "2.22.0" })
  assert.equal(proj4.version, "2.22.0")
  const point = result.samples[0]!
  assert.equal(point.status, "PROJECTED")
  close(point.coordinates![0]!, 6_378_137 * 10 * Math.PI / 180)
  close(point.coordinates![1]!, 6_378_137 * Math.log(Math.tan(Math.PI / 4 + 45 * Math.PI / 360)))
  assert.equal(point.roundTripEstablished, true)
  assert.ok(point.roundTripMaxAbsError! <= 1e-8)
  assert.deepEqual(result.source, { id: "OGC:CRS84", axisOrder: "longitude-latitude", unit: "degree" })
  assert.deepEqual(result.target, { id: "EPSG:3857", axisOrder: "easting-northing", unit: "m" })
  assert.deepEqual(request, original)
  assert.deepEqual(projectCrsCoordinates(request), result)
})

test("projected input can invert and reproject without hidden axis or unit guesses", () => {
  const request = fixture()
  request.sourceCrs = "EPSG:3857"; request.targetCrs = "OGC:CRS84"
  request.samples[0]!.coordinates = [1_113_194.9079327357, 5_621_521.486192066]
  const result = projectCrsCoordinates(request)
  close(result.samples[0]!.coordinates![0]!, 10, 1e-10)
  close(result.samples[0]!.coordinates![1]!, 45, 1e-10)
  assert.equal(result.roundTripTolerance, 1e-3)
  request.targetCrs = "EPSG:32632"
  request.samples[0]!.coordinates = [6_378_137 * 9 * Math.PI / 180, 6_378_137 * Math.log(Math.tan(Math.PI / 4 + 45 * Math.PI / 360))]
  const utm = projectCrsCoordinates(request).samples[0]!
  close(utm.coordinates![0]!, 500_000)
  close(utm.coordinates![1]!, 4_982_950.400226552)
})

test("UTM zone and hemisphere definitions preserve central-meridian false origins", () => {
  const north = fixture(); north.targetCrs = "EPSG:32632"; north.samples[0]!.coordinates = [9, 0]
  const n = projectCrsCoordinates(north).samples[0]!
  close(n.coordinates![0]!, 500_000); close(n.coordinates![1]!, 0)
  const south = structuredClone(north); south.targetCrs = "EPSG:32732"
  const s = projectCrsCoordinates(south).samples[0]!
  close(s.coordinates![0]!, 500_000); close(s.coordinates![1]!, 10_000_000)
  south.samples[0]!.coordinates = [9, -45]
  const s45 = projectCrsCoordinates(south).samples[0]!
  close(s45.coordinates![0]!, 500_000); close(s45.coordinates![1]!, 5_017_049.599773448)
  const inverse = structuredClone(south); inverse.sourceCrs = "EPSG:32732"; inverse.targetCrs = "OGC:CRS84"; inverse.samples[0]!.coordinates = [...s45.coordinates!]
  const back = projectCrsCoordinates(inverse).samples[0]!
  close(back.coordinates![0]!, 9, 1e-10); close(back.coordinates![1]!, -45, 1e-10)
})

test("UTM out-of-strip, hemisphere, polar and unsupported inverse domains remain unavailable", () => {
  for (const [targetCrs, point] of [
    ["EPSG:32632", [0, 45]], ["EPSG:32632", [9, -1]], ["EPSG:32732", [9, 1]],
    ["EPSG:32632", [9, 85]], ["EPSG:32732", [9, -81]],
  ] as const) {
    const request = fixture(); request.targetCrs = targetCrs; request.samples[0]!.coordinates = [...point]
    const result = projectCrsCoordinates(request).samples[0]!
    assert.equal(result.status, "UNAVAILABLE")
    assert.deepEqual(result.reasons, ["outside-target-domain"])
    assert.equal(result.coordinates, null)
  }
  const inverse = fixture(); inverse.sourceCrs = "EPSG:32632"; inverse.targetCrs = "OGC:CRS84"; inverse.samples[0]!.coordinates = [900_000, 0]
  assert.deepEqual(projectCrsCoordinates(inverse).samples[0]!.reasons, ["outside-source-domain"])
})

test("all UTM zone and hemisphere boundaries preserve exact geographic input while refusing just-outside claims", () => {
  let validCases = 0
  for (let zone = 1; zone <= 60; zone++) for (const south of [false, true]) {
    const request = fixture()
    request.targetCrs = `EPSG:${south ? "327" : "326"}${String(zone).padStart(2, "0")}`
    const west = (zone - 1) * 6 - 180, east = west + 6
    for (const longitude of [west, (west + east) / 2, east]) for (const latitude of south ? [0, -15, -45, -80] : [0, 15, 45, 84]) {
      request.samples[0]!.coordinates = [longitude, latitude]
      const result = projectCrsCoordinates(request).samples[0]!
      assert.equal(result.status, "PROJECTED", `${request.targetCrs} boundary ${longitude},${latitude}: ${result.reasons}`)
      assert.equal(result.roundTripEstablished, true)
      validCases++
    }
    for (const point of [[west - 1e-10, south ? -45 : 45], [east + 1e-10, south ? -45 : 45], [(west + east) / 2, south ? -80 - 1e-10 : 84 + 1e-10], [(west + east) / 2, south ? 1e-10 : -1e-10]]) {
      request.samples[0]!.coordinates = point
      const result = projectCrsCoordinates(request).samples[0]!
      assert.equal(result.status, "UNAVAILABLE", `${request.targetCrs} outside ${point}`)
      assert.equal(result.coordinates, null)
    }
  }
  assert.equal(validCases, 1_440)
})

test("Web Mercator edges retain numerical roundoff but never wrap or clamp poles and out-of-domain inputs", () => {
  const request = fixture(), max = Math.PI * 6_378_137
  for (const point of [[180, 0], [-180, 0], [0, 85.0511287798066], [0, -85.0511287798066]]) {
    request.samples[0]!.coordinates = point
    const projected = projectCrsCoordinates(request).samples[0]!
    assert.equal(projected.status, "PROJECTED")
    assert.ok(projected.coordinates!.every((value) => Math.abs(value) <= max + 1e-3))
    const inverse = fixture(); inverse.sourceCrs = "EPSG:3857"; inverse.targetCrs = "OGC:CRS84"; inverse.samples[0]!.coordinates = [...projected.coordinates!]
    assert.equal(projectCrsCoordinates(inverse).samples[0]!.status, "PROJECTED")
  }
  request.samples[0]!.coordinates = [0, 90]
  assert.deepEqual(projectCrsCoordinates(request).samples[0]!.reasons, ["outside-target-domain"])
  request.samples[0]!.coordinates = [181, 0]
  assert.deepEqual(projectCrsCoordinates(request).samples[0]!.reasons, ["outside-source-domain"])
  request.sourceCrs = "EPSG:3857"; request.targetCrs = "OGC:CRS84"; request.samples[0]!.coordinates = [max + 1, 0]
  assert.deepEqual(projectCrsCoordinates(request).samples[0]!.reasons, ["outside-source-domain"])
})

test("missing axes, partial source and linked conflict observations never become complete or certain positions", () => {
  const request = fixture(); request.samples[0]!.coordinates = [null, 45]
  const missing = projectCrsCoordinates(request)
  assert.equal(missing.samples[0]!.coordinates, null)
  assert.deepEqual(missing.samples[0]!.reasons, ["coordinates-unobserved"])
  assert.equal(missing.partial, true)
  request.samples[0]!.coordinates = [0, 0]; request.samples[0]!.partial = true
  const partial = projectCrsCoordinates(request).samples[0]!
  assert.equal(partial.status, "PROJECTED"); assert.equal(partial.partial, true)
  close(partial.coordinates![0]!, 0); close(partial.coordinates![1]!, 0)
  assert.equal(partial.coordinateCovariance, null); assert.equal(partial.uncertaintyComplete, false)
  request.samples[0]!.conflictsWith = ["obs-pilot-conflict"]; request.inputObservationIds.push("obs-pilot-conflict")
  const conflict = projectCrsCoordinates(request).samples[0]!
  assert.equal(conflict.coordinates, null); assert.deepEqual(conflict.reasons, ["conflicting-input"])
  assert.deepEqual(conflict.sourceObservationIds, ["obs-pilot-conflict", "obs-pilot-point"])
})

test("receipt binds request/config/library/source identity and all nonauthority limits", () => {
  const request = fixture(), result = projectCrsCoordinates(request)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.match(result.definitionSetDigest, /^sha256:[a-f0-9]{64}$/)
  assert.equal(result.authoritative, false); assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.executionAuthorized || result.datumTransformationApplied || result.verticalTransformationApplied || result.epochPropagationApplied, false)
  assert.deepEqual(result.sourceObservationIds, request.inputObservationIds)
  const other = structuredClone(request); other.targetCrs = "EPSG:32632"
  assert.notEqual(projectCrsCoordinates(other).definitionSetDigest, result.definitionSetDigest)
  assert.notEqual(projectCrsCoordinates(other).inputDigest, result.inputDigest)
})

test("private inline definitions neither consume nor mutate globally registered EPSG definitions", () => {
  const prior = proj4.defs("EPSG:3857"), keys = Object.keys(proj4.defs).sort()
  try {
    proj4.defs("EPSG:3857", "+proj=longlat +datum=WGS84")
    const value = projectCrsCoordinates(fixture()).samples[0]!
    close(value.coordinates![0]!, 1_113_194.9079327357)
    close(value.coordinates![1]!, 5_621_521.486192066)
    assert.deepEqual(Object.keys(proj4.defs).sort(), keys)
  } finally { proj4.defs("EPSG:3857", prior) }
})

test("runtime version drift is refused before any projection result can be emitted", () => {
  const version = proj4.version
  try {
    Object.assign(proj4, { version: "unqualified-runtime" })
    assert.throws(() => projectCrsCoordinates(fixture()), /qualified proj4 2\.22\.0 runtime/)
  } finally { Object.assign(proj4, { version }) }
})

test("arbitrary definitions, axis ambiguity, datum grids, 3D data and forged lineage are refused", () => {
  const mutations: ((value: CrsProjectionRequest) => void)[] = [
    (r) => { r.sourceCrs = "EPSG:4326" }, (r) => { r.targetCrs = "EPSG:32600" }, (r) => { r.targetCrs = "EPSG:32761" },
    (r) => { r.sourceCrs = "+proj=longlat +datum=NAD27 +nadgrids=@null" },
    (r) => { Object.assign(r, { targetDefinition: "+proj=longlat" }) },
    (r) => { Object.assign(r, { tenantId: null }) }, (r) => { Object.assign(r, { projectionId: 12 }) },
    (r) => { r.samples[0]!.coordinates = [0, 0, 0] }, (r) => { r.samples[0]!.coordinates = [Infinity, 0] },
    (r) => { r.samples[0]!.sourceObservationIds = ["unbound"] }, (r) => { r.inputObservationIds.push("unused") },
    (r) => { r.samples.push(structuredClone(r.samples[0]!)) }, (r) => { Object.assign(r.samples[0]!, { authoritative: true }) },
  ]
  for (const mutate of mutations) { const value = fixture(); mutate(value); assert.throws(() => projectCrsCoordinates(value)) }
})

test("CRS validation refuses accessors, sparse/extended arrays, cycles and excessive structural bounds", () => {
  let calls = 0
  const getter = fixture(); Object.defineProperty(getter, "tenantId", { enumerable: true, get() { calls++; return "pilot-huron-south" } })
  assert.throws(() => projectCrsCoordinates(getter), /accessor/); assert.equal(calls, 0)
  const sparse = fixture(); sparse.samples[0]!.coordinates = new Array(2)
  assert.throws(() => projectCrsCoordinates(sparse), /dense|sparse/)
  const extended = fixture(); Object.assign(extended.samples, { extra: "data" })
  assert.throws(() => projectCrsCoordinates(extended), /dense/)
  const cyclic = fixture(); Object.assign(cyclic.samples[0]!, { cycle: cyclic })
  assert.throws(() => projectCrsCoordinates(cyclic), /acyclic/)
  const oversized = fixture(); oversized.samples = Array.from({ length: 129 }, (_, i) => ({ ...structuredClone(oversized.samples[0]!), id: `p-${i}` }))
  assert.throws(() => projectCrsCoordinates(oversized), /128/)
})

test("100 deterministic package projections agree with independent spherical formulas and reverse transforms", () => {
  const request = fixture()
  request.samples = Array.from({ length: 100 }, (_, index) => ({
    id: `p-${index}`, coordinates: [-179 + (index * 83 % 358), -80 + (index * 37 % 160)],
    partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-point"],
  }))
  const result = projectCrsCoordinates(request)
  for (const [index, point] of result.samples.entries()) {
    const [lon, lat] = request.samples[index]!.coordinates as number[]
    assert.equal(point.status, "PROJECTED")
    close(point.coordinates![0]!, 6_378_137 * lon * Math.PI / 180)
    close(point.coordinates![1]!, 6_378_137 * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)))
    assert.ok(point.roundTripMaxAbsError! <= 1e-8)
  }
})
