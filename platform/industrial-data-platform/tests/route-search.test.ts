import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { adaptRouteeEdgeRows, routeGraphDigest, searchRouteCandidates, type FrozenRouteGraph, type RouteEdge, type RouteSearchRequest } from "../src/logistics/route-search"

const range = (value: number) => ({ lower: value, upper: value })
function edge(id: string, from: string, to: string, distance: number, seconds: number, energy: number): RouteEdge {
  return { id, from, to, distanceM: range(distance), travelSeconds: range(seconds), energyKWh: range(energy), access: "open", partial: false, sourceObservationIds: ["obs-graph"] }
}
function fixture(): RouteSearchRequest {
  const body: Omit<FrozenRouteGraph, "contentDigest"> = {
    contract: "routing.frozen-graph.v1", id: "network-1", producer: { name: "orphic-normalized", version: "test-v1", artifactDigest: `sha256:${"a".repeat(64)}` },
    vertices: ["a", "b", "c"], edges: [edge("ab", "a", "b", 10, 5, 1), edge("bc", "b", "c", 10, 5, 1), edge("ac", "a", "c", 15, 6, 3)],
    forbiddenTurns: [], partial: false, sourceObservationIds: ["obs-graph"],
  }
  return {
    contract: "routing.route-search.request.v1", tenantId: "tenant-a", searchId: "search-1", inputObservationIds: ["obs-graph", "obs-query"],
    graph: { ...body, contentDigest: routeGraphDigest(body) },
    query: { origin: "a", destination: "c", weights: { distanceM: 0, travelSeconds: 0, energyKWh: 1 }, maxTravelSeconds: null, maxEnergyKWh: null, sourceObservationIds: ["obs-query"] },
    budget: { maxExpandedLabels: 100, maxFrontierLabels: 100 },
  }
}
function seal(input: RouteSearchRequest): RouteSearchRequest {
  const { contentDigest, ...body } = input.graph
  void contentDigest
  input.graph.contentDigest = routeGraphDigest(body)
  return input
}

test("route search chooses lower declared energy, or faster route under a different explicit objective", () => {
  const request = fixture(), prior = structuredClone(request)
  const energy = searchRouteCandidates(request)
  assert.equal(energy.status, "CANDIDATE")
  assert.deepEqual(energy.candidate?.edgeIds, ["ab", "bc"])
  assert.deepEqual(energy.candidate?.energyKWh, { lower: 2, upper: 2 })
  assert.deepEqual(energy.candidate?.travelSeconds, { lower: 10, upper: 10 })
  assert.deepEqual(energy.candidate?.distanceM, { lower: 20, upper: 20 })
  assert.equal(energy.candidate?.worstCaseWeightedScore, 2)
  assert.equal(energy.optimalityScope, "declared-simple-path-model")
  assert.equal(energy.searchComplete, true)
  assert.equal(energy.executionAuthorized, false)
  assert.equal(energy.standing, "UNADMITTED")
  assert.equal(energy.authoritative, false)
  assert.equal(energy.monetaryCost, null)
  assert.equal(energy.commercialMargin, null)
  assert.equal(energy.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(energy.measurementSupportEstablished, false)
  const { contentDigest, ...body } = energy
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(request, prior)
  request.query.weights = { distanceM: 0, travelSeconds: 1, energyKWh: 0 }
  assert.deepEqual(searchRouteCandidates(request).candidate?.edgeIds, ["ac"])
})

test("route budgets compare upper interval sums and retain resource-tradeoff labels", () => {
  const request = fixture()
  request.query.maxEnergyKWh = 1.5
  assert.equal(searchRouteCandidates(request).status, "NO_PATH")
  request.query.maxEnergyKWh = 2
  assert.equal(searchRouteCandidates(request).status, "CANDIDATE")
  request.graph.edges[0]!.energyKWh = { lower: 0.5, upper: 1.1 }
  assert.equal(searchRouteCandidates(seal(request)).status, "NO_PATH")

  const tradeoff = fixture()
  tradeoff.graph.vertices.push("d")
  tradeoff.graph.edges = [edge("ab", "a", "b", 1, 1, 5), edge("ad", "a", "d", 1, 2, 0.5), edge("db", "d", "b", 1, 2, 0.5), edge("bc", "b", "c", 1, 1, 1)]
  tradeoff.query.weights = { distanceM: 0, travelSeconds: 1, energyKWh: 0 }
  tradeoff.query.maxEnergyKWh = 3
  const result = searchRouteCandidates(seal(tradeoff))
  assert.deepEqual(result.candidate?.edgeIds, ["ad", "db", "bc"])
  assert.equal(result.candidate?.worstCaseWeightedScore, 5)
})

test("turn restrictions bind previous edge identity and closed edges never become traversable", () => {
  const request = fixture()
  request.graph.forbiddenTurns = [{ fromEdgeId: "ab", toEdgeId: "bc", sourceObservationIds: ["obs-turn"] }]
  request.inputObservationIds.push("obs-turn")
  assert.deepEqual(searchRouteCandidates(seal(request)).candidate?.edgeIds, ["ac"])
  request.graph.edges[2]!.access = "closed"
  request.graph.edges[2]!.energyKWh = null
  const result = searchRouteCandidates(seal(request))
  assert.equal(result.status, "NO_PATH")
  assert.equal(result.searchComplete, true)
  assert.deepEqual(result.excludedEdges, [{ edgeId: "ac", reasons: ["access-closed"] }])
})

test("required unknown metrics and access retain incomplete standing; unused unknowns stay null", () => {
  const request = fixture()
  request.graph.edges[0]!.energyKWh = null
  const incomplete = searchRouteCandidates(seal(request))
  assert.equal(incomplete.status, "INCOMPLETE")
  assert.deepEqual(incomplete.candidate?.edgeIds, ["ac"])
  assert.equal(incomplete.optimalityEstablished, false)
  assert.equal(incomplete.searchComplete, false)
  assert.equal(incomplete.supportedSubgraphSearchComplete, true)
  const unused = fixture()
  unused.graph.edges[0]!.travelSeconds = null
  const result = searchRouteCandidates(seal(unused))
  assert.equal(result.status, "CANDIDATE")
  assert.equal(result.candidate?.travelSeconds, null)
  assert.equal(result.candidate?.worstCaseWeightedScore, 2)
  unused.query.maxTravelSeconds = 100
  assert.equal(searchRouteCandidates(unused).status, "INCOMPLETE")
  const unknown = fixture(); unknown.graph.edges[0]!.access = "unknown"
  assert.equal(searchRouteCandidates(seal(unknown)).status, "INCOMPLETE")
})

test("partial graph or edge support never establishes qualified optimality", () => {
  for (const partial of ["graph", "edge"]) {
    const request = fixture()
    if (partial === "graph") request.graph.partial = true
    else request.graph.edges[0]!.partial = true
    const result = searchRouteCandidates(seal(request))
    assert.equal(result.status, "INCOMPLETE")
    assert.equal(result.optimalityEstablished, false)
    assert.equal(result.candidate?.partial, true)
  }
})

test("exhausted expansion and frontier budgets retain best-known paths without READY or optimality", () => {
  const expansion = fixture(); expansion.budget.maxExpandedLabels = 1
  const truncated = searchRouteCandidates(expansion)
  assert.equal(truncated.status, "BUDGET_EXHAUSTED")
  assert.equal(truncated.terminationReason, "EXPANSION_LIMIT")
  assert.equal(truncated.searchComplete, false)
  assert.equal(truncated.supportedSubgraphSearchComplete, false)
  assert.equal(truncated.optimalityEstablished, false)
  assert.equal(truncated.candidate?.worstCaseWeightedScore, 3)
  assert.equal(truncated.expandedLabels, 1)
  const frontier = fixture(); frontier.budget.maxFrontierLabels = 1
  const capped = searchRouteCandidates(frontier)
  assert.equal(capped.status, "BUDGET_EXHAUSTED")
  assert.equal(capped.terminationReason, "FRONTIER_LIMIT")
  assert.equal(capped.peakFrontierLabels, 1)
})

test("parallel-edge ties are deterministic; zero metrics and origin-at-destination remain explicit", () => {
  const request = fixture()
  request.graph.edges.push(edge("zab", "a", "b", 10, 5, 1), edge("ba", "b", "a", 0, 0, 0))
  const forward = searchRouteCandidates(seal(request))
  request.graph.edges.reverse()
  assert.deepEqual(searchRouteCandidates(seal(request)).candidate?.edgeIds, forward.candidate?.edgeIds)
  assert.deepEqual(forward.candidate?.edgeIds, ["ab", "bc"])
  request.query.destination = "a"
  const empty = searchRouteCandidates(request)
  assert.equal(empty.status, "CANDIDATE")
  assert.deepEqual(empty.candidate?.edgeIds, [])
  assert.deepEqual(empty.candidate?.energyKWh, range(0))
})

test("RouteE numeric EdgeConfig exports preserve metres, edge-list identity and unknown model facts", () => {
  const row = { edge_id: 0, src_vertex_id: 10, dst_vertex_id: 20, distance: 175381, grade: 0, road_class: 3 }
  const base = { namespace: "pilot", edgeListId: "roads", sourceObservationIds: ["obs-edge-export"], metrics: [] }
  const edgeA = adaptRouteeEdgeRows([row], base)[0]!
  const edgeB = adaptRouteeEdgeRows([row], { ...base, edgeListId: "transit" })[0]!
  assert.equal(edgeA.id, "pilot:list:roads:edge:0")
  assert.equal(edgeA.from, "pilot:vertex:10")
  assert.notEqual(edgeA.id, edgeB.id)
  assert.deepEqual(edgeA.distanceM, range(175381))
  assert.equal(edgeA.travelSeconds, null)
  assert.equal(edgeA.energyKWh, null)
  assert.equal(edgeA.access, "unknown")
  assert.equal(edgeA.partial, true)
  const normalized = adaptRouteeEdgeRows([row], { ...base, metrics: [{ edgeId: 0, travelSeconds: range(100), energyKWh: range(2), access: "open", partial: false, sourceObservationIds: ["obs-model-output"] }] })[0]!
  assert.deepEqual(normalized.sourceObservationIds, ["obs-edge-export", "obs-model-output"])
  assert.deepEqual(normalized.energyKWh, range(2))
  assert.throws(() => adaptRouteeEdgeRows([row, row], base), /Duplicate edge/)
  assert.throws(() => adaptRouteeEdgeRows([{ ...row, edge_id: "0" }], base), /integer/)
  assert.throws(() => adaptRouteeEdgeRows([row], { ...base, metrics: [{ edgeId: 1, travelSeconds: null, energyKWh: null, access: "unknown", partial: true, sourceObservationIds: ["obs-missing"] }] }), /absent/)
})

test("routing rejects malformed identity, graph digests, signs, units-shape, lineage and authority", () => {
  const cases: ((input: RouteSearchRequest) => void)[] = [
    (r) => Object.assign(r, { tenantId: null }), (r) => Object.assign(r, { tenantId: 42 }),
    (r) => Object.assign(r, { authoritative: true }), (r) => { r.inputObservationIds = ["obs-query"] },
    (r) => { r.graph.contentDigest = `sha256:${"f".repeat(64)}` },
    (r) => { r.graph.edges[0]!.energyKWh = { lower: -1, upper: 1 }; seal(r) },
    (r) => { r.graph.edges[0]!.travelSeconds = { lower: 10, upper: 1 }; seal(r) },
    (r) => { r.graph.edges[0]!.to = "missing"; seal(r) },
    (r) => { r.graph.edges.push(structuredClone(r.graph.edges[0]!)); seal(r) },
    (r) => { r.query.weights = { distanceM: 0, travelSeconds: 0, energyKWh: 0 } },
    (r) => { r.query.weights.energyKWh = -1 }, (r) => { r.budget.maxExpandedLabels = 0 },
    (r) => { r.graph.forbiddenTurns = [{ fromEdgeId: "ab", toEdgeId: "ac", sourceObservationIds: ["obs-graph"] }]; seal(r) },
  ]
  for (const mutate of cases) { const input = fixture(); mutate(input); assert.throws(() => searchRouteCandidates(input)) }
})

test("routing refuses getters and sparse arrays without executing accessors", () => {
  let called = false
  const input = fixture()
  Object.defineProperty(input.query.weights, "energyKWh", { enumerable: true, get: () => { called = true; return 1 } })
  assert.throws(() => searchRouteCandidates(input), /Accessors/)
  assert.equal(called, false)
  const sparse = fixture(); sparse.graph.edges = new Array(2)
  assert.throws(() => searchRouteCandidates(sparse), /dense/)
})

test("routing agrees with independent exhaustive simple-path enumeration under resource budgets", () => {
  let state = 67131
  const random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32 }
  for (let trial = 0; trial < 60; trial += 1) {
    const request = fixture()
    request.graph.vertices = ["a", "b", "c", "d", "e"]
    request.graph.edges = []
    for (const from of request.graph.vertices) for (const to of request.graph.vertices) {
      if (from !== to && random() > 0.5) request.graph.edges.push(edge(`${from}${to}`, from, to, 1 + Math.floor(random() * 10), 1 + Math.floor(random() * 10), 1 + Math.floor(random() * 5)))
    }
    request.query.destination = "e"
    request.query.weights = { distanceM: 1, travelSeconds: 2, energyKWh: 3 }
    request.query.maxEnergyKWh = 8
    let expected = Infinity
    const visit = (vertex: string, seen: string[], score: number, energy: number) => {
      if (vertex === "e") { expected = Math.min(expected, score); return }
      for (const e of request.graph.edges.filter((e) => e.from === vertex && !seen.includes(e.to))) {
        const nextEnergy = energy + e.energyKWh!.upper
        if (nextEnergy <= 8) visit(e.to, [...seen, e.to], score + e.distanceM!.upper + 2 * e.travelSeconds!.upper + 3 * e.energyKWh!.upper, nextEnergy)
      }
    }
    visit("a", ["a"], 0, 0)
    const actual = searchRouteCandidates(seal(request))
    assert.equal(actual.candidate?.worstCaseWeightedScore ?? Infinity, expected, `trial ${trial}`)
    assert.equal(actual.status, Number.isFinite(expected) ? "CANDIDATE" : "NO_PATH")
  }
})
