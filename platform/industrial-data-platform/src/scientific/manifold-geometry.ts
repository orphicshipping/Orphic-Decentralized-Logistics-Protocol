import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const MANIFOLD_GEOMETRY_TRANSFORMATIONS = {
  "geometry.mesh-differential": {
    version: "geometry.mesh-differential.v1", entrypoint: "src/scientific/manifold-geometry.ts",
    inputSchema: "geometry.mesh-differential.request.v1", outputSchema: "geometry.mesh-differential.receipt.v1",
  },
} as const

type Point = [number, number, number]
type Vertex = { id: string; position: Point; scalar: number | null }
type Face = { id: string; indices: number[] }
type Edge = { a: number; b: number; weight: number; faceIds: string[] }

/** Original finite-element reference; no donor process, mesh package or remote service is invoked. */
export function executeManifoldGeometry(id: string, payload: unknown) {
  if (!Object.hasOwn(MANIFOLD_GEOMETRY_TRANSFORMATIONS, id)) fail("Unknown manifold geometry operation.")
  inspect(payload)
  const request = object(payload)
  exact(request, ["contract", "tenantId", "operationId", "frame", "coordinateUnit", "scalarUnit", "partial", "inputObservationIds", "sourceObservationIds", "conflictsWith", "support", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected mesh differential request contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId), frame = identity(request.frame)
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId)) fail("Invalid tenant identity.")
  if (!["m", "mm", "normalized_length"].includes(request.coordinateUnit as string)) fail("Explicit supported coordinate unit required; no conversion is inferred.")
  const coordinateUnit = request.coordinateUnit as string, scalarUnit = unitLabel(request.scalarUnit)
  if (typeof request.partial !== "boolean") fail("Source partiality must be explicit.")
  const input = references(request.inputObservationIds), sources = references(request.sourceObservationIds), conflicts = references(request.conflictsWith, true)
  const allReferences = [...new Set([...sources, ...conflicts])].sort()
  if (canonical(input) !== canonical(allReferences)) fail("Input lineage must equal the complete source/conflict reference union.")
  const support = object(request.support); exact(support, ["meshId", "coverage"])
  identity(support.meshId)
  if (!["PARTIAL", "UNKNOWN", "DECLARED_COMPLETE"].includes(support.coverage as string)) fail("Explicit mesh-support coverage required.")
  const data = object(request.data); exact(data, ["vertices", "faces"])
  const vertices: Vertex[] = list(data.vertices, 3, 32).map((value) => {
    const v = object(value); exact(v, ["id", "position", "scalar"])
    return { id: identity(v.id), position: list(v.position, 3, 3).map((x) => finite(x, 1e7)) as Point, scalar: v.scalar === null ? null : finite(v.scalar, 1e9) }
  })
  unique(vertices.map((v) => v.id), "vertex identity")
  const vertexMap = new Map(vertices.map((v, i) => [v.id, i]))
  const faces: Face[] = list(data.faces, 1, 64).map((value) => {
    const f = object(value); exact(f, ["id", "vertexIds"])
    const ids = list(f.vertexIds, 3, 3).map(identity); unique(ids, "triangle corner")
    const indices = ids.map((key) => { const i = vertexMap.get(key); if (i === undefined) fail("Triangle refers to an undeclared vertex."); return i })
    return { id: identity(f.id), indices }
  })
  unique(faces.map((f) => f.id), "face identity")
  unique(faces.map((f) => [...f.indices].sort((a, b) => a - b).join(":")), "unoriented triangle")
  const edges = new Map<string, Edge>(), areas = vertices.map(() => 0), incidentFaces = vertices.map(() => [] as Face[])
  const faceResults = faces.map((face) => {
    const [a, b, c] = face.indices, e1 = difference(vertices[b].position, vertices[a].position), e2 = difference(vertices[c].position, vertices[a].position)
    const lengths = [norm(e1), norm(e2), norm(difference(vertices[c].position, vertices[b].position))]
    const longestSquared = product(Math.max(...lengths), Math.max(...lengths)), normal = cross(e1, e2), twiceArea = norm(normal)
    if (Math.min(...lengths) < 1e-6 || !(twiceArea > product(1e-12, longestSquared))) fail("Triangle has a short edge, zero area or numerically ill-conditioned shape; no repair is inferred.")
    const area = quotient(twiceArea, 2), unitNormal = normal.map((x) => quotient(x, twiceArea)) as Point
    for (const i of face.indices) { areas[i] = checked(areas[i] + area / 3); incidentFaces[i].push(face) }
    for (let k = 0; k < 3; k++) {
      const i = face.indices[(k + 1) % 3], j = face.indices[(k + 2) % 3], opposite = face.indices[k]
      const weight = quotient(dot(difference(vertices[i].position, vertices[opposite].position), difference(vertices[j].position, vertices[opposite].position)), product(2, twiceArea))
      const low = Math.min(i, j), high = Math.max(i, j), key = `${low}:${high}`, edge = edges.get(key) ?? { a: low, b: high, weight: 0, faceIds: [] }
      edge.weight = checked(edge.weight + weight); edge.faceIds.push(face.id)
      if (edge.faceIds.length > 2) fail("Nonmanifold edge has more than two incident triangles.")
      edges.set(key, edge)
    }
    const scalar = face.indices.map((i) => vertices[i].scalar)
    if (scalar.some((x) => x === null)) return { id: face.id, vertexIds: face.indices.map((i) => vertices[i].id), area, gradient: null, gradientNorm: null, dirichletEnergy: null, status: "HELD_MISSING_SCALAR" as const }
    const [f0, f1, f2] = scalar as number[], basis1 = cross(e2, unitNormal), basis2 = cross(unitNormal, e1)
    const gradient = basis1.map((x, i) => quotient(checked(product(f1 - f0, x) + product(f2 - f0, basis2[i])), twiceArea))
    const gradientNorm = norm(gradient), dirichletEnergy = product(area, dot(gradient, gradient))
    return { id: face.id, vertexIds: face.indices.map((i) => vertices[i].id), area, gradient, gradientNorm, dirichletEnergy, status: "COMPUTED" as const }
  })
  // A connected path/cycle link distinguishes a manifold vertex from a bow-tie.
  vertices.forEach((_, center) => checkVertexLink(center, incidentFaces[center]))
  const orderedEdges = [...edges.values()].sort((left, right) => vertices[left.a].id.localeCompare(vertices[right.a].id, "en") || vertices[left.b].id.localeCompare(vertices[right.b].id, "en"))
  const neighbors = vertices.map(() => [] as { other: number; weight: number }[]), boundary = new Set<number>()
  for (const edge of orderedEdges) {
    neighbors[edge.a].push({ other: edge.b, weight: edge.weight }); neighbors[edge.b].push({ other: edge.a, weight: edge.weight })
    if (edge.faceIds.length === 1) { boundary.add(edge.a); boundary.add(edge.b) }
  }
  const vertexResults = vertices.map((vertex, i) => {
    const required = [i, ...neighbors[i].filter((n) => n.weight !== 0).map((n) => n.other)], missing = [...new Set(required.filter((j) => vertices[j].scalar === null))].map((j) => vertices[j].id).sort()
    const reason = areas[i] === 0 ? "NO_INCIDENT_TRIANGLES" : missing.length ? "MISSING_ONE_RING_SCALAR" : null
    const flux = reason === null ? sum(neighbors[i].filter((n) => n.weight !== 0).map((n) => product(n.weight, vertices[n.other].scalar! - vertex.scalar!))) : null
    return { id: vertex.id, scalar: vertex.scalar, barycentricArea: areas[i], boundary: boundary.has(i), laplacian: flux === null ? null : quotient(flux, areas[i]), status: reason === null ? "COMPUTED" : "HELD", reason, missingScalarVertexIds: missing }
  })
  const completeScalar = vertices.every((v) => v.scalar !== null), totalArea = sum(faceResults.map((f) => f.area))
  const triangleEnergy = faceResults.some((f) => f.dirichletEnergy === null) ? null : sum(faceResults.map((f) => f.dirichletEnergy!))
  const edgeEnergy = completeScalar ? sum(orderedEdges.map((edge) => product(edge.weight, product(vertices[edge.a].scalar! - vertices[edge.b].scalar!, vertices[edge.a].scalar! - vertices[edge.b].scalar!)))) : null
  const partial = request.partial || support.coverage !== "DECLARED_COMPLETE" || conflicts.length > 0 || vertexResults.some((v) => v.status !== "COMPUTED")
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: allReferences,
    frame, coordinateUnit, scalarUnit, support, sourcePartial: request.partial, conflictsWith: conflicts, status: partial ? "PARTIAL" : "COMPUTED", partial,
    result: {
      method: "piecewise-linear-triangle-gradient-cotangent-laplacian-barycentric-mass", vertices: vertexResults, faces: faceResults,
      edges: orderedEdges.map((edge) => ({ vertexIds: [vertices[edge.a].id, vertices[edge.b].id], cotangentWeight: edge.weight, incidentFaceIds: [...edge.faceIds].sort(), boundary: edge.faceIds.length === 1 })),
      totalArea, triangleDirichletEnergy: triangleEnergy, edgeDirichletEnergy: edgeEnergy,
      energyIdentityResidual: triangleEnergy === null || edgeEnergy === null ? null : checked(triangleEnergy - edgeEnergy),
      areaWeightedLaplacianSum: vertexResults.every((v) => v.laplacian !== null) ? sum(vertexResults.map((v) => product(v.barycentricArea, v.laplacian!))) : null,
      units: { area: `${coordinateUnit}^2`, gradient: `${scalarUnit}/${coordinateUnit}`, laplacian: `${scalarUnit}/${coordinateUnit}^2`, dirichletEnergy: `${scalarUnit}^2` },
      laplacianConvention: "sum_j(w_ij*(f_j-f_i))/barycentricArea_i; w_ij=0.5*sum_opposite(cot(angle))",
      boundaryInterpretation: "natural weak-form boundary rows include boundary flux; they are not pointwise continuum Laplacians",
      negativeWeightCount: orderedEdges.filter((edge) => edge.weight < 0).length,
      boundaryEdgeCount: orderedEdges.filter((edge) => edge.faceIds.length === 1).length,
      vertexLinkManifoldnessChecked: true, selfIntersectionsChecked: false, globalOrientationEstablished: false,
      continuousSurfaceInferred: false, convergenceEstablished: false, valuesImputed: false, uncertaintyPropagated: false, boundaryConditionsImposed: false,
    },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "A bounded original binary64 discrete differential reference over supplied mesh and scalar values, not execution of or equivalence to the unavailable uploaded manifold project.",
      "Declared mesh/frame/coverage and source references do not establish physical terrain, calibrated measurements, accepted state, a continuous manifold or an executable route.",
      "Cotan weights can be negative on obtuse triangles. No Delaunay repair, monotonicity, smoothing, interpolation, inferred missing values, boundary condition, uncertainty model or resolution convergence is supplied.",
      "Open-boundary values are variational boundary rows, not continuum interior estimates; isolated vertices and missing required scalar supports remain held. Nonzero arithmetic overflow/underflow is refused.",
    ],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function checkVertexLink(center: number, faces: Face[]): void {
  if (!faces.length) return
  const adjacency = new Map<number, Set<number>>()
  for (const face of faces) {
    const [a, b] = face.indices.filter((i) => i !== center)
    if (!adjacency.has(a)) adjacency.set(a, new Set()); if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)!.add(b); adjacency.get(b)!.add(a)
  }
  const visited = new Set<number>(), pending = [[...adjacency.keys()][0]]
  while (pending.length) { const v = pending.pop()!; if (visited.has(v)) continue; visited.add(v); pending.push(...adjacency.get(v)!) }
  const degrees = [...adjacency.values()].map((neighbors) => neighbors.size), ends = degrees.filter((d) => d === 1).length
  if (visited.size !== adjacency.size || degrees.some((d) => d < 1 || d > 2) || ends !== 0 && ends !== 2) fail("Nonmanifold vertex link is neither a single path nor a single cycle.")
}
function difference(a: Point, b: Point): Point { return a.map((x, i) => checked(x - b[i])) as Point }
function cross(a: Point, b: Point): Point { return [checked(product(a[1], b[2]) - product(a[2], b[1])), checked(product(a[2], b[0]) - product(a[0], b[2])), checked(product(a[0], b[1]) - product(a[1], b[0]))] }
function dot(a: number[], b: number[]): number { return sum(a.map((x, i) => product(x, b[i]))) }
function norm(a: number[]): number { return checked(Math.hypot(...a)) }
function sum(values: number[]): number { let out = 0, correction = 0; for (const value of values) { const y = value - correction, next = checked(out + y); correction = next - out - y; out = next } return out }
function checked(n: number): number { if (!Number.isFinite(n)) fail("Nonfinite mesh arithmetic."); return n }
function product(a: number, b: number): number { const n = checked(a * b); if (a !== 0 && b !== 0 && n === 0) fail("Nonzero mesh product underflow."); return n }
function quotient(a: number, b: number): number { const n = checked(a / b); if (a !== 0 && n === 0) fail("Nonzero mesh quotient underflow."); return n }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain mesh object required."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unknown or missing mesh contract field.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Mesh array exceeds explicit bounds."); return value }
function finite(value: unknown, bound: number): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > bound) fail("Finite bounded mesh quantity required."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Bounded typed mesh identity required."); return value }
function unitLabel(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:/^*()-]{0,63}$/.test(value)) fail("Explicit bounded scalar unit required."); return value }
function references(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 64).map(identity); unique(ids, "source reference"); return ids.sort() }
function unique(values: (string | number)[], kind: string): void { if (new Set(values).size !== values.length) fail(`Duplicate ${kind}.`) }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("manifold-geometry-invalid", message) }
function inspect(value: unknown): void {
  let nodes = 0; const path = new Set<object>(), tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (x: unknown, depth: number): void => {
    if (++nodes > 8192 || depth > 24) fail("Mesh JSON exceeds node/depth bounds.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite JSON number."); return }
    if (typeof x === "string") { if (x.length > 2048) fail("Oversized mesh text."); return }
    if (!x || typeof x !== "object" || path.has(x)) fail("Only finite acyclic mesh JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("Accessors/symbols are not mesh JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense standard arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Plain enumerable objects required.")
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe mesh JSON key.")
      if (key === "tenantId" && descriptor.value !== tenant) fail("Nested tenant mismatch.")
      if (["standing", "admission"].includes(key) && descriptor.value !== "UNADMITTED") fail("Nested admission grant prohibited.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished"].includes(key) && descriptor.value !== false) fail("Nested authority grant prohibited.")
    }
    path.add(x); for (const child of Object.values(x)) visit(child, depth + 1); path.delete(x)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Mesh JSON exceeds58KiB retained-envelope budget.")
}
