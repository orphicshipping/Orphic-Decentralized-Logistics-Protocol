import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export const GRAPH_DYNAMICS_TRANSFORMATIONS = {
  "science.manifold-graph-features": { version: "science.manifold-graph-features.v1", entrypoint: "src/scientific/graph-dynamics.ts", inputSchema: "science.manifold-graph-features.request.v1", outputSchema: "science.manifold-graph-features.receipt.v1" },
  "science.graph-attention-project": { version: "science.graph-attention-project.v1", entrypoint: "src/scientific/graph-dynamics.ts", inputSchema: "science.graph-attention-project.request.v1", outputSchema: "science.graph-attention-project.receipt.v1" },
} as const
type RecordValue = Record<string, unknown>
type Node = { id: string; position: number[] | null; features: number[] | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Edge = { id: string; sourceId: string; targetId: string; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type NormalizedNode = Node & { normalizedPosition: number[] | null; normalizedFeatures: number[] | null; geometryEmbedding: number[] | null; encoderInput: number[] | null; reasons: string[] }
type Model = { modelId: string; sourceObservationIds: string[]; latentDimension: number; encoder: { weights: number[][]; bias: number[] }; graphGain: number; keyWeights: number[][]; valueWeights: number[][]; tokenQueries: number[][]; queryWeights: number[][]; tokenKeyWeights: number[][]; tokenValueWeights: number[][]; decoder: { weights: number[][]; bias: number[] } }

/** Original bounded binary64 profile. Supplied numeric weights never select code or authorize a physical action. */
export function executeGraphDynamics(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(GRAPH_DYNAMICS_TRANSFORMATIONS, id)) fail("Unknown graph-dynamics operation.")
  inspect(payload)
  const request = object(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== `${id}.request.v1`) fail("Unexpected graph-dynamics contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant identity.")
  const input = identities(request.inputObservationIds), data = object(request.data); exact(data, ["context", "nodes", "edges", "model"])
  const context = object(data.context)
  exact(context, ["frameId", "coordinateUnit", "origin", "coordinateScale", "frequencies", "featureUnits", "featureOffset", "featureScale", "outputUnits", "outputOffset", "outputScale", "clockId", "sampleTime", "horizonSeconds", "timeOffset", "timeScale", "boundaryConditionsId", "sourceObservationIds"])
  identity(context.frameId); text(context.coordinateUnit); identity(context.clockId)
  if (context.boundaryConditionsId !== null) identity(context.boundaryConditionsId)
  const origin = vector(context.origin, 2, 3), spaceDimension = origin.length, coordinateScale = vector(context.coordinateScale, spaceDimension, spaceDimension); positive(coordinateScale)
  const frequencies = list(context.frequencies, 0, 3).map(finite); positive(frequencies)
  if (new Set(frequencies).size !== frequencies.length || frequencies.some((f) => f > 32)) fail("Fourier frequencies must be distinct, positive and at most32 cycles per normalized unit.")
  const featureUnits = list(context.featureUnits, 1, 8).map(text), outputUnits = list(context.outputUnits, 1, 8).map(text)
  const featureOffset = vector(context.featureOffset, featureUnits.length, featureUnits.length), featureScale = vector(context.featureScale, featureUnits.length, featureUnits.length); positive(featureScale)
  const outputOffset = vector(context.outputOffset, outputUnits.length, outputUnits.length), outputScale = vector(context.outputScale, outputUnits.length, outputUnits.length); positive(outputScale)
  const sampleTime = finite(context.sampleTime), horizon = finite(context.horizonSeconds), timeOffset = finite(context.timeOffset), timeScale = finite(context.timeScale)
  if (horizon < 0 || timeScale <= 0) fail("The supplied horizon must be nonnegative and clock scale positive.")
  const normalizedTime = [normalized(sampleTime, timeOffset, timeScale), normalized(horizon, 0, timeScale)]
  const contextSources = identities(context.sourceObservationIds)
  const nodes: NormalizedNode[] = list(data.nodes, 1, 32).map((value) => {
    const n = object(value); exact(n, ["id", "position", "features", "sourceObservationIds", "partial", "conflictsWith"])
    const node = { id: identity(n.id), position: n.position === null ? null : vector(n.position, spaceDimension, spaceDimension), features: n.features === null ? null : vector(n.features, featureUnits.length, featureUnits.length), ...references(n) }
    const reasons = [...node.position === null ? ["POSITION_NOT_SUPPLIED"] : [], ...node.features === null ? ["FIELD_NOT_SUPPLIED"] : [], ...node.partial ? ["SOURCE_DECLARED_PARTIAL"] : [], ...node.conflictsWith.length ? ["SOURCE_DECLARED_CONFLICTS"] : []]
    const normalizedPosition = node.position?.map((x, j) => normalized(x, origin[j], coordinateScale[j])) ?? null
    const normalizedFeatures = node.features?.map((x, j) => normalized(x, featureOffset[j], featureScale[j])) ?? null
    const geometryEmbedding = normalizedPosition === null ? null : [...normalizedPosition, ...normalizedPosition.flatMap((x) => frequencies.flatMap((f) => { const angle = product(2 * Math.PI * f, x); return [Math.cos(angle), Math.sin(angle)] }))]
    return { ...node, normalizedPosition, normalizedFeatures, geometryEmbedding, encoderInput: geometryEmbedding === null || normalizedFeatures === null ? null : [...normalizedFeatures, ...geometryEmbedding, ...normalizedTime], reasons }
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  unique(nodes.map((n) => n.id)); const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const edges: Edge[] = list(data.edges, 0, 64).map((value) => {
    const e = object(value); exact(e, ["id", "sourceId", "targetId", "sourceObservationIds", "partial", "conflictsWith"])
    const edge = { id: identity(e.id), sourceId: identity(e.sourceId), targetId: identity(e.targetId), ...references(e) }
    if (!nodeMap.has(edge.sourceId) || !nodeMap.has(edge.targetId)) fail("Every edge endpoint must identify a supplied node.")
    return edge
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  unique(edges.map((e) => e.id)); unique(edges.map((e) => canonical([e.sourceId, e.targetId])))
  const attention = id === "science.graph-attention-project", encoderDimension = featureUnits.length + spaceDimension * (1 + 2 * frequencies.length) + 2
  const model = attention ? readModel(data.model, encoderDimension, outputUnits.length) : null
  if (!attention && data.model !== null) fail("Geometry extraction must not silently execute or ignore supplied model weights.")
  const sources = [...new Set([...contextSources, ...nodes.flatMap((n) => [...n.sourceObservationIds, ...n.conflictsWith]), ...edges.flatMap((e) => [...e.sourceObservationIds, ...e.conflictsWith]), ...model?.sourceObservationIds ?? []])].sort()
  if (canonical(input) !== canonical(sources)) fail("Input lineage must exactly name every context, node, edge, model and conflict reference.")
  const eligible = nodes.filter((n) => n.encoderInput !== null), eligibleIds = new Set(eligible.map((n) => n.id))
  const geometryEdges = edges.map((edge) => {
    const source = nodeMap.get(edge.sourceId)!, target = nodeMap.get(edge.targetId)!, displacement = source.position === null || target.position === null ? null : source.position.map((v, j) => checked(target.position![j] - v))
    return { ...edge, displacement, length: displacement === null ? null : checked(Math.hypot(...displacement)), usedForMessagePassing: attention && eligibleIds.has(edge.sourceId) && eligibleIds.has(edge.targetId), sourceObservationIds: [...new Set([...contextSources, ...edge.sourceObservationIds, ...edge.conflictsWith, ...source.sourceObservationIds, ...source.conflictsWith, ...target.sourceObservationIds, ...target.conflictsWith])].sort() }
  })
  const reasons = [...new Set([...nodes.flatMap((n) => n.reasons), ...edges.flatMap((e) => [...e.partial ? ["SOURCE_DECLARED_PARTIAL"] : [], ...e.conflictsWith.length ? ["SOURCE_DECLARED_CONFLICTS"] : []]), ...context.boundaryConditionsId === null ? ["BOUNDARY_CONDITIONS_UNDECLARED"] : []])]
  const projection = model === null ? null : project(nodes, eligible, edges, model, outputOffset, outputScale)
  const result = {
    context: structuredClone(context), nodes: nodes.map(({ encoderInput: _encoder, ...n }) => { void _encoder; return n }), edges: geometryEdges,
    distanceProfile: "declared-coordinate-euclidean", embeddingProfile: "normalized-coordinates-plus-cos-sin-2pi-fx",
    continuousManifoldEstablished: false, valuesImputed: false, graphReconstructed: false, unitsInferred: false,
    ...(projection ?? {}),
  }
  const body = {
    contract: `${id}.receipt.v1`, tenantId, operationId, inputDigest: digest(request), sourceObservationIds: sources,
    status: reasons.length ? "PARTIAL" : "COMPUTED", partial: reasons.length > 0, reasons, result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false, physicalModelQualified: false,
    limitations: ["Original bounded Node profile, not imported PhysGTO architecture, trained weights, benchmark accuracy or a continuous manifold solver.", "Coordinates, units, normalization, adjacency, sample clock, boundary reference and supplied model are declarations. Fourier features do not establish intrinsic geometry or periodic physical behavior.", "Projection is a supplied-model field estimate at the declared query horizon. No training, calibration, PDE conservation, stability, physical uncertainty, flight safety, canonical admission or equipment execution is established.", "Global token attention couples every eligible supplied node. Missing fields/positions are explicitly excluded; source conflicts and partiality remain visible. No missing values or independent-error assumptions are manufactured."],
  }
  inspect(body); return { ...body, contentDigest: digest(body) }
}

function project(nodes: NormalizedNode[], eligible: NormalizedNode[], edges: Edge[], model: Model, offset: number[], scale: number[]) {
  const d = model.latentDimension, initial = new Map(eligible.map((n) => [n.id, affine(n.encoderInput!, model.encoder.weights, model.encoder.bias).map(Math.tanh)]))
  const graphStates = eligible.map((n) => {
    const incoming = edges.filter((e) => e.targetId === n.id && initial.has(e.sourceId)).map((e) => e.sourceId).sort()
    const own = initial.get(n.id)!, values = own.map((v, j) => Math.tanh(checked(v + product(model.graphGain, incoming.length ? quotient(sum(incoming.map((source) => initial.get(source)![j])), incoming.length) : 0))))
    return { nodeId: n.id, inboundNodeIds: incoming, values }
  })
  const states = graphStates.map((n) => n.values), keys = states.map((v) => linear(v, model.keyWeights)), values = states.map((v) => linear(v, model.valueWeights))
  const tokenEncodingWeights = states.length ? model.tokenQueries.map((query) => softmax(keys.map((key) => quotient(dot(query, key), Math.sqrt(d))))) : []
  const tokens = tokenEncodingWeights.map((weights) => Array.from({ length: d }, (_, j) => sum(weights.map((w, i) => product(w, values[i][j])))))
  const tokenKeys = tokens.map((v) => linear(v, model.tokenKeyWeights)), tokenValues = tokens.map((v) => linear(v, model.tokenValueWeights))
  const nodeDecodingWeights = states.map((v) => softmax(tokenKeys.map((key) => quotient(dot(linear(v, model.queryWeights), key), Math.sqrt(d)))))
  const decoded = new Map(graphStates.map((state, i) => {
    const latent = Array.from({ length: d }, (_, j) => sum(nodeDecodingWeights[i].map((w, k) => product(w, tokenValues[k][j]))))
    return [state.nodeId, affine(latent, model.decoder.weights, model.decoder.bias).map((x, j) => checked(offset[j] + product(x, scale[j])))]
  }))
  return {
    architecture: "orphic.graph-token-projection.v1", upstreamArchitectureEquivalent: false,
    modelId: model.modelId, modelDigest: digest(model), trainingEstablished: false, solverAccuracyEstablished: false,
    encoderInputOrder: ["normalized-fields", "normalized-coordinate-Fourier-features", "normalized-sample-time", "normalized-query-horizon"],
    graphPolicy: "directed-inbound-mean-then-tanh", emptyInboundPolicy: "zero-message", computationalNodeIds: eligible.map((n) => n.id),
    graphStates, tokenEncodingWeights, tokens, nodeDecodingWeights,
    projections: nodes.map((n) => ({ nodeId: n.id, values: decoded.get(n.id) ?? null, reasons: [...n.reasons], computationalNodeIds: decoded.has(n.id) ? eligible.map((x) => x.id) : [] })),
  }
}

function readModel(value: unknown, input: number, output: number): Model {
  const m = object(value); exact(m, ["modelId", "sourceObservationIds", "latentDimension", "encoder", "graphGain", "keyWeights", "valueWeights", "tokenQueries", "queryWeights", "tokenKeyWeights", "tokenValueWeights", "decoder"])
  const modelId = identity(m.modelId), sourceObservationIds = identities(m.sourceObservationIds), d = finite(m.latentDimension)
  if (!Number.isInteger(d) || d < 1 || d > 8) fail("Latent dimension must be an integer in1..8.")
  const encoder = object(m.encoder), decoder = object(m.decoder); exact(encoder, ["weights", "bias"]); exact(decoder, ["weights", "bias"])
  const graphGain = weight(m.graphGain), tokenQueries = list(m.tokenQueries, 1, 8).map((row) => vector(row, d, d).map(weight))
  return { modelId, sourceObservationIds, latentDimension: d, graphGain, encoder: { weights: matrix(encoder.weights, input, d), bias: vector(encoder.bias, d, d).map(weight) }, keyWeights: matrix(m.keyWeights, d, d), valueWeights: matrix(m.valueWeights, d, d), tokenQueries, queryWeights: matrix(m.queryWeights, d, d), tokenKeyWeights: matrix(m.tokenKeyWeights, d, d), tokenValueWeights: matrix(m.tokenValueWeights, d, d), decoder: { weights: matrix(decoder.weights, d, output), bias: vector(decoder.bias, output, output).map(weight) } }
}
function references(value: RecordValue) { const sourceObservationIds = identities(value.sourceObservationIds), conflictsWith = identities(value.conflictsWith, true); if (typeof value.partial !== "boolean") fail("Source partiality must be explicit."); if (conflictsWith.some((id) => sourceObservationIds.includes(id))) fail("A source cannot conflict with its own declared identity."); return { sourceObservationIds, conflictsWith, partial: value.partial } }
function linear(x: number[], w: number[][]): number[] { return w[0].map((_, j) => sum(x.map((v, i) => product(v, w[i][j])))) }
function affine(x: number[], w: number[][], bias: number[]): number[] { return linear(x, w).map((v, j) => checked(v + bias[j])) }
function dot(a: number[], b: number[]): number { return sum(a.map((v, j) => product(v, b[j]))) }
function softmax(logits: number[]): number[] { const maximum = Math.max(...logits), terms = logits.map((x) => Math.exp(x - maximum)), denominator = sum(terms); return terms.map((x) => checked(x / denominator)) }
function sum(values: number[]): number { let total = 0, correction = 0; for (const value of values) { const y = value - correction, next = total + y; correction = (next - total) - y; total = next } return checked(total) }
function checked(value: number): number { if (!Number.isFinite(value)) fail("Nonfinite intermediate graph computation."); return value }
function product(a: number, b: number): number { const result = checked(a * b); if (a !== 0 && b !== 0 && result === 0) fail("Nonzero model product underflow; no manufactured zero field."); return result }
function quotient(a: number, b: number): number { const result = checked(a / b); if (a !== 0 && result === 0) fail("Nonzero normalization underflow."); return result }
function normalized(value: number, offset: number, scale: number): number { const result = quotient(checked(value - offset), scale); if (Math.abs(result) > 1e6) fail("Normalized inputs exceed the bounded1e6 profile."); return result }
function matrix(value: unknown, rows: number, columns: number): number[][] { return list(value, rows, rows).map((row) => vector(row, columns, columns).map(weight)) }
function vector(value: unknown, min: number, max: number): number[] { return list(value, min, max).map(finite) }
function positive(values: number[]): void { if (values.some((x) => x <= 0)) fail("Scales and frequencies must be positive.") }
function weight(value: unknown): number { const n = finite(value); if (Math.abs(n) > 1e6) fail("Supplied coefficients exceed1e6."); return n }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e9) fail("A finite bounded numeric quantity is required without coercion."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("A stable bounded identity is required."); return value }
function text(value: unknown): string { if (typeof value !== "string" || !value.trim() || value.length > 96 || /[\u0000-\u001f]/.test(value)) fail("Explicit bounded unit text is required."); return value }
function unique(value: string[]): void { if (new Set(value).size !== value.length) fail("Duplicate identity or directed edge.") }
function identities(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 256).map(identity); unique(ids); return ids.sort() }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array dimension outside the declared bounded profile."); return value }
function object(value: unknown): RecordValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain JSON object required."); return value as RecordValue }
function exact(value: RecordValue, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unknown or missing graph contract field.") }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("graph-dynamics-invalid", message) }
function inspect(value: unknown): void {
  let count = 0; const seen = new Set<object>(), tenant = value && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (x: unknown, depth: number) => {
    if (++count > 16000 || depth > 32) fail("Graph JSON node/depth budget exceeded.")
    if (x === null || typeof x === "boolean") return
    if (typeof x === "number") { if (!Number.isFinite(x)) fail("Nonfinite graph JSON."); return }
    if (typeof x === "string") { if (x.length > 2048) fail("Oversized graph text."); return }
    if (!x || typeof x !== "object" || seen.has(x)) fail("Only acyclic finite JSON is accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(x)
    if (Object.getOwnPropertySymbols(x).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("Accessors and symbols are not graph JSON.")
    if (Array.isArray(x)) { if (Object.getPrototypeOf(x) !== Array.prototype || Object.keys(x).length !== x.length || Object.getOwnPropertyNames(x).length !== x.length + 1) fail("Dense standard arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(x)) || Object.keys(x).length !== Object.getOwnPropertyNames(x).length) fail("Enumerable plain objects required.")
    for (const [key, d] of Object.entries(descriptors)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("Unsafe graph JSON key.")
      if (key === "tenantId" && d.value !== tenant) fail("Nested tenant mismatch.")
      if (["standing", "admission"].includes(key) && d.value !== "UNADMITTED") fail("Authority grant forbidden.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "physicalModelQualified"].includes(key) && d.value !== false) fail("Authority grant forbidden.")
    }
    seen.add(x); for (const d of Object.values(descriptors)) visit(d.value, depth + 1); seen.delete(x)
  }
  visit(value, 0); if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Graph JSON exceeds58KiB; no truncation is performed.")
}
