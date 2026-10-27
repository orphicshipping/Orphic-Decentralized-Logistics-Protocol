import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { correctionImpactRehearsalCases } from "../src/pilot/correction-impact-rehearsal"
import { executeCorrectionImpact, type CorrectionImpactRequest } from "../src/scientific/correction-impact"
import { graphDigest, type SystemEdge } from "../src/scientific/system-graph"

function fixture(): CorrectionImpactRequest { return structuredClone(correctionImpactRehearsalCases()[0].payload) as CorrectionImpactRequest }
function refresh(r: CorrectionImpactRequest): void { r.graphDigest = graphDigest(r.graph) }
function run(r = fixture()) { return executeCorrectionImpact(r) }

test("a proposed correction traces typed directions to derived, projection and delivery without changing history", () => {
  const r = fixture(), before = structuredClone(r), out = run(r)
  assert.equal(out.status, "ASSESSED")
  assert.deepEqual(out.projections.filter((node) => node.requiresReevaluation).map((node) => node.nodeId), ["delivery", "method", "projection"])
  assert.deepEqual(out.scenarios[0].exactContentAliasRoots, ["source-alias", "source-old"])
  assert.equal(out.scenarios[0].scenario, "IF_PROPOSED_CORRECTION_TAKES_EFFECT")
  assert.equal(out.projections.find((node) => node.nodeId === "delivery")!.suggestedReview, "REVIEW_DELIVERY_AND_RECORDED_RECIPIENTS")
  assert.equal(out.projections.find((node) => node.nodeId === "unrelated")!.status, "NOT_REACHED_IN_SELECTED_RELIANCE")
  assert.deepEqual(r, before)
  for (const key of ["acceptedCorrectionHistoryEstablished", "originalEvidenceRewritten", "canonicalStalenessUpdated", "deliveriesRevoked", "recipientNotificationsSent", "recomputationDispatched", "authoritative", "measurementSupportEstablished", "executionAuthorized"] as const) assert.equal(out[key], false)
  assert.equal(out.standing, "UNADMITTED"); assert.equal(out.sourceLinkage, "DECLARED_REFERENCES")
  assert.equal(out.inputDigest, `sha256:${hashCanonical(r)}`)
  const { contentDigest, ...body } = out; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.deepEqual(run(r), out)
  assert.deepEqual(createRetainedObservationEnvelope(r.tenantId, createOperationsRequestObservation("obs-pilot-impact-request", r.tenantId, r)).observation.request, r)
})

test("history and conflict edges never silently become computational reliance", () => {
  const r = fixture(); r.dependencies = []
  const out = run(r)
  assert.equal(out.status, "PARTIAL"); assert.deepEqual(out.coverage.omittedEligibleEdgeIds, ["delivered-derivation", "input", "projected-output"])
  assert.equal(out.projections.find((node) => node.nodeId === "delivery")!.requiresReevaluation, false)
  r.dependencies = [{ edgeId: "historical-correction", prerequisiteNodeId: "source-replacement", dependentNodeId: "source-old", sourceObservationIds: ["obs-pilot-impact-measurement"] }]
  assert.throws(() => run(r), /history, conflict/)
  const backwards = fixture(); backwards.dependencies[1].prerequisiteNodeId = "projection"; backwards.dependencies[1].dependentNodeId = "method"
  assert.throws(() => run(backwards), /direction/)
})

test("node, edge and depth limits expose an unvisited frontier instead of certifying unaffected nodes", () => {
  for (const budget of [{ maxVisitedNodesPerCorrection: 2 }, { maxTraversedEdgesPerCorrection: 0 }, { maxDepth: 0 }]) {
    const r = fixture(); Object.assign(r.budget, budget)
    const out = run(r)
    assert.equal(out.status, "PARTIAL"); assert.equal(out.scenarios[0].truncated, true)
    assert.ok(out.scenarios[0].unvisitedFrontierNodeIds.includes("method"))
    assert.equal(out.coverage.declaredTraversalComplete, false)
    assert.ok(out.projections.every((node) => !node.currentnessEstablished))
  }
})

test("a dependency cycle holds every projection and returns a genuine closed witness", () => {
  const r = fixture(), e: SystemEdge = { id: "cycle", tenantId: r.tenantId, kind: "derives-from", from: "method", to: "delivery", sourceObservationIds: ["obs-pilot-impact-measurement"], attributes: {} }
  r.graph = { ...r.graph, edges: [...r.graph.edges, e] }; refresh(r)
  r.dependencies.push({ edgeId: "cycle", prerequisiteNodeId: "delivery", dependentNodeId: "method", sourceObservationIds: [...e.sourceObservationIds] })
  const out = run(r)
  assert.equal(out.status, "HELD"); assert.equal(out.cycle.detected, true)
  assert.equal(out.cycle.witnessNodeIds![0], out.cycle.witnessNodeIds!.at(-1))
  assert.deepEqual(new Set(out.cycle.witnessNodeIds), new Set(["method", "projection", "delivery"]))
  assert.ok(out.projections.every((node) => node.status === "NOT_ASSESSED_CYCLE"))
})

test("unresolved and partial evidence remain visible; absent replacement is not invented", () => {
  const r = fixture(); r.unresolvedDependencies = [{ dependentNodeId: "delivery", externalReference: "external-evidence", sourceObservationIds: ["obs-pilot-impact-measurement"] }]
  r.graph = { ...r.graph, nodes: r.graph.nodes.map((node) => node.id === "projection" ? { ...node, partial: true } : node) }; refresh(r)
  r.corrections[0].replacementNodeId = null; r.corrections[0].replacementContentDigest = null
  const out = run(r)
  assert.equal(out.status, "PARTIAL"); assert.deepEqual(out.coverage.partialNodeIds, ["projection"])
  assert.equal(out.scenarios[0].replacementRetained, false)
  assert.deepEqual(out.scenarios[0].unresolvedDependenciesAtReachedNodes, r.unresolvedDependencies)
  assert.equal(out.coverage.scientificDependencyCompletenessEstablished, false)
})

test("declared acceptance cannot establish accepted history; declared rejection has no active impact scenario", () => {
  const r = fixture(), review = "obs-pilot-impact-review"
  r.corrections[0].declaredDisposition = "DECLARED_ACCEPTED"; r.corrections[0].reviewObservationId = review
  assert.throws(() => run(r), /review/)
  r.corrections[0].sourceObservationIds.push(review); r.inputObservationIds.push(review)
  const accepted = run(r)
  assert.equal(accepted.scenarios[0].acceptedHistoryEstablished, false)
  assert.equal(accepted.scenarios[0].scenario, "IF_DECLARED_ACCEPTANCE_IS_EFFECTIVE")
  r.corrections[0].declaredDisposition = "DECLARED_REJECTED"
  const rejected = run(r)
  assert.ok(rejected.projections.every((node) => !node.requiresReevaluation))
  assert.equal(rejected.scenarios[0].traversalStatus, "NOT_RUN_DECLARED_REJECTION")
})

test("correction, claim and review identities cannot collide within or across scenarios", () => {
  const r = fixture(), correction = r.corrections[0]
  correction.declaredDisposition = "DECLARED_ACCEPTED"; correction.reviewObservationId = correction.id
  correction.sourceObservationIds.push(correction.id); r.inputObservationIds.push(correction.id)
  assert.throws(() => run(r), /occurrences must remain distinct/)
  const sharedClaim = fixture(); sharedClaim.corrections.push({ ...structuredClone(sharedClaim.corrections[0]), id: "another-correction" })
  assert.throws(() => run(sharedClaim), /occurrences must remain distinct/)
  const crossed = fixture(), first = crossed.corrections[0]
  first.declaredDisposition = "DECLARED_ACCEPTED"; first.reviewObservationId = "obs-pilot-another-claim"; first.sourceObservationIds.push(first.reviewObservationId)
  crossed.corrections.push({ ...structuredClone(first), id: "another-correction", claimObservationId: first.reviewObservationId, reviewObservationId: first.claimObservationId })
  crossed.inputObservationIds.push(first.reviewObservationId)
  assert.throws(() => run(crossed), /occurrences must remain distinct/)
})

test("source replacement cannot be an old-content alias; a replacement depending on corrected evidence remains affected", () => {
  const r = fixture(); r.corrections[0].replacementNodeId = "source-alias"; r.corrections[0].replacementContentDigest = r.corrections[0].sourceContentDigest
  assert.throws(() => run(r), /distinct source bytes/)
  const dependent = fixture(), e: SystemEdge = { id: "dependent-replacement", tenantId: dependent.tenantId, kind: "derives-from", from: "source-replacement", to: "source-old", sourceObservationIds: ["obs-pilot-impact-measurement"], attributes: {} }
  dependent.graph = { ...dependent.graph, edges: [...dependent.graph.edges, e] }; refresh(dependent)
  dependent.dependencies.push({ edgeId: e.id, prerequisiteNodeId: "source-old", dependentNodeId: "source-replacement", sourceObservationIds: [...e.sourceObservationIds] })
  const out = run(dependent)
  assert.equal(out.scenarios[0].replacementReachedByCorrectedReliance, true)
  assert.equal(out.projections.find((node) => node.nodeId === "source-replacement")!.requiresReevaluation, true)
})

test("digest, exact lineage, foreign tenant and graph standing substitutions fail closed", () => {
  const digest = fixture(); digest.graphDigest = `sha256:${"0".repeat(64)}`; assert.throws(() => run(digest), /digest/)
  const sources = fixture(); sources.inputObservationIds.push("obs-unrelated"); assert.throws(() => run(sources), /exactly equal/)
  const nested = fixture(); nested.graph = { ...nested.graph, tenantId: "foreign-tenant" }; assert.throws(() => run(nested), /tenant/)
  const standing = fixture(); standing.graph = { ...standing.graph, nodes: standing.graph.nodes.map((node, i) => i ? node : { ...node, attributes: { standing: "ADMITTED" } }) }; refresh(standing)
  assert.throws(() => run(standing), /foreign standing/)
  const sourceDigest = fixture(); sourceDigest.corrections[0].sourceContentDigest = `sha256:${"0".repeat(64)}`; assert.throws(() => run(sourceDigest), /exact retained source/)
})

test("strict JSON refuses getters without executing them, sparse arrays, excessive depth and oversized text", () => {
  const getter = fixture(); let called = false
  Object.defineProperty(getter.graph.nodes[0].attributes, "value", { enumerable: true, get() { called = true; return 1 } })
  assert.throws(() => run(getter), /Getters/); assert.equal(called, false)
  const sparse = fixture(); const array = [0, 1]; delete array[0]; Object.assign(array, { extra: 0 }); sparse.graph = { ...sparse.graph, nodes: sparse.graph.nodes.map((node, i) => i ? node : { ...node, attributes: { x: array } }) }
  assert.throws(() => run(sparse), /Sparse/)
  const big = fixture(); big.graph = { ...big.graph, nodes: big.graph.nodes.map((node, i) => i ? node : { ...node, attributes: { text: "x".repeat(100_000) } }) }; assert.throws(() => run(big), /byte budget/)
  const shallow = fixture(); shallow.budget.maxDepth = 33; assert.throws(() => run(shallow), /integer/)
})
