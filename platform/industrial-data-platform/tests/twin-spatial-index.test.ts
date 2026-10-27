import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { queryTwinNeighborhood, type TwinSpatialPoint, type TwinSpatialRequest } from "../src/scientific/twin-spatial-index"
const at = "2026-10-27T12:00:00.000Z", digest = `sha256:${"a".repeat(64)}`
function point(id = "point-a", positionM: (number | null)[] = [3, 4]): TwinSpatialPoint { return { id, entityId: "truck-a", positionM, observedAt: at, recordedAt: at, partial: false, conflictsWith: [], source: { tenantId: "tenant-a", observationId: "obs-a", observationDigest: digest } } }
function request(): TwinSpatialRequest { return { contract: "twin.spatial-neighborhood.request.v1", tenantId: "tenant-a", indexId: "index-a", inputObservationIds: ["obs-a"], frame: { id: "yard-east-north", dimensions: 2, unit: "m" }, asOf: at, maxAgeMs: 1000, partial: false, originM: [1, 2], points: [point(), point("point-b", [0, 0])], queries: [{ id: "nearby", centerM: [0, 0], radiusM: 5, limit: 10 }] } }
test("native spatial view uses inclusive Euclidean radius and preserves absolute vs render-relative coordinates", () => {
  const input = request(), original = structuredClone(input), result = queryTwinNeighborhood(input)
  assert.deepEqual(result.queries[0].matches.map((p) => [p.id, p.distanceM]), [["point-b", 0], ["point-a", 5]])
  assert.deepEqual(result.queries[0].matches[1].positionM, [3, 4]); assert.deepEqual(result.queries[0].matches[1].localPositionM, [2, 2])
  assert.equal(result.partial, false); assert.equal(result.executionAuthorized, false); assert.deepEqual(input, original)
  const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
})
test("as-of, age, missing coordinates and contradictory timestamps remain explicit exclusions", () => {
  const input = request(); input.points = [point("missing", [null, 4]), { ...point("future-recording"), recordedAt: "2026-10-27T12:00:00.001Z" }, { ...point("stale"), observedAt: "2026-10-27T11:59:58.999Z" }, { ...point("bad-time"), recordedAt: "2026-10-27T11:59:59.000Z" }]
  const result = queryTwinNeighborhood(input)
  assert.equal(result.indexedCount, 0); assert.equal(result.partial, true); assert.deepEqual(result.queries[0].matches, [])
  assert.ok(result.excluded[0].reasons.includes("coordinate-unobserved")); assert.ok(result.excluded[1].reasons.includes("not-yet-recorded")); assert.ok(result.excluded[2].reasons.includes("observation-stale")); assert.ok(result.excluded[3].reasons.includes("observation-after-recording-time"))
})
test("coincident conflicts coexist and bounded truncation remains deterministic", () => {
  const input = request(); input.points = [{ ...point("b", [0, 0]), conflictsWith: ["a"] }, { ...point("a", [0, 0]), conflictsWith: ["b"] }]
  input.queries = [{ id: "same", centerM: [0, 0], radiusM: 0, limit: 1 }]
  const result = queryTwinNeighborhood(input); assert.equal(result.queries[0].totalMatches, 2); assert.equal(result.queries[0].truncated, true); assert.equal(result.queries[0].matches[0].id, "a"); assert.equal(result.partial, true)
  input.points = [...input.points].reverse(); assert.deepEqual(queryTwinNeighborhood(input).queries, result.queries)
})
test("3D local origins retain binary64 offsets without float32 collapse", () => {
  const input = request(); input.frame.dimensions = 3; input.originM = [1e9, 1e9, 1e9]; input.points = [point("a", [1e9 - 0.25, 1e9 - 0.5, 1e9 - 0.75])]; input.queries = [{ id: "near", centerM: [1e9, 1e9, 1e9], radiusM: 1, limit: 1 }]
  assert.deepEqual(queryTwinNeighborhood(input).queries[0].matches[0].localPositionM, [-0.25, -0.5, -0.75])
})
test("spatial declarations refuse coercion, foreign tenants, broken lineage, accessors and source substitution", () => {
  const wrong = request(); wrong.inputObservationIds = ["foreign"]; assert.throws(() => queryTwinNeighborhood(wrong), /union/)
  const foreign = request(); foreign.points[0].source.tenantId = "foreign"; assert.throws(() => queryTwinNeighborhood(foreign), /same-tenant/)
  const coercion = request(); Object.assign(coercion.points[0].source, { observationDigest: { toString() { throw new Error("coerced") } } }); assert.throws(() => queryTwinNeighborhood(coercion), /SHA-256/)
  const changed = request(); changed.points[0].source.observationDigest = `sha256:${"b".repeat(64)}`; assert.throws(() => queryTwinNeighborhood(changed), /conflicting source digests/)
  const accessor = request(); Object.defineProperty(accessor.points[0], "positionM", { get() { throw new Error("invoked") }, enumerable: true }); assert.throws(() => queryTwinNeighborhood(accessor), /accessor/)
})
test("spatial request budgets, dense arrays and canonical time are enforced", () => {
  const oversize = request(); oversize.points = Array.from({ length: 4097 }, (_, i) => point(`point-${i}`)); assert.throws(() => queryTwinNeighborhood(oversize), /bounded/)
  const sparse = request(); delete (sparse.points as TwinSpatialPoint[])[0]; assert.throws(() => queryTwinNeighborhood(sparse), /dense|holes/)
  const time = request(); time.asOf = "2026-02-30T12:00:00.000Z"; assert.throws(() => queryTwinNeighborhood(time), /timestamps/)
})
