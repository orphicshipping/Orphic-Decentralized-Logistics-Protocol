import assert from "node:assert/strict"
import test from "node:test"
import { acknowledgeDeliveryAttempt, createDeliveryPackage, pageDeliveryHistory, reconstructDeliveryHistory, recordDeliveryAttempt } from "../src/products/delivery"

function attempt(id: string, number: number) {
  const product = createDeliveryPackage({ id: "package-1", tenantId: "tenant-a", version: "1", createdAt: "2026-10-27T10:00:00.000Z", members: [{ id: "observation-1", digest: "a".repeat(64), dependsOn: [] }] })
  const grant = { id: `grant-${number}`, tenantId: "tenant-a", recipientId: "customer-1", packageId: product.id, packageDigest: product.digest, purpose: "case-delivery", issuedAt: "2026-10-27T11:00:00.000Z", expiresAt: "2026-10-28T00:00:00.000Z", revokedAt: null, evidenceDigest: "b".repeat(64) }
  return recordDeliveryAttempt({ id, attempt: number, package: product, grant, purpose: grant.purpose, at: "2026-10-27T12:00:00.000Z" })
}

test("delivery attempts page and reconstruct without becoming acceptance", () => {
  const first = attempt("delivery-1", 1)
  const second = attempt("delivery-2", 2)
  assert.equal(first.acceptanceEstablished, false)
  const ack = acknowledgeDeliveryAttempt(first, "2026-10-27T12:30:00.000Z")
  assert.equal(ack.downstreamAccepted, false)
  const page = pageDeliveryHistory([second, first], null, 1)
  assert.deepEqual(page.attempts.map(row => row.id), ["delivery-1"])
  assert.equal(page.nextCursor, "delivery-1")
  const rest = pageDeliveryHistory([second, first], page.nextCursor, 1)
  const history = reconstructDeliveryHistory([page, rest])
  assert.deepEqual(history.attempts.map(row => row.attempt), [1, 2])
  assert.equal(history.downstreamAccepted, false)
  assert.throws(() => reconstructDeliveryHistory([{ attempts: [second] }]), /missing or reordered/)
})
