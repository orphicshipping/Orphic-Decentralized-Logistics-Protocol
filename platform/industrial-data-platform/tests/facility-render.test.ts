import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical, sha256 } from "../src/foundation/canonical"
import { facilityRenderRehearsalCases } from "../src/pilot/facility-render-rehearsal"
import { executeFacilityRender, FACILITY_RENDER_TRANSFORMATIONS } from "../src/scientific/facility-render"

type Request = { contract: string; tenantId: string; operationId: string; inputObservationIds: string[]; sourceObservationIds: string[]; conflictsWith: string[]; partial: boolean; frame: string; coordinateUnit: string; geometryCoverage: string; data: { rawObj: string; viewPlanes?: string[]; appearance?: { style: string | null; materials: { name: string; description: string | null; colour: string | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }[] } } }
type Receipt = { contract: string; inputDigest: string; contentDigest: string; tenantId: string; standing: string; authoritative: false; executionAuthorized: false; partial: boolean; status: string; sourceObservationIds: string[]; result: { meshProfile: { rawUtf8Digest: string; vertexCount: number; triangleCount: number; textureCoordinateCount: number; normalCount: number; totalTriangleArea: number; bounds: { min: number[]; max: number[] }; faces: { id: string; sourceLine: number; vertexIndices: number[]; materialName: string | null; normalIndices: (number | null)[] }[]; materialLibraries: string[]; unreferencedVertexIndices: number[]; physicalProperties: Record<string, null> }; views: { plane: string; axes: string[]; frame: string; coordinateUnit: string; bounds: { min: number[]; max: number[] }; segments: { id: string; from: number[]; to: number[]; sourceFaceIds: string[] }[] }[]; brief: { style: string | null; materials: { name: string; description: string | null; colour: string | null }[]; missingMaterialNames: string[] } | null; materialsInferred: false; geometryInvented: false } }
const PROFILE = "facility.obj-profile", RENDER = "facility.render-brief"
function fixture(id = PROFILE): Request { return facilityRenderRehearsalCases().find((item) => item.transformationId === id)!.payload as Request }
function run(input = fixture(), id = PROFILE): Receipt { return executeFacilityRender(id, input) as Receipt }
function near(a: number, b: number, tolerance = 1e-12): void { assert.ok(Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)), `${a} != ${b}`) }

test("rehearsals have no mutable aliases between methods or calls", () => {
  const first = facilityRenderRehearsalCases(), second = facilityRenderRehearsalCases()
  assert.deepEqual(first, second)
  ;(first[0].payload as Request).sourceObservationIds.push("mutation")
  assert.deepEqual(first[1], second[1]); assert.deepEqual(facilityRenderRehearsalCases(), second)
})

test("native OBJ profile has exact deterministic custody, no mutation and no material/height invention", () => {
  assert.deepEqual(Object.keys(FACILITY_RENDER_TRANSFORMATIONS), [PROFILE, RENDER])
  const input = fixture(), before = structuredClone(input), receipt = run(input)
  assert.deepEqual(input, before); assert.deepEqual(run(input), receipt)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.result.meshProfile.rawUtf8Digest, `sha256:${sha256(input.data.rawObj)}`)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.result.geometryInvented, false); assert.equal(receipt.result.materialsInferred, false)
  assert.ok(Object.values(receipt.result.meshProfile.physicalProperties).every((value) => value === null))
})

test("actual triangle geometry has analytically expected bounds, area and source line", () => {
  const result = run().result.meshProfile
  assert.equal(result.vertexCount, 3); assert.equal(result.triangleCount, 1); near(result.totalTriangleArea, 6)
  assert.deepEqual(result.bounds, { min: [0, 0, 0], max: [4, 3, 0] })
  assert.deepEqual(result.faces[0].vertexIndices, [1, 2, 3]); assert.equal(result.faces[0].sourceLine, 6)
  assert.equal(result.faces[0].materialName, "cladding")
})

test("orthographic views retain exact coordinates, frame, units and triangle edge identities", () => {
  const request = fixture(RENDER), result = run(request, RENDER).result
  assert.deepEqual(result.views.map((view) => view.plane), ["XY", "XZ", "YZ"])
  assert.deepEqual(result.views[0].bounds, { min: [0, 0], max: [4, 3] })
  assert.deepEqual(result.views[0].segments[0], { id: "edge-1-2", from: [0, 0], to: [4, 0], sourceFaceIds: ["face-1"] })
  assert.deepEqual(result.views[1].segments[2].from, [4, 0]); assert.deepEqual(result.views[1].segments[2].to, [0, 0])
  for (const view of result.views) { assert.equal(view.frame, request.frame); assert.equal(view.coordinateUnit, "m"); assert.equal(view.segments.length, 3) }
  assert.equal(result.brief!.style, "TECHNICAL"); assert.deepEqual(result.brief!.missingMaterialNames, [])
})

test("negative OBJ indices and supplied normal/texture references are interpreted at the face line", () => {
  const request = fixture(); request.data.rawObj = "v 0 0 0\nv 4 0 0\nv 0 3 0\nvt 0 0\nvt 1 0\nvt 0 1\nvn 0 0 1\nf -3/1/1 -2/2/1 -1/3/1\n"
  const p = run(request).result.meshProfile
  near(p.totalTriangleArea, 6); assert.equal(p.textureCoordinateCount, 3); assert.equal(p.normalCount, 1)
  assert.deepEqual(p.faces[0].vertexIndices, [1, 2, 3]); assert.deepEqual(p.faces[0].normalIndices, [1, 1, 1])
})

test("two faces share one projected edge without hidden line removal", () => {
  const request = fixture(RENDER); request.data.rawObj = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3\nf 1 3 4\n"
  const p = run(request, RENDER).result
  near(p.meshProfile.totalTriangleArea, 1); assert.equal(p.views[0].segments.length, 5)
  assert.deepEqual(p.views[0].segments.find((edge) => edge.id === "edge-1-3")!.sourceFaceIds, ["face-1", "face-2"])
})

test("unreferenced vertices, declared external libraries and unknown appearance stay visible", () => {
  const request = fixture(RENDER); request.data.rawObj += "v 9 9 9\nmtllib missing.mtl\n"; request.data.appearance!.style = null; request.data.appearance!.materials = []; request.inputObservationIds = [...request.sourceObservationIds]
  const p = run(request, RENDER); assert.equal(p.partial, true)
  assert.deepEqual(p.result.meshProfile.unreferencedVertexIndices, [4]); assert.deepEqual(p.result.meshProfile.materialLibraries, ["missing.mtl"])
  assert.deepEqual(p.result.brief!.missingMaterialNames, ["cladding"]); assert.equal(p.result.brief!.style, null)
  assert.equal(p.result.views[0].bounds.max[0], 9)
})

test("lineage is the exact union of geometry, material and conflict references, even unused declarations", () => {
  const request = fixture(RENDER); request.data.appearance!.materials.push({ name: "unused", description: null, colour: null, sourceObservationIds: ["obs-pilot-unused"], partial: true, conflictsWith: ["obs-pilot-conflict"] })
  assert.throws(() => run(request, RENDER))
  request.inputObservationIds.push("obs-pilot-unused", "obs-pilot-conflict")
  const p = run(request, RENDER); assert.equal(p.partial, true); assert.ok(p.sourceObservationIds.includes("obs-pilot-unused")); assert.ok(p.sourceObservationIds.includes("obs-pilot-conflict"))
})

test("source partiality and geometry coverage cannot become complete by projection", () => {
  for (const change of [(r: Request) => { r.partial = true }, (r: Request) => { r.geometryCoverage = "PARTIAL_OR_UNKNOWN" }, (r: Request) => { r.conflictsWith = ["obs-pilot-conflict"]; r.inputObservationIds.push("obs-pilot-conflict") }]) {
    const request = fixture(); change(request); assert.equal(run(request).partial, true)
  }
})

test("source bytes distinguish line endings and comments even when geometry agrees", () => {
  const first = fixture(), second = fixture(); second.data.rawObj = second.data.rawObj.replaceAll("\n", "\r\n")
  near(run(first).result.meshProfile.totalTriangleArea, run(second).result.meshProfile.totalTriangleArea)
  assert.notEqual(run(first).result.meshProfile.rawUtf8Digest, run(second).result.meshProfile.rawUtf8Digest)
})

test("unsupported geometry and ambiguous or invalid indices refuse instead of guessing", () => {
  for (const text of ["v 0 0 0 1\nv 1 0 0\nv 0 1 0\nf 1 2 3", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 2 3", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3 1", "curv 0 1 1 2", "v NaN 0 0", "v 1e-999 0 0", "v 0 0 0\nv 1 0 0\nv 2 0 0\nf 1 2 3", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1//1 2//1 3//1", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\nf 3 2 1"]) {
    const request = fixture(); request.data.rawObj = text; assert.throws(() => run(request), text)
  }
})

test("units and axes are explicit, distinct and never inferred from filenames or materials", () => {
  for (const change of [(r: Request) => { r.coordinateUnit = "degrees" }, (r: Request) => { r.frame = "" }, (r: Request) => { r.data.viewPlanes = ["XY", "XY"] }, (r: Request) => { r.data.viewPlanes = ["TOP"] }]) { const request = fixture(RENDER); change(request); assert.throws(() => run(request, RENDER)) }
})

test("strict JSON refuses authority, executable metadata, symbols, accessors, prototypes and sparse arrays", () => {
  const mutations = [(r: Request) => { Object.assign(r, { authoritative: true }) }, (r: Request) => { Object.assign(r.data, { tenantId: "foreign" }) }, (r: Request) => { r.data.appearance!.materials[0].description = undefined as unknown as string }, (r: Request) => { Object.defineProperty(r.data, "rawObj", { get: () => { throw Error("getter must not execute") } }) }, (r: Request) => { Object.setPrototypeOf(r.data, { anything: true }) }, (r: Request) => { delete r.data.viewPlanes![0] }, (r: Request) => { Object.assign(r.data.viewPlanes!, { extra: 1 }) }, (r: Request) => { Object.setPrototypeOf(r.data.viewPlanes!, null) }, (r: Request) => { Object.assign(r.data, { [Symbol("hidden")]: 1 }) }]
  for (const change of mutations) { const request = fixture(RENDER); change(request); assert.throws(() => run(request, RENDER)) }
})

test("OBJ bounds, unpaired Unicode and arithmetic underflow are refused", () => {
  for (const text of ["#".repeat(33 * 1024), "\ud800", "v 0 0 0\nv 1e-200 0 0\nv 0 1e-200 0\nf 1 2 3", "v 1e10 0 0", "\0v 1 2 3"]) { const request = fixture(); request.data.rawObj = text; assert.throws(() => run(request)) }
})
