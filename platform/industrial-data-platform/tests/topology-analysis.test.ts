import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { topologyAnalysisRehearsalCases } from "../src/pilot/topology-analysis-rehearsal"
import { executeTopologyAnalysis, TOPOLOGY_TRANSFORMATIONS } from "../src/scientific/topology-analysis"

type Request = { contract: string; tenantId: string; operationId: string; inputObservationIds: string[]; data: { graphCoverage: string; field: { property: string; unit: string; frame: string; support: unknown }; nodes: { id: string; value: number | null; absenceReason: string | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }[]; edges: { id: string; source: string; target: string; length: number | null; sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }[]; lengthUnit: string } }
type Receipt = { inputDigest: string; contentDigest: string; sourceObservationIds: string[]; partial: boolean; status: string; standing: string; authoritative: boolean; executionAuthorized: boolean; result: { bars: { birthNodeId: string; birthValue: number; deathValue: number | null; persistence: number | null; mergedIntoBirthNodeId: string | null }[]; sublevelComponents: { value: number; componentCount: number }[]; zeroLengthBarsOmitted: number; excludedNodes: { id: string; reason: string }[]; excludedEdges: { id: string; reason: string }[]; plateaus: { id: string; nodeIds: string[]; value: number; next: { plateauId: string; edgeId: string; slope: number } | null; terminalPlateauId: string; path: string[] }[]; nodeBasins: { nodeId: string; basinId: string }[]; boundaryEdgeIds: string[] } }
const persistence = "topology.graph-persistence", basins = "topology.descent-basins"
function fixture(id = persistence): Request { return structuredClone(topologyAnalysisRehearsalCases().find((c) => c.transformationId === id)!.payload) as Request }
function run(r: Request): Receipt { return executeTopologyAnalysis(r.contract.replace(".request.v1", ""), r) as Receipt }
function lineage(r: Request): void { r.inputObservationIds = [...new Set([...r.data.nodes, ...r.data.edges].flatMap((x) => [...x.sourceObservationIds, ...x.conflictsWith]))].sort() }

test("two graph topology contracts are deterministic, exact-bound and unadmitted", () => {
  assert.deepEqual(Object.keys(TOPOLOGY_TRANSFORMATIONS), [persistence, basins])
  for (const id of [persistence, basins]) {
    const input = fixture(id), before = structuredClone(input), receipt = run(input)
    assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
    const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
    assert.deepEqual(receipt.sourceObservationIds, [...input.inputObservationIds].sort())
    assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
    assert.deepEqual(run(input), receipt); assert.deepEqual(input, before)
  }
})

test("hand-computed two-valley chain has one finite H0 bar and one essential component", () => {
  const r = run(fixture())
  assert.equal(r.status, "COMPUTED"); assert.equal(r.partial, false)
  assert.deepEqual(r.result.bars, [
    { birthNodeId: "a", birthValue: 0, deathValue: null, persistence: null, mergedIntoBirthNodeId: null },
    { birthNodeId: "c", birthValue: 1, deathValue: 2, persistence: 1, mergedIntoBirthNodeId: "a" },
  ])
  assert.deepEqual(r.result.sublevelComponents.map((x) => [x.value, x.componentCount]), [[0, 1], [1, 2], [2, 1]])
})

test("H0 ignores cycles while disconnected components remain essential, with no invented infinite JSON value", () => {
  const r = fixture(); r.data.edges.push({ ...r.data.edges[0], id: "a-c", source: "a", target: "c" });
  r.data.nodes.push({ ...r.data.nodes[0], id: "isolated", value: -1 })
  const result = run(r).result
  assert.equal(result.bars.length, 2); assert.ok(result.bars.every((b) => b.deathValue === null && b.persistence === null))
  assert.equal(result.sublevelComponents.at(-1)!.componentCount, 2)
  assert.ok(!JSON.stringify(result).includes("Infinity"))
})

test("equal levels are simultaneous and node/edge input permutations do not change topology", () => {
  const a = fixture(); a.data.nodes.forEach((n) => { n.value = 5 })
  const b = structuredClone(a); b.data.nodes.reverse(); b.data.edges.reverse(); b.data.edges.forEach((e) => { [e.source, e.target] = [e.target, e.source] })
  assert.deepEqual(run(a).result, run(b).result)
  assert.deepEqual(run(a).result.bars, [{ birthNodeId: "a", birthValue: 5, deathValue: null, persistence: null, mergedIntoBirthNodeId: null }])
  assert.equal(run(a).result.zeroLengthBarsOmitted, 2)
})

test("scalar translation and positive scaling change bar endpoints and persistence as mathematically required", () => {
  const a = fixture(); a.data.nodes.forEach((n) => { n.value = n.value! * 3 + 7 })
  assert.deepEqual(run(a).result.bars.map((b) => [b.birthValue, b.deathValue, b.persistence]), [[7, null, null], [10, 13, 3]])
})

test("barcode live intervals agree with independent breadth-first sublevel components on forty varied graphs", () => {
  let state = 17
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state }
  for (let trial = 0; trial < 40; trial++) {
    const request = fixture(), provenance = request.data.nodes[0]
    request.data.nodes = Array.from({ length: 7 }, (_, i) => ({ ...structuredClone(provenance), id: `n${i}`, value: random() % 5 }))
    request.data.edges = []
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) if (random() % 3 === 0) request.data.edges.push({ id: `e${i}-${j}`, source: `n${i}`, target: `n${j}`, length: 1, sourceObservationIds: [...provenance.sourceObservationIds], partial: false, conflictsWith: [] })
    const result = run(request).result
    for (const level of [...new Set(request.data.nodes.map((node) => node.value!))]) {
      const remaining = new Set(request.data.nodes.filter((node) => node.value! <= level).map((node) => node.id)); let components = 0
      while (remaining.size) {
        components++; const queue = [remaining.values().next().value!]; remaining.delete(queue[0])
        while (queue.length) {
          const current = queue.shift()!
          for (const edge of request.data.edges) { const adjacent = edge.source === current ? edge.target : edge.target === current ? edge.source : null; if (adjacent !== null && remaining.delete(adjacent)) queue.push(adjacent) }
        }
      }
      assert.equal(result.sublevelComponents.find((x) => x.value === level)!.componentCount, components)
      assert.equal(result.bars.filter((bar) => bar.birthValue <= level && (bar.deathValue === null || bar.deathValue > level)).length, components)
    }
  }
})

test("descent follows explicit scalar drop per declared edge length and retains separate minima", () => {
  const r = run(fixture(basins)).result
  assert.deepEqual(r.nodeBasins, [{ nodeId: "a", basinId: "a" }, { nodeId: "b", basinId: "a" }, { nodeId: "c", basinId: "c" }])
  assert.deepEqual(r.boundaryEdgeIds, ["b-c"])
  assert.equal(r.plateaus.find((p) => p.id === "b")!.next!.slope, 2)
  const weighted = fixture(basins); weighted.data.edges[1].length = 0.25
  assert.equal(run(weighted).result.nodeBasins.find((x) => x.nodeId === "b")!.basinId, "c")
})

test("connected equal-value plateaus choose one deterministic exit across all their boundary edges", () => {
  const r = fixture(basins); r.data.nodes.push({ ...r.data.nodes[1], id: "d" })
  r.data.edges[1].source = "d"; r.data.edges[1].length = 0.25
  r.data.edges.push({ ...r.data.edges[0], id: "b-d", source: "b", target: "d", length: null })
  const receipt = run(r), plateau = receipt.result.plateaus.find((p) => p.id === "b")!
  assert.deepEqual(plateau.nodeIds, ["b", "d"]); assert.equal(plateau.next!.edgeId, "b-c"); assert.equal(plateau.terminalPlateauId, "c")
  assert.equal(receipt.partial, false); assert.deepEqual(receipt.result.excludedEdges, [])
})

test("missing values and unusable edge lengths are excluded explicitly without losing conflict/source lineage", () => {
  const r = fixture(); r.data.nodes[1].value = null; r.data.nodes[1].absenceReason = "withheld"; r.data.nodes[1].conflictsWith = ["obs-conflict"]
  lineage(r); const receipt = run(r)
  assert.equal(receipt.partial, true); assert.ok(receipt.sourceObservationIds.includes("obs-conflict"))
  assert.deepEqual(receipt.result.excludedNodes, [{ id: "b", reason: "withheld" }]); assert.equal(receipt.result.excludedEdges.length, 2)
  assert.equal(receipt.result.bars.filter((b) => b.deathValue === null).length, 2)
  const weighted = fixture(basins); weighted.data.edges[0].length = null
  assert.equal(run(weighted).partial, true); assert.deepEqual(run(weighted).result.excludedEdges, [{ id: "a-b", reason: "EDGE_LENGTH_UNAVAILABLE" }])
})

test("all absent scalar observations return UNKNOWN rather than an empty computed topology", () => {
  const r = fixture(); r.data.nodes.forEach((n) => { n.value = null; n.absenceReason = "not_measured" })
  const receipt = run(r); assert.equal(receipt.status, "UNKNOWN"); assert.equal(receipt.partial, true); assert.deepEqual(receipt.result.bars, [])
})

test("partial coverage and unknown support remain partial even when all numbers are supplied", () => {
  for (const mutate of [(r: Request) => { r.data.graphCoverage = "PARTIAL_OR_UNKNOWN" }, (r: Request) => { r.data.field.support = null }, (r: Request) => { r.data.edges[0].partial = true }]) {
    const r = fixture(); mutate(r); assert.equal(run(r).partial, true)
  }
})

test("rejects invented lineage, duplicate/unknown/self edges, incoherent absence and unbounded numerics", () => {
  const mutations: ((r: Request) => void)[] = [
    (r) => { r.inputObservationIds.push("obs-unbound") }, (r) => { r.inputObservationIds = [] },
    (r) => { r.data.edges.push({ ...r.data.edges[0], id: "duplicate" }) },
    (r) => { r.data.edges[0].target = "unknown" }, (r) => { r.data.edges[0].target = r.data.edges[0].source },
    (r) => { r.data.nodes[0].id = r.data.nodes[1].id }, (r) => { r.data.nodes[0].value = Number.NaN },
    (r) => { r.data.nodes[0].value = Infinity }, (r) => { r.data.nodes[0].value = 1e101 },
    (r) => { r.data.nodes[0].value = null }, (r) => { r.data.nodes[0].absenceReason = "withheld" },
    (r) => { r.data.edges[0].length = 0 }, (r) => { r.data.edges[0].length = -1 },
    (r) => { r.data.nodes = Array.from({ length: 257 }, (_, i) => ({ ...r.data.nodes[0], id: `n${i}` })) },
  ]
  for (const mutate of mutations) { const r = fixture(); mutate(r); assert.throws(() => run(r)) }
})

test("rejects accessor, symbol, sparse/custom arrays and authority metadata without invoking getters", () => {
  const inputs: unknown[] = []
  const getter = fixture(); Object.defineProperty(getter.data.nodes[0], "value", { enumerable: true, get() { throw Error("GETTER_EXECUTED") } }); inputs.push(getter)
  const symbolic = fixture(); Object.defineProperty(symbolic.data, Symbol("hidden"), { value: true }); inputs.push(symbolic)
  const sparse = fixture(); delete sparse.data.nodes[1]; inputs.push(sparse)
  const custom = fixture(); Object.setPrototypeOf(custom.data.nodes, Object.create(Array.prototype)); inputs.push(custom)
  const authority = fixture() as unknown as Record<string, unknown>; authority.authoritative = true; inputs.push(authority)
  for (const input of inputs) assert.throws(() => executeTopologyAnalysis(persistence, input), (e: Error) => e.message !== "GETTER_EXECUTED")
})
