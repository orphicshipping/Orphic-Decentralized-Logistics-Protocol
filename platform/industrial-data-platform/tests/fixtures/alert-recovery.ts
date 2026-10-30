import { canonical, hashCanonical, sha256 } from "../../src/foundation/canonical"
import { SCALE_SCHEMA_VERSION } from "../../src/scaling/postgres"
import { alertInventoryFromCheckpoint, buildAlertRecoveryProof } from "../../src/pilot/alert-recovery"
import { createRetainedObservationEnvelope } from "../../src/pilot/governed-compute"
import { validateAlertReferenceRows } from "../../src/pilot/alert-evidence-recovery"

/** Unit contract fixture only. It is never evidence of a database restore. */
export function alertRecoveryFixture(options: { tenantId?: string; ruleId?: string; repeatDeclaration?: boolean; succeededJobs?: number } = {}) {
  const tenantId = options.tenantId ?? "tenant-a", ruleId = options.ruleId ?? "cold-chain"
  const envelopes = ["declaration", "sample-0", "sample-1", ...(options.repeatDeclaration === false ? ["declaration-2"] : [])].map(id => createRetainedObservationEnvelope(tenantId, { id, tenantId, synthetic: true }))
  const reference = (index: number) => ({ observationId: envelopes[index].observationId, observationDigest: envelopes[index].observationDigest })
  const references = [
    ...[0, 1].map(sequence => ({ kind: "OCCURRENCE", tenantId, ruleId, revision: 2, rowId: `occ-${sequence}`, reference: reference(sequence + 1) })),
    ...[1, 2].map(revision => ({ kind: "RULE_DECLARATION", tenantId, ruleId, revision, rowId: ruleId, reference: reference(revision === 2 && options.repeatDeclaration === false ? 3 : 0) })),
  ]
  const checkpoint = {
    contract: "pilot.backup-checkpoint.v5", schemaVersion: SCALE_SCHEMA_VERSION, walLsn: "0/ABCDEF",
    activeJobs: 0, activeWorkflows: 0, activeAcquisitionRuns: 0, unpublishedOutbox: 0, inFlightOutbox: 0,
    workflowDefinitionCount: 0, workflowRunCount: 0, workflowStepCount: 0, workflowOccurrenceCount: 0, workflowWatermark: null,
    acquisitionRevisionCount: 0, acquisitionRunCount: 0, acquisitionPageCount: 0, acquisitionCheckpointCount: 0, acquisitionWatermark: null,
    attemptEventCount: 2, attemptEventWatermark: "2026-10-28T12:00:00.000Z", jobCount: options.succeededJobs ?? 1, outboxCount: 1, succeededJobs: options.succeededJobs ?? 1,
    jobWatermark: "2026-10-28T12:00:00.000Z", outboxWatermark: "2026-10-28T12:00:00.000Z",
    activeAlertDeliveries: 0, alertRuleRevisionCount: 2, alertOccurrenceCount: 2, alertDeliveryCount: 2, alertDeliveryEventCount: 4,
    alertStateDigest: "e".repeat(64),
    alertReferenceDigest: hashCanonical(references),
  }
  const checkpointDigest = hashCanonical(checkpoint), restored = alertInventoryFromCheckpoint(checkpoint)
  const objectManifestSha256 = "b".repeat(64), recoveryBucket = "pilot-recovery"
  const objects = validateAlertReferenceRows(references, restored).unique.map(ref => {
    const envelope = envelopes.find(item => item.objectKey === ref.objectKey)!, plaintext = `${canonical(envelope)}\n`
    return { ...ref, envelopeSha256: sha256(plaintext), ciphertextSha256: "c".repeat(64), bytes: Buffer.byteLength(plaintext) + 68 }
  })
  const evidence = { contract: "pilot.alert-evidence-recovery.v1", checkpointDigest, alertStateDigest: restored.alertStateDigest, alertReferenceDigest: restored.alertReferenceDigest,
    objectManifestSha256, recoveryBucket, references, objects, result: "passed" }
  return { checkpoint, checkpointDigest, restored, references, evidence, envelopes, objectManifestSha256, recoveryBucket,
    alertRecovery: buildAlertRecoveryProof(checkpoint, restored, checkpointDigest, evidence, objectManifestSha256, recoveryBucket) }
}
