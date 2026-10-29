import { SCALE_SCHEMA_TABLE_COUNT } from "../scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../scaling/postgres"
import { validateCompleteReleaseLock, type CompleteReleaseLock } from "./release-inventory"
import { validateAlertRecoveryProof } from "./alert-recovery"

import { validateRestoredComputeIdentities, validateComputeResultRecovery } from "./compute-result-recovery"
export { validateRestoredComputeIdentities, type RestoredComputeIdentity } from "./compute-result-recovery"
const SHA = /^[a-f0-9]{64}$/
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Missing restore custody object.")
  return value as Record<string, unknown>
}

/** Correlatable custody, never an assertion that a solver actually executed.
 * The shell publishes only after cleanup and a second source/lock check.
 */
export function bindRestoreReleaseCustody(input: { component: unknown; database: unknown; results: unknown; lock: CompleteReleaseLock; imageLockSha256: string; generatedAt?: string }) {
  const lock = validateCompleteReleaseLock(input.lock), component = record(input.component), database = record(input.database), results = validateRestoredComputeIdentities(input.results)
  if (!SHA.test(input.imageLockSha256) || component.contract !== "pilot.restore-rehearsal.v4" || component.result !== "passed" || component.schemaVersion !== SCALE_SCHEMA_VERSION || component.computeResults !== results.length || component.computeResultObjectsVerified !== true || component.journalReplayed !== true || component.liveVolumesModified !== false) throw new Error("Restore component custody is incomplete.")
  if (database.contract !== "pilot.postgres-restore.v4" || database.result !== "passed" || database.schemaVersion !== component.schemaVersion || database.scaleRuntimeTables !== component.postgresTables || !Number.isSafeInteger(database.scaleRuntimeTables) || database.scaleRuntimeTables !== SCALE_SCHEMA_TABLE_COUNT || database.exactCatalogIdentities !== "passed" || database.apiReviewerAclPreflight !== "passed" || database.metricsAclPreflight !== "passed" || database.liveVolumeModified !== false) throw new Error("Restored database qualification differs from its component custody.")
  const alertRecovery = validateAlertRecoveryProof(component.alertRecovery, component.checkpointDigest, component.objectManifestSha256, component.recoveryBucket)
  const computeRecovery = validateComputeResultRecovery(component.computeRecovery, { identities: results, checkpointDigest: component.checkpointDigest, objectManifestSha256: component.objectManifestSha256, recoveryBucket: component.recoveryBucket, succeededJobs: alertRecovery.checkpoint.succeededJobs })
  const generatedAt = input.generatedAt ?? new Date().toISOString()
  if (!Number.isFinite(Date.parse(generatedAt)) || new Date(generatedAt).toISOString() !== generatedAt) throw new Error("Invalid restore generation time.")
  return {
    ...component, contract: "pilot.restore-rehearsal.v6" as const, componentCustodyContract: component.contract, alertRecovery, computeRecovery,
    generatedAt, sourceCommit: lock.source.commit, sourceDirty: false, sourceUnchangedAtCompletion: true,
    imageLockSha256: input.imageLockSha256, images: lock.images, restoredComputeResults: results,
    databaseValidation: database, databaseOwner: "pilot_admin", databaseAclsPreserved: true,
    sourceRoleCredentialsRestored: false, generatedResourcesRemoved: true,
    admission: "UNADMITTED", productionAuthorized: false, physicalActionAuthorized: false,
    executionProvenance: "CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT",
  }
}
