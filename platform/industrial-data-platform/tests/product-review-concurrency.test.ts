import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { Pool } from "pg"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { PILOT_APPROVALS } from "../src/pilot/approval"
import { PostgresComputeStore } from "../src/scaling/postgres"

const database = process.env.CLOSURE_PRODUCT_PG_URL

test("serialized review timestamps and expiry are checked after the actual proposal lock wait", { skip: !database }, async () => {
  const url = new URL(database!)
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  const admin = new Pool({ connectionString: url.href }), name = `product_${randomUUID().replaceAll("-", "")}`
  const stores: PostgresComputeStore[] = []
  try {
    await admin.query(`CREATE DATABASE "${name}"`); url.pathname = `/${name}`
    const owner = new PostgresComputeStore(url.href); stores.push(owner); await owner.install()
    await owner.setQuota({ tenantId: "tenant-a", maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    const connection = (username: string) => { const next = new URL(url); next.username = username; next.password = process.env.CLOSURE_RUNTIME_ROLE_PASSWORD ?? "closure-runtime-role-password"; return next.href }
    const api = new PostgresComputeStore(connection("pilot_api")), reviewer = new PostgresComputeStore(connection("pilot_reviewer")); stores.push(api, reviewer)
    await api.createProductPackage({ tenantId: "tenant-a", subject: "custodian", draft: { id: "dossier", version: "1", members: [{ id: "source", digest: "a".repeat(64), dependsOn: [], source: { kind: "observation", observationId: "obs-1", observationDigest: `sha256:${"b".repeat(64)}` } }] } })
    const grant = await api.proposeProductGrant({ tenantId: "tenant-a", subject: "custodian", draft: { id: "grant-1", packageId: "dossier", version: "1", recipientId: "customer-1", purpose: "case-delivery", expiresAt: new Date(Date.now() + 3600_000).toISOString(), evidence: { observationId: "rights-claim", observationDigest: `sha256:${"c".repeat(64)}` } } })
    for (const kind of PILOT_APPROVALS) await reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: grant.action.actionDigest, kind, decision: "APPROVED", approvedBy: "reviewer", approverRole: "pilot:review", evidenceDigest: "d".repeat(64), expiresAt: new Date(Date.now() + 600_000) })

    const lock = await owner.pool.connect()
    let queued: Promise<{ seq: number } | { error: unknown }> | null = null
    const expectBlockedReview = async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const waiting = await owner.pool.query("SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND usename='pilot_reviewer' AND wait_event_type='Lock' AND query LIKE '%reviewer_record_action_review_v1%'", [name])
        if (waiting.rowCount) return
        await delay(10)
      }
      assert.fail("The actual reviewer session must be blocked on the shared proposal row.")
    }
    try {
      await lock.query("BEGIN")
      await lock.query("SELECT 1 FROM scale_runtime.action_proposal WHERE action_digest=$1 FOR UPDATE", [grant.action.actionDigest])
      queued = reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: grant.action.actionDigest, kind: "security-review", decision: "REFUSED", approvedBy: "queued-reviewer", approverRole: "pilot:review", evidenceDigest: "e".repeat(64), expiresAt: new Date(Date.now() + 600_000) }).catch((error: unknown) => ({ error }))
      await expectBlockedReview()
      // A synthetic owner fixture records a disposition while it owns the
      // serialization lock. The waiting service can record only after commit.
      const intervening = await lock.query<{ reviewed_at: Date }>(`INSERT INTO scale_runtime.action_review (action_digest,tenant_id,kind,decision,approved_by,approver_role,evidence_digest,scope,purpose,reviewed_at,expires_at)
        SELECT action_digest,tenant_id,'security-review','APPROVED','serialized-fixture','pilot:review',$2,scope,purpose,date_trunc('milliseconds',clock_timestamp()),clock_timestamp()+interval '10 minutes'
        FROM scale_runtime.action_proposal WHERE action_digest=$1 RETURNING reviewed_at`, [grant.action.actionDigest, "f".repeat(64)])
      await lock.query("COMMIT")
      const result = await queued
      if ("error" in result) throw result.error
      const recorded = await owner.pool.query<{ reviewed_at: Date }>("SELECT reviewed_at FROM scale_runtime.action_review WHERE seq=$1", [result.seq])
      assert.equal((await reviewer.actionReviewStatus("tenant-a", grant.action.actionDigest)).ready, false)
      assert.ok(recorded.rows[0].reviewed_at >= intervening.rows[0].reviewed_at, "A persisted reviewer timestamp must follow the disposition whose serialization lock it waited for.")
      await assert.rejects(api.authorizeProductDelivery("tenant-a", "customer-1", "grant-1"), (error: unknown) => (error as { code: string }).code === "delivery-reviews")

      await lock.query("BEGIN")
      await lock.query("SELECT 1 FROM scale_runtime.action_proposal WHERE action_digest=$1 FOR UPDATE", [grant.action.actionDigest])
      const expiresAt = new Date(Date.now() + 1500)
      queued = reviewer.recordActionReview({ tenantId: "tenant-a", actionDigest: grant.action.actionDigest, kind: "security-review", decision: "APPROVED", approvedBy: "expired-queued-reviewer", approverRole: "pilot:review", evidenceDigest: "e".repeat(64), expiresAt }).catch((error: unknown) => ({ error }))
      await expectBlockedReview()
      // Wait for the server clock, rather than assuming a fixed client delay
      // proves the expiry boundary passed while the row was held.
      await lock.query("SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM ($1::timestamptz-clock_timestamp())))+0.01)", [expiresAt])
      await lock.query("COMMIT")
      const expired = await queued
      assert.ok("error" in expired)
      assert.equal((expired.error as { code: string }).code, "action-review-expired")
      assert.equal((expired.error as { http: number }).http, 409)
      assert.equal((await owner.pool.query("SELECT 1 FROM scale_runtime.action_review WHERE approved_by='expired-queued-reviewer'")).rowCount, 0)
    } finally {
      await lock.query("ROLLBACK")
      lock.release()
      await queued
    }
  } finally {
    for (const store of stores) await store.close()
    try { await dropLocalRehearsalDatabase(admin, name) } finally { await admin.end() }
  }
})
