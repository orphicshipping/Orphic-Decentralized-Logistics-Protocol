import assert from "node:assert/strict"
import test from "node:test"

import { buildWorldSnapshot } from "../../../src/data/synthetic/world.ts"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { retrieveSystemSubgraph, type SystemGraph } from "../src/scientific/system-graph"
import { createGovernedTwinOverlay } from "../src/twin/governed-overlay"
import { createTwinProjection, validateTwinProjection } from "../src/twin/projection"

function validProjectionInput(tenantId = "tenant-a") {
  const snapshot = buildWorldSnapshot()
  return {
    tenantId,
    projectionId: "corridor-42",
    sourceDigest: hashCanonical({ observations: ["obs-1"] }),
    generatedAt: "2026-10-26T12:00:00.000Z",
    authority: "UNADMITTED" as const,
    stateMode: "held-constant" as const,
    spatialReference: snapshot.meta.spatialReference,
    snapshot,
    stateRecords: [
      ...snapshot.nodes.map((entity) => ({ entityId: entity.id, utilization: 0.4, congestion: 0.2, status: entity.status })),
      ...snapshot.routes.map((entity) => ({ entityId: entity.id, utilization: entity.utilization, congestion: 0.2, status: entity.status })),
      ...snapshot.flows.map((entity) => ({ entityId: entity.id, utilization: entity.intensity, congestion: 0.2, status: "active" as const })),
    ],
  }
}

test("a twin projection binds tenant, source lineage, authority, state, and exact bytes", () => {
  const input = validProjectionInput()
  const projection = createTwinProjection(input)
  assert.equal(validateTwinProjection(projection).projectionDigest, projection.projectionDigest)
  assert.throws(() => validateTwinProjection({ ...projection, tenantId: "tenant-b" }), (error: unknown) => isFoundationError(error) && error.code === "twin-projection-integrity")
  assert.throws(() => createTwinProjection({ ...projection, projectionId: "other", stateRecords: [projection.stateRecords[0], projection.stateRecords[0]] }), (error: unknown) => isFoundationError(error) && error.code === "twin-projection")
  assert.throws(
    () => createTwinProjection({ ...projection, stateRecords: [{ ...projection.stateRecords[0], entityId: 42 }] } as never),
    (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
  )
  assert.throws(
    () => createTwinProjection({ ...projection, spatialReference: { ...projection.spatialReference, coordinateOrder: "latitude-longitude" } } as never),
    (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
  )
  assert.throws(
    () => createTwinProjection({ ...input, stateRecords: input.stateRecords.slice(1) }),
    (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
  )
  assert.throws(
    () => createTwinProjection({ ...input, stateRecords: [{ ...input.stateRecords[0], entityId: "unknown-entity" }, ...input.stateRecords.slice(1)] }),
    (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
  )
  assert.throws(
    () => createTwinProjection({ ...input, authority: "ACCEPTED_PROJECTION" } as never),
    (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
  )
  assert.throws(
    () => createTwinProjection({ ...input, snapshot: { ...input.snapshot, timeRange: { ...input.snapshot.timeRange, now: "not-an-instant" } } }),
    (error: unknown) => isFoundationError(error) && error.code === "twin-snapshot",
  )
  for (const projectionId of ["x", "unsafe/id", " leading", `a${"b".repeat(128)}`]) {
    assert.throws(
      () => createTwinProjection({ ...input, projectionId }),
      (error: unknown) => isFoundationError(error) && error.code === "twin-projection",
      projectionId,
    )
  }
})

test("a governed evidence overlay participates in the exact twin projection digest", () => {
  const tenantId = "tenant-a"
  const graph: SystemGraph = {
    contract: "governed-system-graph.v1",
    tenantId,
    nodes: [{ id: "evidence-1", tenantId, kind: "observation", contentDigest: `sha256:${"a".repeat(64)}`, sourceObservationIds: ["obs-1"], partial: true, attributes: { coverage: "partial" } }],
    edges: [],
  }
  const governedOverlay = createGovernedTwinOverlay({
    tenantId,
    graphRetrievals: [retrieveSystemSubgraph(graph, { seedNodeIds: ["evidence-1"], direction: "both", maxDepth: 0, maxNodes: 1 })],
  })
  const input = { ...validProjectionInput(tenantId), projectionId: "corridor-overlay" }
  const withoutOverlay = createTwinProjection(input)
  const withOverlay = createTwinProjection({ ...input, governedOverlay })
  assert.notEqual(withOverlay.projectionDigest, withoutOverlay.projectionDigest)
  assert.equal(validateTwinProjection(withOverlay).governedOverlay?.overlayDigest, governedOverlay.overlayDigest)
  assert.throws(
    () => validateTwinProjection({ ...withOverlay, governedOverlay: { ...governedOverlay, standing: "ADMITTED" } }),
    (error: unknown) => isFoundationError(error) && (error.code === "twin-overlay" || error.code === "twin-projection-integrity"),
  )
  assert.equal(validateTwinProjection(withoutOverlay).governedOverlay, undefined)
})
