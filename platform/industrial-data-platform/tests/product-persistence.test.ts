import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { PILOT_APPROVALS } from "../src/pilot/approval"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { hashCanonical } from "../src/foundation/canonical"

const database = process.env.CLOSURE_PRODUCT_PG_URL
test("durable packages bind versions and recipients to current exact-action reviews without reviving revoked or expired approvals", { skip: !database }, async () => {
  const url = new URL(database!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  const admin = new Pool({ connectionString: url.href }), name = `product_${randomUUID().replaceAll("-", "")}`, stores: PostgresComputeStore[] = []
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    const owner = new PostgresComputeStore(url.href); stores.push(owner); await owner.install()
    for (const tenantId of ["tenant-a", "tenant-b"]) await owner.setQuota({ tenantId, maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    const connection = (username: string) => { const next = new URL(url); next.username = username; next.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"; return next.href }
    const api = new PostgresComputeStore(connection("pilot_api")), reviewer = new PostgresComputeStore(connection("pilot_reviewer")); stores.push(api, reviewer)
    // This tests persistence/capabilities. Physical source checks are performed
    // separately by package-custody and the authenticated object/API integration.
    const draft = { id: "dossier", version: "1", members: [{ id: "source", digest: "a".repeat(64), dependsOn: [], source: { kind: "observation" as const, observationId: "obs-1", observationDigest: `sha256:${"b".repeat(64)}` } }] }
    const created = await api.createProductPackage({ tenantId: "tenant-a", subject: "custodian", draft })
    assert.equal(created.duplicate, false)
    const replayed = await api.createProductPackage({ tenantId: "tenant-a", subject: "custodian", draft })
    assert.equal(replayed.duplicate, true); assert.deepEqual(replayed.package, created.package)
    await assert.rejects(api.createProductPackage({ tenantId: "tenant-a", subject: "custodian", draft: { ...draft, members: [{ ...draft.members[0], digest: "f".repeat(64) }] } }), (error: unknown) => (error as { http: number }).http === 409)
    const nextVersion = await api.createProductPackage({ tenantId: "tenant-a", subject: "custodian", draft: { ...draft, version: "2" } })
    assert.notEqual(nextVersion.package.digest, created.package.digest)
    assert.deepEqual(await api.getProductPackage("tenant-a", "custodian", "dossier", "1"), created.package)
    const inspectedDigest = hashCanonical({ package: created.package, standing: "UNADMITTED", authoritative: false })
    const inspection = await api.recordReadReceipt({ tenantId: "tenant-a", subject: "custodian", surface: "api", purpose: "package-management", resource: "packages/dossier/1", decision: "ALLOWED", resultDigest: inspectedDigest, resultCount: 1 })
    await assert.rejects(api.recordAudit({ tenantId: "tenant-a", actorId: "custodian", serviceId: "pilot-api", action: "package.correction.read", resource: "packages/dossier/1", outcome: "allowed", detail: { resultDigest: inspectedDigest, readReceiptHash: inspection.receiptHash } }), (error: unknown) => (error as { code: string }).code === "42501")
    await assert.rejects(api.getProductPackage("tenant-b", "other", "dossier", "1"), (error: unknown) => (error as { http: number }).http === 404)
    const grantDraft = { id: "grant-1", packageId: "dossier", version: "1", recipientId: "customer-1", purpose: "case-delivery", expiresAt: new Date(Date.now() + 3600_000).toISOString(), evidence: { observationId: "rights-claim", observationDigest: `sha256:${"c".repeat(64)}` } }
    const proposed = await api.proposeProductGrant({ tenantId: "tenant-a", subject: "custodian", draft: grantDraft })
    assert.equal(proposed.duplicate, false); assert.equal(proposed.grant.packageDigest, created.package.digest)
    assert.deepEqual((await api.proposeProductGrant({ tenantId: "tenant-a", subject: "custodian", draft: grantDraft })).action, proposed.action)
    await assert.rejects(api.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id), (error: unknown) => (error as { code: string }).code === "delivery-reviews")
    await assert.rejects(api.recordActionReview({ tenantId: "tenant-a", actionDigest: proposed.action.actionDigest, kind: "source-rights", decision: "APPROVED", approvedBy: "custodian", approverRole: "pilot:review", evidenceDigest: "d".repeat(64), expiresAt: new Date(Date.now() + 60_000) }), (error: unknown) => (error as { code: string }).code === "42501")
    for (const kind of PILOT_APPROVALS) await reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: proposed.action.actionDigest, kind, decision: "APPROVED", approvedBy: "independent-reviewer", approverRole: "pilot:review", evidenceDigest: "d".repeat(64), expiresAt: new Date(Date.now() + 600_000) })
    const context = await api.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id)
    assert.equal(context.package.digest, created.package.digest)
    const deliveryInput = { tenantId: "tenant-a", subject: "customer-1", grantId: grantDraft.id, deliveryId: "delivery-1", bundleDigest: "f".repeat(64), purpose: grantDraft.purpose }
    const released = await api.commitProductDelivery(deliveryInput)
    assert.equal(released.duplicate, false); assert.match(released.readReceipt.receiptHash, /^[a-f0-9]{64}$/)
    const retried = await api.commitProductDelivery(deliveryInput)
    assert.equal(retried.duplicate, true); assert.deepEqual(retried.receipt, released.receipt)
    assert.notEqual(retried.readReceipt.receiptHash, released.readReceipt.receiptHash)
    await assert.rejects(api.commitProductDelivery({ ...deliveryInput, bundleDigest: "0".repeat(64) }), (error: unknown) => (error as { http: number }).http === 409)
    await assert.rejects(api.commitProductDelivery({ ...deliveryInput, purpose: "unapproved-purpose" }), (error: unknown) => (error as { http: number }).http === 403)
    await api.acknowledgeProductDelivery({ tenantId: "tenant-a", subject: "customer-1", deliveryId: released.receipt.id, receiptDigest: released.receipt.digest })
    await assert.rejects(api.acknowledgeProductDelivery({ tenantId: "tenant-a", subject: "other-customer", deliveryId: released.receipt.id, receiptDigest: released.receipt.digest }), (error: unknown) => (error as { http: number }).http === 403)
    await assert.rejects(api.authorizeProductDelivery("tenant-a", "another-customer", grantDraft.id), (error: unknown) => (error as { http: number }).http === 403)
    await assert.rejects(api.authorizeProductDelivery("tenant-b", "customer-1", grantDraft.id), (error: unknown) => (error as { http: number }).http === 404)
    const refusal = await reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: proposed.action.actionDigest, kind: "security-review", decision: "REFUSED", approvedBy: "independent-reviewer", approverRole: "pilot:review", evidenceDigest: "e".repeat(64), expiresAt: new Date(Date.now() + 600_000) })
    await reviewer.revokeActionReview({ tenantId: "tenant-a", reviewSeq: refusal.seq, revokedBy: "independent-reviewer", reason: "Withdrawn, awaiting a fresh disposition." })
    assert.equal((await reviewer.actionReviewStatus("tenant-a", proposed.action.actionDigest)).ready, false)
    await assert.rejects(api.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id), (error: unknown) => (error as { code: string }).code === "delivery-reviews")
    await reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: proposed.action.actionDigest, kind: "security-review", decision: "APPROVED", approvedBy: "independent-reviewer", approverRole: "pilot:review", evidenceDigest: "e".repeat(64), expiresAt: new Date(Date.now() + 600_000) })
    assert.equal((await api.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id)).grant.id, grantDraft.id)
    await api.revokeProductGrant({ tenantId: "tenant-a", subject: "custodian", grantId: grantDraft.id, reason: "Synthetic end of permission." })
    await assert.rejects(api.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id), (error: unknown) => (error as { code: string }).code === "delivery-grant")
    const reopened = new PostgresComputeStore(connection("pilot_api")); stores.push(reopened)
    assert.deepEqual(await reopened.getProductPackage("tenant-a", "custodian", "dossier", "1"), created.package)
    await assert.rejects(reopened.authorizeProductDelivery("tenant-a", "customer-1", grantDraft.id), (error: unknown) => (error as { http: number }).http === 403)
    await assert.rejects(reopened.commitProductDelivery(deliveryInput), (error: unknown) => (error as { http: number }).http === 403)
    // Expiring the latest review must not revive an older still-valid one.
    const future = Date.now() + 10_000
    await owner.recordActionReview({ tenantId: "tenant-a", actionDigest: proposed.action.actionDigest, kind: "security-review", decision: "APPROVED", approvedBy: "synthetic-clock-fixture", approverRole: "pilot:review", evidenceDigest: "e".repeat(64), reviewedAt: new Date(future), expiresAt: new Date(future + 1000) })
    assert.equal((await owner.actionReviewStatus("tenant-a", proposed.action.actionDigest, new Date(future + 500))).ready, true)
    assert.equal((await owner.actionReviewStatus("tenant-a", proposed.action.actionDigest, new Date(future + 1500))).ready, false)
    // Every product table is behind the closed capability set. A single
    // accidentally granted table must not expose another recipient's custody
    // or permit a raw mutation outside the reviewed operations.
    for (const table of ["product_package", "product_grant", "product_grant_revocation", "product_delivery", "product_delivery_ack", "product_correction", "product_correction_notice", "product_correction_ack"]) {
      for (const sql of [`SELECT * FROM scale_runtime.${table}`, `UPDATE scale_runtime.${table} SET tenant_id=tenant_id WHERE false`, `DELETE FROM scale_runtime.${table} WHERE false`, `INSERT INTO scale_runtime.${table} DEFAULT VALUES`]) {
        await assert.rejects(api.pool.query(sql), (error: unknown) => (error as { code: string }).code === "42501", `${table} raw access must be denied.`)
      }
    }
    const grant2 = await api.proposeProductGrant({ tenantId: "tenant-a", subject: "custodian", draft: { ...grantDraft, id: "grant-2", recipientId: "customer-2" } })
    for (const kind of PILOT_APPROVALS) await reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: grant2.action.actionDigest, kind, decision: "APPROVED", approvedBy: "independent-reviewer", approverRole: "pilot:review", evidenceDigest: "d".repeat(64), expiresAt: new Date(Date.now() + 600_000) })
    const released2 = await api.commitProductDelivery({ ...deliveryInput, subject: "customer-2", grantId: "grant-2", deliveryId: "delivery-2", bundleDigest: "e".repeat(64) })
    const releasedAt = (await owner.pool.query("SELECT delivered_at FROM scale_runtime.product_delivery WHERE tenant_id='tenant-a' AND delivery_id='delivery-2'")).rows[0].delivered_at
    await owner.pool.query("UPDATE scale_runtime.product_delivery SET delivered_at=clock_timestamp()+interval '1 minute' WHERE tenant_id='tenant-a' AND delivery_id='delivery-2'")
    await assert.rejects(api.acknowledgeProductDelivery({ tenantId: "tenant-a", subject: "customer-2", deliveryId: "delivery-2", receiptDigest: released2.receipt.digest }), (error: unknown) => (error as { http: number }).http === 503)
    assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.product_delivery_ack WHERE tenant_id='tenant-a' AND delivery_id='delivery-2'")).rowCount, 0)
    await owner.pool.query("UPDATE scale_runtime.product_delivery SET delivered_at=$1 WHERE tenant_id='tenant-a' AND delivery_id='delivery-2'", [releasedAt])
    const correctionDraft = { id: "correction-1", packageId: "dossier", version: "1", correctedMemberIds: ["source"], replacementPackage: { packageId: "dossier", version: "2" }, evidence: grantDraft.evidence }
    const corrected = await api.createProductCorrection({ tenantId: "tenant-a", subject: "custodian", draft: correctionDraft })
    assert.equal(corrected.duplicate, false); assert.equal(corrected.correction.standing, "PROPOSED")
    const firstClosure = await api.getProductCorrection("tenant-a", "custodian", correctionDraft.id)
    assert.equal(firstClosure.notificationClosure.closed, false, "An original delivery acknowledgement must not acknowledge a later correction.")
    assert.deepEqual(firstClosure.notificationClosure.unresolvedRecipientIds, ["customer-1", "customer-2"])
    assert.equal(firstClosure.notices.length, 2)
    await assert.rejects(api.authorizeProductDelivery("tenant-a", "customer-2", "grant-2"), (error: unknown) => (error as { code: string }).code === "delivery-corrected")
    await assert.rejects(api.proposeProductGrant({ tenantId: "tenant-a", subject: "custodian", draft: { ...grantDraft, id: "bypass-correction" } }), (error: unknown) => (error as { code: string }).code === "delivery-corrected")
    for (const [subject, deliveryId] of [["customer-1", "delivery-1"], ["customer-2", "delivery-2"]]) {
      const notice = await api.getProductCorrectionNotice("tenant-a", subject, correctionDraft.id, deliveryId)
      const input = { tenantId: "tenant-a", subject, correctionId: correctionDraft.id, deliveryId, noticeDigest: notice.notice.digest as string }
      await assert.rejects(api.acknowledgeProductCorrection({ ...input, subject: "different-recipient" }), (error: unknown) => (error as { http: number }).http === 403)
      await assert.rejects(api.acknowledgeProductCorrection({ ...input, noticeDigest: "0".repeat(64) }), (error: unknown) => (error as { http: number }).http === 409)
      assert.equal((await api.acknowledgeProductCorrection(input)).duplicate, false)
      assert.equal((await api.acknowledgeProductCorrection(input)).duplicate, true)
    }
    assert.equal((await reopened.getProductCorrection("tenant-a", "custodian", correctionDraft.id)).notificationClosure.closed, true)
    const second = await api.createProductCorrection({ tenantId: "tenant-a", subject: "custodian", draft: { ...correctionDraft, id: "correction-2" } })
    assert.notEqual(second.correction.digest, corrected.correction.digest)
    assert.equal((await reopened.getProductCorrection("tenant-a", "custodian", "correction-2")).notificationClosure.closed, false, "Acknowledgements must not carry over to a different correction.")
    await assert.rejects(reopened.getProductCorrection("tenant-b", "custodian", correctionDraft.id), (error: unknown) => (error as { http: number }).http === 404)
    const originalStill = await reopened.getProductPackage("tenant-a", "custodian", "dossier", "1")
    assert.deepEqual(originalStill, created.package)
  } finally {
    for (const store of stores) await store.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
  }
})
