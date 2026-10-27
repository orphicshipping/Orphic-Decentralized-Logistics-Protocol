import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { projectGeodeticCoordinates, type GeodeticCoordinatesRequest, type GeodeticSample } from "../src/scientific/geodetic-coordinates"

function sample(id: string, latitudeDegrees: number | null, longitudeDegrees: number | null, ellipsoidalHeightM: number | null): GeodeticSample {
  return { id, latitudeDegrees, longitudeDegrees, ellipsoidalHeightM, partial: false, conflictsWith: [], sourceObservationIds: ["obs-point"] }
}
function request(): GeodeticCoordinatesRequest {
  return {
    contract: "spatial.geodetic-coordinates.request.v1", tenantId: "tenant-a", projectionId: "geodesy-test",
    inputObservationIds: ["obs-origin", "obs-point"],
    datum: { ellipsoid: "WGS84", heightReference: "ellipsoidal", realization: null, coordinateEpoch: null },
    origin: { ...sample("origin", 0, 0, 0), sourceObservationIds: ["obs-origin"] },
    samples: [sample("above-origin", 0, 0, 10)],
  }
}
function near(actual: number, expected: number, tolerance = 1e-7): void { assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should match ${expected} within ${tolerance}`) }

test("WGS84 cardinal coordinates and ENU axis order have independently known values", () => {
  const value = request()
  value.samples = [sample("up", 0, 0, 10), sample("quarter-earth", 0, 90, 0), sample("north-pole", 90, 0, 0), sample("south-pole", -90, -90, 0)]
  const result = projectGeodeticCoordinates(value)
  assert.deepEqual(result.origin!.ecefM, [6_378_137, 0, 0])
  assert.deepEqual(result.samples[0]!.ecefM, [6_378_147, 0, 0])
  assert.deepEqual(result.samples[0]!.enuM, [0, 0, 10])
  assert.deepEqual(result.samples[1]!.ecefM, [0, 6_378_137, 0])
  assert.deepEqual(result.samples[1]!.enuM, [6_378_137, 0, -6_378_137])
  near(result.samples[2]!.ecefM![2]!, 6_356_752.314245179)
  assert.deepEqual(result.samples[2]!.ecefM!.slice(0, 2), [0, 0])
  near(result.samples[3]!.ecefM![2]!, -6_356_752.314245179)
  assert.equal(result.coordinateUnit, "m")
})

test("geodetic non-axis reference agrees with the supplied fixed scientific reference coordinates", () => {
  const value = request()
  value.samples = [sample("reference", 42.3673, -71.0960, 0)]
  const result = projectGeodeticCoordinates(value)
  const expected = [1_529_073.1560519305, -4_465_040.019013103, 4_275_835.339260307]
  result.samples[0]!.ecefM!.forEach((coordinate, index) => near(coordinate, expected[index]!, 1e-6))
})

test("antimeridian and explicit pole-longitude conventions stay finite and consistent", () => {
  const value = request()
  value.samples = [sample("east-date", 0, 180, 0), sample("west-date", 0, -180, 0)]
  let result = projectGeodeticCoordinates(value)
  assert.deepEqual(result.samples[0]!.ecefM, [-6_378_137, 0, 0])
  assert.deepEqual(result.samples[1]!.ecefM, result.samples[0]!.ecefM)
  value.origin = { ...sample("origin", 90, 180, 0), sourceObservationIds: ["obs-origin"] }
  value.samples = [sample("same-north-pole", 90, -90, 0)]
  result = projectGeodeticCoordinates(value)
  assert.deepEqual(result.samples[0]!.enuM, [0, 0, 0])
  value.origin = { ...sample("origin", 0, 179.999, 0), sourceObservationIds: ["obs-origin"] }
  value.samples = [sample("near-date", 0, -179.999, 0)]
  result = projectGeodeticCoordinates(value)
  assert.ok(Math.hypot(...result.samples[0]!.enuM!) < 224)
  assert.ok(result.samples[0]!.enuM![0]! > 220)
  assert.ok(result.samples[0]!.enuM!.every(Number.isFinite))
})

test("unknown height or angles remain unavailable rather than becoming surface coordinates", () => {
  const value = request()
  value.samples = [sample("height-missing", 0, 0, null), sample("latitude-missing", null, 0, 0), sample("longitude-missing", 0, null, 0)]
  const result = projectGeodeticCoordinates(value)
  assert.ok(result.partial)
  for (const item of result.samples) {
    assert.equal(item.status, "UNAVAILABLE")
    assert.equal(item.ecefM, null)
    assert.equal(item.enuM, null)
    assert.equal(item.partial, true)
    assert.equal(item.coordinateCovarianceM2, null)
  }
  assert.deepEqual(result.samples[0]!.reasons, ["ellipsoidal-height-unobserved"])
  assert.deepEqual(result.samples[1]!.reasons, ["latitude-unobserved"])
  assert.deepEqual(result.samples[2]!.reasons, ["longitude-unobserved"])
})

test("partial/conflicting origins do not erase valid ECEF while preventing unsupported ENU", () => {
  const value = request()
  value.origin = { ...value.origin!, ellipsoidalHeightM: null }
  let result = projectGeodeticCoordinates(value)
  assert.deepEqual(result.samples[0]!.ecefM, [6_378_147, 0, 0])
  assert.equal(result.samples[0]!.enuM, null)
  assert.ok(result.samples[0]!.reasons.includes("origin-unavailable"))
  assert.equal(result.samples[0]!.partial, true)
  value.origin = null; value.inputObservationIds = ["obs-point"]
  result = projectGeodeticCoordinates(value)
  assert.equal(result.enuFrame, null)
  assert.equal(result.samples[0]!.partial, false)
  assert.equal(result.samples[0]!.enuM, null)
})

test("conflicts stay linked and complete claims from partial sources stay partial", () => {
  const value = request()
  value.samples = [{ ...sample("partial", 0, 0, 10), partial: true }, { ...sample("conflict", 0, 0, 10), conflictsWith: ["obs-conflict"] }]
  value.inputObservationIds = ["obs-origin", "obs-point", "obs-conflict"]
  const result = projectGeodeticCoordinates(value)
  assert.deepEqual(result.samples[0]!.ecefM, [6_378_147, 0, 0])
  assert.equal(result.samples[0]!.partial, true)
  assert.equal(result.samples[1]!.ecefM, null)
  assert.ok(result.samples[1]!.reasons.includes("conflicting-input"))
  assert.deepEqual(result.sourceObservationIds, ["obs-conflict", "obs-origin", "obs-point"])
})

test("ENU rotation preserves the ECEF displacement norm across deterministic varied positions", () => {
  for (let index = 0; index < 100; index += 1) {
    const value = request()
    value.origin = { ...sample("origin", (index * 37 % 179) - 89, (index * 71 % 359) - 179, index * 3), sourceObservationIds: ["obs-origin"] }
    value.samples = [sample("point", (index * 41 % 179) - 89, (index * 83 % 359) - 179, index * 7)]
    const receipt = projectGeodeticCoordinates(value)
    const point = receipt.samples[0]!
    const ecefDistance = Math.hypot(...point.ecefM!.map((coordinate, axis) => coordinate - receipt.origin!.ecefM![axis]!))
    near(Math.hypot(...point.enuM!), ecefDistance, 1e-8)
  }
})

test("metadata and canonical digests bind claims without granting datum accuracy or execution", () => {
  const value = request()
  value.datum.realization = "WGS84-G2139"
  value.datum.coordinateEpoch = "2026-10-27T12:00:00.000Z"
  const original = structuredClone(value)
  const result = projectGeodeticCoordinates(value)
  assert.deepEqual(value, original)
  assert.deepEqual(projectGeodeticCoordinates(value), result)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(value)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(result.datumRealizationEstablished, false)
  assert.equal(result.epochPropagationApplied, false)
  assert.equal(result.standing, "UNADMITTED")
  assert.equal(result.authoritative, false)
  assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(result.executionAuthorized, false)
})

test("geodesy refuses malformed identities/units/datum/lineage/angles/nonfinite values and spoofed authority", () => {
  const alterations: ((value: GeodeticCoordinatesRequest) => void)[] = [
    (value) => { Object.assign(value, { tenantId: null }) },
    (value) => { Object.assign(value.datum, { heightReference: "orthometric" }) },
    (value) => { Object.assign(value.datum, { ellipsoid: "GRS80" }) },
    (value) => { value.samples = [{ ...value.samples[0]!, latitudeDegrees: 91 }] },
    (value) => { value.samples = [{ ...value.samples[0]!, longitudeDegrees: 360 }] },
    (value) => { value.samples = [{ ...value.samples[0]!, ellipsoidalHeightM: NaN }] },
    (value) => { value.samples = [{ ...value.samples[0]!, latitudeDegrees: "0" as never }] },
    (value) => { value.samples = [{ ...value.samples[0]!, partial: undefined as never }] },
    (value) => { value.samples = [{ ...value.samples[0]!, id: "origin" }] },
    (value) => { value.inputObservationIds = ["obs-point"] },
    (value) => { value.inputObservationIds = [...value.inputObservationIds, "obs-unrelated"] },
    (value) => { value.datum.coordinateEpoch = "2026-02-30T12:00:00.000Z" },
    (value) => { Object.assign(value, { authoritative: true }) },
  ]
  for (const alter of alterations) {
    const value = request(); alter(value)
    assert.throws(() => projectGeodeticCoordinates(value), /./)
  }
})

test("JSON boundaries reject getters, sparse arrays, symbols and cycles without evaluating accessors", () => {
  let accessed = false
  const getter = request()
  Object.defineProperty(getter, "tenantId", { enumerable: true, get() { accessed = true; return "tenant-a" } })
  assert.throws(() => projectGeodeticCoordinates(getter), /accessors/)
  assert.equal(accessed, false)
  const sparse = request(); sparse.samples = new Array(2)
  assert.throws(() => projectGeodeticCoordinates(sparse), /dense/)
  const symbol = request(); Object.assign(symbol, { [Symbol("hidden")]: 1 })
  assert.throws(() => projectGeodeticCoordinates(symbol), /symbols/)
  const cycle = request(); Object.assign(cycle.datum, { circular: cycle })
  assert.throws(() => projectGeodeticCoordinates(cycle), /Cyclic/)
})
