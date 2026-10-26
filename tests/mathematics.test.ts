import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { CANONICAL_POLICY, FoundationError, canonical, isFoundationError, sha256 } from "../src/foundation/canonical"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { declareArrow, compose, boundaryMismatch } from "../src/mathematics/contract"
import { governObservation, governSpecification } from "../src/mathematics/govern"
import { TRANSFORMATION_LAWS } from "../src/mathematics/laws"
import {
  TYPES,
  addDerivation,
  addRelationship,
  causalSignature,
  declareGeodetic,
  deduplicate,
  invertPermutation,
  lowerText,
  mapDistance,
  markText,
  neighborsById,
  neighborsByLabel,
  normalizeFields,
  operationAllowed,
  parallel,
  parseFields,
  permute,
  pipeline,
  progressUnder,
  projectWebMercator,
  rank,
  readIndex,
  ready,
  refuseAdmission,
  renameCanonical,
  renameField,
  renameIds,
  retainBytes,
  routeMeaning,
  scaleLength,
  scalePrice,
  semanticBatch,
  separateOrders,
  stepAcquisition,
  textIdentity,
  toCanonical,
  trimText,
  type GraphEdge,
  type MultiGraph,
} from "../src/mathematics/structures"
import { PORTFOLIO } from "../src/platform/pipeline"
import { AcquisitionRuntime } from "../src/platform/runtime"
import { censusJson } from "./source-fixtures"
import { foundation, repoRoot } from "./support"

test("every published law is one of the laws this file demonstrates", () => {
  const demonstrated = new Set([
    "specification-subordinate",
    "declaration-required",
    "evidence-identity",
    "observation-decision-split",
    "execution-cannot-admit",
    "workspace-boundary",
    "index-does-not-promote",
    "retry-budget",
    "conditional-progress",
    "batch-invariance",
    "rename-equivariance",
    "ordered-meaning",
    "group-versus-lossy",
    "composition-boundary",
    "identity-associativity",
    "rename-encoding-commutes",
    "graph-versus-dag",
    "orders-distinct",
    "geometry-structures",
    "missing-coordinate",
    "spatial-frames",
    "projection-distorts",
  ])
  assert.equal(TRANSFORMATION_LAWS.length, demonstrated.size)
  for (const law of TRANSFORMATION_LAWS) assert.equal(demonstrated.has(law.id), true)
})

test("a specification cannot outrank a declared arrow", () => {
  assert.throws(
    () => governSpecification(readIndex, { id: "spec.promote", arrowId: "read-index", admit: true }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  assert.throws(
    () => governSpecification(readIndex, { id: "spec.distance", arrowId: "read-index", preserveDistance: true }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  assert.throws(
    () => governSpecification(scalePrice, { id: "spec.compose", arrowId: "scale-price", composeWith: TYPES.length }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  assert.throws(
    () =>
      governObservation({
        standing: "UNADMITTED",
        scientificAuthority: false,
        canonicalId: null,
        contentDigest: "sha256:" + "a".repeat(64),
        artifactHash: "a".repeat(64),
        spatial: { geometry: null, presence: "UNAVAILABLE" },
        native: { price: { presence: "MISSING_MARKER", typed: 0 } },
      }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spec-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  assert.throws(
    () => fx.submitGeometry(LOCAL.tokens.ada, { kind: "Point", coordinates: [-82.4, 42.97] }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  assert.throws(
    () => fx.submitGeometry(LOCAL.tokens.ada, {
      kind: "Point",
      coordinates: [null, 42.97],
      structure: "lon-lat-adapter",
      axisOrder: "lon,lat",
      uncertainty: "longitude was not observed",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
  const schematic = fx.submitGeometry(LOCAL.tokens.ada, {
    kind: "Point",
    coordinates: [-82.4, 42.97],
    structure: "schematic",
    axisOrder: "lon,lat",
    uncertainty: "Schematic fixture coordinate. Not a survey.",
  })
  assert.equal(schematic.kind, "Point")
  const stored = [...fx.fold().assertions.values()].find((item) => item.id === schematic.assertionId)
  assert.equal(stored?.geometry?.geodetic, false)
  assert.equal(stored?.geometry?.role, "schematic")
  const adapted = fx.submitGeometry(LOCAL.tokens.ada, {
    kind: "Point",
    coordinates: [-82.4, 42.97],
    structure: "lon-lat-adapter",
    axisOrder: "lon,lat",
    uncertainty: "Adapter reading.",
  })
  const adaptedStored = [...fx.fold().assertions.values()].find((item) => item.id === adapted.assertionId)
  assert.equal(adaptedStored?.geometry?.geodetic, true)
  assert.equal(adaptedStored?.geometry?.convention, "longitude-then-latitude")
  assert.throws(
    () => fx.submitGeometry(LOCAL.tokens.ada, {
      kind: "Point",
      coordinates: [0, 120],
      structure: "lon-lat-adapter",
      uncertainty: "latitude out of domain",
    }),
    (error: unknown) => isFoundationError(error) && error.code === "specification-superseded",
  )
})

test("a transformation must declare its boundary", () => {
  assert.throws(
    () =>
      declareArrow({
        id: "bare",
        version: "v1",
        domain: TYPES.text,
        codomain: TYPES.text,
        accepts: "",
        changes: [],
        preserves: [],
        validWhen: "never",
        failure: [],
        provenance: { entity: "", activity: "", agent: "" },
        invertible: false,
        lossy: true,
        apply: (input: string) => input,
      }),
    (error: unknown) => isFoundationError(error) && error.code === "declaration",
  )
})

test("retain, parse, and refusal keep origin and withhold authority", () => {
  const bytes = Buffer.from(JSON.stringify({ a: "1", note: "dropped-origin" }), "utf8")
  const retained = retainBytes.apply(bytes)
  assert.equal(retained.digest, sha256(bytes))
  assert.equal(retained.bytes.equals(bytes), true)
  const parsed = parseFields.apply(retained)
  assert.equal(parsed.digest, retained.digest)
  assert.deepEqual(parsed.dropped, ["note"])
  assert.equal(parsed.fields.a, "1")
  const other = Buffer.from(JSON.stringify({ a: "1", note: "different" }), "utf8")
  assert.equal(parseFields.apply(retainBytes.apply(other)).fields.a, parsed.fields.a)
  assert.notEqual(sha256(other), retained.digest)
  const observation = normalizeFields.apply(parsed)
  assert.equal(observation.standing, "UNADMITTED")
  assert.equal(observation.scientificAuthority, false)
  const refusal = refuseAdmission.apply(observation)
  assert.equal(refusal.disposition, "REFUSED")
  assert.equal(refusal.scientificAuthority, false)
  assert.notEqual(refusal.disposition, observation.standing)
  const through = pipeline().apply(bytes)
  assert.equal(through.digest, retained.digest)
  assert.equal(through.standing, "UNADMITTED")
  const view = readIndex.apply({ head: "abc", unadmittedIds: [observation.id] })
  assert.equal(view.authoritative, false)
  assert.deepEqual(view.observationIds, [observation.id])
})

test("retry rank decreases, and progress is conditional", () => {
  let state = ready(2)
  const first = stepAcquisition(state, { kind: "failure" })
  assert.equal(first.budget, 1)
  assert.ok(rank(first) < rank(state))
  state = first
  const second = stepAcquisition(state, { kind: "failure" })
  assert.equal(second.state, "budget-exhausted")
  assert.equal(second.budget, 0)
  assert.ok(rank(second) < rank(state))
  assert.equal(stepAcquisition(second, { kind: "failure" }).budget, 0)
  const published = progressUnder({ eligible: true, bytes: true, budget: 2 })
  assert.equal(published.state, "published")
  assert.equal(published.authority, false)
  assert.equal(published.digest, "sha256:present")
  const blocked = progressUnder({ eligible: false, bytes: true, budget: 2 })
  assert.equal(blocked.state, "blocked")
  assert.equal(blocked.fetched, false)
  const stalled = ready(2)
  assert.equal(rank(stalled), rank({ ...stalled }))
  assert.notEqual(stalled.state, "published")
})

test("unordered batches, id renames, routes, and causal order obey different laws", () => {
  const batch = [
    { key: "b", digest: "sha256:2" },
    { key: "a", digest: "sha256:1" },
  ]
  const swapped = permute(batch, [1, 0])
  assert.equal(semanticBatch(batch), semanticBatch(swapped))
  assert.notEqual(semanticBatch([batch[0]!, batch[0]!]), semanticBatch([batch[0]!]))
  assert.equal(canonical(["loaded", "loaded"]), '["loaded","loaded"]')
  assert.equal(canonical(null), "null")
  assert.equal(CANONICAL_POLICY.duplicates, "preserved-in-arrays")
  assert.notEqual(causalSignature([{ id: "loaded" }, { id: "sailed" }]), causalSignature([{ id: "sailed" }, { id: "loaded" }]))
  const permutation = [1, 0]
  assert.deepEqual(permute(permute(batch, permutation), invertPermutation(permutation)), batch)
  assert.deepEqual(deduplicate(["a", "a"]), ["a"])
  assert.notDeepEqual(deduplicate(["a", "a"]), ["a", "a"])
  const route = ["plant", "port", "yard"]
  assert.notEqual(routeMeaning(route), routeMeaning([...route].reverse()))
  const causal = [{ id: "loaded" }, { id: "sailed" }, { id: "discharged" }]
  assert.notEqual(causalSignature(causal), causalSignature([...causal].reverse()))
  const graph: MultiGraph = {
    nodes: [
      { id: "n1", label: "plant" },
      { id: "n2", label: "port" },
    ],
    edges: [{ id: "e1", type: "ships-to", from: "n1", to: "n2", sources: ["fixture"] }],
  }
  const map = { n1: "x1", n2: "x2", e1: "y1" }
  const renamed = renameIds(graph, map)
  assert.deepEqual(neighborsByLabel(renamed, "plant"), neighborsByLabel(graph, "plant"))
  assert.deepEqual(neighborsById(renamed, "x1"), neighborsById(graph, "n1").map((id) => map[id as "n1" | "n2"]))
  assert.deepEqual(renamed.edges.map((edge) => edge.type), ["ships-to"])
})

test("composition, identity, and associativity follow the declared boundaries", () => {
  const once = compose(trimText, lowerText)
  const marked = compose(once, markText)
  const regrouped = compose(trimText, compose(lowerText, markText))
  assert.equal(marked.apply("  Ab "), regrouped.apply("  Ab "))
  assert.equal(compose(textIdentity, trimText).apply("  Ab "), trimText.apply("  Ab "))
  assert.equal(compose(trimText, textIdentity).apply("  Ab "), trimText.apply("  Ab "))
  assert.equal(once.lossy, true)
  assert.equal(once.invertible, false)
  assert.throws(
    () => compose(scalePrice, scaleLength),
    (error: unknown) => isFoundationError(error) && error.code === "type-incompatible",
  )
  assert.match(
    boundaryMismatch(
      { ...TYPES.price, id: "quantity" },
      { ...TYPES.length, id: "quantity" },
    ) ?? "",
    /Unit/,
  )
  assert.throws(
    () => compose(parseFields as never, readIndex as never),
    (error: unknown) => isFoundationError(error) && error.code === "type-incompatible",
  )
  const digitsOnly = declareArrow({
    ...lowerText,
    id: "digits",
    preserves: ["digits"],
    apply: (input: string) => input,
  })
  assert.equal(compose(lowerText, digitsOnly).apply("Ab"), "ab")
  assert.throws(
    () => compose(lowerText, digitsOnly, { sharedInvariant: "case" }),
    (error: unknown) => isFoundationError(error) && error.code === "shared-invariant",
  )
  let later = 0
  const failing = declareArrow({
    ...trimText,
    id: "fail-trim",
    apply: () => {
      throw new FoundationError("text", "trim failed")
    },
  })
  const counting = declareArrow({
    ...lowerText,
    id: "count-lower",
    apply: (input: string) => {
      later += 1
      return input.toLowerCase()
    },
  })
  assert.throws(() => compose(failing, counting).apply(" Ab "), (error: unknown) => isFoundationError(error) && error.code === "text")
  assert.equal(later, 0)
})

test("a functor is claimed only where identity and composition are preserved", () => {
  const record = { fields: { a: "1", b: "2" } }
  const renamed = renameField(renameField(record, "a", "c"), "c", "d")
  assert.equal(
    toCanonical(renamed),
    renameCanonical(renameCanonical(toCanonical(record), "a", "c"), "c", "d"),
  )
  assert.equal(toCanonical(record), toCanonical({ fields: { ...record.fields } }))
  assert.throws(() => compose(parseFields as never, readIndex as never), /not domain/)
  assert.equal(TRANSFORMATION_LAWS.find((law) => law.id === "rename-encoding-commutes")?.statement.includes("not a functor"), true)
})

test("relationships may cycle and evidence lineage may not", () => {
  const nodes = [
    { id: "a", label: "mine" },
    { id: "b", label: "smelter" },
    { id: "c", label: "yard" },
  ]
  let graph: MultiGraph = { nodes, edges: [] }
  const edge = (id: string, from: string, to: string): GraphEdge => ({
    id,
    type: "supplies",
    from,
    to,
    sources: ["fixture"],
  })
  graph = addRelationship(graph, edge("ab", "a", "b"))
  graph = addRelationship(graph, edge("bc", "b", "c"))
  graph = addRelationship(graph, edge("ca", "c", "a"))
  assert.equal(graph.edges.length, 3)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rel-"))
  const ledger = foundation(root)
  preparePolyethylene(ledger, repoRoot)
  ledger.observeRelationship(LOCAL.tokens.ada, { id: "edge-1", type: "supplies", from: "mine", to: "smelter", sources: ["fixture-a"] })
  ledger.observeRelationship(LOCAL.tokens.ada, { id: "edge-2", type: "supplies", from: "mine", to: "smelter", sources: ["fixture-b"] })
  ledger.observeRelationship(LOCAL.tokens.ada, { id: "edge-3", type: "supplies", from: "smelter", to: "mine", sources: ["fixture-a"] })
  const edges = [...ledger.fold().relationships.values()]
  assert.equal(edges.length, 3)
  assert.equal(edges.every((edge) => edge.admitted === false && edge.canonicalId === null), true)
  const line = addDerivation([], { id: "act-1", used: ["record-a"], generated: "record-b", agent: "parser" })
  const longer = addDerivation(line, { id: "act-2", used: ["record-b"], generated: "record-c", agent: "normalizer" })
  assert.equal(longer.length, 2)
  assert.throws(
    () => addDerivation(longer, { id: "act-3", used: ["record-c"], generated: "record-a", agent: "indexer" }),
    (error: unknown) => isFoundationError(error) && error.code === "provenance-cycle",
  )
  const one = separateOrders({
    dependency: ["bytes", "retained", "parsed"],
    causal: ["loaded", "sailed"],
    evidence: ["obs-1"],
    authorized: false,
    decisionAt: null,
  })
  const more = separateOrders({
    dependency: ["bytes", "retained", "parsed"],
    causal: ["loaded", "sailed"],
    evidence: ["obs-1", "obs-2", "obs-3"],
    authorized: false,
    decisionAt: null,
  })
  assert.equal(more.authorization, one.authorization)
  assert.equal(more.confidence, "PROVENANCE")
  assert.equal(more.decisionAt, null)
  assert.equal(more.evidenceGrantsPermission, false)
  assert.notEqual(more.evidenceInclusion.length, one.evidenceInclusion.length)
  assert.notDeepEqual(more.dependency, more.causal)
})

test("geometry is declared by structure, and missing coordinates are not zero", () => {
  assert.equal(operationAllowed("topology", "distance"), false)
  assert.equal(operationAllowed("affine", "distance"), false)
  assert.equal(operationAllowed("geodetic", "distance"), false)
  assert.equal(operationAllowed("metric", "project"), false)
  assert.equal(operationAllowed("affine", "parallel"), true)
  assert.equal(parallel([2, 0], [4, 0]), true)
  const missing = declareGeodetic({
    coordinates: [undefined, 40],
    axisOrder: "lon,lat",
    uncertainty: "unknown",
  })
  assert.equal(missing.presence, "UNAVAILABLE")
  assert.equal(missing.coordinates, null)
  assert.throws(
    () => projectWebMercator(missing),
    (error: unknown) => isFoundationError(error) && error.code === "coordinate-missing",
  )
  const explicitZero = declareGeodetic({
    coordinates: [0, 0],
    axisOrder: "lon,lat",
    uncertainty: "declared zero, not a missing value",
  })
  const origin = projectWebMercator(explicitZero)
  assert.ok(origin.coordinates)
  assert.ok(Math.abs(origin.coordinates[0] ?? 1) < 1e-6)
  assert.ok(Math.abs(origin.coordinates[1] ?? 1) < 1e-6)
  assert.equal(origin.preservesDistance, false)
  assert.equal(origin.preservesArea, false)
  const swapped = declareGeodetic({
    coordinates: [40, -70],
    axisOrder: "lat,lon",
    uncertainty: "axis order is part of the declaration",
  })
  assert.throws(
    () => projectWebMercator(swapped),
    (error: unknown) => isFoundationError(error) && error.code === "structure-mismatch",
  )
  const east = projectWebMercator(declareGeodetic({
    coordinates: [1, 60],
    axisOrder: "lon,lat",
    uncertainty: "fixture",
  }))
  const west = projectWebMercator(declareGeodetic({
    coordinates: [0, 60],
    axisOrder: "lon,lat",
    uncertainty: "fixture",
  }))
  const onMap = mapDistance(west, east)
  const equatorLength = 6_378_137 * (Math.PI / 180)
  const parallelLength = equatorLength * Math.cos((60 * Math.PI) / 180)
  assert.equal(onMap.groundDistance, false)
  assert.ok(Math.abs(onMap.value - equatorLength) < 1)
  assert.ok(onMap.value > parallelLength * 1.5)
})

test("the ledger index does not promote an unadmitted observation", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "laws-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  const runtime = new AcquisitionRuntime(fx, async () => ({
    body: Buffer.from(censusJson("J B HUNT TRANSPORT INC"), "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  const job = await runtime.runSource("fmcsa-company-census", "worker-a")
  assert.equal(job.state, "published")
  assert.equal(job.admissionDisposition, "REFUSED")
  const hits = fx.searchCandidates(PORTFOLIO.token, "80806")
  assert.equal(hits.standing, "UNADMITTED")
  assert.equal(hits.sourceTruthClaimed, false)
  const indexed = new Set(fx.committedRecords().map((record) => record.assertionId))
  for (const hit of hits.hits) assert.equal(indexed.has(String(hit.id)), false)
  assert.equal(fx.searchCandidates(LOCAL.tokens.cleo, "80806").hits.length, 0)
  assert.throws(
    () =>
      fx.recordAdmissionRefusal(PORTFOLIO.token, {
        observationId: "obs-forbid",
        observationDigest: "digest",
        artifactHash: "abc",
        sourceId: "fmcsa-company-census",
        idempotencyKey: "refuse-laws",
        acquiredAt: fx.now(),
        eventTime: null,
        sourceTime: null,
        admit: true,
      }),
    (error: unknown) => isFoundationError(error) && error.code === "ncp-cannot-admit",
  )
})
