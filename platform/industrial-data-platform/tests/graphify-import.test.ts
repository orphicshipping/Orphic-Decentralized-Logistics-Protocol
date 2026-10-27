import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical } from "../src/foundation/canonical"
import { importGraphifyEvidence, type GraphifyImportRequest } from "../src/scientific/graphify-import"
import { retrieveSystemSubgraph, validateSystemGraph } from "../src/scientific/system-graph"

function request(): GraphifyImportRequest {
  return {
    contract: "graphify.import.request.v1", tenantId: "tenant-a", importId: "import-1", namespace: "corridor-corpus",
    inputObservationIds: ["obs-export", "obs-source"], exportObservationId: "obs-export",
    sourceBindings: [{ sourceFile: "corridor.md", sourceObservationIds: ["obs-source"] }],
    relationMappings: [{ relation: "contradicts", kind: "conflicts-with", reverse: false }], unknownRelationPolicy: "hold",
    graph: {
      directed: false, multigraph: true, graph: {},
      nodes: [
        { id: "claim-a", label: "Facility opening A", file_type: "document", source_file: "corridor.md", source_location: "L3" },
        { id: "claim-b", label: "Facility opening B", file_type: "document", source_file: "corridor.md", source_location: null },
      ],
      links: [{ source: "claim-b", target: "claim-a", relation: "contradicts", confidence: "AMBIGUOUS", confidence_score: 0.4, source_file: "corridor.md" }],
    },
  }
}

test("Graphify node-link import preserves semantic arc direction even with directed:false", () => {
  const input = request()
  const before = structuredClone(input)
  const receipt = importGraphifyEvidence(input)
  const a = receipt.nodeIdBindings.find((binding) => binding.graphifyId === "claim-a")!.systemNodeId
  const b = receipt.nodeIdBindings.find((binding) => binding.graphifyId === "claim-b")!.systemNodeId
  assert.deepEqual(input, before)
  assert.equal(receipt.graph.edges[0]!.from, b)
  assert.equal(receipt.graph.edges[0]!.to, a)
  assert.equal(receipt.graph.edges[0]!.kind, "conflicts-with")
  assert.deepEqual(receipt.conflictEdgeIds, [receipt.graph.edges[0]!.id])
  assert.deepEqual(receipt.graph.nodes[0]!.sourceObservationIds, ["obs-export", "obs-source"])
  assert.equal(receipt.graph.nodes.every((node) => node.kind === "entity" && node.partial), true)
  assert.equal(receipt.standing, "UNADMITTED")
  assert.equal(receipt.authoritative, false)
  assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(receipt.measurementSupportEstablished, false)
  const { contentDigest, ...body } = receipt
  assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(validateSystemGraph(receipt.graph), receipt.graph)
  const retrieved = retrieveSystemSubgraph(receipt.graph, { seedNodeIds: [b], direction: "outgoing", maxDepth: 1, maxNodes: 8 })
  assert.equal(retrieved.nodes.length, 2)
  assert.equal(retrieved.edges.length, 1)
})

test("Graphify edges alias is supported without creating a second graph representation", () => {
  const links = request()
  const edges = request()
  edges.graph.edges = edges.graph.links
  delete edges.graph.links
  assert.equal(importGraphifyEvidence(links).graphDigest, importGraphifyEvidence(edges).graphDigest)
  edges.graph.links = []
  assert.throws(() => importGraphifyEvidence(edges), /exactly one/)
})

test("source schema and producer version remain declared provenance with unsupported versions refused", () => {
  const input = request()
  assert.equal(importGraphifyEvidence(input).sourceSchemaVersion, null)
  input.graph.graph = { schema_version: 1, graphify_version: "0.9.96" }
  const receipt = importGraphifyEvidence(input)
  assert.equal(receipt.sourceSchemaVersion, 1)
  assert.equal(receipt.graphifyVersionClaim, "0.9.96")
  input.graph.graph = { schema_version: 2 }
  assert.throws(() => importGraphifyEvidence(input), /Unsupported Graphify export schema/)
})

test("legacy _src/_tgt and explicit reverse mapping retain directed semantics", () => {
  const input = request()
  const links = input.graph.links as Record<string, unknown>[]
  links[0]!._src = "claim-a"; links[0]!._tgt = "claim-b"
  const receipt = importGraphifyEvidence(input)
  assert.equal(receipt.legacyDirectionMarkersApplied, 1)
  assert.equal(receipt.graph.edges[0]!.from, receipt.nodeIdBindings[0]!.systemNodeId)
  input.relationMappings = [{ relation: "contradicts", kind: "conflicts-with", reverse: true }]
  assert.equal(importGraphifyEvidence(input).graph.edges[0]!.to, receipt.nodeIdBindings[0]!.systemNodeId)
  links[0]!._src = "unrelated"
  assert.throws(() => importGraphifyEvidence(input), /cannot redirect/)
  delete links[0]!._tgt
  assert.throws(() => importGraphifyEvidence(input), /legacy direction target/)
})

test("unknown relations are explicitly held or rejected and never assigned invented semantics", () => {
  const input = request()
  const links = input.graph.links as Record<string, unknown>[]
  links.push({ source: "claim-a", target: "claim-b", relation: "related_to", confidence: "INFERRED", source_file: "corridor.md" })
  const receipt = importGraphifyEvidence(input)
  assert.equal(receipt.graph.edges.length, 1)
  assert.deepEqual(receipt.heldRelations.map((item) => [item.index, item.relation, item.reason]), [[1, "related_to", "unmapped-relation"]])
  assert.deepEqual(receipt.heldRelations[0]!.sourceObservationIds, ["obs-export", "obs-source"])
  input.unknownRelationPolicy = "reject"
  assert.throws(() => importGraphifyEvidence(input), /No semantic mapping/)
})

test("parallel and conflicting claims are retained while duplicate node overwrites are refused", () => {
  const input = request()
  const links = input.graph.links as Record<string, unknown>[]
  links.push({ ...links[0]!, source_location: "L99", confidence: "EXTRACTED" })
  const receipt = importGraphifyEvidence(input)
  assert.equal(receipt.graph.edges.length, 2)
  assert.equal(new Set(receipt.graph.edges.map((edge) => edge.id)).size, 2)
  assert.equal(receipt.conflictEdgeIds.length, 2)
  const nodes = input.graph.nodes as Record<string, unknown>[]
  nodes.push({ ...nodes[0]!, label: "Conflicting replacement" })
  assert.throws(() => importGraphifyEvidence(input), /Duplicate graphify node identity/)
})

test("unbound source paths and source-free nodes remain partial export-only claims", () => {
  const input = request()
  const nodes = input.graph.nodes as Record<string, unknown>[]
  nodes[0]!.source_file = "unbound.md"
  nodes[1]!.source_file = null
  const receipt = importGraphifyEvidence(input)
  assert.deepEqual(receipt.unboundSourceFiles, ["unbound.md"])
  assert.equal(receipt.missingSourceItemCount, 2)
  assert.deepEqual(receipt.graph.nodes[0]!.sourceObservationIds, ["obs-export"])
  assert.equal(receipt.partial, true)
})

test("tenant, namespace, lineage, direction endpoints and hyperedge boundaries fail closed", () => {
  const base = request()
  const cases: Array<(input: GraphifyImportRequest) => void> = [
    (input) => { input.inputObservationIds = ["obs-export"] },
    (input) => { input.inputObservationIds = ["obs-export", "obs-source", "unrelated"] },
    (input) => { input.sourceBindings = [{ sourceFile: "missing.md", sourceObservationIds: ["obs-source"] }] },
    (input) => { (input.graph.nodes as Record<string, unknown>[])[0]!.tenantId = "tenant-b" },
    (input) => { (input.graph.nodes as Record<string, unknown>[])[0]!.authoritative = true },
    (input) => { (input.graph.links as Record<string, unknown>[])[0]!.target = "unknown" },
    (input) => { input.graph.hyperedges = [{ nodes: ["claim-a", "claim-b"] }] },
    (input) => { input.graph.graph = { hyperedges: [{ nodes: ["claim-a", "claim-b"] }] } },
    (input) => { input.namespace = "../tenant-b" },
  ]
  for (const mutate of cases) { const input = structuredClone(base); mutate(input); assert.throws(() => importGraphifyEvidence(input)) }
  const otherTenant = request(); otherTenant.tenantId = "tenant-b"
  const otherNamespace = request(); otherNamespace.namespace = "different"
  assert.notEqual(importGraphifyEvidence(base).nodeIdBindings[0]!.systemNodeId, importGraphifyEvidence(otherTenant).nodeIdBindings[0]!.systemNodeId)
  assert.notEqual(importGraphifyEvidence(base).nodeIdBindings[0]!.systemNodeId, importGraphifyEvidence(otherNamespace).nodeIdBindings[0]!.systemNodeId)
})

test("malformed, accessor, sparse, cyclic, nonfinite and oversized exports are refused", () => {
  const input = request()
  const malicious = structuredClone(input)
  let getterCalled = false
  Object.defineProperty(malicious.graph, "nodes", { enumerable: true, get: () => { getterCalled = true; return [] } })
  assert.throws(() => importGraphifyEvidence(malicious), /accessors/)
  assert.equal(getterCalled, false)
  const sparse = request(); sparse.graph.nodes = new Array(2)
  assert.throws(() => importGraphifyEvidence(sparse), /dense/)
  const cyclic = request(); cyclic.graph.graph = cyclic.graph
  assert.throws(() => importGraphifyEvidence(cyclic), /acyclic/)
  const infinite = request(); (infinite.graph.links as Record<string, unknown>[])[0]!.confidence_score = Infinity
  assert.throws(() => importGraphifyEvidence(infinite), /Nonfinite/)
  const oversized = request(); oversized.graph.extra = "x".repeat(4_097)
  assert.throws(() => importGraphifyEvidence(oversized), /Oversized/)
})
