import assert from "node:assert/strict"
import test from "node:test"
import { replayPinnedPublicProduct } from "../src/pilot/public-product-adapter"

const retrievedAt = "2026-10-29T12:00:00.000Z"
const original = JSON.stringify([{ time_tag: "2026-10-29 12:00:00", Kp: 3 }, { time_tag: "2026-10-29 15:00:00", Kp: null }])

test("a pinned planetary-K replay validates support and does not fetch or admit the source", () => {
  const support = { unit: "dimensionless-planetary-k" as const, geometry: null, timeBasis: "RAW_SOURCE_LABELS_ONLY" as const }
  const first = replayPinnedPublicProduct({ tenantId: "pilot-huron-south", originalUtf8: original, retrievedAt, support })
  const second = replayPinnedPublicProduct({ tenantId: "pilot-huron-south", originalUtf8: original, retrievedAt, support })
  assert.equal(first.originalUtf8Digest, second.originalUtf8Digest)
  assert.equal(first.liveFetchPerformed, false)
  assert.equal(first.scheduledAcquisitionEnabled, false)
  assert.equal(first.sourceAdmitted, false)
  assert.equal(first.geometryEstablished, false)
  assert.equal(first.rows[1]!.kp, null)
  assert.equal(first.rows[1]!.kpSupport, "UNKNOWN")
  assert.equal(first.rows[0]!.kpSupport, "DECLARED_UNIT")
  assert.throws(() => replayPinnedPublicProduct({ tenantId: "pilot-huron-south", originalUtf8: original, retrievedAt, support: { ...support, geometry: { lat: 44 } as unknown as null } }), /geometry/)
  assert.throws(() => replayPinnedPublicProduct({ tenantId: "pilot-huron-south", originalUtf8: JSON.stringify([{ time_tag: "2026-10-29 12:00:00", Kp: 1, apiKey: "secret" }]), retrievedAt, support }), /credential/)
})
