import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"

export const FACILITY_RENDER_TRANSFORMATIONS = {
  "facility.obj-profile": { version: "facility.obj-profile.v1", entrypoint: "src/scientific/facility-render.ts", inputSchema: "facility.obj-profile.request.v1", outputSchema: "facility.obj-profile.receipt.v1" },
  "facility.render-brief": { version: "facility.render-brief.v1", entrypoint: "src/scientific/facility-render.ts", inputSchema: "facility.render-brief.request.v1", outputSchema: "facility.render-brief.receipt.v1" },
} as const

type Point = [number, number, number]
type Plane = "XY" | "XZ" | "YZ"
type Face = { id: string; sourceLine: number; vertexIndices: number[]; textureIndices: (number | null)[]; normalIndices: (number | null)[]; objectName: string | null; groups: string[]; materialName: string | null; smoothingGroup: string | null; area: number }
type Material = { name: string; description: string | null; colour: string | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type JsonObject = Record<string, unknown>

/** Bounded retained-OBJ geometry and view derivation; no file, URL, renderer or donor code is executed. */
export function executeFacilityRender(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(FACILITY_RENDER_TRANSFORMATIONS, id)) fail("Unknown facility rendering operation.")
  inspect(payload)
  if (Buffer.byteLength(canonical(payload), "utf8") > 58 * 1024) fail("Facility requests are bounded to 58 KiB.")
  const request = object(payload)
  exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "sourceObservationIds", "conflictsWith", "partial", "frame", "coordinateUnit", "geometryCoverage", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected facility contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId), frame = identity(request.frame)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid facility tenant identity.")
  if (!["m", "cm", "mm", "ft"].includes(request.coordinateUnit as string)) fail("Explicit Cartesian length unit required.")
  const coordinateUnit = request.coordinateUnit as string, input = identities(request.inputObservationIds), sources = identities(request.sourceObservationIds), conflicts = identities(request.conflictsWith, true)
  if (typeof request.partial !== "boolean" || !["DECLARED_COMPLETE", "PARTIAL_OR_UNKNOWN"].includes(request.geometryCoverage as string)) fail("Geometry partiality and coverage must be explicit.")
  const data = object(request.data), render = id === "facility.render-brief"
  exact(data, render ? ["rawObj", "viewPlanes", "appearance"] : ["rawObj"])
  const mesh = readObj(data.rawObj)
  const appearance = render ? readAppearance(data.appearance) : null
  const allSources = [...new Set([...sources, ...conflicts, ...appearance?.materials.flatMap((item) => [...item.sourceObservationIds, ...item.conflictsWith]) ?? []])].sort()
  if (canonical(input) !== canonical(allSources)) fail("Input lineage must exactly include geometry, appearance and conflict references, including unused declarations.")
  const planes = render ? list(data.viewPlanes, 1, 3).map((value) => { if (!["XY", "XZ", "YZ"].includes(value as string)) fail("Only explicitly selected XY, XZ or YZ orthographic planes are supported."); return value as Plane }) : []
  unique(planes)
  const referencedMaterials = [...new Set(mesh.faces.map((face) => face.materialName).filter((name): name is string => name !== null))].sort()
  const mapped = new Set(appearance?.materials.map((material) => material.name) ?? [])
  const missingMaterialNames = referencedMaterials.filter((name) => !mapped.has(name))
  const sourcePartial = request.partial || request.geometryCoverage !== "DECLARED_COMPLETE" || conflicts.length > 0
  const appearancePartial = appearance !== null && (appearance.style === null || mesh.faces.some((face) => face.materialName === null) || missingMaterialNames.length > 0 || appearance.materials.some((material) => material.description === null || material.colour === null || material.partial || material.conflictsWith.length > 0))
  const partial = sourcePartial || appearancePartial
  const meshProfile = { ...mesh, rawUtf8Digest: `sha256:${sha256(data.rawObj as string)}`, coordinateUnit, areaUnit: `${coordinateUnit}^2`, frame,
    physicalProperties: { wallMaterial: null, glazingType: null, ceilingHeight: null, loadCapacity: null },
    topologyCertified: false, selfIntersectionsChecked: false, externalMaterialLibrariesLoaded: false, materialsInferred: false,
  }
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: allSources,
    status: partial ? "PARTIAL" : "COMPUTED", partial, sourcePartial: request.partial, conflictsWith: conflicts,
    result: { method: "bounded-obj-triangle-profile-orthographic-wire-views.v1", meshProfile,
      brief: appearance === null ? null : { style: appearance.style, materials: appearance.materials, missingMaterialNames,
        geometryCoverage: request.geometryCoverage, materialPropertiesAreSourceDeclarations: true,
        unmappedFaceIds: mesh.faces.filter((face) => face.materialName === null || !mapped.has(face.materialName)).map((face) => face.id),
        generatedPhotograph: false, sourceMaterialsVerified: false, lightingSimulated: false },
      views: planes.map((plane) => project(mesh, plane, frame, coordinateUnit)), projection: "ORTHOGRAPHIC_ALL_TRIANGLE_EDGES_NO_OCCLUSION",
      geometryInvented: false, materialsInferred: false, geometryCoverage: request.geometryCoverage, coordinateConversionPerformed: false,
    },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Original bounded calculations over supplied retained OBJ triangle text, explicit units/frame, and declared appearance. No filesystem, external material library, URL, LLM, diffusion model or donor runtime is accessed.",
      "Only v, vt, vn, triangular f, o, g, usemtl, mtllib and s directives in the declared profile are accepted. Face indices resolve against records already seen. Unsupported geometry, homogeneous vertices, malformed or duplicate triangles and numerical degeneracy are refused, not repaired or triangulated.",
      "Bounds include all declared vertices, including unused vertices. Area is the sum of supplied triangle areas, not floor area or a union area. Self-intersections, overlaps, global orientation, watertightness and survey validity are not established; no volume or physical ceiling height is inferred.",
      "Orthographic output contains every unique triangle edge without occlusion or perspective; collapsed projected edges are retained. Appearance and coverage remain source declarations. No image, BIM/IFC import, photorealism, architectural safety, construction admission, actual material or equipment authority is established.",
    ],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function readObj(value: unknown) {
  if (typeof value !== "string" || value.length === 0 || Buffer.byteLength(value, "utf8") > 32 * 1024 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) fail("OBJ must be one to 32 KiB of explicit UTF-8 text without control bytes.")
  unicode(value)
  const lines = value.split(/\r?\n/); if (lines.length > 2048 || value.includes("\r") && lines.some((line) => line.includes("\r"))) fail("OBJ uses at most 2048 LF or CRLF lines.")
  const vertices: Point[] = [], textures: number[][] = [], normals: Point[] = [], faces: Face[] = [], libraries: string[] = [], faceKeys = new Set<string>()
  let objectName: string | null = null, groups: string[] = [], materialName: string | null = null, smoothingGroup: string | null = null
  for (const [offset, rawLine] of lines.entries()) {
    const tokens = rawLine.split("#", 1)[0].trim().split(/\s+/), directive = tokens.shift()!
    if (!directive) continue
    if (directive === "v") { if (tokens.length !== 3 || vertices.length >= 128) fail("OBJ profile allows at most128 three-coordinate vertices."); vertices.push(tokens.map(coordinate) as Point) }
    else if (directive === "vt") { if (tokens.length < 2 || tokens.length > 3 || textures.length >= 128) fail("OBJ texture coordinates require two or three finite components, at most128 records."); textures.push(tokens.map(coordinate)) }
    else if (directive === "vn") { if (tokens.length !== 3 || normals.length >= 128) fail("OBJ normals require three finite components, at most128 records."); const normal = tokens.map(coordinate) as Point; if (Math.hypot(...normal) === 0) fail("A supplied OBJ normal cannot be zero."); normals.push(normal) }
    else if (directive === "f") {
      if (tokens.length !== 3 || faces.length >= 128) fail("OBJ profile accepts at most128 triangular faces, without automatic triangulation.")
      const refs = tokens.map((token) => reference(token, vertices.length, textures.length, normals.length)), indices = refs.map((ref) => ref[0]!)
      unique(indices)
      const key = [...indices].sort((a, b) => a - b).join(":"); if (faceKeys.has(key)) fail("Duplicate or reversed triangle has ambiguous area support."); faceKeys.add(key)
      const a = difference(vertices[indices[1] - 1], vertices[indices[0] - 1]), b = difference(vertices[indices[2] - 1], vertices[indices[0] - 1]), scale = Math.max(Math.hypot(...a), Math.hypot(...b))
      if (scale === 0) fail("Degenerate OBJ triangle.")
      const x = a.map((n) => divide(n, scale)), y = b.map((n) => divide(n, scale)), cross = [checked(product(x[1], y[2]) - product(x[2], y[1])), checked(product(x[2], y[0]) - product(x[0], y[2])), checked(product(x[0], y[1]) - product(x[1], y[0]))]
      const norm = Math.hypot(...cross); if (norm <= 1e-12) fail("OBJ triangle is degenerate or below the declared relative-area conditioning bound.")
      faces.push({ id: `face-${faces.length + 1}`, sourceLine: offset + 1, vertexIndices: indices, textureIndices: refs.map((ref) => ref[1]), normalIndices: refs.map((ref) => ref[2]), objectName, groups: [...groups], materialName, smoothingGroup, area: product(product(scale, scale), norm / 2) })
    } else if (["o", "usemtl", "s"].includes(directive)) {
      if (tokens.length !== 1) fail("OBJ object/material/smoothing directive requires one bounded token.")
      if (directive === "o") objectName = identity(tokens[0])
      else if (directive === "usemtl") materialName = identity(tokens[0])
      else { if (!/^(?:off|on|0|[1-9][0-9]{0,8})$/.test(tokens[0])) fail("Invalid smoothing group declaration."); smoothingGroup = tokens[0] }
    } else if (directive === "g") { groups = tokens.map(identity); if (groups.length > 8) fail("At most8 explicit groups per face."); unique(groups) }
    else if (directive === "mtllib") { if (tokens.length < 1 || tokens.length > 8 || libraries.length + tokens.length > 16) fail("Bounded material library declarations required."); for (const token of tokens) { if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(token)) fail("Material library declaration is a filename only, never a fetched path or URL."); libraries.push(token) } }
    else fail("Unsupported OBJ directive; no geometry or semantics are silently dropped.")
  }
  if (vertices.length < 3 || faces.length === 0) fail("At least one actual supported triangle is required.")
  const referenced = new Set(faces.flatMap((face) => face.vertexIndices))
  return { vertexCount: vertices.length, triangleCount: faces.length, textureCoordinateCount: textures.length, normalCount: normals.length,
    vertices, textureCoordinates: textures, normals, faces, bounds: bounds(vertices), totalTriangleArea: faces.reduce((sum, face) => checked(sum + face.area), 0), materialLibraries: [...new Set(libraries)].sort(),
    unreferencedVertexIndices: vertices.flatMap((_, i) => referenced.has(i + 1) ? [] : [i + 1]), vertexIndexConvention: "ONE_BASED_DECLARED_OBJ_ORDER", sourceLineCount: lines.length,
  }
}

function reference(token: string, vertexCount: number, textureCount: number, normalCount: number): [number, number | null, number | null] {
  const parts = token.split("/")
  if (parts.length > 3 || !parts[0] || parts.length === 2 && !parts[1] || parts.length === 3 && !parts[2]) fail("Unsupported OBJ face reference.")
  const index = (text: string, count: number): number => { if (!/^-?[1-9][0-9]{0,7}$/.test(text)) fail("OBJ indices must be nonzero bounded integers."); const raw = Number(text), result = raw > 0 ? raw : count + raw + 1; if (result < 1 || result > count) fail("OBJ index has no preceding declared record."); return result }
  return [index(parts[0], vertexCount), parts.length > 1 && parts[1] !== "" ? index(parts[1], textureCount) : null, parts.length === 3 ? index(parts[2], normalCount) : null]
}

function readAppearance(value: unknown): { style: string | null; materials: Material[] } {
  const item = object(value); exact(item, ["style", "materials"])
  if (item.style !== null && !["TECHNICAL", "DAYLIGHT", "NIGHT"].includes(item.style as string)) fail("Appearance style must be explicit or unknown.")
  const materials = list(item.materials, 0, 32).map((value): Material => {
    const m = object(value); exact(m, ["name", "description", "colour", "sourceObservationIds", "partial", "conflictsWith"])
    if (m.description !== null && (typeof m.description !== "string" || m.description.trim().length === 0 || m.description.length > 256 || /[\r\n<>]/.test(m.description))) fail("Material description is bounded declared text or unknown.")
    if (m.colour !== null && (typeof m.colour !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(m.colour))) fail("Colour is explicit RGB hex or unknown.")
    if (typeof m.partial !== "boolean") fail("Material partiality must be explicit.")
    return { name: identity(m.name), description: m.description as string | null, colour: m.colour as string | null, sourceObservationIds: identities(m.sourceObservationIds), partial: m.partial, conflictsWith: identities(m.conflictsWith, true) }
  }); unique(materials.map((material) => material.name))
  return { style: item.style as string | null, materials }
}

function project(mesh: ReturnType<typeof readObj>, plane: Plane, frame: string, coordinateUnit: string) {
  const indices = plane === "XY" ? [0, 1] : plane === "XZ" ? [0, 2] : [1, 2], axisNames = ["x", "y", "z"], points = mesh.vertices.map((vertex) => indices.map((index) => vertex[index]))
  const edges = new Map<string, { a: number; b: number; faceIds: string[] }>()
  for (const face of mesh.faces) for (let k = 0; k < 3; k++) {
    const [a, b] = [face.vertexIndices[k], face.vertexIndices[(k + 1) % 3]].sort((a, b) => a - b), key = `${a}:${b}`, edge = edges.get(key) ?? { a, b, faceIds: [] }
    edge.faceIds.push(face.id); edges.set(key, edge)
  }
  return { id: `view-${plane.toLowerCase()}`, plane, axes: indices.map((index) => axisNames[index]), frame, coordinateUnit, bounds: bounds(points), segments: [...edges.values()].sort((a, b) => a.a - b.a || a.b - b.b).map((edge) => ({ id: `edge-${edge.a}-${edge.b}`, from: points[edge.a - 1], to: points[edge.b - 1], sourceFaceIds: edge.faceIds })) }
}

function coordinate(text: string): number { if (text.length > 64 || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) fail("OBJ coordinate is not an explicit finite decimal."); const n = Number(text); if (!Number.isFinite(n) || Math.abs(n) > 1e9 || n === 0 && /[1-9]/.test(text.split(/[eE]/)[0])) fail("OBJ coordinate overflow, underflow or magnitude bound exceeded."); return n }
function bounds(points: number[][]) { return { min: points[0].map((_, i) => Math.min(...points.map((point) => point[i]))), max: points[0].map((_, i) => Math.max(...points.map((point) => point[i]))) } }
function difference(a: Point, b: Point): Point { return a.map((n, i) => checked(n - b[i])) as Point }
function checked(n: number): number { if (!Number.isFinite(n)) fail("Nonfinite facility arithmetic."); return n }
function product(a: number, b: number): number { const result = checked(a * b); if (a !== 0 && b !== 0 && result === 0) fail("Facility product underflow."); return result }
function divide(a: number, b: number): number { const result = checked(a / b); if (a !== 0 && result === 0) fail("Facility quotient underflow."); return result }
function object(value: unknown): JsonObject { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain facility JSON object required."); return value as JsonObject }
function exact(value: JsonObject, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing facility field.") }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Stable bounded facility identity required."); return value }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Facility collection exceeds declared bounds."); return value }
function identities(value: unknown, empty = false): string[] { const result = list(value, empty ? 0 : 1, 256).map(identity); unique(result); return result.sort() }
function unique(values: unknown[]): void { if (new Set(values).size !== values.length) fail("Duplicate facility identity, index or selected view.") }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("facility-render-invalid", message) }
function unicode(value: string): void { for (let i = 0; i < value.length; i++) { const n = value.charCodeAt(i); if (n >= 0xd800 && n <= 0xdbff) { const low = value.charCodeAt(++i); if (!(low >= 0xdc00 && low <= 0xdfff)) fail("Unpaired Unicode surrogate in facility text.") } else if (n >= 0xdc00 && n <= 0xdfff) fail("Unpaired Unicode surrogate in facility text.") } }
function inspect(value: unknown): void {
  let count = 0; const active = new Set<object>()
  const visit = (x: unknown, depth: number): void => {
    if (++count > 32_768 || depth > 24) fail("Facility JSON exceeds node/depth bounds.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite facility JSON."); return }
    if (typeof x === "string") { if (x.length > 32 * 1024) fail("Oversized facility text."); unicode(x); return }
    if (!x || typeof x !== "object" || active.has(x)) fail("Only finite acyclic facility JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("No accessors or symbols in facility JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense standard arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Plain enumerable objects required.")
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("Unsafe facility JSON key.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "sourceMaterialsVerified", "generatedPhotograph"].includes(key) && descriptor.value !== false) fail("Authority/verification grants prohibited.")
      if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Admission claims prohibited.")
      if (key === "tenantId" && depth !== 0) fail("Nested facility tenant claims prohibited.")
    }
    active.add(x); for (const descriptor of Object.values(descriptors)) visit(descriptor.value, depth + 1); active.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 512 * 1024) fail("Facility JSON exceeds512KiB.")
}
