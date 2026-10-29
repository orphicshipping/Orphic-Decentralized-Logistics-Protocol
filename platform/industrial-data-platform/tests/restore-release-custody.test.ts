import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import assert from "node:assert/strict"
import test from "node:test"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-image-map"
import { bindRestoreReleaseCustody, validateRestoredComputeIdentities } from "../src/pilot/restore-release-custody"
import { computeRecoveryFixture } from "./fixtures/compute-result-recovery"
import { alertRecoveryFixture } from "./fixtures/alert-recovery"

function fixture() {
  const alerts = alertRecoveryFixture({ succeededJobs: 2 })
  const results = [{ tenantId: "tenant-b", jobId: "job-2", outputDigest: "e".repeat(64) }, { tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64) }]
  const lock = createCompleteReleaseLock({ release: "restore-unit", commit: "a".repeat(40), images: Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`])), configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "b".repeat(64)])) })
  return { lock, imageLockSha256: "c".repeat(64), generatedAt: "2026-10-28T12:00:00.000Z",
    component: { contract: "pilot.restore-rehearsal.v4", result: "passed", schemaVersion: SCALE_SCHEMA_VERSION, postgresTables: SCALE_SCHEMA_TABLE_COUNT, computeResults: 2, computeResultObjectsVerified: true, computeRecovery: computeRecoveryFixture(results, alerts), journalReplayed: true, liveVolumesModified: false, checkpointDigest: alerts.checkpointDigest, alertRecovery: alerts.alertRecovery, objectManifestSha256: alerts.objectManifestSha256, recoveryBucket: alerts.recoveryBucket },
    database: { contract: "pilot.postgres-restore.v4", result: "passed", schemaVersion: SCALE_SCHEMA_VERSION, scaleRuntimeTables: SCALE_SCHEMA_TABLE_COUNT, exactCatalogIdentities: "passed", apiReviewerAclPreflight: "passed", metricsAclPreflight: "passed", liveVolumeModified: false },
    results,
  }
}
test("restore custody binds frozen release and tenant/job/result identities without inventing execution authority", () => {
  const input = fixture(), before = structuredClone(input), receipt = bindRestoreReleaseCustody(input)
  assert.equal(receipt.contract, "pilot.restore-rehearsal.v6")
  assert.equal(receipt.sourceCommit, input.lock.source.commit); assert.equal(receipt.imageLockSha256, input.imageLockSha256)
  assert.deepEqual(receipt.images, input.lock.images)
  assert.deepEqual(receipt.alertRecovery, input.component.alertRecovery)
  assert.deepEqual(receipt.restoredComputeResults.map(row => [row.tenantId, row.jobId]), [["tenant-a", "job-1"], ["tenant-b", "job-2"]])
  assert.equal(receipt.executionProvenance, "CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT")
  assert.equal(receipt.productionAuthorized, false); assert.equal(receipt.physicalActionAuthorized, false); assert.equal(receipt.admission, "UNADMITTED")
  assert.equal(Object.hasOwn(receipt, "actualWorkerExecution"), false)
  assert.deepEqual(input, before)
})
test("duplicate or malformed restored identities and unbounded inventories refuse", () => {
  const input = fixture()
  for (const invalid of [[...input.results, input.results[0]], [{ ...input.results[0], outputDigest: "not-a-digest" }], [{ ...input.results[0], tenantId: "other/tenant" }], [{ ...input.results[0], extra: "uncontracted" }], Array(100_001).fill(input.results[0]), null]) assert.throws(() => validateRestoredComputeIdentities(invalid))
})
test("incomplete, stale or inconsistent database/component evidence never acquires release custody", () => {
  const mutations: Array<(input: ReturnType<typeof fixture>) => void> = [
    input => { input.component.result = "failed" }, input => { input.component.computeResults = 1 },
    input => { input.component.liveVolumesModified = true }, input => { input.component.journalReplayed = false },
    input => { input.component.computeRecovery.objects.pop() }, input => { input.component.computeRecovery.objects[0].outputDigest = "f".repeat(64) },
    input => { input.component.computeResultObjectsVerified = false }, input => { input.database.exactCatalogIdentities = "failed" },
    input => { input.database.apiReviewerAclPreflight = "failed" }, input => { input.database.metricsAclPreflight = "failed" },
    input => { input.database.scaleRuntimeTables = 34 }, input => { input.database.schemaVersion = "0011" },
    input => { input.imageLockSha256 = "bad" }, input => { input.generatedAt = "tomorrow" },
    input => { input.component.alertRecovery.restored.alertStateDigest = "f".repeat(64) },
    input => { input.component.alertRecovery.restored.alertDeliveryEventCount-- },
    input => { input.component.alertRecovery.checkpoint.walLsn = "0/123" },
    input => { input.component.checkpointDigest = "a".repeat(64) },
  ]
  for (const mutate of mutations) { const input = fixture(); mutate(input); assert.throws(() => bindRestoreReleaseCustody(input)) }
})
