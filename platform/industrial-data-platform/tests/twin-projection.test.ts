import assert from "node:assert/strict"
import test from "node:test"

import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { createTwinProjection, validateTwinProjection } from "../src/twin/projection"

test("a twin projection binds tenant, source lineage, authority, state, and exact bytes", () => {
  const projection = createTwinProjection({
    tenantId: "tenant-a",
    projectionId: "corridor-42",
    sourceDigest: hashCanonical({ observations: ["obs-1"] }),
    generatedAt: "2026-10-26T12:00:00.000Z",
    authority: "UNADMITTED",
    stateMode: "held-constant",
    spatialReference: { horizontalCrs: "OGC:CRS84", coordinateOrder: "longitude-latitude", horizontalUnit: "degree", geometryDimensions: 2, verticalDatum: "NOT_APPLICABLE" },
    snapshot: { nodes: [], meta: { disclaimer: "UNADMITTED projection", spatialReference: { horizontalCrs: "OGC:CRS84" } } },
    stateRecords: [{ entityId: "facility-1", utilization: 0.4, congestion: 0.2, status: "active" }],
  })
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
})
