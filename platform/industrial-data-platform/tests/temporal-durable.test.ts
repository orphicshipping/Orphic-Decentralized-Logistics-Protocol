import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { createTemporalClaim, reconstructState } from "../src/state/bitemporal"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"

const base = { id: "claim-1", tenantId: "tenant-a", entityId: "shipment-1", predicate: "eta", value: null,
  valid: { from: "2026-10-26T00:00:00Z", to: null }, recordedAt: "2026-10-27T00:00:00Z", publishedAt: null,
  sourceObservationIds: ["obs-1"], corrects: null, status: "ASSERTED" as const }

test("temporal claims refuse invalid runtime states, self corrections and non-JSON values", () => {
  for (const invalid of [{ status: "ACCEPTED" }, { corrects: "claim-1" }, { status: "RETRACTED" },
    { sourceObservationIds: [""] }, { value: Infinity }, { value: { absent: undefined } },
    { valid: { from: "2026-02-30T00:00:00Z", to: null } }, { recordedAt: "yesterday" }]) {
    assert.throws(() => createTemporalClaim({ ...base, ...invalid } as typeof base))
  }
  const value = { partial: true }, claim = createTemporalClaim({ ...base, value })
  value.partial = false
  assert.deepEqual(claim.value, { partial: true })
})

test("temporal reconstruction refuses correction cycles even with equal recorded times", () => {
  const a = createTemporalClaim({ ...base, id: "a", corrects: "b" })
  const b = createTemporalClaim({ ...base, id: "b", corrects: "a" })
  assert.throws(() => reconstructState([a, b], { tenantId: "tenant-a", validAt: base.valid.from, knownAt: base.recordedAt }), /cycle/i)
})

const database = process.env.CLOSURE_TEMPORAL_PG_URL
test("durable temporal history survives reopen with exact idempotency, corrections, retractions and tenant isolation", { skip: !database }, async () => {
  const url = new URL(database!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Only disposable loopback databases are accepted.")
  const admin = new Pool({ connectionString: url.href }), name = `temporal_${randomUUID().replaceAll("-", "")}`
  const stores: PostgresComputeStore[] = []
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    const owner = new PostgresComputeStore(url.href); stores.push(owner); await owner.install()
    for (const tenantId of ["tenant-a", "tenant-b"]) await owner.setQuota({ tenantId, maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    const apiUrl = new URL(url); apiUrl.username = "pilot_api"; apiUrl.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"
    const api = new PostgresComputeStore(apiUrl.href); stores.push(api)
    const draft = { id: "old", entityId: "shipment-1", predicate: "eta", value: null,
      valid: base.valid, sourceEvidence: [{ observationId: "obs-1", observationDigest: `sha256:${"a".repeat(64)}` }], corrects: null, status: "ASSERTED" as const }
    const first = await api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft })
    assert.equal(first.duplicate, false); assert.equal(first.claim.publishedAt, null)
    assert.equal((await api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft })).claim.digest, first.claim.digest)
    await assert.rejects(api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...draft, value: 12 } }), /different|conflict/i)
    const early = first.claim.recordedAt
    const correction = await api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...draft, id: "new", value: 12, corrects: "old" } })
    assert.ok(Date.parse(correction.claim.recordedAt) > Date.parse(early))
    const reopened = new PostgresComputeStore(apiUrl.href); stores.push(reopened)
    const all = await reopened.temporalHistory("tenant-a", "shipment-1")
    assert.equal(all.length, 2)
    assert.deepEqual(reconstructState(all, { tenantId: "tenant-a", validAt: base.valid.from, knownAt: early }).claims.map((claim) => claim.id), ["old"])
    assert.deepEqual(reconstructState(all, { tenantId: "tenant-a", validAt: base.valid.from, knownAt: correction.claim.recordedAt }).claims.map((claim) => claim.id), ["new"])
    assert.deepEqual(await reopened.temporalHistory("tenant-b", "shipment-1"), [])
    await assert.rejects(api.appendTemporalClaim({ tenantId: "tenant-b", subject: "reader-2", draft: { ...draft, id: "foreign", corrects: "old" } }), /correction/i)
    await api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...draft, id: "retract", status: "RETRACTED", corrects: "new" } })
    assert.equal(reconstructState(await api.temporalHistory("tenant-a", "shipment-1"), { tenantId: "tenant-a", validAt: base.valid.from, knownAt: new Date().toISOString() }).claims.length, 0)
    await assert.rejects(api.pool.query("UPDATE scale_runtime.temporal_claim SET recorded_at=now()"), /permission denied/i)
    await assert.rejects(api.pool.query("DELETE FROM scale_runtime.temporal_claim"), /permission denied/i)
    await assert.rejects(api.pool.query("INSERT INTO scale_runtime.temporal_claim SELECT * FROM scale_runtime.temporal_claim"), /permission denied/i)
    const client = await api.pool.connect()
    try {
      await client.query("BEGIN"); await client.query("SELECT set_config('app.tenant_id','tenant-b',true)")
      assert.equal((await client.query("SELECT count(*)::int AS count FROM scale_runtime.temporal_claim")).rows[0].count, 0)
      await client.query("ROLLBACK")
    } finally { client.release() }
    await assert.rejects(api.recordReadReceipt({ tenantId: "tenant-b", subject: "reader-2", surface: "api", purpose: "temporal-state-inspection", resource: "state/entities/shipment-1", decision: "ALLOWED", resultDigest: "a".repeat(64), resultCount: 1 }), (error: unknown) => (error as { code: string }).code === "42501")
    await assert.rejects(api.recordAudit({ tenantId: "tenant-a", actorId: "reader-1", serviceId: "pilot-api", action: "state.read", resource: "state/entities/shipment-1", outcome: "allowed", detail: { resultDigest: "a".repeat(64), readReceiptHash: "b".repeat(64) } }), (error: unknown) => (error as { code: string }).code === "42501")
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.audit_log WHERE action='state.claim.append'")).rows[0].count, 3)
    const raced = await Promise.all(Array.from({ length: 4 }, () => api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...draft, id: "concurrent" } })))
    assert.equal(raced.filter((result) => !result.duplicate).length, 1)
    assert.equal(new Set(raced.map((result) => result.claim.digest)).size, 1)
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.audit_log WHERE resource='state/claims/concurrent'")).rows[0].count, 1)
    const clock = (await owner.pool.query("SELECT recorded_at FROM scale_runtime.temporal_claim WHERE tenant_id='tenant-a' AND claim_id='concurrent'")).rows[0].recorded_at
    await owner.pool.query("UPDATE scale_runtime.temporal_claim SET recorded_at=clock_timestamp()+interval '1 minute' WHERE tenant_id='tenant-a' AND claim_id='concurrent'")
    await assert.rejects(api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...draft, id: "clock-refused" } }), (error: unknown) => (error as { http: number }).http === 503)
    await owner.pool.query("UPDATE scale_runtime.temporal_claim SET recorded_at=$1 WHERE tenant_id='tenant-a' AND claim_id='concurrent'", [clock])
    assert.equal((await owner.pool.query("SELECT count(*)::int AS count FROM scale_runtime.temporal_claim WHERE claim_id='clock-refused'")).rows[0].count, 0)
    for (const role of ["pilot_metrics", "pilot_publisher", "pilot_worker_node", "pilot_reviewer"]) assert.equal((await owner.pool.query("SELECT has_function_privilege($1,'scale_runtime.api_append_temporal_claim_v1(text,text,jsonb)','EXECUTE') AS allowed", [role])).rows[0].allowed, false)
    await owner.install()
    assert.equal((await owner.pool.query("SELECT max(version) AS version FROM scale_runtime.schema_version")).rows[0].version, SCALE_SCHEMA_VERSION)
    assert.equal((await reopened.temporalHistory("tenant-a", "shipment-1")).length, 4)
    const bounded = { ...draft, entityId: "bounded-shipment" }
    await owner.pool.query(`INSERT INTO scale_runtime.temporal_claim (tenant_id,claim_id,entity_id,draft,recorded_at,created_by)
      SELECT 'tenant-a','bounded-'||series,'bounded-shipment',jsonb_set($1::jsonb,'{id}',to_jsonb('bounded-'||series)),clock_timestamp(),'fixture'
      FROM generate_series(1,1000) series`, [JSON.stringify(bounded)])
    assert.equal((await api.temporalHistory("tenant-a", "bounded-shipment")).length, 1000)
    await assert.rejects(api.appendTemporalClaim({ tenantId: "tenant-a", subject: "reader-1", draft: { ...bounded, id: "beyond-bound" } }), (error: unknown) => (error as { http: number }).http === 413)
    await owner.pool.query(`INSERT INTO scale_runtime.temporal_claim (tenant_id,claim_id,entity_id,draft,recorded_at,created_by)
      VALUES ('tenant-a','bounded-overflow','bounded-shipment',jsonb_set($1::jsonb,'{id}','"bounded-overflow"'),clock_timestamp(),'fixture')`, [JSON.stringify(bounded)])
    await assert.rejects(api.temporalHistory("tenant-a", "bounded-shipment"), (error: unknown) => (error as { http: number }).http === 413)
  } finally {
    for (const store of stores) await store.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
  }
})
