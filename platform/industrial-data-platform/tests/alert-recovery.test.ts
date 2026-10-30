import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import test from "node:test"
import { assertAlertRecoveryRows, restoredAlertInventorySql, validateAlertRecoveryProof } from "../src/pilot/alert-recovery"
import { alertRecoveryFixture } from "./fixtures/alert-recovery"
import { parseStrictJson } from "../src/pilot/strict-json"

test("alert restore proof binds all restored counts and row bytes to the full immutable backup checkpoint", () => {
  const f = alertRecoveryFixture(), before = structuredClone(f)
  assert.deepEqual(validateAlertRecoveryProof(f.alertRecovery, f.checkpointDigest, f.objectManifestSha256, f.recoveryBucket), f.alertRecovery)
  assert.deepEqual(validateAlertRecoveryProof(parseStrictJson(JSON.stringify(f.alertRecovery)), f.checkpointDigest, f.objectManifestSha256, f.recoveryBucket), f.alertRecovery)
  for (const field of ["alertRuleRevisionCount", "alertOccurrenceCount", "alertDeliveryCount", "alertDeliveryEventCount"] as const) {
    assert.throws(() => assertAlertRecoveryRows(f.checkpoint, { ...f.restored, [field]: f.restored[field] - 1 }, f.checkpointDigest), /differs/)
  }
  // Row counts alone cannot attest rules, occurrence evidence, leases or ACKs.
  assert.throws(() => assertAlertRecoveryRows(f.checkpoint, { ...f.restored, alertStateDigest: "f".repeat(64) }, f.checkpointDigest), /differs/)
  assert.throws(() => assertAlertRecoveryRows(f.checkpoint, { ...f.restored, activeAlertDeliveries: 1 }, f.checkpointDigest), /not drained/)
  assert.throws(() => validateAlertRecoveryProof({ ...f.alertRecovery, checkpoint: { ...f.checkpoint, walLsn: "0/123" } }, f.checkpointDigest, f.objectManifestSha256, f.recoveryBucket), /not bound/)
  assert.deepEqual(f, before)
})

test("missing, stale, unbounded and uncontracted alert recovery witnesses refuse", () => {
  const f = alertRecoveryFixture()
  for (const restored of [null, {}, { ...f.restored, alertStateDigest: "bad" }, { ...f.restored, alertOccurrenceCount: -1 }, { ...f.restored, alertDeliveryCount: 1.5 }, { ...f.restored, alertDeliveryEventCount: Number.MAX_SAFE_INTEGER + 1 }, { ...f.restored, arbitrary: true }]) {
    assert.throws(() => assertAlertRecoveryRows(f.checkpoint, restored, f.checkpointDigest))
  }
  for (const proof of [null, {}, { ...f.alertRecovery, result: "failed" }, { ...f.alertRecovery, contract: "pilot.alert-recovery.v0" }, { ...f.alertRecovery, checkpoint: { ...f.checkpoint, contract: "pilot.backup-checkpoint.v4" } }]) {
    assert.throws(() => validateAlertRecoveryProof(proof, f.checkpointDigest, f.objectManifestSha256, f.recoveryBucket))
  }
})

test("physical restore reuses the producer's literal alert CTE without shell evaluation or a second row-digest implementation", () => {
  const source = fs.readFileSync(new URL("../scripts/pilot-backup.sh", import.meta.url), "utf8")
  const start = source.indexOf('checkpoint_sql="'), end = source.indexOf("\n\ncapture_checkpoint()", start)
  const shellSql = execFileSync("bash", ["-c", `${source.slice(start, end)}\nprintf '%s' "$checkpoint_sql"`], { encoding: "utf8" })
  const sql = restoredAlertInventorySql(source), cte = sql.slice(0, sql.indexOf("\nSELECT jsonb_build_object("))
  assert.equal(shellSql.trimStart().slice(0, cte.length), cte)
  assert.equal((cte.match(/COLLATE "C"/g) ?? []).length, 12)
  assert.equal((cte.match(/extract\(epoch FROM /g) ?? []).length, 7)
  assert.doesNotMatch(sql, /current_setting|set_config|pg_current_wal_lsn|FROM job_state/)
  assert.throws(() => restoredAlertInventorySql('checkpoint_sql="\n$(unexpected-command)"\n\ncapture_checkpoint()'), /literal/)
  assert.throws(() => restoredAlertInventorySql(source.replace("WITH alert_reference_rows AS", "WITH renamed_inventory AS")), /no alert inventory/)
})
