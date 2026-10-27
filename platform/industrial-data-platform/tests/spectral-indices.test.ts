import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { assessSpectralIndices, type SpectralBand, type SpectralBandName, type SpectralIndicesRequest } from "../src/scientific/spectral-indices"

function fixture(): SpectralIndicesRequest {
  const capturedAt = "2026-10-27T12:00:00.000Z"
  const band = (bandId: string, lower: number, upper: number, wavelengthNm: { lower: number; upper: number }): SpectralBand => ({
    bandId, wavelengthNm, supportId: "pixel-1", observedAt: capturedAt, unit: "reflectance-0-1", reflectance: { lower, upper }, quality: "clear", partial: false,
    calibrationDigest: `sha256:${"a".repeat(64)}`, sourceObservationIds: [`obs-${bandId}`],
  })
  return {
    contract: "sensing.spectral-indices.request.v1", tenantId: "tenant-a", assessmentId: "spectral-scene", frame: "coregistered-grid", capturedAt,
    inputObservationIds: ["obs-pixel", "obs-B08", "obs-B04", "obs-B03", "obs-B12"], indices: ["NDVI", "NDWI", "NBR"], minimumDenominator: 1e-9,
    samples: [{ id: "pixel-1", supportId: "pixel-1", sourceObservationIds: ["obs-pixel"], bands: {
      N: band("B08", 0.6, 0.8, { lower: 800, upper: 890 }), R: band("B04", 0.2, 0.3, { lower: 640, upper: 670 }),
      G: band("B03", 0.4, 0.5, { lower: 530, upper: 570 }), S2: band("B12", 0.1, 0.2, { lower: 2100, upper: 2300 }),
    } }],
  }
}
function close(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`) }
function named(request: SpectralIndicesRequest, name: SpectralBandName): SpectralBand { return request.samples[0]!.bands[name]! }

test("spectral indices compute independent monotonic NDVI/green-NIR NDWI/NBR interval bounds", () => {
  const request = fixture(), original = structuredClone(request)
  const result = assessSpectralIndices(request)
  const [ndvi, ndwi, nbr] = result.samples[0]!.indices
  close(ndvi!.range!.lower, 1 / 3); close(ndvi!.range!.upper, 0.6)
  close(ndwi!.range!.lower, -1 / 3); close(ndwi!.range!.upper, -1 / 11)
  close(nbr!.range!.lower, 0.5); close(nbr!.range!.upper, 7 / 9)
  assert.ok(result.samples[0]!.indices.every((item) => item.status === "COMPUTED"))
  assert.deepEqual(result.coverage, { basis: "requested-samples-only", completeIndexCount: 3, partialIndexCount: 0, unavailableIndexCount: 0, isPartial: false, areaCoverageFraction: null })
  assert.deepEqual(request, original)
  assert.deepEqual(result, assessSpectralIndices(request))
})

test("spectral receipt preserves exact sample/band lineage, calibration identities, unit and no-authority boundary", () => {
  const request = fixture(), result = assessSpectralIndices(request)
  assert.equal(result.standing, "UNADMITTED"); assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false)
  assert.equal(result.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(result.measurementSupportEstablished, false)
  assert.equal(result.inputDigest, `sha256:${hashCanonical(request)}`)
  const { contentDigest, ...body } = result
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(result.sourceObservationIds, [...request.inputObservationIds].sort())
  assert.deepEqual(result.samples[0]!.indices[0]!.sourceObservationIds, ["obs-B04", "obs-B08", "obs-pixel"])
  assert.deepEqual(result.samples[0]!.indices[0]!.calibrationDigests, [`sha256:${"a".repeat(64)}`])
  assert.equal(result.definitions[1]!.formula, "(G-N)/(G+N)")
  named(request, "N").calibrationDigest = `sha256:${"b".repeat(64)}`
  assert.notEqual(assessSpectralIndices(request).contentDigest, result.contentDigest)
})

test("missing or masked bands remain unavailable and are never filled with zero", () => {
  for (const quality of ["cloud", "shadow", "saturated", "missing"] as const) {
    const request = fixture()
    named(request, "N").quality = quality
    if (quality === "missing") named(request, "N").reflectance = null
    const result = assessSpectralIndices(request)
    assert.ok(result.samples[0]!.indices.every((item) => item.status === "UNAVAILABLE" && item.range === null))
    assert.ok(result.samples[0]!.indices[0]!.reasons.includes(`band-${quality}:N`))
    assert.equal(result.coverage.unavailableIndexCount, 3)
  }
  const request = fixture()
  delete request.samples[0]!.bands.S2
  request.inputObservationIds = request.inputObservationIds.filter((id) => id !== "obs-B12")
  const nbr = assessSpectralIndices(request).samples[0]!.indices[2]!
  assert.equal(nbr.status, "UNAVAILABLE"); assert.equal(nbr.range, null)
  assert.deepEqual(nbr.reasons, ["band-absent:S2"])
  named(request, "R").reflectance = null
  assert.equal(assessSpectralIndices(request).samples[0]!.indices[0]!.range, null)
})

test("partial spectral support remains partial even when finite index bounds exist", () => {
  const request = fixture()
  named(request, "R").partial = true
  const result = assessSpectralIndices(request)
  assert.equal(result.samples[0]!.indices[0]!.status, "PARTIAL")
  assert.ok(result.samples[0]!.indices[0]!.range)
  assert.deepEqual(result.samples[0]!.indices[0]!.reasons, ["partial-band-support"])
  assert.equal(result.samples[0]!.indices[1]!.status, "COMPUTED")
  assert.equal(result.coverage.isPartial, true)
})

test("zero is a valid reflectance but zero-inclusive or near-zero denominators are refused as unavailable", () => {
  const request = fixture()
  named(request, "R").reflectance = { lower: 0, upper: 0 }
  const result = assessSpectralIndices(request)
  assert.deepEqual(result.samples[0]!.indices[0]!.range, { lower: 1, upper: 1 })
  named(request, "N").reflectance = { lower: 0, upper: 0.8 }
  const unsupported = assessSpectralIndices(request).samples[0]!.indices[0]!
  assert.equal(unsupported.range, null); assert.ok(unsupported.reasons.includes("denominator-not-separated-from-zero"))
  named(request, "N").reflectance = { lower: 1e-10, upper: 1e-10 }
  assert.equal(assessSpectralIndices(request).samples[0]!.indices[0]!.range, null)
})

test("spectral requests reject mismatched acquisition/support, band aliasing, scale and wavelengths", () => {
  const mutations: ((request: SpectralIndicesRequest) => void)[] = [
    (r) => { named(r, "R").observedAt = "2026-10-27T12:00:01.000Z" },
    (r) => { named(r, "R").supportId = "other-pixel" },
    (r) => { named(r, "R").bandId = named(r, "N").bandId },
    (r) => { Object.assign(named(r, "R"), { unit: "DN" }) },
    (r) => { named(r, "R").wavelengthNm = { lower: 800, upper: 890 } },
    (r) => { named(r, "R").reflectance = { lower: 1000, upper: 2000 } },
    (r) => { named(r, "R").quality = "missing" },
    (r) => { named(r, "R").calibrationDigest = "unbound" },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => assessSpectralIndices(request)) }
})

test("spectral requests reject numerical, temporal, lineage, authority and allowlist confusion", () => {
  const mutations: ((request: SpectralIndicesRequest) => void)[] = [
    (r) => { Object.assign(r, { tenantId: null }) },
    (r) => { Object.assign(r, { contract: "unregistered" }) },
    (r) => { Object.assign(r, { authoritative: true }) },
    (r) => { Object.assign(r, { formula: "process.exit()" }) },
    (r) => { Object.assign(r, { indices: ["SAVI"] }) },
    (r) => { r.indices = ["NDVI", "NDVI"] },
    (r) => { r.minimumDenominator = 0 },
    (r) => { r.minimumDenominator = Infinity },
    (r) => { r.capturedAt = "2026-02-30T00:00:00.000Z" },
    (r) => { named(r, "N").reflectance = { lower: 0.9, upper: 0.6 } },
    (r) => { r.inputObservationIds.pop() },
    (r) => { r.inputObservationIds.push("unreferenced-source") },
    (r) => { r.inputObservationIds.push(r.inputObservationIds[0]!) },
    (r) => { r.samples.push(structuredClone(r.samples[0]!)) },
    (r) => { Object.assign(r.samples[0]!.bands, { B: named(r, "N") }) },
  ]
  for (const mutate of mutations) { const request = fixture(); mutate(request); assert.throws(() => assessSpectralIndices(request)) }
})

test("spectral requests reject getters, cycles, sparse arrays and non-JSON data before evaluation", () => {
  const request = fixture(); let invoked = false
  Object.defineProperty(request.samples[0]!.bands, "R", { get() { invoked = true; throw new Error("getter ran") }, enumerable: true })
  assert.throws(() => assessSpectralIndices(request), /accessors/); assert.equal(invoked, false)
  const sparse = fixture(); sparse.samples = new Array(2)
  assert.throws(() => assessSpectralIndices(sparse), /dense/)
  const cyclic = fixture(); Object.assign(cyclic, { cycle: cyclic })
  assert.throws(() => assessSpectralIndices(cyclic), /acyclic/)
  const extended = fixture(); Object.assign(extended.indices, { extra: "bad" })
  assert.throws(() => assessSpectralIndices(extended), /dense/)
  const unbounded = fixture(); unbounded.samples = Array.from({ length: 33 }, (_, index) => ({ ...structuredClone(unbounded.samples[0]!), id: `p-${index}` }))
  assert.throws(() => assessSpectralIndices(unbounded), /bounded array/)
})

test("spectral interval envelope contains independently enumerated band-corner values", () => {
  const request = fixture(), result = assessSpectralIndices(request)
  const pairs = [["N", "R"], ["G", "N"], ["N", "S2"]] as const
  for (const [index, [xName, yName]] of pairs.entries()) {
    const x = named(request, xName).reflectance!, y = named(request, yName).reflectance!, bounds = result.samples[0]!.indices[index]!.range!
    for (const xv of [x.lower, x.upper]) for (const yv of [y.lower, y.upper]) {
      const value = (xv - yv) / (xv + yv)
      assert.ok(value >= bounds.lower - 1e-15 && value <= bounds.upper + 1e-15)
    }
  }
})
