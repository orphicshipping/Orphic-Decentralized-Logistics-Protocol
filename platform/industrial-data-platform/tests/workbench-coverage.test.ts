import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { CONTROL_PROTOCOL_SOURCE } from "../src/platform/control-protocol-systems"
import { NATIVE_DOMAIN_SOURCE_INVENTORY, NATIVE_DOMAIN_SOURCES } from "../src/platform/native-domain-sources"
import { FREIGHT_MARITIME_SOURCE_INVENTORY, FREIGHT_MARITIME_SOURCES } from "../src/platform/freight-maritime-sources"
import { createOperationsRequestObservation, createRetainedObservationEnvelope } from "../src/pilot/governed-compute"
import { executeOperationsTransformation, OPERATIONS_TRANSFORMATIONS, type OperationsTransformationId } from "../src/pilot/operations-compute"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { repoRoot } from "./support"

const NEW_IDS = [
  "simulation.oscillator", "geometry.curvature-transfer", "exchange.inspect-artifact", "exchange.map-measurement",
  "instrumentation.calibrated-process", "instrumentation.identified-design", "instrumentation.replay-check",
  "topology.graph-persistence",
  "topology.descent-basins",
  "science.manifold-graph-features",
  "science.graph-attention-project",
  "logistics.wind-route",
  "fleet.cooperative-allocation",
  "fleet.separation-assessment",
  "telemetry.normalize-events",
  "telemetry.window-assess",
  "geometry.mesh-differential",
  "logistics.eta-window",
  "logistics.geofence-transitions",
  "facility.obj-profile",
  "facility.render-brief",
  "maritime.ship-domain",
  "maritime.domain-encounters",
  "carrier.safer-extract",
  "maritime.replay-window",
  "simulation.ship-step",
] as const

function object(value: unknown): Record<string, unknown> { assert.ok(value !== null && typeof value === "object" && !Array.isArray(value)); return value as Record<string, unknown> }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }

test("additive workbench methods share actual versioned Node dispatch while old runtimes remain registered", () => {
  const catalog = scalingTransformationCatalog(repoRoot)
  assert.equal(catalog.length, 119)
  assert.equal(catalog.filter((spec) => spec.runtime === "node").length, 115)
  assert.equal(Object.keys(OPERATIONS_TRANSFORMATIONS).length, 107)
  assert.deepEqual(catalog.filter((spec) => spec.runtime !== "node").map((spec) => [spec.id, spec.runtime]).sort(), [
    ["adapter.stac.pydantic", "python"], ["projection.corridor-delay.julia", "julia"], ["spatial.rtree", "rust"], ["uncertainty.covariance-propagate.julia", "julia"],
  ])
  for (const id of NEW_IDS) {
    const specification = catalog.find((spec) => spec.id === id)
    assert.ok(specification, id)
    assert.equal(specification.version, `${id}.v1`)
    assert.equal(specification.inputSchema, `${id}.request.v1`)
    assert.equal(specification.outputSchema, `${id}.receipt.v1`)
    assert.equal(specification.runtime, "node"); assert.equal(specification.outputAdmission, "UNADMITTED")
    assert.equal(specification.libraries.node, "22.23.4")
  }
  assert.equal(CONTROL_PROTOCOL_SOURCE.sourceRevision, "861e29fa8f78e3f953991ca7f5f62790a3088df7")
  assert.equal(CONTROL_PROTOCOL_SOURCE.stackSystems, 29)
  assert.equal(CONTROL_PROTOCOL_SOURCE.diagramSystems, 28)
})

test("each new method executes from the exact retained request without changing tenant, source, contract or authority", () => {
  const selected = operationsRehearsalCases().filter((item) => (NEW_IDS as readonly string[]).includes(item.transformationId))
  assert.deepEqual(selected.map((item) => item.transformationId).sort(), [...NEW_IDS].sort())
  for (const item of selected) {
    const id = item.transformationId as OperationsTransformationId, request = object(item.payload), original = structuredClone(request)
    assert.equal(item.outputKind, "artifact")
    const snapshot = createRetainedObservationEnvelope("pilot-huron-south", createOperationsRequestObservation(`obs-pilot-workbench-${id}`, "pilot-huron-south", request))
    assert.deepEqual(snapshot.observation.request, original)
    const output = object(executeOperationsTransformation(id, snapshot.observation.request, "pilot-huron-south"))
    assert.equal(output.contract, `${id}.receipt.v1`); assert.equal(output.inputDigest, digest(original))
    assert.equal(output.tenantId, "pilot-huron-south")
    assert.deepEqual(output.sourceObservationIds, [...request.inputObservationIds as string[]].sort())
    assert.equal(output.standing, "UNADMITTED"); assert.equal(output.authoritative, false)
    assert.equal(output.sourceLinkage, "DECLARED_REFERENCES"); assert.equal(output.measurementSupportEstablished, false)
    assert.equal(output.executionAuthorized, false)
    const { contentDigest, ...body } = output; assert.equal(contentDigest, digest(body))
    assert.deepEqual(executeOperationsTransformation(id, original, "pilot-huron-south"), output)
    assert.deepEqual(request, original)
    assertNoNestedAuthority(output)
  }
})

test("a foreign tenant cannot reuse a versioned workbench request at the shared dispatcher", () => {
  for (const item of operationsRehearsalCases().filter((row) => (NEW_IDS as readonly string[]).includes(row.transformationId))) {
    assert.throws(() => executeOperationsTransformation(item.transformationId as OperationsTransformationId, item.payload, "foreign-tenant"), (error: unknown) => object(error).code === "compute-tenant")
  }
})

function assertNoNestedAuthority(value: unknown): void {
  if (!value || typeof value !== "object") return
  if (Array.isArray(value)) { value.forEach(assertNoNestedAuthority); return }
  for (const [key, child] of Object.entries(value)) {
    if (key === "standing" || key === "admission") assert.equal(child, "UNADMITTED")
    if (key === "authoritative" || key === "executionAuthorized" || key === "measurementSupportEstablished") assert.equal(child, false)
    if (key === "tenantId") assert.equal(child, "pilot-huron-south")
    assertNoNestedAuthority(child)
  }
}


test("six native domain source records distinguish exact uploaded bytes, unavailable sources and bounded local behavior", () => {
  assert.equal(NATIVE_DOMAIN_SOURCES.length, 6)
  assert.deepEqual(NATIVE_DOMAIN_SOURCE_INVENTORY, {
    contract: "native-domain-source-inventory.v1", integrationDate: "2026-10-27",
    uploadedArchives: 6, availableArchives: 4, unavailableArchives: 2,
    sourceExecution: "NOT_EXECUTED", authority: "DESCRIPTIVE_MANIFEST",
  })
  const ids = NATIVE_DOMAIN_SOURCES.flatMap((source) => [...source.transformationIds])
  assert.equal(ids.length, 10); assert.equal(new Set(ids).size, 10)
  assert.equal(NATIVE_DOMAIN_SOURCES.filter((source) => source.archiveDigest !== null).length, 4)
  for (const source of NATIVE_DOMAIN_SOURCES) {
    assert.equal(source.status, "BUILT_IN_BOUNDED"); assert.equal(source.sourceExecution, "NOT_EXECUTED")
    assert.equal(source.authority, "EXISTING_ORPHIC_BOUNDARIES"); assert.ok(source.remainingGaps.length > 0)
    if (source.archiveDigest !== null) assert.match(source.archiveDigest, /^sha256:[a-f0-9]{64}$/)
    else assert.equal(source.archiveFileCount, null)
    for (const id of source.transformationIds) assert.ok(Object.hasOwn(OPERATIONS_TRANSFORMATIONS, id))
  }
  const unavailable = NATIVE_DOMAIN_SOURCES.find((source) => source.id === "DOMAIN-MANIFOLD")!
  assert.equal(unavailable.repository, null); assert.equal(unavailable.sourceRevision, null)
  const fallback = NATIVE_DOMAIN_SOURCES.find((source) => source.id === "DOMAIN-TELEMETRY")!
  assert.equal(fallback.sourceEvidence, "PINNED_SOURCE_FALLBACK")
  assert.equal(fallback.archiveDigest, null); assert.match(fallback.sourceRevision!, /^[a-f0-9]{40}$/)
})


test("five freight maritime facility archives retain exact source custody without approval or donor execution", () => {
  assert.equal(FREIGHT_MARITIME_SOURCE_INVENTORY.availableArchives, 5)
  assert.equal(FREIGHT_MARITIME_SOURCE_INVENTORY.unavailableArchives, 0)
  assert.equal(FREIGHT_MARITIME_SOURCES.length, 5)
  const ids = FREIGHT_MARITIME_SOURCES.flatMap((source) => [...source.transformationIds])
  assert.equal(ids.length, 9); assert.equal(new Set(ids).size, 9)
  for (const source of FREIGHT_MARITIME_SOURCES) {
    assert.match(source.archiveDigest, /^sha256:[a-f0-9]{64}$/)
    assert.equal(source.sourceRevision, null); assert.equal(source.sourceEvidence, "UPLOADED_ARCHIVE")
    assert.equal(source.sourceExecution, "NOT_EXECUTED"); assert.equal(source.authority, "EXISTING_ORPHIC_BOUNDARIES")
    assert.ok(source.remainingGaps.length > 0)
    for (const id of source.transformationIds) assert.ok(Object.hasOwn(OPERATIONS_TRANSFORMATIONS, id))
  }
})
