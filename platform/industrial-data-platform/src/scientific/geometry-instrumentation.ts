import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type GeometryInstrumentationId = "geometry.circle-tangent" | "geometry.flat-torus" | "geometry.sphere-geodesic" | "geometry.spd-affine-invariant" | "geometry.mesh-edge-path" | "geometry.square-tile-flow"
export const GEOMETRY_TRANSFORMATIONS = {
  "geometry.circle-tangent": declaration("geometry.circle-tangent"),
  "geometry.flat-torus": declaration("geometry.flat-torus"),
  "geometry.sphere-geodesic": declaration("geometry.sphere-geodesic"),
  "geometry.spd-affine-invariant": declaration("geometry.spd-affine-invariant"),
  "geometry.mesh-edge-path": declaration("geometry.mesh-edge-path"),
  "geometry.square-tile-flow": declaration("geometry.square-tile-flow"),
} as const
function declaration(id: GeometryInstrumentationId) {
  return { version: `${id}.v1`, entrypoint: "src/scientific/geometry-instrumentation.ts", inputSchema: `${id}.request.v1`, outputSchema: `${id}.receipt.v1` } as const
}

/** Original bounded local instruments. No provider process, plugin, network or native package is invoked. */
export function executeGeometryInstrumentation(id: string, value: unknown): unknown {
  if (!Object.hasOwn(GEOMETRY_TRANSFORMATIONS, id)) fail("Unknown geometry instrument.")
  finiteJson(value)
  const request = record(value)
  exact(request, ["contract", "tenantId", "operationId", "frame", "unit", "partial", "inputObservationIds", "sourceObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected geometry request schema.")
  text(request.tenantId); if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId as string)) fail("Invalid tenant.")
  text(request.operationId); text(request.frame); text(request.unit)
  if (typeof request.partial !== "boolean") fail("Source partiality must be explicit.")
  sources(request.inputObservationIds); sources(request.sourceObservationIds)
  if (canonical([...(request.inputObservationIds as string[])].sort()) !== canonical([...(request.sourceObservationIds as string[])].sort())) fail("Input lineage must equal the exact declared source union.")
  const data = record(request.data)
  let result: Record<string, unknown>
  if (id === "geometry.circle-tangent") { unit(request, "m"); result = circle(data) }
  else if (id === "geometry.flat-torus") { unit(request, "normalized_length"); result = torus(data) }
  else if (id === "geometry.sphere-geodesic") { unit(request, "m"); result = sphere(data) }
  else if (id === "geometry.spd-affine-invariant") { unit(request, "dimensionless"); result = spd(data) }
  else if (id === "geometry.mesh-edge-path") { unit(request, "m"); result = mesh(data) }
  else { unit(request, "normalized_length"); result = tileFlow(data) }
  const body = {
    contract: `${id}.receipt.v1`, tenantId: request.tenantId, operationId: request.operationId, frame: request.frame, unit: request.unit,
    inputDigest: `sha256:${hashCanonical(request)}`, sourceObservationIds: [...request.sourceObservationIds as string[]].sort(), sourcePartial: request.partial,
    result, standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["These are bounded declared mathematical models, not physical calibration, state admission, an autonomous controller or a proof that the model describes the world.", "Binary64 calculations are numerical references except explicitly serialized BigInt rational flow; local sensitivities and covariance are conditional on fixed exact geometry.", "Source references establish declared custody only. A computed invariant or zero residual does not establish physical accuracy or an execution permission."],
  }
  finiteJson(body)
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function circle(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["center", "radius", "points", "jointCovariance"])
  const center = vector(data.center, 2), radius = positive(data.radius)
  const points = list(data.points, 1, 8).map((point) => nullableVector(point, 2))
  const covarianceFactor = data.jointCovariance === null ? null : psd(data.jointCovariance, 2 * points.length)
  const derivatives: (number[] | null)[] = []
  const projected = points.map((point) => {
    if (point.some((item) => item === null)) { derivatives.push(null); return { status: "HELD", reason: "point-unobserved", raw: point, candidate: null, angleRadians: null, tangentUnit: null, correction: null, radialResidualBefore: null, radialResidualAfter: null } }
    const p = point as number[], delta = p.map((x, i) => x - center[i]), norm = Math.hypot(...delta)
    if (norm <= 1e-12 * radius) { derivatives.push(null); return { status: "HELD", reason: "projection-nonunique-or-near-center", raw: point, candidate: null, angleRadians: null, tangentUnit: null, correction: null, radialResidualBefore: norm - radius, radialResidualAfter: null } }
    const u = delta.map((x) => x / norm), tangent = [-u[1], u[0]]
    const candidate = center.map((x, i) => x + radius * u[i])
    const derivativeScale = checkedRatio(radius, norm)
    derivatives.push(tangent.map((x) => checkedProduct(derivativeScale, x)))
    return { status: "PROJECTED", reason: null, raw: point, candidate, angleRadians: Math.atan2(u[1], u[0]), tangentUnit: tangent, correction: candidate.map((x, i) => x - p[i]), radialResidualBefore: norm - radius, radialResidualAfter: Math.hypot(...candidate.map((x, i) => x - center[i])) - radius }
  })
  // Intrinsic arc-length covariance: one row radius/rho * tangent per observed point.
  const factors = covarianceFactor === null ? null : derivatives.map((row, i) => row === null ? null : covarianceFactor[0].map((_, j) => checkedProduct(row[0], covarianceFactor[2 * i][j]) + checkedProduct(row[1], covarianceFactor[2 * i + 1][j])))
  const tangentCovariance = factors === null ? null : factors.map((left) => factors.map((right) => left === null || right === null ? null : left.reduce((sum, x, i) => sum + checkedProduct(x, right[i]), 0)))
  return { method: "fixed-circle-euclidean-projection-joint-intrinsic-covariance", center, radius, points: projected, tangentCovariance, tangentCovarianceUnit: "m2", covarianceBasis: "first-order-arc-length-conditional-on-fixed-exact-circle", covarianceNumericalPolicy: "strict-nonnegative-factor-pivots-no-clipping-or-jitter", geometryEstimated: false, partial: projected.some((point) => point.status === "HELD") || covarianceFactor === null }
}

function torus(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["tau", "fromFractional", "toFractional", "winding", "representationShear"])
  const [x, y] = vector(data.tau, 2); if (Math.abs(x) > 4 || y < 0.25 || y > 4) fail("Torus shape is bounded to |Re tau|≤4 and 0.25≤Im tau≤4.")
  const from = vector(data.fromFractional, 2), to = vector(data.toFractional, 2)
  if ([...from, ...to].some((n) => n < 0 || n >= 1)) fail("Fractional torus points must lie in [0,1).")
  const winding = vector(data.winding, 2); winding.forEach((n) => integer(n, -64, 64))
  const shear = integer(data.representationShear, -16, 16)
  const scale = Math.sqrt(y), basis = [[1 / scale, x / scale], [0, scale]], delta = to.map((v, i) => v - from[i])
  const length = (v: number[]) => Math.hypot(...matvec(basis, v))
  let minimum = Infinity; const candidates: { winding: number[]; displacement: number[]; length: number }[] = []
  for (let a = -16; a <= 16; a++) for (let b = -16; b <= 16; b++) {
    const difference = [delta[0] - a, delta[1] - b], displacement = matvec(basis, difference), distance = Math.hypot(...displacement)
    minimum = Math.min(minimum, distance); candidates.push({ winding: [a, b], displacement, length: distance })
  }
  // For |k|∞≥17, ||B(delta-k)||≥sigma_min(B)*(17-||delta||). det(B)=1.
  const frobeniusSquared = basis.flat().reduce((sum, n) => sum + n * n, 0)
  const maxEigen = (frobeniusSquared + Math.sqrt(Math.max(0, frobeniusSquared ** 2 - 4))) / 2
  const outsideLowerBound = (17 - Math.hypot(...delta)) / Math.sqrt(maxEigen)
  const tieTolerance = 64 * Number.EPSILON * Math.max(1, minimum)
  const shortest = candidates.filter((item) => Math.abs(item.length - minimum) <= tieTolerance)
  const transformedWinding = [winding[0] - shear * winding[1], winding[1]], tauAfter = [x + shear, y]
  const loopLength = length(winding), transformedLoopLength = Math.hypot(transformedWinding[0] + transformedWinding[1] * tauAfter[0], transformedWinding[1] * y) / scale
  const searchComplete = outsideLowerBound > minimum + tieTolerance
  return { method: "area-one-flat-lattice-bounded-certified-winding-search", tau: [x, y], area: 1, basis, status: searchComplete ? "SOLVED" : "HELD", shortest: searchComplete ? shortest : [], bestEnumeratedLength: minimum, uniqueShortest: searchComplete && shortest.length === 1, searchComplete, windingSearchRadius: 16, outsideWindingLengthLowerBound: outsideLowerBound, tieTolerance, loop: { winding, length: loopLength }, shearRepresentation: { integer: shear, tau: tauAfter, winding: transformedWinding, loopLength: transformedLoopLength, lengthResidual: transformedLoopLength - loopLength }, curvedDoughnutMetricApplied: false }
}

function sphere(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["radius", "fromLongitudeLatitudeDegrees", "toLongitudeLatitudeDegrees"])
  const radius = positive(data.radius), from = lonlat(data.fromLongitudeLatitudeDegrees), to = lonlat(data.toLongitudeLatitudeDegrees)
  const u = sphereUnit(from), v = sphereUnit(to), cosine = Math.max(-1, Math.min(1, dot(u, v))), sine = Math.hypot(...cross3(u, v)), angle = Math.atan2(sine, cosine)
  const ambiguous = sine <= 1e-12 && cosine < 0, coincident = sine <= 1e-12 && cosine >= 0
  const sensitivity = ambiguous || coincident ? null : [...sphereDerivatives(from).map((d) => -radius * dot(d, v) / sine), ...sphereDerivatives(to).map((d) => -radius * dot(u, d) / sine)]
  return { method: "declared-sphere-great-circle-with-analytic-endpoint-sensitivity", radius, status: ambiguous ? "HELD" : coincident ? "PARTIAL" : "SOLVED", reason: ambiguous ? "antipodal-path-and-sensitivity-nonunique" : coincident ? "coincident-sensitivity-undefined" : null, centralAngleRadians: angle, distance: ambiguous ? null : radius * angle, endpointSensitivityPerDegree: sensitivity, sensitivityOrder: ["from-longitude", "from-latitude", "to-longitude", "to-latitude"], ellipsoidalEarthModelApplied: false }
}
function lonlat(value: unknown): number[] { const v = vector(value, 2); if (Math.abs(v[0]) > 180 || Math.abs(v[1]) > 90) fail("Sphere coordinate angular domain invalid."); return v }
function sphereUnit(p: number[]): number[] { const [l, f] = p.map((x) => x * Math.PI / 180); return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)] }
function sphereDerivatives(p: number[]): number[][] { const [l, f] = p.map((x) => x * Math.PI / 180), k = Math.PI / 180; return [[-Math.cos(f) * Math.sin(l) * k, Math.cos(f) * Math.cos(l) * k, 0], [-Math.sin(f) * Math.cos(l) * k, -Math.sin(f) * Math.sin(l) * k, Math.cos(f) * k]] }

function spd(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["a", "b", "t", "basis"])
  const a = strictSpd2(data.a), b = strictSpd2(data.b), t = finite(data.t); if (t < 0 || t > 1) fail("Geodesic t must lie in [0,1].")
  const basis = list(data.basis, 2, 2); basis.forEach(text); if (basis[0] === basis[1]) fail("Matrix basis entries must differ.")
  const half = power2(a, 0.5), inverseHalf = power2(a, -0.5), relative = symmetrize(multiply(multiply(inverseHalf, b), inverseHalf))
  const spectrum = eigen2(strictSpd2(relative)), distance = Math.hypot(...spectrum.values.map(Math.log))
  const point = symmetrize(multiply(multiply(half, power2(relative, t)), half))
  strictSpd2(point)
  const expectedLogdet = (1 - t) * Math.log(determinant(a)) + t * Math.log(determinant(b))
  return { method: "two-dimensional-affine-invariant-spd-metric", basis, distance, t, point, relativeEigenvalues: spectrum.values, logDeterminantResidual: Math.log(determinant(point)) - expectedLogdet, matrixDimension: 2, metric: "affine-invariant", singularInputsRegularized: false, computedRoundoffSymmetrization: true }
}
function eigen2(a: number[][]): { values: number[]; vectors: number[][] } {
  const angle = 0.5 * Math.atan2(2 * a[0][1], a[0][0] - a[1][1]), c = Math.cos(angle), s = Math.sin(angle)
  const large = (a[0][0] + a[1][1] + Math.hypot(a[0][0] - a[1][1], 2 * a[0][1])) / 2
  return { values: [large, determinant(a) / large], vectors: [[c, -s], [s, c]] }
}
function power2(a: number[][], power: number): number[][] { const e = eigen2(strictSpd2(a)); return multiply(multiply(e.vectors, [[e.values[0] ** power, 0], [0, e.values[1] ** power]]), transpose(e.vectors)) }
function strictSpd2(value: unknown): number[][] { const a = matrix(value, 2); if (a[0][1] !== a[1][0]) fail("SPD matrices require exact input symmetry."); const e = eigen2(a).values; if (e.some((n) => !Number.isFinite(n) || n <= 0) || Math.max(...e) / Math.min(...e) > 1e8) fail("Require strictly SPD matrices with condition≤1e8; no clipping/jitter."); return a }
function determinant(a: number[][]): number { return a[0][0] * a[1][1] - a[0][1] * a[1][0] }
function symmetrize(a: number[][]): number[][] { const xy = (a[0][1] + a[1][0]) / 2; return [[a[0][0], xy], [xy, a[1][1]]] }

function mesh(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["vertices", "triangles", "sourceVertex", "targetVertex"])
  const vertices = list(data.vertices, 3, 32).map((v) => vector(v, 3)), triangles = list(data.triangles, 1, 64).map((v) => vector(v, 3))
  if (new Set(vertices.map(canonical)).size !== vertices.length) fail("Coincident mesh vertices are not welded.")
  const source = integer(data.sourceVertex, 0, vertices.length - 1), target = integer(data.targetVertex, 0, vertices.length - 1)
  const graph = vertices.map(() => new Map<number, number>()), seen = new Set<string>(), incidence = new Map<string, number>(), qualities: number[] = []
  for (const face of triangles) {
    face.forEach((n) => integer(n, 0, vertices.length - 1)); if (new Set(face).size !== 3) fail("Repeated triangle vertex.")
    const key = [...face].sort((a, b) => a - b).join(":"); if (seen.has(key)) fail("Duplicate triangle."); seen.add(key)
    const [a, b, c] = face.map((i) => vertices[i]), u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i])
    const longest = Math.max(Math.hypot(...u), Math.hypot(...v), Math.hypot(...b.map((x, i) => x - c[i])))
    const quality = Math.hypot(...cross3(u.map((x) => x / longest), v.map((x) => x / longest)))
    if (!Number.isFinite(quality) || quality <= 1e-10) fail("Degenerate/below-threshold mesh triangle."); qualities.push(quality)
    for (const [i, j] of [[face[0], face[1]], [face[1], face[2]], [face[2], face[0]]]) {
      const edge = [i, j].sort((a, b) => a - b).join(":"); incidence.set(edge, (incidence.get(edge) ?? 0) + 1)
      const length = Math.hypot(...vertices[i].map((x, k) => x - vertices[j][k])); graph[i].set(j, length); graph[j].set(i, length)
    }
  }
  if ([...incidence.values()].some((n) => n > 2) || graph.some((neighbors) => neighbors.size === 0)) fail("Nonmanifold edges or isolated vertices are outside this bounded mesh graph.")
  const distance = vertices.map(() => Infinity), parent = vertices.map(() => -1), visited = new Set<number>(); distance[source] = 0
  while (visited.size < vertices.length) {
    let next = -1
    for (let i = 0; i < vertices.length; i++) if (!visited.has(i) && Number.isFinite(distance[i]) && (next < 0 || distance[i] < distance[next])) next = i
    if (next < 0 || next === target) break
    visited.add(next)
    for (const [neighbor, weight] of graph[next]) if (distance[next] + weight < distance[neighbor]) { distance[neighbor] = distance[next] + weight; parent[neighbor] = next }
  }
  const reachable = Number.isFinite(distance[target]), path = reachable ? [target] : []
  while (path.length && path[0] !== source) path.unshift(parent[path[0]])
  return { method: "bounded-triangle-edge-dijkstra", status: reachable ? "SOLVED" : "DISCONNECTED", vertexPath: path, edgeConstrainedDistance: reachable ? distance[target] : null, ambientEndpointDistance: Math.hypot(...vertices[source].map((x, i) => x - vertices[target][i])), minimumTriangleQuality: Math.min(...qualities), continuousSurfaceGeodesicComputed: false, selfIntersectionsChecked: false, vertexManifoldChecked: false, geometryRepairPerformed: false }
}

type Rational = { n: bigint; d: bigint }
function tileFlow(data: Record<string, unknown>): Record<string, unknown> {
  exact(data, ["right", "up", "start", "direction", "duration", "maxEvents"])
  const right = permutation(data.right), up = permutation(data.up); if (right.length !== up.length) fail("Gluing permutations must have equal size.")
  const left = invert(right), down = invert(up), reached = new Set([0]), pending = [0]
  while (pending.length) { const i = pending.pop()!; for (const j of [right[i], up[i], left[i], down[i]]) if (!reached.has(j)) { reached.add(j); pending.push(j) } }
  if (reached.size !== right.length) fail("Require connected square gluing.")
  const start = record(data.start); exact(start, ["tile", "position"])
  let tile = integer(start.tile, 0, right.length - 1), position = rationalPair(start.position)
  if (position.some((n) => compare(n, rat(BigInt(0))) <= 0 || compare(n, rat(BigInt(1))) >= 0)) fail("Square flow starts strictly inside a tile.")
  const direction = rationalPair(data.direction), duration = rational(data.duration), limit = integer(data.maxEvents, 0, 64)
  if (direction.every((n) => n.n === BigInt(0)) || direction.some((n) => compare(abs(n), rat(BigInt(1024))) > 0) || compare(duration, rat(BigInt(0))) < 0 || compare(duration, rat(BigInt(16))) > 0) fail("Invalid direction/duration scope.")
  let elapsed = rat(BigInt(0)), status = "COMPLETED"
  const segments: unknown[] = [], events: unknown[] = []
  while (compare(elapsed, duration) < 0) {
    const times = direction.map((v, i) => v.n === BigInt(0) ? null : div(sub(rat(v.n > BigInt(0) ? BigInt(1) : BigInt(0)), position[i]), v))
    const finiteTimes = times.filter((t): t is Rational => t !== null)
    const edgeTime = finiteTimes.reduce((a, b) => compare(a, b) <= 0 ? a : b), remaining = sub(duration, elapsed), step = compare(edgeTime, remaining) <= 0 ? edgeTime : remaining
    if (compare(step, rat(BigInt(0))) <= 0) fail("Flow failed positive-time progress.")
    const end = position.map((x, i) => add(x, mul(direction[i], step)))
    segments.push({ tile, start: position.map(format), end: end.map(format), tStart: format(elapsed), tEnd: format(add(elapsed, step)) })
    elapsed = add(elapsed, step); position = end
    if (compare(edgeTime, remaining) > 0) break
    if (times[0] && times[1] && compare(times[0], times[1]) === 0) { status = "CORNER_STOP"; break }
    if (events.length >= limit) { status = "BUDGET_EXHAUSTED"; break }
    const axis = times[0] !== null && compare(times[0], edgeTime) === 0 ? 0 : 1, positiveDirection = direction[axis].n > BigInt(0)
    const edge = axis === 0 ? positiveDirection ? "right" : "left" : positiveDirection ? "up" : "down"
    const next = ({ right, left, up, down })[edge][tile], before = [...position]
    position[axis] = rat(positiveDirection ? BigInt(0) : BigInt(1))
    events.push({ edge, fromTile: tile, toTile: next, time: format(elapsed), fromPosition: before.map(format), toPosition: position.map(format) }); tile = next
  }
  return { method: "exact-bigint-rational-finite-square-translation-flow", status, elapsed: format(elapsed), requestedDuration: format(duration), final: { tile, position: position.map(format) }, segments, events, requestedDurationReached: compare(elapsed, duration) === 0, continuationThroughCornersEstablished: false, asymptoticDynamicsEstablished: false, arithmeticBits: 256 }
}
function permutation(value: unknown): number[] { const v = list(value, 1, 8).map((n) => integer(n, 0, 7)); if ([...v].sort((a, b) => a - b).some((n, i) => n !== i)) fail("Require a permutation of tile indices."); return v }
function invert(v: number[]): number[] { const out = [...v]; v.forEach((x, i) => { out[x] = i }); return out }
function rationalPair(value: unknown): Rational[] { return list(value, 2, 2).map(rational) }
function rational(value: unknown): Rational { if (typeof value !== "string" || value.length > 80 || !/^(0|-?[1-9]\d*)(\/[1-9]\d*)?$/.test(value)) fail("Require canonical rational strings."); const parts = (value as string).split("/"); const r = rat(BigInt(parts[0]), BigInt(parts[1] ?? "1")); if (format(r) !== value || abs(r).n > BigInt(4_294_967_295) || r.d > BigInt(4_294_967_295)) fail("Input rational exceeds reduced 32-bit profile."); return r }
function rat(n: bigint, d = BigInt(1)): Rational { if (d === BigInt(0)) fail("Zero rational denominator."); if (d < BigInt(0)) { n = -n; d = -d }; let a = n < BigInt(0) ? -n : n, b = d; while (b !== BigInt(0)) [a, b] = [b, a % b]; const r = { n: n / a, d: d / a }; if ((r.n < BigInt(0) ? -r.n : r.n).toString(2).length > 256 || r.d.toString(2).length > 256) fail("Rational arithmetic bit budget exhausted."); return r }
function format(r: Rational): string { return r.d === BigInt(1) ? String(r.n) : `${r.n}/${r.d}` }
function add(a: Rational, b: Rational): Rational { return rat(a.n * b.d + b.n * a.d, a.d * b.d) }
function sub(a: Rational, b: Rational): Rational { return rat(a.n * b.d - b.n * a.d, a.d * b.d) }
function mul(a: Rational, b: Rational): Rational { return rat(a.n * b.n, a.d * b.d) }
function div(a: Rational, b: Rational): Rational { return rat(a.n * b.d, a.d * b.n) }
function compare(a: Rational, b: Rational): number { const n = a.n * b.d - b.n * a.d; return n < BigInt(0) ? -1 : n > BigInt(0) ? 1 : 0 }
function abs(a: Rational): Rational { return { n: a.n < BigInt(0) ? -a.n : a.n, d: a.d } }

function dot(a: number[], b: number[]): number { return a.reduce((s, x, i) => s + x * b[i], 0) }
function checkedProduct(a: number, b: number): number { const p = a * b; if (!Number.isFinite(p) || a !== 0 && b !== 0 && p === 0) fail("Circle covariance/projection product is outside binary64 range; no zero-variance substitute."); return p }
function checkedRatio(a: number, b: number): number { const q = a / b; if (!Number.isFinite(q) || a !== 0 && q === 0) fail("Circle Jacobian is outside binary64 range."); return q }
function cross3(a: number[], b: number[]): number[] { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function transpose(a: number[][]): number[][] { return a[0].map((_, i) => a.map((row) => row[i])) }
function multiply(a: number[][], b: number[][]): number[][] { return a.map((row) => transpose(b).map((column) => dot(row, column))) }
function matvec(a: number[][], b: number[]): number[] { return a.map((row) => dot(row, b)) }
function matrix(value: unknown, n: number): number[][] { return list(value, n, n).map((row) => vector(row, n)) }
function psd(value: unknown, n: number): number[][] {
  const a = matrix(value, n), factor = a.map(() => Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    if (a[i][j] !== a[j][i]) fail("Covariance requires exact symmetry.")
    const residual = a[i][j] - dot(factor[i].slice(0, j), factor[j].slice(0, j))
    if (i === j) { if (!Number.isFinite(residual) || residual < 0) fail("Covariance is not numerically established PSD; no clipping/jitter."); factor[i][j] = Math.sqrt(residual) }
    else if (factor[j][j] === 0) { if (residual !== 0) fail("Covariance is not PSD.") }
    else factor[i][j] = residual / factor[j][j]
  }
  return factor
}
function nullableVector(value: unknown, n: number): (number | null)[] { return list(value, n, n).map((x) => x === null ? null : finite(x)) }
function vector(value: unknown, n: number): number[] { return list(value, n, n).map(finite) }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Invalid bounded array length."); return value as unknown[] }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12) fail("Require bounded finite numbers."); return value }
function positive(value: unknown): number { const n = finite(value); if (n <= 0) fail("Require positive model value."); return n }
function integer(value: unknown, min: number, max: number): number { const n = finite(value); if (!Number.isInteger(n) || n < min || n > max) fail("Invalid bounded integer."); return n }
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Require a plain object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function text(value: unknown): void { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded label.") }
function sources(value: unknown): void { const v = list(value, 1, 64); v.forEach(text); if (new Set(v).size !== v.length) fail("Duplicate source reference.") }
function unit(request: Record<string, unknown>, expected: string): void { if (request.unit !== expected) fail(`Instrument requires explicit ${expected} units.`) }
function fail(message: string): never { throw new FoundationError("geometry-instrument-invalid", message) }
function finiteJson(value: unknown): void {
  const path = new Set<object>(); let count = 0
  const visit = (v: unknown, depth: number) => {
    if (++count > 4_000 || depth > 24) fail("Geometry structural bound exceeded.")
    if (v === null || typeof v === "boolean") return
    if (typeof v === "number") { if (!Number.isFinite(v)) fail("Nonfinite JSON number."); return }
    if (typeof v === "string") { if (v.length > 2_048) fail("Oversized text."); return }
    if (!v || typeof v !== "object" || path.has(v)) fail("Require acyclic JSON data.")
    const descriptors = Object.getOwnPropertyDescriptors(v)
    if (Object.getOwnPropertySymbols(v).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("JSON accessors/symbols prohibited.")
    if (Array.isArray(v)) { if (Object.keys(v).length !== v.length || Object.getOwnPropertyNames(v).length !== v.length + 1) fail("Require dense plain arrays.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(v)) || Object.keys(v).length !== Object.getOwnPropertyNames(v).length) fail("Require plain enumerable objects.")
    path.add(v); for (const child of Object.values(v)) visit(child, depth + 1); path.delete(v)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Geometry JSON exceeds 58 KiB.")
}
