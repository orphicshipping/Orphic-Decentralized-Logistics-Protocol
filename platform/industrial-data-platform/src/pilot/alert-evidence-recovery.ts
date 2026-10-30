import { canonical, hashCanonical } from "../foundation/canonical"
import { retainedObservationReferences, type RetainedObservationReference } from "./governed-compute"
import type { AlertRecoveryInventory } from "./alert-recovery"

export type AlertReferenceRow = {
  kind: "RULE_DECLARATION" | "OCCURRENCE"
  tenantId: string
  ruleId: string
  revision: number
  rowId: string
  reference: { observationId: string; observationDigest: string }
}
export type AlertEvidenceObject = RetainedObservationReference & { tenantId: string; envelopeSha256: string; ciphertextSha256: string; bytes: number }
export type AlertEvidenceRecovery = {
  contract: "pilot.alert-evidence-recovery.v1"
  checkpointDigest: string
  alertStateDigest: string
  alertReferenceDigest: string
  objectManifestSha256: string
  recoveryBucket: string
  references: AlertReferenceRow[]
  objects: AlertEvidenceObject[]
  result: "passed"
}
const SHA = /^[a-f0-9]{64}$/, ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) throw new Error("Missing alert evidence recovery object.")
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, expected: readonly string[]) {
  if (canonical(Object.keys(value).sort()) !== canonical([...expected].sort())) throw new Error("Invalid alert evidence recovery shape.")
}
export function validateAlertReferenceRows(value: unknown, inventory: AlertRecoveryInventory) {
  if (!Array.isArray(value) || value.length > 100_000 || value.length !== inventory.alertRuleRevisionCount + inventory.alertOccurrenceCount) throw new Error("Alert evidence reference population differs from restored rows.")
  const identities = new Set<string>(), unique = new Map<string, RetainedObservationReference & { tenantId: string }>()
  let rules = 0, occurrences = 0
  for (const raw of value) {
    const row = object(raw); keys(row, ["kind", "tenantId", "ruleId", "revision", "rowId", "reference"])
    if (typeof row.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(row.tenantId) || typeof row.ruleId !== "string" || !ID.test(row.ruleId) || typeof row.rowId !== "string" || !ID.test(row.rowId) || !Number.isSafeInteger(row.revision) || Number(row.revision) < 1 || Number(row.revision) > 1_000_000) throw new Error("Malformed restored alert reference row identity.")
    if (row.kind === "RULE_DECLARATION" && row.rowId === row.ruleId) rules++
    else if (row.kind === "OCCURRENCE") occurrences++
    else throw new Error("Invalid restored alert reference kind.")
    const identity = canonical([row.kind, row.tenantId, row.rowId, ...(row.kind === "RULE_DECLARATION" ? [row.revision] : [])])
    if (identities.has(identity)) throw new Error("Duplicate restored alert reference row.")
    identities.add(identity)
    const reference = retainedObservationReferences([row.reference])[0]!, key = `${row.tenantId}\0${reference.objectKey}`
    const bound = { tenantId: row.tenantId, ...reference }
    if (unique.has(key) && canonical(unique.get(key)) !== canonical(bound)) throw new Error("Conflicting retained alert reference identity.")
    unique.set(key, bound)
  }
  if (rules !== inventory.alertRuleRevisionCount || occurrences !== inventory.alertOccurrenceCount || hashCanonical(value) !== inventory.alertReferenceDigest) throw new Error("Alert evidence references are not bound to the source checkpoint.")
  return { references: structuredClone(value) as AlertReferenceRow[], unique: [...unique.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, row]) => row) }
}
export function validateAlertEvidenceRecovery(value: unknown, inventory: AlertRecoveryInventory, checkpointDigest: string, objectManifestSha256: unknown): AlertEvidenceRecovery {
  const proof = object(value)
  keys(proof, ["contract", "checkpointDigest", "alertStateDigest", "alertReferenceDigest", "objectManifestSha256", "recoveryBucket", "references", "objects", "result"])
  if (proof.contract !== "pilot.alert-evidence-recovery.v1" || proof.result !== "passed" || proof.checkpointDigest !== checkpointDigest || proof.alertStateDigest !== inventory.alertStateDigest || proof.alertReferenceDigest !== inventory.alertReferenceDigest || typeof objectManifestSha256 !== "string" || !SHA.test(objectManifestSha256) || proof.objectManifestSha256 !== objectManifestSha256 || typeof proof.recoveryBucket !== "string" || !proof.recoveryBucket.trim() || proof.recoveryBucket.length > 255) throw new Error("Alert evidence recovery is not bound to its source, target or snapshot.")
  const references = validateAlertReferenceRows(proof.references, inventory)
  if (!Array.isArray(proof.objects) || proof.objects.length !== references.unique.length) throw new Error("Every restored alert reference must have one verified encrypted object.")
  for (let i = 0; i < references.unique.length; i++) {
    const entry = object(proof.objects[i]); keys(entry, ["tenantId", "observationId", "observationDigest", "objectKey", "envelopeSha256", "ciphertextSha256", "bytes"])
    const expected = references.unique[i]!
    for (const key of ["tenantId", "observationId", "observationDigest", "objectKey"] as const) if (entry[key] !== expected[key]) throw new Error("Restored alert object differs from its tenant-bound reference.")
    for (const key of ["envelopeSha256", "ciphertextSha256"]) if (typeof entry[key] !== "string" || !SHA.test(entry[key])) throw new Error("Missing verified alert object digest.")
    if (!Number.isSafeInteger(entry.bytes) || Number(entry.bytes) < 68 || Number(entry.bytes) > 60 * 1024 + 68) throw new Error("Restored alert object exceeds its retained-envelope bound.")
  }
  return structuredClone(proof) as AlertEvidenceRecovery
}
