import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { manifoldGeometryRehearsalCases } from "../src/pilot/manifold-geometry-rehearsal"
import { executeManifoldGeometry, MANIFOLD_GEOMETRY_TRANSFORMATIONS } from "../src/scientific/manifold-geometry"

type Request = { contract: string; tenantId: string; operationId: string; frame: string; coordinateUnit: string; scalarUnit: string; partial: boolean; inputObservationIds: string[]; sourceObservationIds: string[]; conflictsWith: string[]; support: { meshId: string; coverage: string }; data: { vertices: { id: string; position: number[]; scalar: number | null }[]; faces: { id: string; vertexIds: string[] }[] } }
const ID = "geometry.mesh-differential"
function fixture(): Request { return structuredClone(manifoldGeometryRehearsalCases()[0].payload) as Request }
function run(input = fixture()) { return executeManifoldGeometry(ID, input) }
function near(a: number, b: number, tolerance = 1e-11): void { assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} differs from ${b}`) }
function vectorNear(a: number[], b: number[]): void { assert.equal(a.length, b.length); a.forEach((x, i) => near(x, b[i])) }

test("native mesh differential has deterministic exact custody without authority or input mutation", () => {
  assert.deepEqual(Object.keys(MANIFOLD_GEOMETRY_TRANSFORMATIONS), [ID])
  const input = fixture(), before = structuredClone(input), receipt = run(input)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(input, before); assert.deepEqual(run(input), receipt)
  assert.deepEqual(receipt.sourceObservationIds, [...input.sourceObservationIds].sort())
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.result.valuesImputed, false)
  assert.equal(receipt.result.uncertaintyPropagated, false); assert.equal(receipt.result.convergenceEstablished, false)
})

test("right triangle reproduces analytic affine gradient, barycentric area and weak boundary rows", () => {
  const receipt = run(), result = receipt.result
  assert.equal(receipt.status, "COMPUTED"); assert.equal(receipt.partial, false)
  near(result.totalArea, 0.5); vectorNear(result.faces[0].gradient!, [1, 2, 0]); near(result.faces[0].gradientNorm!, Math.sqrt(5))
  vectorNear(result.vertices.map((v) => v.barycentricArea), [1 / 6, 1 / 6, 1 / 6])
  vectorNear(result.vertices.map((v) => v.laplacian!), [9, -3, -6]); assert.ok(result.vertices.every((v) => v.boundary))
  near(result.triangleDirichletEnergy!, 2.5); near(result.edgeDirichletEnergy!, 2.5); near(result.energyIdentityResidual!, 0); near(result.areaWeightedLaplacianSum!, 0)
  assert.match(result.boundaryInterpretation, /not pointwise continuum/); assert.equal(result.boundaryEdgeCount, 3)
})

test("a constant scalar field gives exactly zero gradient, energy and Laplacian", () => {
  const input = fixture(); input.data.vertices.forEach((v) => { v.scalar = 42 })
  const result = run(input).result
  vectorNear(result.faces[0].gradient!, [0, 0, 0]); assert.equal(result.triangleDirichletEnergy, 0)
  assert.deepEqual(result.vertices.map((v) => v.laplacian), [0, 0, 0])
})

test("rigid transforms and face winding preserve intrinsic values and transform gradients", () => {
  const input = fixture(); input.data.vertices[2].position = [0, 0, 1]; input.data.vertices.forEach((v) => { v.position = v.position.map((n) => n + 1e6) })
  const first = run(input).result; vectorNear(first.faces[0].gradient!, [1, 0, 2])
  input.data.faces[0].vertexIds.reverse(); const reversed = run(input).result
  vectorNear(reversed.faces[0].gradient!, [1, 0, 2]); vectorNear(reversed.vertices.map((v) => v.laplacian!), first.vertices.map((v) => v.laplacian!))
  near(reversed.totalArea, first.totalArea); near(reversed.triangleDirichletEnergy!, first.triangleDirichletEnergy!)
})

test("coordinate scaling changes areas, gradients and Laplacian with explicit dimensional powers", () => {
  const input = fixture(); input.scalarUnit = "kg/m3"; const original = run(input).result
  input.data.vertices.forEach((v) => { v.position = v.position.map((n) => 2 * n) })
  const result = run(input).result; near(result.totalArea, 4 * original.totalArea)
  vectorNear(result.faces[0].gradient!, [0.5, 1, 0]); vectorNear(result.vertices.map((v) => v.laplacian!), original.vertices.map((v) => v.laplacian! / 4))
  near(result.triangleDirichletEnergy!, original.triangleDirichletEnergy!); assert.equal(result.units.laplacian, "kg/m3/m^2")
})

test("closed regular tetrahedron has no boundary and a known coordinate eigenfunction", () => {
  const input = fixture(), points = [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]]
  input.data.vertices = points.map((position, i) => ({ id: `p${i}`, position, scalar: position[0] }))
  input.data.faces = [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]].map((indices, i) => ({ id: `f${i}`, vertexIds: indices.map((j) => `p${j}`) }))
  const result = run(input).result; assert.equal(result.boundaryEdgeCount, 0); assert.ok(result.vertices.every((v) => !v.boundary))
  result.vertices.forEach((v, i) => near(v.laplacian!, -2 / 3 * points[i][0]))
  near(result.totalArea, 8 * Math.sqrt(3)); near(result.energyIdentityResidual!, 0); near(result.areaWeightedLaplacianSum!, 0)
})

test("missing scalar support propagates only through nonzero stencil dependencies without filling", () => {
  const input = fixture(); input.data.vertices[2].scalar = null
  const receipt = run(input), result = receipt.result
  assert.equal(receipt.status, "PARTIAL"); assert.equal(result.faces[0].gradient, null); assert.equal(result.triangleDirichletEnergy, null)
  assert.equal(result.vertices[0].laplacian, null); assert.equal(result.vertices[0].reason, "MISSING_ONE_RING_SCALAR")
  assert.deepEqual(result.vertices[0].missingScalarVertexIds, ["c"])
  near(result.vertices[1].laplacian!, -3) // Opposite the right angle, b-c's exact cotangent weight is zero.
  assert.equal(result.vertices[2].scalar, null); assert.equal(result.vertices[2].laplacian, null); assert.equal(result.areaWeightedLaplacianSum, null)
})

test("declared partial, unknown coverage and explicit conflicts remain partial with full lineage", () => {
  for (const change of [(r: Request) => { r.partial = true }, (r: Request) => { r.support.coverage = "UNKNOWN" }, (r: Request) => { r.support.coverage = "PARTIAL" }, (r: Request) => { r.conflictsWith = ["obs-conflicting-mesh"]; r.inputObservationIds.push("obs-conflicting-mesh") }]) {
    const input = fixture(); change(input); const receipt = run(input); assert.equal(receipt.partial, true); assert.equal(receipt.status, "PARTIAL")
    assert.deepEqual(receipt.sourceObservationIds, [...new Set([...input.sourceObservationIds, ...input.conflictsWith])].sort())
    assert.equal(receipt.result.faces[0].status, "COMPUTED")
  }
})

test("isolated supplied vertices remain visible but have no invented differential estimate", () => {
  const input = fixture(); input.data.vertices.push({ id: "isolated", position: [10, 10, 10], scalar: 20 })
  const receipt = run(input), vertex = receipt.result.vertices[3]
  assert.equal(receipt.partial, true); assert.equal(vertex.laplacian, null); assert.equal(vertex.barycentricArea, 0); assert.equal(vertex.reason, "NO_INCIDENT_TRIANGLES")
})

test("obtuse geometry retains negative cotangent weights instead of claiming a monotone stencil", () => {
  const input = fixture(); input.data.vertices[2].position = [0.2, 0.1, 0]
  input.data.vertices[2].scalar = 0.4 // f=x+2y
  const result = run(input).result; assert.ok(result.negativeWeightCount > 0)
  vectorNear(result.faces[0].gradient!, [1, 2, 0]); near(result.triangleDirichletEnergy!, 0.25); near(result.energyIdentityResidual!, 0)
})

test("triangle duplicates, unknown corners, repeated corners and degenerate geometry are refused", () => {
  const changes = [(r: Request) => { r.data.faces.push({ id: "duplicate", vertexIds: ["c", "b", "a"] }) }, (r: Request) => { r.data.faces[0].vertexIds[2] = "unknown" }, (r: Request) => { r.data.faces[0].vertexIds[2] = "b" }, (r: Request) => { r.data.vertices[2].position = [2, 0, 0] }, (r: Request) => { r.data.vertices[2].position = [0, 1e-8, 0] }]
  for (const change of changes) { const input = fixture(); change(input); assert.throws(() => run(input)) }
})

test("nonmanifold edges and disconnected bow-tie vertex links are refused", () => {
  const edge = fixture(); edge.data.vertices.push({ id: "d", position: [0, -1, 0], scalar: 0 }, { id: "e", position: [0, 0, 1], scalar: 0 })
  edge.data.faces.push({ id: "f1", vertexIds: ["a", "b", "d"] }, { id: "f2", vertexIds: ["a", "b", "e"] }); assert.throws(() => run(edge), /Nonmanifold edge/)
  const bow = fixture(); bow.data.vertices.push({ id: "d", position: [-1, 0, 0], scalar: 0 }, { id: "e", position: [0, -1, 0], scalar: 0 }); bow.data.faces.push({ id: "f1", vertexIds: ["a", "d", "e"] })
  assert.throws(() => run(bow), /Nonmanifold vertex/)
})

test("identity, schema, lineage, numerical and size constraints fail closed", () => {
  const changes = [(r: Request) => { r.tenantId = "bad tenant" }, (r: Request) => { r.contract = "wrong" }, (r: Request) => { r.frame = "" }, (r: Request) => { r.coordinateUnit = "degrees" }, (r: Request) => { r.scalarUnit = "" }, (r: Request) => { r.inputObservationIds.pop() }, (r: Request) => { r.sourceObservationIds.push(r.sourceObservationIds[0]) }, (r: Request) => { r.support.coverage = "accepted" }, (r: Request) => { r.data.vertices[0].scalar = NaN }, (r: Request) => { r.data.vertices[0].position[0] = Infinity }, (r: Request) => { r.data.vertices[0].position[0] = 1e8 }, (r: Request) => { r.data.vertices[0].scalar = 1e10 }, (r: Request) => { r.data.vertices = Array.from({ length: 33 }, (_, i) => ({ id: `p${i}`, position: [i, 0, 0], scalar: i })) }]
  for (const change of changes) { const input = fixture(); change(input); assert.throws(() => run(input)) }
  assert.throws(() => executeManifoldGeometry("geometry.unknown", fixture()))
})

test("non-JSON and nested authority data cannot cross the scientific boundary", () => {
  const values = [undefined, new Date(), Object.assign(fixture(), { unexpected: true }), Object.assign(fixture(), { authoritative: true })]
  for (const value of values) assert.throws(() => executeManifoldGeometry(ID, value))
  const sparse = fixture(); delete sparse.data.vertices[1]; assert.throws(() => run(sparse))
  const custom = fixture(); Object.setPrototypeOf(custom.data.vertices, {}); assert.throws(() => run(custom))
  const getter = fixture(); let invoked = false; Object.defineProperty(getter.data, "extra", { enumerable: true, get() { invoked = true; return true } }); assert.throws(() => run(getter)); assert.equal(invoked, false)
  const cycle = fixture() as unknown as Record<string, unknown>; cycle.self = cycle; assert.throws(() => executeManifoldGeometry(ID, cycle))
})

test("nonzero arithmetic underflow is refused rather than reported as a flat field", () => {
  const input = fixture(); input.data.vertices[1].scalar = Number.MIN_VALUE; input.data.vertices[2].scalar = 0
  assert.throws(() => run(input), /underflow/)
})
