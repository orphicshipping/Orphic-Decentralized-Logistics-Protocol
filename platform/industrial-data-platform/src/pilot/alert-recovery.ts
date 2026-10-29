import { canonical, hashCanonical } from "../foundation/canonical"
import { SCALE_SCHEMA_VERSION } from "../scaling/postgres"
import { validateAlertEvidenceRecovery, type AlertEvidenceRecovery } from "./alert-evidence-recovery"

const COUNT_FIELDS = ["activeAlertDeliveries", "alertRuleRevisionCount", "alertOccurrenceCount", "alertDeliveryCount", "alertDeliveryEventCount"] as const
const SHA = /^[a-f0-9]{64}$/
export type AlertRecoveryInventory = Record<typeof COUNT_FIELDS[number], number> & { alertStateDigest: string; alertReferenceDigest: string }
export type AlertRecoveryProof = {
  contract: "pilot.alert-recovery.v1"
  /** The full source checkpoint binds these six alert fields to the archive's
   * checkpointDigest; the backup manifest validates its remaining fields. */
  checkpoint: Record<string, unknown>
  restored: AlertRecoveryInventory
  evidence: AlertEvidenceRecovery
  result: "passed"
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error("Missing alert recovery object.")
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, expected: readonly string[]) {
  if (canonical(Object.keys(value).sort()) !== canonical([...expected].sort())) throw new Error("Invalid alert recovery shape.")
}
export function validateAlertRecoveryInventory(value: unknown): AlertRecoveryInventory {
  const row = object(value)
  keys(row, [...COUNT_FIELDS, "alertStateDigest", "alertReferenceDigest"])
  for (const key of COUNT_FIELDS) if (!Number.isSafeInteger(row[key]) || Number(row[key]) < 0) throw new Error("Alert recovery counts must be bounded nonnegative integers.")
  if (row.activeAlertDeliveries !== 0) throw new Error("Alert recovery inventory is not drained.")
  if (typeof row.alertStateDigest !== "string" || !SHA.test(row.alertStateDigest)) throw new Error("Invalid alert recovery state digest.")
  if (typeof row.alertReferenceDigest !== "string" || !SHA.test(row.alertReferenceDigest) || Number(row.alertRuleRevisionCount) + Number(row.alertOccurrenceCount) > 100_000) throw new Error("Invalid or unbounded alert recovery reference inventory.")
  return structuredClone(row) as AlertRecoveryInventory
}
export function alertInventoryFromCheckpoint(value: unknown): AlertRecoveryInventory {
  const row = object(value)
  if (row.contract !== "pilot.backup-checkpoint.v5" || row.schemaVersion !== SCALE_SCHEMA_VERSION) throw new Error("Alert recovery requires the current backup checkpoint.")
  return validateAlertRecoveryInventory(Object.fromEntries([...COUNT_FIELDS, "alertStateDigest", "alertReferenceDigest"].map(key => [key, row[key]])))
}
export function assertAlertRecoveryRows(checkpointValue: unknown, restoredValue: unknown, checkpointDigest: unknown): AlertRecoveryInventory {
  const checkpoint = object(checkpointValue), expected = alertInventoryFromCheckpoint(checkpoint)
  if (typeof checkpointDigest !== "string" || !SHA.test(checkpointDigest) || hashCanonical(checkpoint) !== checkpointDigest) throw new Error("Alert recovery is not bound to the backup checkpoint.")
  const restored = validateAlertRecoveryInventory(restoredValue)
  if (canonical(restored) !== canonical(expected)) throw new Error("Restored alert state differs from the backup checkpoint.")
  return restored
}
export function validateAlertRecoveryProof(value: unknown, checkpointDigest: unknown, objectManifestSha256: unknown, recoveryBucket: unknown): AlertRecoveryProof {
  const proof = object(value)
  keys(proof, ["contract", "checkpoint", "restored", "evidence", "result"])
  if (proof.contract !== "pilot.alert-recovery.v1" || proof.result !== "passed" || typeof checkpointDigest !== "string" || !SHA.test(checkpointDigest)) throw new Error("Incomplete alert recovery proof.")
  const checkpoint = object(proof.checkpoint), restored = assertAlertRecoveryRows(checkpoint, proof.restored, checkpointDigest)
  const evidence = validateAlertEvidenceRecovery(proof.evidence, restored, checkpointDigest, objectManifestSha256)
  if (evidence.recoveryBucket !== recoveryBucket) throw new Error("Alert evidence recovery target differs from the component restore.")
  return { contract: "pilot.alert-recovery.v1", checkpoint: structuredClone(checkpoint), restored, evidence, result: "passed" }
}
export function buildAlertRecoveryProof(checkpoint: unknown, restored: unknown, checkpointDigest: string, evidence: unknown, objectManifestSha256: string, recoveryBucket: string): AlertRecoveryProof {
  return validateAlertRecoveryProof({ contract: "pilot.alert-recovery.v1", checkpoint, restored, evidence, result: "passed" }, checkpointDigest, objectManifestSha256, recoveryBucket)
}

/** Extract only the selected producer's literal SQL. Never evaluate shell
 * expressions or maintain a second implementation of its row digest. */
function alertInventoryCte(backupSource: string): string {
  const literal = /^checkpoint_sql="\n([\s\S]*?)"\n\ncapture_checkpoint\(\)/m.exec(backupSource)
  if (!literal || /[`$]/.test(literal[1])) throw new Error("The backup checkpoint must remain a literal, inspectable SQL assignment.")
  const sql = literal[1].replace(/\\(["\\\n])/g, "$1")
  const inventory = /^(WITH alert_reference_rows AS \(\n[\s\S]*?\n\)), workflow_state AS \(/.exec(sql)
  if (!inventory) throw new Error("The selected backup producer has no alert inventory CTE.")
  return inventory[1]
}
export function restoredAlertInventorySql(backupSource: string): string {
  return `${alertInventoryCte(backupSource)}\nSELECT jsonb_build_object(\n  'activeAlertDeliveries', active_deliveries,\n  'alertRuleRevisionCount', revisions,\n  'alertOccurrenceCount', occurrences,\n  'alertDeliveryCount', deliveries,\n  'alertDeliveryEventCount', events,\n  'alertStateDigest', state_digest,\n  'alertReferenceDigest', reference_digest\n)::text FROM alert_inventory;`
}
export function restoredAlertReferencesSql(backupSource: string): string {
  return `${alertInventoryCte(backupSource)}\nSELECT reference_rows::text FROM alert_reference_inventory;`
}
