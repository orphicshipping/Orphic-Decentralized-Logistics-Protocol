import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { verifyRecoveryReadAuditChains, type RecoveryAuditRow, type RecoveryReadRow } from "../scripts/rehearse-local-recovery"
import { hashCanonical } from "../src/foundation/canonical"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore } from "../src/scaling/postgres"

function readHash(row: RecoveryReadRow) {
  return hashCanonical({ tenantId: row.tenant_id, subject: row.subject, surface: row.surface, purpose: row.purpose,
    resource: row.resource, decision: row.decision, resultDigest: row.result_digest, resultCount: row.result_count,
    previousHash: row.previous_hash, occurredAt: row.occurred_at.toISOString() })
}
function auditHash(row: RecoveryAuditRow) {
  return hashCanonical({ tenantId: row.tenant_id, actorId: row.actor_id, serviceId: row.service_id, action: row.action,
    resource: row.resource, outcome: row.outcome, detail: row.detail, previousHash: row.previous_hash, occurredAt: row.occurred_at.toISOString() })
}
function chainFixture() {
  const base: RecoveryReadRow = { tenant_id: "recovery-synthetic", subject: "reader", surface: "api", purpose: "compute-result-inspection",
    resource: "compute/synthetic-job", decision: "ALLOWED", result_digest: "a".repeat(64), result_count: 1,
    previous_hash: "0".repeat(64), receipt_hash: "", occurred_at: new Date("2026-10-27T00:00:00.000Z") }
  base.receipt_hash = readHash(base)
  const projected: RecoveryReadRow = { ...base, surface: "object", purpose: "read-surface:object", previous_hash: base.receipt_hash, occurred_at: new Date("2026-10-27T00:00:00.100Z") }
  projected.receipt_hash = readHash(projected)
  const audit: RecoveryAuditRow = { tenant_id: base.tenant_id, actor_id: base.subject, service_id: "pilot-api", action: "read.surface",
    resource: base.resource, outcome: "allowed", detail: { readReceiptHash: projected.receipt_hash, sourceReadReceiptHash: base.receipt_hash, sourcePurpose: base.purpose, surface: "object" },
    previous_hash: "0".repeat(64), event_hash: "", occurred_at: projected.occurred_at }
  audit.event_hash = auditHash(audit)
  return { reads: [base, projected], audits: [audit], expected: [{ sourceReadReceiptHash: base.receipt_hash, receiptHash: projected.receipt_hash, surface: "object", serviceId: "pilot-api" }] }
}

test("recovered read and audit contents recompute to their retained chains and exact projection links", () => {
  const fixture = chainFixture()
  assert.deepEqual(verifyRecoveryReadAuditChains(fixture.reads, fixture.audits, fixture.expected), {
    readRecords: 2, auditRecords: 1, projectedReads: 1,
    readChainHeads: { "recovery-synthetic": fixture.reads[1].receipt_hash }, auditChainHeads: { "recovery-synthetic": fixture.audits[0].event_hash },
    surfaces: ["object"], serviceIdentities: ["pilot-api"],
  })
})

test("unchanged copied hashes cannot conceal changed recovered records or a broken preceding link", () => {
  for (const change of [
    (f: ReturnType<typeof chainFixture>) => { f.reads[1].result_digest = "b".repeat(64) },
    (f: ReturnType<typeof chainFixture>) => { f.reads[1].previous_hash = "b".repeat(64) },
    (f: ReturnType<typeof chainFixture>) => { f.audits[0].detail.sourcePurpose = "another-purpose" },
    (f: ReturnType<typeof chainFixture>) => { f.audits[0].actor_id = "another-reader" },
  ]) {
    const fixture = chainFixture(); change(fixture)
    assert.throws(() => verifyRecoveryReadAuditChains(fixture.reads, fixture.audits, fixture.expected), /hash does not bind|Broken recovered/)
  }
})

test("valid individual chains still require the original source, service and fresh exact audit witness", () => {
  for (const change of [
    (f: ReturnType<typeof chainFixture>) => { f.audits[0].detail.sourceReadReceiptHash = "b".repeat(64) },
    (f: ReturnType<typeof chainFixture>) => { f.audits[0].service_id = "pilot-reviewer" },
    (f: ReturnType<typeof chainFixture>) => { f.audits[0].resource = "compute/unrelated-job" },
  ]) {
    const fixture = chainFixture(); change(fixture); fixture.audits[0].event_hash = auditHash(fixture.audits[0])
    assert.throws(() => verifyRecoveryReadAuditChains(fixture.reads, fixture.audits, fixture.expected))
  }
  const missing = chainFixture()
  assert.throws(() => verifyRecoveryReadAuditChains(missing.reads, [], missing.expected), /surface audit population/)
  const stale = chainFixture()
  stale.reads[1].occurred_at = new Date(stale.reads[0].occurred_at.getTime() + 10_000)
  stale.reads[1].receipt_hash = readHash(stale.reads[1]); stale.expected[0].receiptHash = stale.reads[1].receipt_hash
  stale.audits[0].detail.readReceiptHash = stale.reads[1].receipt_hash; stale.audits[0].event_hash = auditHash(stale.audits[0])
  assert.throws(() => verifyRecoveryReadAuditChains(stale.reads, stale.audits, stale.expected))
})

test("restore SQL binds all actual catalog id/version pairs including native-specific versions", () => {
  const sql = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { encoding: "utf8" })
  const catalog = scalingTransformationCatalog(process.cwd())
  for (const { id, version } of catalog) assert.ok(sql.includes(`('${id}','${version}')`), `${id}@${version}`)
  assert.match(sql, /project_read_receipt_v1\(text,text,text,text\)/)
  assert.match(sql, /api_product_get_notice_v1/)
  assert.ok(catalog.some((spec) => spec.version !== "scale.compute.v1"))
})

const database = process.env.PILOT_REHEARSAL_PG_URL
test("actual PostgreSQL restore validation rejects lost versions and excess or missing read privileges", { skip: !database, timeout: 120_000 }, async t => {
  const url = new URL(database!)
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  const admin = new Pool({ connectionString: url.href }), name = `recovery_source_${randomUUID().replaceAll("-", "")}`
  let store: PostgresComputeStore | null = null
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    store = new PostgresComputeStore(url.href); await store.install()
    const catalog = scalingTransformationCatalog(process.cwd())
    for (const spec of catalog) await store.registerTransformation(spec)
    await store.setQuota({ tenantId: "recovery-synthetic", maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    await store.recordAudit({ tenantId: "recovery-synthetic", actorId: "recovery-test", action: "recovery.seed", resource: "synthetic-only", outcome: "succeeded", detail: { synthetic: true } })
    const sql = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { encoding: "utf8" })
    const client = await store.pool.connect()
    try {
      await client.query(sql)
      const native = catalog.find((spec) => spec.id === "projection.corridor-delay.julia")!
      await t.test("the native method's actual version is required", async () => {
        await client.query("DELETE FROM scale_runtime.transformation_contract WHERE contract_id=$1 AND contract_version=$2", [native.id, native.version])
        await assert.rejects(client.query(sql), /exact current catalog/)
        await client.query("ROLLBACK"); await store!.registerTransformation(native)
        await client.query(sql)
      })
      for (const role of ["pilot_api", "pilot_reviewer"]) await t.test(`${role} needs the exact projection capability`, async () => {
        await client.query(`REVOKE EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) FROM ${role}`)
        try { await assert.rejects(client.query(sql), /exact hardened function signatures/) }
        finally { await client.query("ROLLBACK"); await client.query(`GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(text,text,text,text) TO ${role}`) }
      })
      for (const [label, grant, revoke, refused] of [
        ["receipt table access", "GRANT SELECT ON scale_runtime.read_receipt TO pilot_api", "REVOKE SELECT ON scale_runtime.read_receipt FROM pilot_api", /direct table access/],
        ["temporal direct writes", "GRANT INSERT ON scale_runtime.temporal_claim TO pilot_api", "REVOKE INSERT ON scale_runtime.temporal_claim FROM pilot_api", /direct table access/],
        ["column-only receipt access", "GRANT SELECT(receipt_hash) ON scale_runtime.read_receipt TO pilot_api", "REVOKE SELECT(receipt_hash) ON scale_runtime.read_receipt FROM pilot_api", /sequence or column grants/],
        ["temporal RLS loss", "ALTER TABLE scale_runtime.temporal_claim DISABLE ROW LEVEL SECURITY", "ALTER TABLE scale_runtime.temporal_claim ENABLE ROW LEVEL SECURITY", /direct table access/],
      ] as const) await t.test(label, async () => {
        await client.query(grant)
        try { await assert.rejects(client.query(sql), refused) }
        finally { await client.query("ROLLBACK"); await client.query(revoke) }
      })
      await t.test("an overloaded projection name does not join the capability allowlist", async () => {
        await client.query("CREATE FUNCTION scale_runtime.project_read_receipt_v1(integer) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT $1'; REVOKE ALL ON FUNCTION scale_runtime.project_read_receipt_v1(integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION scale_runtime.project_read_receipt_v1(integer) TO pilot_api")
        try { await assert.rejects(client.query(sql), /exact hardened function signatures/) }
        finally { await client.query("ROLLBACK"); await client.query("DROP FUNCTION scale_runtime.project_read_receipt_v1(integer)") }
      })
      for (const table of ["workflow_definition_revision", "workflow_run", "workflow_step", "workflow_occurrence"]) {
        await t.test(`${table} requires its exact table identity`, async () => {
          await client.query(`ALTER TABLE scale_runtime.${table} RENAME TO unrelated_restore_table`)
          try { await assert.rejects(client.query(sql), /schema, tables|workflow table identities or tenant RLS/) }
          finally { await client.query("ROLLBACK"); await client.query(`ALTER TABLE scale_runtime.unrelated_restore_table RENAME TO ${table}`) }
        })
        await t.test(`${table} requires enabled tenant RLS`, async () => {
          await client.query(`ALTER TABLE scale_runtime.${table} DISABLE ROW LEVEL SECURITY`)
          try { await assert.rejects(client.query(sql), /workflow table identities or tenant RLS/) }
          finally { await client.query("ROLLBACK"); await client.query(`ALTER TABLE scale_runtime.${table} ENABLE ROW LEVEL SECURITY`) }
        })
        await t.test(`${table} refuses an additional permissive policy`, async () => {
          await client.query(`CREATE POLICY widened_tenant ON scale_runtime.${table} USING (true)`)
          try { await assert.rejects(client.query(sql), /workflow table identities or tenant RLS/) }
          finally { await client.query("ROLLBACK"); await client.query(`DROP POLICY widened_tenant ON scale_runtime.${table}`) }
        })
        await t.test(`${table} requires the exact tenant isolation predicate`, async () => {
          await client.query(`ALTER POLICY ${table}_tenant ON scale_runtime.${table} USING (true)`)
          try { await assert.rejects(client.query(sql), /workflow table identities or tenant RLS/) }
          finally { await client.query("ROLLBACK"); await client.query(`ALTER POLICY ${table}_tenant ON scale_runtime.${table} USING (tenant_id=NULLIF(current_setting('app.tenant_id',true),''))`) }
        })
      }
      for (const table of ["alert_rule_revision", "alert_occurrence", "alert_delivery", "alert_delivery_event"]) {
        for (const [label, mutation, reversal] of [
          ["direct access", `GRANT SELECT ON scale_runtime.${table} TO pilot_api`, `REVOKE SELECT ON scale_runtime.${table} FROM pilot_api`],
          ["RLS loss", `ALTER TABLE scale_runtime.${table} DISABLE ROW LEVEL SECURITY`, `ALTER TABLE scale_runtime.${table} ENABLE ROW LEVEL SECURITY`],
          ["permissive policy", `CREATE POLICY bypass ON scale_runtime.${table} USING (true)`, `DROP POLICY bypass ON scale_runtime.${table}`],
          ["wrong identity", `ALTER TABLE scale_runtime.${table} RENAME TO unrelated_restore_table`, `ALTER TABLE scale_runtime.unrelated_restore_table RENAME TO ${table}`],
        ]) await t.test(`${table} refuses ${label} on restore`, async () => {
          await client.query(mutation!)
          try { await assert.rejects(client.query(sql), /direct table access|alert identities|schema, tables/) }
          finally { await client.query("ROLLBACK"); await client.query(reversal!) }
        })
      }
      await client.query(sql)
    } finally { client.release() }
  } finally {
    await store?.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
  }
})
