import assert from "node:assert/strict"
import test from "node:test"
import { PostgresComputeStore } from "../src/scaling/postgres"

const databaseUrl = process.env.CLOSURE_CATALOG_PG_URL

test("actual pilot_api can record exact catalogue custody while unrelated purposes and fabricated audit links remain refused", { skip: !databaseUrl }, async () => {
  const owner = new PostgresComputeStore(databaseUrl!)
  let runtime: PostgresComputeStore | null = null
  try {
    await owner.resetForRehearsal()
    await owner.setQuota({ tenantId: "tenant-catalog", maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    await owner.pool.query("ALTER ROLE pilot_api PASSWORD 'closure-runtime-role-password'")
    const connection = new URL(databaseUrl!)
    connection.username = "pilot_api"; connection.password = "closure-runtime-role-password"
    runtime = new PostgresComputeStore(connection.toString())
    const receiptInput = {
      tenantId: "tenant-catalog", subject: "catalog-reader", surface: "api" as const,
      purpose: "instrumentation-catalog-inspection", resource: "instrumentation/catalog",
      decision: "ALLOWED" as const, resultDigest: "d".repeat(64), resultCount: 59,
    }
    const receipt = await runtime.recordReadReceipt(receiptInput)
    const audit = {
      tenantId: receiptInput.tenantId, actorId: receiptInput.subject, serviceId: "pilot-api",
      action: "instrumentation.catalog.read", resource: receiptInput.resource, outcome: "allowed" as const,
      detail: { resultDigest: receiptInput.resultDigest, transformationCount: 59, systemCount: 29, readReceiptHash: receipt.receiptHash },
    }
    await runtime.recordAudit(audit)
    assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.audit_log WHERE tenant_id = 'tenant-catalog' AND action = 'instrumentation.catalog.read'")).rowCount, 1)
    for (const changed of [
      { resource: "instrumentation/admin" }, { purpose: "arbitrary-inspection" }, { surface: "export" as const }, { tenantId: "foreign-tenant", resource: "instrumentation/foreign" },
    ]) await assert.rejects(runtime.recordReadReceipt({ ...receiptInput, ...changed }), (error: unknown) => (error as { code: string }).code === "42501")
    for (const changed of [
      { actorId: "another-subject" }, { resource: "instrumentation/admin" },
      { detail: { ...audit.detail, readReceiptHash: "0".repeat(64) } },
      { detail: { ...audit.detail, transformationCount: 58 } },
      { detail: { ...audit.detail, extra: "unapproved" } },
    ]) await assert.rejects(runtime.recordAudit({ ...audit, ...changed }), (error: unknown) => (error as { code: string }).code === "42501")
  } finally {
    await runtime?.close()
    await owner.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE")
    await owner.close()
  }
})
