import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import test from "node:test"
import { Pool } from "pg"
import { hashCanonical } from "../src/foundation/canonical"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { alertDigest } from "../src/pilot/alert-contract"
import { assertAlertRecoveryRows, restoredAlertInventorySql, restoredAlertReferencesSql } from "../src/pilot/alert-recovery"
import { validateAlertReferenceRows } from "../src/pilot/alert-evidence-recovery"
import { dropLocalRehearsalDatabase } from "../scripts/local-database-cleanup"
import { currentBackupCheckpointSql } from "./current-release-docker-fixture"
import { rule, sample } from "./alert-fixtures"

test("real alert recovery inventory is timezone independent and detects lost rows and equal-count corruption in every table", { skip: process.env.ORPHIC_ALERT_RECOVERY_TEST !== "true", timeout: 30_000 }, async () => {
  const base = process.env.CLOSURE_PG_URL
  assert.ok(base); assert.equal(new URL(base).hostname, "127.0.0.1")
  const database = `recovery_source_${randomUUID().replaceAll("-", "")}`, admin = new Pool({ connectionString: base }), url = new URL(base)
  url.pathname = `/${database}`
  let created = false
  const owner = new PostgresComputeStore(url.href)
  try {
    await admin.query(`CREATE DATABASE "${database}"`); created = true
    await owner.install()
    const tenant = "tenant-alert-test", r = { ...rule(), deliveryDeadlineMs: 60_000 }, s = sample(new Date().toISOString())
    await owner.setQuota({ tenantId: tenant, maxQueued: 4, maxActive: 1, maxPayloadBytes: 65536 })
    const control = (operation: string, value: Record<string, unknown>, service: string | null = null) => owner.alertControl(tenant, "alert-recovery-fixture", service, operation, { ruleId: r.ruleId, ...value })
    const declaration = { observationId: s.id, observationDigest: alertDigest(s) }
    await control("configure", { expectedRevision: 0, rule: r, declaration })
    r.enabled = true
    await control("configure", { expectedRevision: 1, rule: r, declaration })
    for (const sequence of [0, 1]) {
      const current = { ...s, id: `recovery-alert-${sequence}`, sequence, partial: sequence === 1 }
      const observation = { observationId: current.id, observationDigest: alertDigest(current) }
      assert.equal((await control("ingest", { revision: 2, sample: current, observation })).finding, sequence === 0 ? "ALERT" : "HELD")
      const lease = await control("claim", { leaseToken: String(sequence).repeat(64) }, r.controllerServiceId)
      assert.equal(lease.claimed, true)
      assert.equal((await control("ack", { occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken, messageDigest: lease.messageDigest }, r.receiverServiceId)).acknowledged, true)
    }
    const source = fs.readFileSync(new URL("../scripts/pilot-backup.sh", import.meta.url), "utf8"), sql = restoredAlertInventorySql(source)
    const client = await owner.pool.connect()
    try {
      await client.query("BEGIN")
      const checkpoint = (await client.query(currentBackupCheckpointSql(source))).rows[0].json_build_object
      const checkpointDigest = hashCanonical(checkpoint)
      const read = async () => JSON.parse((await client.query(sql)).rows[0].jsonb_build_object)
      const inventory = await read()
      assert.equal(inventory.alertRuleRevisionCount, 2); assert.equal(inventory.alertOccurrenceCount, 2)
      assert.equal(inventory.alertDeliveryCount, 2); assert.equal(inventory.alertDeliveryEventCount, 4)
      assertAlertRecoveryRows(checkpoint, inventory, checkpointDigest)
      const references = JSON.parse((await client.query(restoredAlertReferencesSql(source))).rows[0].reference_rows)
      validateAlertReferenceRows(references, inventory)
      for (const timezone of ["Pacific/Honolulu", "Asia/Kathmandu", "UTC"]) {
        await client.query("SELECT set_config('TimeZone',$1,true),set_config('DateStyle','German, DMY',true)", [timezone])
        assert.deepEqual(await read(), inventory, "Changing source/restore timezone or date formatting must not change the row digest.")
      }
      for (const mutation of [
        "UPDATE scale_runtime.alert_rule_revision SET value=jsonb_set(value,'{threshold}','9')",
        "UPDATE scale_runtime.alert_occurrence SET sample=jsonb_set(sample,'{value}','10')",
        "UPDATE scale_runtime.alert_delivery SET attempt=attempt+1",
        `UPDATE scale_runtime.alert_delivery_event SET value=value||'{"syntheticCorruption":true}'::jsonb`,
      ]) {
        await client.query("SAVEPOINT corruption")
        await client.query(mutation)
        const changed = await read()
        for (const field of ["alertRuleRevisionCount", "alertOccurrenceCount", "alertDeliveryCount", "alertDeliveryEventCount"]) assert.equal(changed[field], inventory[field])
        assert.notEqual(changed.alertStateDigest, inventory.alertStateDigest)
        assert.throws(() => assertAlertRecoveryRows(checkpoint, changed, checkpointDigest), /Restored alert state differs/)
        await client.query("ROLLBACK TO SAVEPOINT corruption")
      }
      await client.query("DELETE FROM scale_runtime.alert_delivery_event WHERE ordinal=1")
      const missing = await read()
      assert.equal(missing.alertDeliveryEventCount, 2)
      assert.throws(() => assertAlertRecoveryRows(checkpoint, missing, checkpointDigest), /Restored alert state differs/)
    } finally { await client.query("ROLLBACK"); client.release() }
  } finally {
    await owner.close()
    try { if (created) await dropLocalRehearsalDatabase(admin, database) } finally { await admin.end() }
  }
})
