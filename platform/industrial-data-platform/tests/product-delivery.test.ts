import assert from "node:assert/strict"
import test from "node:test"
import { createDeliveryPackage, deliverPackage } from "../src/products/delivery"

const at = "2026-10-27T12:00:00.000Z"
function fixture() {
  const product = createDeliveryPackage({ id: "package-1", tenantId: "tenant-a", version: "1", createdAt: "2026-10-27T10:00:00.000Z",
    members: [{ id: "observation-1", digest: "a".repeat(64), dependsOn: [] }] })
  const grant = { id: "grant-1", tenantId: "tenant-a", recipientId: "customer-1", packageId: product.id, packageDigest: product.digest,
    purpose: "case-delivery", issuedAt: "2026-10-27T11:00:00.000Z", expiresAt: "2026-10-28T00:00:00.000Z", revokedAt: null, evidenceDigest: "b".repeat(64) }
  return { id: "delivery-1", package: product, grant, purpose: grant.purpose, at }
}

test("malformed grant dates, empty identities and invalid revocations cannot authorize delivery", () => {
  for (const invalid of [{ issuedAt: "invalid" }, { expiresAt: "invalid" }, { revokedAt: "invalid" }, { id: "" }, { recipientId: "" },
    { issuedAt: "2026-02-30T00:00:00Z" }, { expiresAt: "2026-10-27T12:00:00.000Z" }, { revokedAt: at }]) {
    const input = fixture()
    assert.throws(() => deliverPackage({ ...input, grant: { ...input.grant, ...invalid } }), /grant|date|time|identity/i)
  }
  assert.equal(deliverPackage(fixture()).recipientId, "customer-1")
})

test("delivery verifies exact package bytes rather than trusting a mutable digest label", () => {
  const input = fixture()
  input.package.members[0].digest = "c".repeat(64)
  assert.throws(() => deliverPackage(input), /digest|package/i)
})

test("package creation refuses hidden fields, invalid dependency identities and non-JSON members", () => {
  const input = fixture().package
  for (const members of [[{ id: "", digest: "a".repeat(64), dependsOn: [] }],
    [{ id: "source", digest: "a".repeat(64), dependsOn: ["missing"] }]]) {
    assert.throws(() => createDeliveryPackage({ id: input.id, tenantId: input.tenantId, version: input.version, createdAt: input.createdAt, members }))
  }
  const members = structuredClone(input.members)
  Object.defineProperty(members[0], "hidden", { value: "not JSON", enumerable: false })
  assert.throws(() => createDeliveryPackage({ id: input.id, tenantId: input.tenantId, version: input.version, createdAt: input.createdAt, members }), /hidden/)
  const undefinedSource = [{ ...input.members[0], source: undefined }]
  assert.throws(() => createDeliveryPackage({ id: input.id, tenantId: input.tenantId, version: input.version, createdAt: input.createdAt, members: undefinedSource }))
})
