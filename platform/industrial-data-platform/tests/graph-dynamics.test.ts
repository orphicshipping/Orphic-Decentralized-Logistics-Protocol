import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { graphDynamicsRehearsalCases } from "../src/pilot/graph-dynamics-rehearsal"
import { executeGraphDynamics, GRAPH_DYNAMICS_TRANSFORMATIONS } from "../src/scientific/graph-dynamics"

type AnyRecord = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const features = "science.manifold-graph-features", attention = "science.graph-attention-project"
function fixture(id = attention): AnyRecord { return structuredClone(graphDynamicsRehearsalCases().find((item) => item.transformationId === id)!.payload) as AnyRecord }
function run(r: AnyRecord): AnyRecord { return executeGraphDynamics(r.contract.replace(".request.v1", ""), r) as AnyRecord }
function near(a: number, b: number, eps = 1e-12): void { assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} differs from ${b}`) }
function lineage(r: AnyRecord): void { r.inputObservationIds = [...new Set([...r.data.nodes, ...r.data.edges, r.data.context, ...(r.data.model ? [r.data.model] : [])].flatMap((v) => [...v.sourceObservationIds, ...(v.conflictsWith ?? [])]))].sort() }

test("both native graph operations retain exact deterministic custody without qualification or authority", () => {
  assert.deepEqual(Object.keys(GRAPH_DYNAMICS_TRANSFORMATIONS), [features, attention])
  for (const { payload } of graphDynamicsRehearsalCases()) {
    const input = structuredClone(payload) as AnyRecord, original = structuredClone(input), result = run(input)
    assert.equal(result.inputDigest, `sha256:${hashCanonical(input)}`)
    const { contentDigest, ...body } = result; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.equal(result.standing, "UNADMITTED"); assert.equal(result.authoritative, false); assert.equal(result.executionAuthorized, false)
    assert.equal(result.measurementSupportEstablished, false); assert.equal(result.physicalModelQualified, false)
    assert.deepEqual(result.sourceObservationIds, [...input.inputObservationIds].sort())
    assert.deepEqual(input, original); assert.deepEqual(run(input), result)
  }
})

test("explicit normalization, Fourier coordinates and directed geometry have analytic values", () => {
  const r = fixture(features); r.data.context.frequencies = [0.25]; r.data.context.origin = [1, 2]; r.data.context.coordinateScale = [2, 4]
  r.data.nodes[0].position = [1, 2]; r.data.nodes[1].position = [5, 6]
  const result = run(r).result
  assert.deepEqual(result.nodes[0].normalizedPosition, [0, 0]); assert.deepEqual(result.nodes[1].normalizedPosition, [2, 1])
  const embedding = result.nodes[1].geometryEmbedding
  near(embedding[2], -1); near(embedding[3], 0); near(embedding[4], 0); near(embedding[5], 1)
  assert.deepEqual(result.edges[0].displacement, [4, 4]); near(result.edges[0].length, Math.sqrt(32))
  assert.equal(result.continuousManifoldEstablished, false); assert.equal(result.distanceProfile, "declared-coordinate-euclidean")
})

test("zero attention logits give the analytic mean of nonlinear encoded states", () => {
  const r = fixture(), receipt = run(r), result = receipt.result
  const expected = (Math.tanh(Math.tanh(1)) + Math.tanh(Math.tanh(3))) / 2
  for (const row of result.projections) near(row.values[0], expected)
  assert.deepEqual(result.tokenEncodingWeights, [[0.5, 0.5]])
  assert.deepEqual(result.nodeDecodingWeights, [[1], [1]])
  assert.notEqual(result.projections[0].values[0], 2)
  assert.equal(result.architecture, "orphic.graph-token-projection.v1")
  assert.equal(result.upstreamArchitectureEquivalent, false)
})

test("two latent channels and two learned token queries match an analytic symmetric attention calculation", () => {
  const r = fixture(); r.data.nodes[0].features = [-1]; r.data.nodes[1].features = [1]
  r.data.context.outputUnits = ["K", "Pa"]; r.data.context.outputOffset = [0, 0]; r.data.context.outputScale = [1, 1]
  const identity = [[1, 0], [0, 1]]
  r.data.model = { ...r.data.model, latentDimension: 2, encoder: { weights: [[1, -1], [0, 0], [0, 0], [0, 0], [0, 0]], bias: [0, 0] }, keyWeights: identity, valueWeights: identity, tokenQueries: [[1, 0], [-1, 0]], queryWeights: identity, tokenKeyWeights: identity, tokenValueWeights: identity, decoder: { weights: identity, bias: [0, 0] } }
  const a = Math.tanh(Math.tanh(1)), u = a * Math.tanh(a / Math.sqrt(2)), v = u * Math.tanh(Math.sqrt(2) * a * u), result = run(r).result
  near(result.tokens[0][0], u); near(result.tokens[0][1], -u); near(result.tokens[1][0], -u); near(result.tokens[1][1], u)
  near(result.projections[0].values[0], -v); near(result.projections[0].values[1], v)
  near(result.projections[1].values[0], v); near(result.projections[1].values[1], -v)
})

test("directed inbound aggregation changes only the declared graph stage", () => {
  const r = fixture(); r.data.model.graphGain = 0.5
  const result = run(r).result
  near(result.graphStates[0].values[0], Math.tanh(Math.tanh(1)))
  near(result.graphStates[1].values[0], Math.tanh(Math.tanh(3) + 0.5 * Math.tanh(1)))
  assert.deepEqual(result.graphStates[0].inboundNodeIds, []); assert.deepEqual(result.graphStates[1].inboundNodeIds, ["yard-a"])
  r.data.edges[0].sourceId = "yard-b"; r.data.edges[0].targetId = "yard-a"
  const reversed = run(r).result
  near(reversed.graphStates[1].values[0], Math.tanh(Math.tanh(3)))
  assert.deepEqual(reversed.graphStates[0].inboundNodeIds, ["yard-b"])
})

test("stable softmax preserves extreme finite preference and has normalized nonnegative weights", () => {
  const r = fixture(); r.data.model.tokenQueries = [[1000000]]; r.data.model.keyWeights = [[1000000]]
  const result = run(r).result, weights = result.tokenEncodingWeights[0]
  assert.ok(weights.every((v: number) => Number.isFinite(v) && v >= 0)); near(weights.reduce((a: number, b: number) => a + b, 0), 1)
  assert.equal(weights[1], 1); assert.equal(weights[0], 0)
})

test("missing geometry or state is excluded explicitly without imputation and retained in lineage", () => {
  for (const absent of ["position", "features"]) {
    const r = fixture(); r.data.nodes[0][absent] = null
    const receipt = run(r), result = receipt.result
    assert.equal(receipt.status, "PARTIAL"); assert.equal(receipt.partial, true)
    assert.equal(result.projections[0].values, null); assert.ok(result.projections[0].reasons.includes(absent === "position" ? "POSITION_NOT_SUPPLIED" : "FIELD_NOT_SUPPLIED"))
    assert.equal(result.edges[0].usedForMessagePassing, false); assert.deepEqual(result.computationalNodeIds, ["yard-b"])
    assert.ok(receipt.sourceObservationIds.includes("obs-pilot-graph-yard-a")); assert.equal(result.valuesImputed, false)
  }
})

test("no eligible nodes produces explicit unavailable projections rather than zero fields", () => {
  const r = fixture(); for (const n of r.data.nodes) n.features = null
  const receipt = run(r), result = receipt.result
  assert.equal(receipt.status, "PARTIAL"); assert.deepEqual(result.tokenEncodingWeights, []); assert.deepEqual(result.tokens, [])
  assert.ok(result.projections.every((n: AnyRecord) => n.values === null)); assert.deepEqual(result.computationalNodeIds, [])
})

test("source partiality, conflicts and undeclared boundaries remain visible while numeric projection is advisory", () => {
  const r = fixture(); r.data.nodes[0].partial = true; r.data.nodes[1].conflictsWith = ["obs-pilot-competing-field"]; r.data.context.boundaryConditionsId = null; lineage(r)
  const receipt = run(r); assert.equal(receipt.partial, true)
  assert.ok(receipt.reasons.includes("SOURCE_DECLARED_PARTIAL")); assert.ok(receipt.reasons.includes("SOURCE_DECLARED_CONFLICTS")); assert.ok(receipt.reasons.includes("BOUNDARY_CONDITIONS_UNDECLARED"))
  assert.ok(receipt.sourceObservationIds.includes("obs-pilot-competing-field")); assert.ok(receipt.result.projections.every((n: AnyRecord) => Array.isArray(n.values)))
})

test("model content and explicit output scale are bound without inferred training", () => {
  const r = fixture(), original = run(r); r.data.context.outputScale = [2]; r.data.context.outputOffset = [10]
  near(run(r).result.projections[0].values[0], 10 + 2 * original.result.projections[0].values[0])
  r.data.model.decoder.bias = [1]; const changed = run(r)
  assert.notEqual(original.result.modelDigest, changed.result.modelDigest); assert.equal(changed.result.trainingEstablished, false)
  assert.equal(changed.result.solverAccuracyEstablished, false)
})

test("sample time and query horizon enter the supplied encoder using explicit clock normalization", () => {
  const r = fixture(); r.data.context.sampleTime = 10; r.data.context.timeOffset = 5; r.data.context.timeScale = 5; r.data.context.horizonSeconds = 5
  r.data.model.encoder.weights = [[0], [0], [0], [1], [2]]
  const expected = Math.tanh(Math.tanh(3)), result = run(r).result
  for (const row of result.projections) near(row.values[0], expected)
  r.data.context.horizonSeconds = 0
  for (const row of run(r).result.projections) near(row.values[0], Math.tanh(Math.tanh(1)))
})

test("nonzero normalization or coefficient underflow refuses rather than manufacturing a zero field", () => {
  const scaled = fixture(); scaled.data.nodes[0].features = [Number.MIN_VALUE]; scaled.data.context.featureScale = [100]
  assert.throws(() => run(scaled), /underflow/)
  const weighted = fixture(); weighted.data.nodes[0].features = [Number.MIN_VALUE]; weighted.data.model.encoder.weights[0][0] = 0.001
  assert.throws(() => run(weighted), /underflow/)
})

test("node and edge ordering cannot change values keyed by declared node identity", () => {
  const r = fixture(), before = run(r).result; r.data.nodes.reverse(); r.data.edges.reverse()
  assert.deepEqual(run(r).result.projections, before.projections)
})

test("unknown fields, bad dimensions, invalid references and ambiguous graph edges refuse", () => {
  const changes: ((r: AnyRecord) => void)[] = [
    (r) => { r.authoritative = true }, (r) => { r.tenantId = "bad tenant" }, (r) => { r.contract = "wrong" },
    (r) => { r.data.context.coordinateScale[0] = 0 }, (r) => { r.data.context.frequencies = [1, 1] },
    (r) => { r.data.nodes[0].features = [1, 2] }, (r) => { r.data.nodes[1].id = r.data.nodes[0].id },
    (r) => { r.data.edges[0].targetId = "absent" }, (r) => { r.data.edges.push({ ...r.data.edges[0], id: "duplicate-pair" }) },
    (r) => { r.data.model.encoder.weights = [] }, (r) => { r.data.model.tokenQueries = [] },
    (r) => { r.data.model.graphGain = null }, (r) => { r.data.model.decoder.bias = [1, 2] },
    (r) => { r.inputObservationIds.pop() }, (r) => { r.data.nodes[0].sourceObservationIds = [] },
    (r) => { r.data.nodes[0].conflictsWith = [r.data.nodes[0].sourceObservationIds[0]] },
    (r) => { r.data.context.sampleTime = Infinity }, (r) => { r.data.nodes[0].position[0] = NaN },
    (r) => { r.data.context.horizonSeconds = -1 }, (r) => { r.data.model.graphGain = 1e12 },
  ]
  for (const change of changes) { const r = fixture(); change(r); assert.throws(() => run(r)) }
  assert.throws(() => executeGraphDynamics("wrong", fixture()))
  const r = fixture(features); r.data.model = fixture().data.model; assert.throws(() => run(r))
})

test("non-JSON, accessors, cycles, sparse arrays and prototype authority are rejected before execution", () => {
  const changes: ((r: AnyRecord) => void)[] = [
    (r) => { Object.defineProperty(r.data, "danger", { enumerable: true, get() { throw new Error("MUST NOT RUN") } }) },
    (r) => { r.data.nodes[0].features = [undefined] }, (r) => { r.data.nodes[0].features = [BigInt(1)] },
    (r) => { delete r.data.nodes[0].position[0] }, (r) => { Object.setPrototypeOf(r.data.nodes, { tenantId: "foreign" }) },
    (r) => { r.data.nodes[0].features.extra = true }, (r) => { r.data.extra = r.data },
    (r) => { r.data.nodes[0].features = new Float64Array([1]) },
    (r) => { Object.defineProperty(r.data, "hidden", { value: 1 }) }, (r) => { r.data.extra = { executionAuthorized: true } },
  ]
  for (const change of changes) { const r = fixture(); change(r); assert.throws(() => run(r)) }
})
