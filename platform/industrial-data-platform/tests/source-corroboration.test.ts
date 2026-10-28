import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { executeSourceCorroboration, SOURCE_CORROBORATION_TRANSFORMATIONS, type CorroborationReading, type SourceCorroborationRequest } from "../src/logistics/source-corroboration"
import { sourceCorroborationRehearsalCases } from "../src/pilot/source-corroboration-rehearsal"

const operation = "evidence.source-corroboration"
function fixture(): SourceCorroborationRequest { return structuredClone(sourceCorroborationRehearsalCases()[0].payload) }
function run(input = fixture()) { return executeSourceCorroboration(operation, input) }
function reading(input: SourceCorroborationRequest, id = "reading-a"): CorroborationReading { return input.data.observations.find(row => row.id === id)! }
function lineage(input: SourceCorroborationRequest) { input.inputObservationIds = [...new Set([...input.data.lineage.flatMap(node => node.sourceObservationIds), ...input.data.observations.flatMap(row => [...row.sourceObservationIds, ...row.conflictsWith])])].sort() }

test("known synthetic references preserve original evidence, hashes and unadmitted/no-action authority", () => {
  const input = fixture(), original = structuredClone(input), receipt = run(input)
  assert.deepEqual(Object.keys(SOURCE_CORROBORATION_TRANSFORMATIONS), [operation])
  assert.deepEqual(input, original); assert.deepEqual(run(input), receipt)
  assert.equal(receipt.inputDigest, `sha256:${hashCanonical(input)}`)
  const { contentDigest, ...body } = receipt; assert.equal(contentDigest, `sha256:${hashCanonical(body)}`)
  assert.equal(receipt.standing, "UNADMITTED"); assert.equal(receipt.authoritative, false); assert.equal(receipt.executionAuthorized, false)
  assert.equal(receipt.measurementSupportEstablished, false); assert.equal(receipt.result.verifiedIndependentSourceCount, null)
  assert.equal(receipt.result.calibratedConfidence, null); assert.equal(receipt.result.independenceEstablished, false)
  assert.equal(receipt.result.averagedValue, null); assert.equal(receipt.result.causeAttributionEstablished, false)
  assert.equal(receipt.result.assetIdentityEstablished, false); assert.equal(receipt.result.physicalActionAuthorized, false)
  assert.deepEqual(receipt.result.observations.map(row => row.observation), [...input.data.observations].sort((a, b) => a.id.localeCompare(b.id)))
})

test("origin and mirror count as one declared group; direct conflicts stay separate without averaging", () => {
  const receipt = run()
  assert.equal(receipt.result.declaredDependencyGroupCount, 2)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 2)
  assert.deepEqual(receipt.result.dependencyGroups.find(group => group.observationIds.includes("reading-a"))!.observationIds, ["reading-a", "reading-mirror"])
  assert.equal(receipt.result.comparisons.filter(pair => pair.status === "DECLARED_INTERVAL_CONFLICT").length, 2)
  assert.equal(receipt.result.comparisons.filter(pair => pair.status === "DECLARED_INTERVALS_OVERLAP").length, 1)
  assert.equal(receipt.result.comparisons.find(pair => pair.right === "reading-mirror" && pair.left === "reading-a")!.sharedDeclaredAncestry, true)
  assert.deepEqual(receipt.result.observations.find(row => row.observation.id === "reading-a")!.observation.value, { lower: 0.2, upper: 0.3 })
  assert.deepEqual(receipt.result.observations.find(row => row.observation.id === "reading-b")!.observation.value, { lower: 0.7, upper: 0.8 })
})

test("transitive ancestry and an overlapping-product bridge form one dependent component", () => {
  const input = fixture()
  input.data.lineage.push({ id: "upstream-base", upstreamIds: [], upstreamComplete: true, sourceObservationIds: ["obs-base"] })
  input.data.lineage.find(node => node.id === "origin-a")!.upstreamIds = ["upstream-base"]
  input.data.lineage.find(node => node.id === "origin-b")!.upstreamIds = ["upstream-base"]
  lineage(input)
  let receipt = run(input)
  assert.equal(receipt.result.declaredDependencyGroupCount, 1)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 1)
  assert.ok(receipt.result.dependencyGroups[0].declaredAncestorIds.includes("upstream-base"))
  input.data.lineage.find(node => node.id === "origin-b")!.upstreamIds = []
  input.data.lineage.push({ id: "joint-product", upstreamIds: ["origin-a", "origin-b"], upstreamComplete: true, sourceObservationIds: ["obs-joint"] })
  input.data.observations.push({ ...structuredClone(reading(input)), id: "reading-joint", lineageNodeId: "joint-product", sourceObservationIds: ["obs-joint"] })
  lineage(input); receipt = run(input)
  assert.equal(receipt.result.declaredDependencyGroupCount, 1)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 1)
})

test("missing upstream nodes or a missing reading node retain partial evidence and withhold independent counts", () => {
  for (const missingReading of [false, true]) {
    const input = fixture()
    if (missingReading) reading(input).lineageNodeId = "unresolved-source"
    else input.data.lineage.find(node => node.id === "origin-a")!.upstreamIds = ["unresolved-source"]
    const receipt = run(input)
    assert.equal(receipt.result.observations.length, 3); assert.equal(receipt.partial, true)
    assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0); assert.equal(receipt.result.independentCountWithheld, true)
    assert.ok(receipt.result.dependencyGroups.some(group => group.missingUpstreamIds.includes("unresolved-source")))
    assert.ok(receipt.result.observations.find(row => row.observation.id === "reading-a")!.reasons.includes("UPSTREAM_LINEAGE_UNKNOWN_OR_INCOMPLETE"))
    assert.equal(receipt.result.comparisons.filter(pair => pair.status === "DECLARED_INTERVAL_CONFLICT").length, 2)
  }
})

test("an incomplete bridge or source never inflates the known group count", () => {
  const input = fixture(); input.data.lineage.find(node => node.id === "mirror-a")!.upstreamComplete = false
  let receipt = run(input)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0)
  assert.equal(receipt.result.independentCountWithheld, true)
  input.data.lineage.find(node => node.id === "mirror-a")!.upstreamIds = ["origin-a", "origin-b"]
  receipt = run(input)
  assert.equal(receipt.result.declaredDependencyGroupCount, 1)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0)
})

test("renamed lineage nodes cannot count one retained upstream artifact as several independent sources", () => {
  const input = fixture()
  input.data.lineage.forEach(node => { node.sourceObservationIds = ["obs-one-upstream-artifact"] })
  input.data.observations.forEach(row => { row.sourceObservationIds = ["obs-one-upstream-artifact"] })
  lineage(input); const receipt = run(input)
  assert.equal(receipt.result.declaredDependencyGroupCount, 1)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 1)
  assert.deepEqual(receipt.result.dependencyGroups[0].sourceObservationIds, ["obs-one-upstream-artifact"])
})

test("a declared conflict reference does not itself turn independent sources into a common upstream", () => {
  const input = fixture(); reading(input).conflictsWith = ["obs-pilot-independent-source"]
  lineage(input); const receipt = run(input)
  assert.equal(receipt.result.declaredDependencyGroupCount, 2)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 2)
  assert.equal(receipt.partial, true)
})

test("declared maximum graph and64-reading bounds retain every comparison without truncation", () => {
  const input = fixture(), original = structuredClone(reading(input))
  input.data.observations = Array.from({ length: 64 }, (_, index) => ({ ...structuredClone(original), id: `reading-${String(index).padStart(2, "0")}` }))
  const receipt = run(input)
  assert.equal(receipt.result.observations.length, 64)
  assert.equal(receipt.result.comparisons.length, 2016)
  assert.equal(receipt.result.declaredDependencyGroupCount, 1)
  const tooMany = fixture()
  tooMany.data.lineage = Array.from({ length: 129 }, (_, index) => ({ id: `node-${index}`, upstreamIds: [], upstreamComplete: true, sourceObservationIds: ["obs-node"] }))
  assert.throws(() => run(tooMany), /bound/)
  const manyEdges = fixture()
  manyEdges.data.lineage = Array.from({ length: 128 }, (_, index) => ({ id: `node-${index}`, upstreamIds: [], upstreamComplete: true, sourceObservationIds: ["obs-node"] }))
  manyEdges.data.lineage[0].upstreamIds = manyEdges.data.lineage.slice(1).map(node => node.id)
  manyEdges.data.lineage[1].upstreamIds = manyEdges.data.lineage.slice(2).map(node => node.id)
  manyEdges.data.lineage[2].upstreamIds = manyEdges.data.lineage.slice(3, 7).map(node => node.id)
  assert.throws(() => run(manyEdges), /256 edges/)
})

test("lineage cycles, self loops, duplicate rows and duplicate references refuse structurally", () => {
  for (const mutate of [
    (input: SourceCorroborationRequest) => { input.data.lineage[0].upstreamIds = ["mirror-a"] },
    (input: SourceCorroborationRequest) => { input.data.lineage[0].upstreamIds = ["origin-a"] },
    (input: SourceCorroborationRequest) => { input.data.lineage.push(structuredClone(input.data.lineage[0])) },
    (input: SourceCorroborationRequest) => { input.data.observations.push(structuredClone(input.data.observations[0])) },
    (input: SourceCorroborationRequest) => { input.data.lineage[0].upstreamIds = ["origin-b", "origin-b"] },
    (input: SourceCorroborationRequest) => { input.inputObservationIds.push(input.inputObservationIds[0]) },
  ]) { const input = fixture(); mutate(input); assert.throws(() => run(input), /cycle|Duplicate/) }
})

test("context proxies, different units/quantities and incompatible spatial or time support never create numeric conflicts", () => {
  for (const mutate of [
    (row: CorroborationReading) => { row.kind = "CONTEXT" },
    (row: CorroborationReading) => { row.quantity = "wait-time"; row.unit = "minute" },
    (row: CorroborationReading) => { row.unit = "percent" },
    (row: CorroborationReading) => { row.frame = "other-grid" },
    (row: CorroborationReading) => { row.spatialSupport = "other-cell" },
    (row: CorroborationReading) => { row.asset = { kind: "REGION", id: "other-region" } },
    (row: CorroborationReading) => { row.interval!.startAt = "2026-10-28T11:59:00.000Z" },
  ]) {
    const input = fixture(); mutate(reading(input, "reading-b")); const receipt = run(input)
    assert.equal(receipt.result.comparisons.filter(pair => pair.status === "DECLARED_INTERVAL_CONFLICT").length, 0)
    assert.equal(receipt.result.comparisons.filter(pair => pair.left === "reading-b" || pair.right === "reading-b").every(pair => pair.status === "NOT_DIRECTLY_COMPARABLE"), true)
  }
})

test("two null supports never accidentally become an exact spatial/frame/asset match", () => {
  for (const key of ["quantity", "unit", "frame", "asset", "spatialSupport", "interval"] as const) {
    const input = fixture(); input.data.observations.forEach(row => { row[key] = null })
    const receipt = run(input)
    assert.equal(receipt.result.comparisons.every(pair => pair.status === "NOT_DIRECTLY_COMPARABLE"), true)
    assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0)
  }
})

test("stale, future availability and clock-inconsistent readings remain visible but ineligible", () => {
  for (const mutate of [
    (input: SourceCorroborationRequest) => { input.asOf = "2026-10-28T14:00:00.000Z" },
    (input: SourceCorroborationRequest) => { input.data.observations.forEach(row => { row.availableAt = "2026-10-28T12:01:00.000Z" }) },
    (input: SourceCorroborationRequest) => { input.data.observations.forEach(row => { row.availableAt = "2026-10-28T11:59:00.000Z" }) },
  ]) {
    const input = fixture(); mutate(input); const receipt = run(input)
    assert.equal(receipt.result.observations.length, 3); assert.equal(receipt.partial, true)
    assert.equal(receipt.result.observations.every(row => !row.eligibleForComparison), true)
    assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0)
    assert.equal(receipt.result.comparisons.every(pair => pair.status === "NOT_DIRECTLY_COMPARABLE"), true)
  }
})

test("freshness cutoff is inclusive and interval endpoints touching are not a conflict", () => {
  const input = fixture(); input.asOf = "2026-10-28T13:00:00.000Z"
  reading(input, "reading-b").value = { lower: 0.3, upper: 0.3 }
  const receipt = run(input)
  assert.equal(receipt.result.observations.every(row => row.eligibleForComparison), true)
  assert.equal(receipt.result.comparisons.every(pair => pair.status === "DECLARED_INTERVALS_OVERLAP"), true)
})

test("absent value, explicit null and observed zero remain distinct; declared conflicts are never overwritten", () => {
  const input = fixture(); delete reading(input).value; reading(input, "reading-mirror").value = null
  reading(input, "reading-b").value = { lower: 0, upper: 0 }; reading(input, "reading-b").conflictsWith = ["obs-existing-conflict"]
  lineage(input); const receipt = run(input), rows = receipt.result.observations
  assert.equal(Object.hasOwn(rows.find(row => row.observation.id === "reading-a")!.observation, "value"), false)
  assert.equal(rows.find(row => row.observation.id === "reading-mirror")!.observation.value, null)
  assert.deepEqual(rows.find(row => row.observation.id === "reading-b")!.observation.value, { lower: 0, upper: 0 })
  assert.deepEqual(rows.find(row => row.observation.id === "reading-b")!.observation.conflictsWith, ["obs-existing-conflict"])
  assert.ok(receipt.sourceObservationIds.includes("obs-existing-conflict")); assert.equal(receipt.result.averagedValue, null)
})

test("empty collections remain no evidence and do not manufacture independence", () => {
  const input = fixture(); input.data.lineage = []; input.data.observations = []; input.inputObservationIds = []
  const receipt = run(input)
  assert.equal(receipt.result.eligibleDeclaredGroupUpperBound, 0); assert.equal(receipt.partial, true)
  assert.equal(receipt.result.declaredDependencyGroupCount, 0); assert.equal(receipt.result.verifiedIndependentSourceCount, null)
})

test("a lone direct reading with a declared unresolved conflict cannot produce an unqualified complete receipt", () => {
  const input = fixture(); input.data.observations = [reading(input, "reading-b")]
  reading(input, "reading-b").conflictsWith = ["obs-contradicting-source"]
  lineage(input); const receipt = run(input)
  assert.equal(receipt.partial, true)
  assert.ok(receipt.result.observations[0].reasons.includes("DECLARED_SOURCE_CONFLICT"))
  assert.deepEqual(receipt.result.observations[0].observation.conflictsWith, ["obs-contradicting-source"])
})

test("input source union, exact schema, malformed intervals and per-person fields cannot be forged", () => {
  const input = fixture(); input.inputObservationIds = []
  assert.throws(() => run(input), /references/)
  for (const mutate of [
    (input: SourceCorroborationRequest) => { Object.assign(input, { executionAuthorized: true }) },
    (input: SourceCorroborationRequest) => { Object.assign(reading(input), { tenantId: "tenant-b" }) },
    (input: SourceCorroborationRequest) => { Object.assign(reading(input).asset!, { kind: "CREW" }) },
    (input: SourceCorroborationRequest) => { Object.assign(reading(input), { crewId: "person-1" }) },
    (input: SourceCorroborationRequest) => { reading(input).interval!.startAt = "2026-10-28T12:01:00.000Z" },
    (input: SourceCorroborationRequest) => { input.asOf = "2026-02-30T12:00:00.000Z" },
    (input: SourceCorroborationRequest) => { reading(input).value = { lower: 1, upper: 0 } },
    (input: SourceCorroborationRequest) => { reading(input).value = { lower: -0, upper: 0 } },
  ]) { const altered = fixture(); mutate(altered); assert.throws(() => run(altered)) }
  assert.throws(() => executeSourceCorroboration("unknown.operation", fixture()), /Unknown/)
})

test("strict bounded JSON rejects accessors, symbols, prototypes, sparse/decorated arrays and oversized collections", () => {
  const bad: unknown[] = []
  const getter = fixture(); let called = false; Object.defineProperty(getter, "asOf", { enumerable: true, get: () => { called = true; return "bad" } }); bad.push(getter)
  const hidden = fixture(); Object.defineProperty(hidden, "extra", { value: 1 }); bad.push(hidden)
  const symbol = fixture(); Object.assign(symbol, { [Symbol("secret")]: 1 }); bad.push(symbol)
  const prototype = fixture(); Object.setPrototypeOf(prototype.data, { untrusted: true }); bad.push(prototype)
  const sparse = fixture(); sparse.data.observations.length = 4; bad.push(sparse)
  const decorated = fixture(); Object.assign(decorated.inputObservationIds, { extra: "data" }); bad.push(decorated)
  const cyclic = fixture() as SourceCorroborationRequest & { loop?: unknown }; cyclic.loop = cyclic; bad.push(cyclic)
  const unsafe = fixture(); Object.defineProperty(unsafe.data, "__proto__", { value: "unsafe", enumerable: true }); bad.push(unsafe)
  for (const request of bad) assert.throws(() => executeSourceCorroboration(operation, request))
  assert.equal(called, false)
  const many = fixture(); many.data.observations = Array.from({ length: 65 }, (_, index) => ({ ...structuredClone(reading(many)), id: `reading-${index}` }))
  assert.throws(() => run(many), /bound/)
  const nan = fixture(); reading(nan).value = { lower: NaN, upper: 1 }; assert.throws(() => run(nan), /Finite/)
})
