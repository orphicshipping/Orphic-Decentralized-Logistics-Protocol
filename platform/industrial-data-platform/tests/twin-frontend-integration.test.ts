import assert from "node:assert/strict"
import test from "node:test"

import { GovernedPlatformProvider } from "../../../src/data/platform/provider.ts"
import { buildWorldSnapshot } from "../../../src/data/synthetic/world.ts"
import { createTwinProjection, validateTwinProjection } from "../src/twin/projection"

test("the backend projection producer is accepted by the frontend provider", async () => {
  const snapshot = buildWorldSnapshot()
  snapshot.meta = {
    ...snapshot.meta,
    label: "Backend/frontend integration projection",
    disclaimer: "UNADMITTED / CROSS-PACKAGE CONTRACT TEST",
  }
  const stateRecords = [
    ...snapshot.nodes.map((entity) => ({
      entityId: entity.id,
      utilization: 0.4,
      congestion: 0.2,
      status: entity.status,
    })),
    ...snapshot.routes.map((entity) => ({
      entityId: entity.id,
      utilization: entity.utilization,
      congestion: 0.3,
      status: entity.status,
    })),
    ...snapshot.flows.map((entity) => ({
      entityId: entity.id,
      utilization: entity.intensity,
      congestion: 0.1,
      status: "active" as const,
    })),
  ]
  const projection = createTwinProjection({
    tenantId: "integration-tenant",
    projectionId: "current",
    sourceDigest: "a".repeat(64),
    generatedAt: "2026-10-27T03:00:00.000Z",
    authority: "UNADMITTED",
    stateMode: "held-constant",
    spatialReference: snapshot.meta.spatialReference,
    snapshot,
    stateRecords,
  })
  assert.equal(validateTwinProjection(projection).projectionDigest, projection.projectionDigest)

  const provider = new GovernedPlatformProvider({
    endpoint: "https://platform.example/api/pilot/twin",
    tenantId: projection.tenantId,
    projectionId: projection.projectionId,
    fetcher: async (input, init) => {
      const url = new URL(String(input))
      const headers = new Headers(init?.headers)
      assert.equal(url.pathname, "/api/pilot/twin")
      assert.equal(url.searchParams.get("projectionId"), projection.projectionId)
      assert.equal(headers.get("x-tenant-id"), projection.tenantId)
      assert.equal(headers.get("x-read-purpose"), "twin-inspection")
      return new Response(JSON.stringify(projection), {
        headers: {
          "content-type": "application/json",
          "x-projection-digest": projection.projectionDigest,
        },
      })
    },
  })

  const loaded = await provider.load()
  assert.equal(loaded.meta.label, snapshot.meta.label)
  assert.equal(loaded.meta.spatialReference.horizontalCrs, "OGC:CRS84")
  for (const state of stateRecords) {
    assert.equal(provider.stateAt(state.entityId, loaded.timeRange.now).entityId, state.entityId)
  }
})
