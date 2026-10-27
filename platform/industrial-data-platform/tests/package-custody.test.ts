import assert from "node:assert/strict"
import test from "node:test"
import { hashCanonical } from "../src/foundation/canonical"
import { createDeliveryPackage } from "../src/products/delivery"
import { assemblePackageBundle, MAX_PACKAGE_BUNDLE_BYTES, preparePackageDraft, preparePackageGrantDraft, resolvePackageDraft } from "../src/products/package-custody"

const source = { kind: "observation" as const, observationId: "source-1", observationDigest: `sha256:${"a".repeat(64)}` }
test("package custody preserves zero, null and absent fields while binding the exact retained value", async () => {
  const value = { seen: 0, missing: null, partial: true }
  const draft = preparePackageDraft({ id: "dossier", version: "1", members: [{ id: "source", dependsOn: [], source }] })
  const resolved = await resolvePackageDraft("tenant-a", draft, async () => value)
  const product = createDeliveryPackage({ ...resolved, tenantId: "tenant-a", createdAt: "2026-10-27T00:00:00.000Z" })
  assert.equal(product.members[0].digest, hashCanonical(value))
  const request = { package: product, recipientId: "customer-1", grantId: "grant-1", deliveryId: "delivery-1" }
  const bundle = await assemblePackageBundle(request, async () => value)
  assert.deepEqual(bundle.artifacts[0].value, value)
  assert.equal(Object.hasOwn(bundle.artifacts[0].value as object, "unobserved"), false)
  await assert.rejects(assemblePackageBundle(request, async () => ({ ...value, seen: 1 })), (error: unknown) => (error as { http: number }).http === 409)
})

test("the complete delivered bundle cannot cross its byte boundary through metadata overhead", async () => {
  const value = { raw: "x".repeat(MAX_PACKAGE_BUNDLE_BYTES - 100) }
  const product = createDeliveryPackage({ id: "dossier", tenantId: "tenant-a", version: "1", createdAt: "2026-10-27T00:00:00.000Z", members: [{ id: "source", digest: hashCanonical(value), dependsOn: [], source }] })
  await assert.rejects(assemblePackageBundle({ package: product, recipientId: "customer-1", grantId: "grant-1", deliveryId: "delivery-1" }, async () => value), (error: unknown) => (error as { http: number }).http === 413)
})

test("grant purposes must be transportable policy identifiers and resolved metadata stays bounded", async () => {
  assert.throws(() => preparePackageGrantDraft({ id: "grant-1", packageId: "dossier", version: "1", recipientId: "customer", purpose: "研究", expiresAt: "2026-10-28T00:00:00.000Z", evidence: { observationId: source.observationId, observationDigest: source.observationDigest } }), /ASCII purpose/)
  const ids = Array.from({ length: 100 }, (_, i) => `member-${i}-${"x".repeat(20)}`)
  const draft = preparePackageDraft({ id: "dossier", version: "1", members: ids.map((id) => ({ id, source, dependsOn: ids })) })
  await assert.rejects(resolvePackageDraft("tenant-a", draft, async () => ({ partial: true })), (error: unknown) => (error as { http: number }).http === 413)
})
