import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { geometryInstrumentationRehearsalCases } from "../src/pilot/geometry-instrumentation-rehearsal"
import { executeGeometryInstrumentation, GEOMETRY_TRANSFORMATIONS } from "../src/scientific/geometry-instrumentation"

type Receipt = { contract: string; tenantId: string; inputDigest: string; contentDigest: string; sourceObservationIds: string[]; sourcePartial: boolean; standing: string; authoritative: boolean; sourceLinkage: string; measurementSupportEstablished: boolean; executionAuthorized: boolean; result: Record<string, unknown> }
function fixture(id: string): Record<string, unknown> {
  const item = geometryInstrumentationRehearsalCases().find((entry) => entry.transformationId === id)
  assert.ok(item)
  return structuredClone(item.payload) as Record<string, unknown>
}
function run(id: string, data?: unknown): Receipt {
  const request = fixture(id)
  if (data !== undefined) request.data = data
  return executeGeometryInstrumentation(id, request) as Receipt
}
function close(actual: number, expected: number, relative = 1e-11): void { assert.ok(Math.abs(actual - expected) <= relative * Math.max(1, Math.abs(expected)), `${actual} differs from ${expected}`) }
function closeMatrix(actual: number[][], expected: number[][]): void { actual.forEach((row, i) => row.forEach((n, j) => close(n, expected[i][j]))) }
function mm(a: number[][], b: number[][]): number[][] { return a.map((row) => b[0].map((_, j) => row.reduce((sum, n, k) => sum + n * b[k][j], 0))) }
function tr(a: number[][]): number[][] { return a[0].map((_, i) => a.map((row) => row[i])) }

test("six local geometry declarations produce deterministic unadmitted receipts with exact source custody", () => {
  assert.equal(Object.keys(GEOMETRY_TRANSFORMATIONS).length, 6)
  for (const item of geometryInstrumentationRehearsalCases()) {
    const before = structuredClone(item.payload), receipt = executeGeometryInstrumentation(item.transformationId, item.payload) as Receipt
    const { contentDigest, ...body } = receipt
    assert.equal(receipt.inputDigest, `sha256:${hashCanonical(item.payload)}`)
    assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(receipt.contract, `${item.transformationId}.receipt.v1`)
    assert.equal(receipt.tenantId, "pilot-huron-south")
    assert.deepEqual(receipt.sourceObservationIds, ["obs-pilot-geometry"])
    assert.equal(receipt.standing, "UNADMITTED")
    assert.equal(receipt.authoritative, false)
    assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
    assert.equal(receipt.measurementSupportEstablished, false)
    assert.equal(receipt.executionAuthorized, false)
    assert.deepEqual(executeGeometryInstrumentation(item.transformationId, item.payload), receipt)
    assert.deepEqual(item.payload, before)
  }
})

test("circle projection propagates original joint covariance and correlated cross-sample uncertainty", () => {
  const r = run("geometry.circle-tangent").result
  const points = r.points as { candidate: number[]; radialResidualBefore: number; radialResidualAfter: number }[]
  closeMatrix(points.map((p) => p.candidate), [[2, 0], [0, 2]])
  assert.equal(points[0].radialResidualBefore, 1)
  close(points[0].radialResidualAfter, 0)
  closeMatrix(r.tangentCovariance as number[][], [[16 / 9, -4 / 9], [-4 / 9, 4]])
  assert.equal(r.geometryEstimated, false)
})

test("circle retains missing axes and nonunique center observations without invented candidates", () => {
  const request = fixture("geometry.circle-tangent")
  request.partial = true
  request.data = { center: [0, 0], radius: 2, points: [[null, 1], [0, 0], [3, 0]], jointCovariance: null }
  const receipt = executeGeometryInstrumentation("geometry.circle-tangent", request) as Receipt
  assert.equal(receipt.sourcePartial, true)
  assert.equal(receipt.result.partial, true)
  assert.deepEqual((receipt.result.points as { status: string; candidate: number[] | null }[]).map((p) => [p.status, p.candidate]), [["HELD", null], ["HELD", null], ["PROJECTED", [2, 0]]])
  assert.equal(receipt.result.tangentCovariance, null)
})

test("circle accepts genuine zero PSD covariance but refuses indefinite, asymmetric and underflowed uncertainty", () => {
  const base = { center: [0, 0], radius: 2, points: [[3, 0]], jointCovariance: [[0, 0], [0, 0]] }
  assert.deepEqual(run("geometry.circle-tangent", base).result.tangentCovariance, [[0]])
  for (const covariance of [[[1, 2], [2, 1]], [[1e-300, 2e-300], [2e-300, 1e-300]], [[-Number.MIN_VALUE, 0], [0, Number.MIN_VALUE]], [[1, 0.1], [0, 1]]]) {
    assert.throws(() => run("geometry.circle-tangent", { ...base, jointCovariance: covariance }), /PSD|symmetry/)
  }
  assert.throws(() => run("geometry.circle-tangent", { center: [0, 0], radius: 1e-12, points: [[1e12, 0]], jointCovariance: [[0, 0], [0, Number.MIN_VALUE]] }), /binary64/)
})

test("area-one flat torus returns both cut-locus shortest ties and preserves winding under T shear", () => {
  const r = run("geometry.flat-torus").result
  assert.equal(r.searchComplete, true)
  assert.equal(r.uniqueShortest, false)
  const shortest = r.shortest as { winding: number[]; displacement: number[]; length: number }[]
  assert.equal(shortest.length, 2)
  assert.deepEqual(shortest.map((s) => s.winding), [[0, 0], [1, 0]])
  shortest.forEach((s) => close(s.length, 0.5))
  const shear = r.shearRepresentation as { winding: number[]; loopLength: number; lengthResidual: number }
  assert.deepEqual(shear.winding, [-5, 2])
  close(shear.loopLength, Math.sqrt(5)); close(shear.lengthResidual, 0)
  assert.equal(r.curvedDoughnutMetricApplied, false)
})

test("torus bounded shortest-search certification holds for an oblique lattice and refuses unbounded shape", () => {
  const data = { tau: [4, 0.25], fromFractional: [0.1, 0.1], toFractional: [0.9, 0.9], winding: [3, -2], representationShear: -5 }
  const r = run("geometry.flat-torus", data).result
  assert.equal(r.searchComplete, true)
  const shortest = r.shortest as { length: number }[]
  assert.ok(shortest[0].length < (r.outsideWindingLengthLowerBound as number))
  close((r.shearRepresentation as { lengthResidual: number }).lengthResidual, 0)
  assert.throws(() => run("geometry.flat-torus", { ...data, tau: [0, 0.1] }), /bounded/)
})

test("declared-sphere quarter arc and analytic longitude sensitivity match the exact reference", () => {
  const r = run("geometry.sphere-geodesic").result
  close(r.distance as number, 5 * Math.PI)
  const sensitivities = r.endpointSensitivityPerDegree as number[]
  closeMatrix([sensitivities], [[-Math.PI / 18, 0, Math.PI / 18, 0]])
  assert.equal(r.ellipsoidalEarthModelApplied, false)
  const base = { radius: 10, fromLongitudeLatitudeDegrees: [15, 25], toLongitudeLatitudeDegrees: [60, -10] }
  const reference = run("geometry.sphere-geodesic", base).result
  for (let i = 0; i < 4; i++) {
    const plus = structuredClone(base), minus = structuredClone(base), key = i < 2 ? "fromLongitudeLatitudeDegrees" : "toLongitudeLatitudeDegrees", axis = i % 2, step = 1e-4
    plus[key][axis] += step; minus[key][axis] -= step
    close(((run("geometry.sphere-geodesic", plus).result.distance as number) - (run("geometry.sphere-geodesic", minus).result.distance as number)) / (2 * step), (reference.endpointSensitivityPerDegree as number[])[i], 1e-8)
  }
})

test("antipodal and coincident sphere endpoints retain distinct missing-sensitivity states", () => {
  const base = { radius: 10, fromLongitudeLatitudeDegrees: [0, 0], toLongitudeLatitudeDegrees: [180, 0] }
  const antipodal = run("geometry.sphere-geodesic", base).result
  assert.equal(antipodal.status, "HELD"); assert.equal(antipodal.distance, null); assert.equal(antipodal.endpointSensitivityPerDegree, null)
  const coincident = run("geometry.sphere-geodesic", { ...base, toLongitudeLatitudeDegrees: [0, 0] }).result
  assert.equal(coincident.status, "PARTIAL"); assert.equal(coincident.distance, 0); assert.equal(coincident.endpointSensitivityPerDegree, null)
})

test("affine-invariant SPD metric and midpoint match the diagonal analytic reference", () => {
  const r = run("geometry.spd-affine-invariant").result
  close(r.distance as number, Math.SQRT2 * Math.log(4))
  closeMatrix(r.point as number[][], [[2, 0], [0, 8]])
  close(r.logDeterminantResidual as number, 0)
  assert.equal(r.metric, "affine-invariant")
  assert.equal(r.singularInputsRegularized, false)
})

test("affine-invariant SPD distance is congruence invariant for noncommuting matrices", () => {
  const a = [[4, 1], [1, 2]], b = [[2, -0.5], [-0.5, 3]], c = [[1, 1], [0, 1]]
  const input = { a, b, t: 0.5, basis: ["normalized-x", "normalized-y"] }
  const original = run("geometry.spd-affine-invariant", input).result
  const transformed = run("geometry.spd-affine-invariant", { ...input, a: mm(mm(c, a), tr(c)), b: mm(mm(c, b), tr(c)) }).result
  close(transformed.distance as number, original.distance as number)
  closeMatrix(transformed.point as number[][], mm(mm(c, original.point as number[][]), tr(c)))
  const inverseA = [[2 / 7, -1 / 7], [-1 / 7, 4 / 7]], x = original.point as number[][]
  closeMatrix(mm(mm(x, inverseA), x), b)
  closeMatrix(run("geometry.spd-affine-invariant", { ...input, t: 0 }).result.point as number[][], a)
  closeMatrix(run("geometry.spd-affine-invariant", { ...input, t: 1 }).result.point as number[][], b)
})

test("strict SPD scope rejects semidefinite, indefinite, asymmetric and ill-conditioned inputs", () => {
  const data = fixture("geometry.spd-affine-invariant").data as Record<string, unknown>
  for (const a of [[[1, 0], [0, 0]], [[1, 2], [2, 1]], [[2, 1], [0, 2]], [[1, 0], [0, 1e-10]]]) assert.throws(() => run("geometry.spd-affine-invariant", { ...data, a }), /SPD|symmetry/)
})

test("mesh edge path is longer than the flat surface diagonal and explicitly disclaims a continuous solver", () => {
  const r = run("geometry.mesh-edge-path").result
  assert.deepEqual(r.vertexPath, [1, 0, 3]); close(r.edgeConstrainedDistance as number, 2); close(r.ambientEndpointDistance as number, Math.SQRT2)
  assert.equal(r.continuousSurfaceGeodesicComputed, false)
  assert.equal(r.vertexManifoldChecked, false)
  assert.equal(r.selfIntersectionsChecked, false)
})

test("disconnected valid mesh graphs report null distance and invalid mesh repair is refused", () => {
  const data = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [3, 0, 0], [4, 0, 0], [3, 1, 0]], triangles: [[0, 1, 2], [3, 4, 5]], sourceVertex: 0, targetVertex: 4 }
  const r = run("geometry.mesh-edge-path", data).result
  assert.equal(r.status, "DISCONNECTED"); assert.equal(r.edgeConstrainedDistance, null); assert.deepEqual(r.vertexPath, [])
  assert.throws(() => run("geometry.mesh-edge-path", { ...data, triangles: [[0, 1, 2], [0, 1, 2], [3, 4, 5]] }), /Duplicate/)
  assert.throws(() => run("geometry.mesh-edge-path", { ...data, vertices: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], triangles: [[0, 1, 2]], targetVertex: 2 }), /Degenerate/)
})

test("exact rational square flow retains every finite edge transition and inverse gluing", () => {
  const r = run("geometry.square-tile-flow").result
  assert.equal(r.status, "COMPLETED"); assert.equal(r.elapsed, "2"); assert.equal(r.requestedDurationReached, true)
  assert.deepEqual(r.final, { tile: 0, position: ["1/4", "1/3"] })
  assert.deepEqual((r.events as { time: string; edge: string }[]).map((e) => [e.time, e.edge]), [["3/4", "right"], ["7/4", "right"]])
  const negative = run("geometry.square-tile-flow", { right: [1, 0], up: [0, 1], start: { tile: 0, position: ["1/4", "1/3"] }, direction: ["-1", "0"], duration: "1/2", maxEvents: 8 }).result
  assert.deepEqual(negative.final, { tile: 1, position: ["3/4", "1/3"] })
  assert.equal((negative.events as { edge: string }[])[0].edge, "left")
})

test("corner stops, exhausted event budgets and malformed rationals preserve finite-prefix scope", () => {
  const base = { right: [0], up: [0], start: { tile: 0, position: ["1/2", "1/2"] }, direction: ["1", "1"], duration: "1", maxEvents: 8 }
  const corner = run("geometry.square-tile-flow", base).result
  assert.equal(corner.status, "CORNER_STOP"); assert.equal(corner.elapsed, "1/2"); assert.equal(corner.requestedDurationReached, false)
  assert.equal(corner.continuationThroughCornersEstablished, false)
  const exhausted = run("geometry.square-tile-flow", { ...base, direction: ["1", "0"], maxEvents: 0 }).result
  assert.equal(exhausted.status, "BUDGET_EXHAUSTED"); assert.equal(exhausted.elapsed, "1/2"); assert.equal(exhausted.requestedDurationReached, false)
  assert.throws(() => run("geometry.square-tile-flow", { ...base, duration: "2/4" }), /reduced|canonical/)
  assert.throws(() => run("geometry.square-tile-flow", { ...base, direction: ["4294967296", "0"] }), /32-bit/)
  assert.throws(() => run("geometry.square-tile-flow", { ...base, right: [0, 1], up: [0, 1] }), /connected/)
})

test("source union, units, hidden authority, malformed JSON and computation bounds fail closed", () => {
  const id = "geometry.circle-tangent", original = fixture(id)
  for (const change of [{ sourceObservationIds: ["obs-other"] }, { inputObservationIds: ["obs-pilot-geometry", "obs-pilot-geometry"] }, { unit: "degrees" }, { authoritative: true }]) assert.throws(() => executeGeometryInstrumentation(id, { ...original, ...change }))
  let accessed = false
  const accessor = { ...original }; Object.defineProperty(accessor, "injected", { enumerable: true, get: () => { accessed = true; return true } })
  assert.throws(() => executeGeometryInstrumentation(id, accessor), /accessors/); assert.equal(accessed, false)
  assert.throws(() => executeGeometryInstrumentation(id, { ...original, data: { center: [0, 0], radius: 1, points: Array(9).fill([1, 0]), jointCovariance: null } }), /bounded/)
  assert.throws(() => executeGeometryInstrumentation("unknown", original), /Unknown/)
})
