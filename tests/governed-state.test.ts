import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { isFoundationError, hashCanonical } from "../src/foundation/canonical"
import { decideRead, ReadReceiptStore, type ReadGrant } from "../src/governance/read"
import { createDeliveryPackage, correctionClosure, deliverPackage } from "../src/products/delivery"
import { evaluateRunCompletion } from "../src/platform/run-completion"
import { createTemporalClaim, reconstructState } from "../src/state/bitemporal"

test("one read contract enforces tenant, purpose, surface, resource, expiry, and a hash-chained receipt", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "read-receipts-"))
  try {
    const grant: ReadGrant = { id: "grant-1", tenantId: "tenant-a", subject: "operator-1", surfaces: ["api", "export"], purposes: ["case-review"], resourcePrefixes: ["cases/huron"], issuedAt: "2026-10-26T10:00:00.000Z", expiresAt: "2026-10-27T10:00:00.000Z", revokedAt: null, evidenceDigest: "a".repeat(64) }
    const request = { tenantId: "tenant-a", subject: "operator-1", surface: "api" as const, purpose: "case-review", resource: "cases/huron/42", at: "2026-10-26T12:00:00.000Z" }
    const allowed = decideRead(request, "tenant-a", [grant])
    assert.equal(allowed.decision, "ALLOWED")
    assert.equal(decideRead({ ...request, surface: "mcp" }, "tenant-a", [grant]).decision, "DENIED")
    assert.equal(decideRead({ ...request, tenantId: "tenant-b" }, "tenant-a", [grant]).code, "TENANT_MISMATCH")
    assert.equal(decideRead({ ...request, at: "2026-10-28T00:00:00.000Z" }, "tenant-a", [grant]).decision, "DENIED")
    const store = new ReadReceiptStore(root)
    const receipt = store.append({ request, decision: allowed, result: { ids: ["claim-1"] }, resultCount: 1 })
    assert.equal(receipt.seq, 1)
    assert.match(receipt.receiptHash, /^[a-f0-9]{64}$/)
    assert.equal(store.read()[0].resultCount, 1)
    fs.appendFileSync(path.join(root, "read-receipts.jsonl"), "{}\n")
    assert.throws(() => store.read(), (error: unknown) => isFoundationError(error) && error.code === "read-receipt-chain")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("bitemporal reconstruction separates valid time from what was known and preserves conflicts", () => {
  const base = createTemporalClaim({ id: "claim-old", tenantId: "tenant-a", entityId: "shipment-1", predicate: "eta", value: "2026-10-27T10:00:00Z", valid: { from: "2026-10-26T00:00:00Z", to: null }, recordedAt: "2026-10-26T08:00:00Z", publishedAt: "2026-10-26T08:05:00Z", sourceObservationIds: ["obs-1"], corrects: null, status: "ASSERTED" })
  const competing = createTemporalClaim({ id: "claim-competing", tenantId: "tenant-a", entityId: "shipment-1", predicate: "eta", value: "2026-10-27T11:00:00Z", valid: { from: "2026-10-26T00:00:00Z", to: null }, recordedAt: "2026-10-26T09:00:00Z", publishedAt: null, sourceObservationIds: ["obs-2"], corrects: null, status: "ASSERTED" })
  const correction = createTemporalClaim({ id: "claim-corrected", tenantId: "tenant-a", entityId: "shipment-1", predicate: "eta", value: "2026-10-27T09:30:00Z", valid: { from: "2026-10-26T00:00:00Z", to: null }, recordedAt: "2026-10-26T12:00:00Z", publishedAt: "2026-10-26T12:01:00Z", sourceObservationIds: ["obs-3"], corrects: "claim-old", status: "ASSERTED" })
  const early = reconstructState([base, competing, correction], { tenantId: "tenant-a", validAt: "2026-10-26T10:00:00Z", knownAt: "2026-10-26T10:00:00Z" })
  assert.deepEqual(early.claims.map((claim) => claim.id), ["claim-old", "claim-competing"])
  assert.equal(early.conflicts.length, 1)
  const later = reconstructState([base, competing, correction], { tenantId: "tenant-a", validAt: "2026-10-26T10:00:00Z", knownAt: "2026-10-26T13:00:00Z" })
  assert.deepEqual(later.claims.map((claim) => claim.id), ["claim-competing", "claim-corrected"])
  assert.equal(later.conflicts.length, 1)
  assert.deepEqual(reconstructState([base], { tenantId: "tenant-b", validAt: "2026-10-26T10:00:00Z", knownAt: "2026-10-26T13:00:00Z" }).claims, [])
})

test("delivery binds exact membership and identifies every unacknowledged correction recipient", () => {
  const packageRecord = createDeliveryPackage({ id: "package-1", tenantId: "tenant-a", version: "1", createdAt: "2026-10-26T10:00:00Z", members: [
    { id: "evidence-1", digest: "1".repeat(64), dependsOn: [] },
    { id: "calculation-1", digest: "2".repeat(64), dependsOn: ["evidence-1"] },
    { id: "brief-1", digest: "3".repeat(64), dependsOn: ["calculation-1"] },
  ] })
  const grant = { id: "delivery-grant-1", tenantId: "tenant-a", recipientId: "customer-1", packageId: packageRecord.id, packageDigest: packageRecord.digest, purpose: "case-delivery", issuedAt: "2026-10-26T10:00:00Z", expiresAt: "2026-10-27T10:00:00Z", revokedAt: null, evidenceDigest: "a".repeat(64) }
  const delivery = deliverPackage({ id: "delivery-1", package: packageRecord, grant, purpose: "case-delivery", at: "2026-10-26T12:00:00Z" })
  assert.throws(() => deliverPackage({ id: "delivery-bad", package: packageRecord, grant: { ...grant, packageDigest: "b".repeat(64) }, purpose: "case-delivery", at: "2026-10-26T12:00:00Z" }), (error: unknown) => isFoundationError(error) && error.code === "delivery-grant")
  const open = correctionClosure({ package: packageRecord, deliveries: [delivery], correctedMemberIds: ["evidence-1"] })
  assert.deepEqual(open.affectedMemberIds, ["brief-1", "calculation-1", "evidence-1"])
  assert.deepEqual(open.unresolvedRecipientIds, ["customer-1"])
  assert.equal(open.closed, false)
  assert.equal(correctionClosure({ package: packageRecord, deliveries: [delivery], correctedMemberIds: ["evidence-1"], acknowledgedReceiptIds: ["delivery-1"] }).closed, true)
})

test("exhausted collection budgets and configuration drift can never report ready", () => {
  const config = { sources: ["one", "two"], maximum: 10 }
  const digest = hashCanonical(config)
  assert.equal(evaluateRunCompletion({ runId: "run-1", expectedConfigDigest: digest, actualConfig: config, eligibleItems: 2, processedItems: 2, stopReason: "COMPLETED", startedAt: "2026-10-26T10:00:00Z", stoppedAt: "2026-10-26T10:01:00Z" }).readiness, "READY")
  const exhausted = evaluateRunCompletion({ runId: "run-2", expectedConfigDigest: digest, actualConfig: config, eligibleItems: 2, processedItems: 1, stopReason: "RUN_BUDGET_SPENT", startedAt: "2026-10-26T10:00:00Z", stoppedAt: "2026-10-26T10:01:00Z" })
  assert.equal(exhausted.readiness, "NOT_READY")
  assert.deepEqual(exhausted.falseReadyReasons, ["stop:RUN_BUDGET_SPENT", "remaining:1"])
  assert.equal(evaluateRunCompletion({ runId: "run-3", expectedConfigDigest: digest, actualConfig: { ...config, maximum: 9 }, eligibleItems: 2, processedItems: 2, stopReason: "COMPLETED", startedAt: "2026-10-26T10:00:00Z", stoppedAt: "2026-10-26T10:01:00Z" }).readiness, "NOT_READY")
})
