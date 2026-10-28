import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {SCALE_SCHEMA_VERSION} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/scaling/postgres.ts'
import {hashCanonical} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/foundation/canonical.ts'
import {validateBackupManifest} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/scripts/pilot-backup-manifest.ts'
import {buildRecoveryReceipt} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/scripts/pilot-recovery-receipt.ts'
import {bindRestoreReleaseCustody} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/restore-release-custody.ts'
import {createCompleteReleaseLock,RELEASE_CONFIGURATION_FILES} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/release-inventory.ts'
import {RELEASE_IMAGE_NAMES} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/release-image-map.ts'
import {actualRecoveryJobIdentities,correlateImageJobRestore} from '/workspace/orphic-real-time-system/scripts/local-stack-rehearsal/backup-recovery.ts'
function backupCheckpoint() {
  return {
    contract: "pilot.backup-checkpoint.v4",
    schemaVersion: SCALE_SCHEMA_VERSION,
    walLsn: "0/16B6C50",
    activeJobs: 0,
    activeWorkflows: 0,
    workflowDefinitionCount: 0,
    workflowRunCount: 0,
    workflowStepCount: 0,
    workflowOccurrenceCount: 0,
    workflowWatermark: null,
    activeAcquisitionRuns: 0,
    acquisitionRevisionCount: 0,
    acquisitionRunCount: 0,
    acquisitionPageCount: 0,
    acquisitionCheckpointCount: 0,
    acquisitionWatermark: null,
    unpublishedOutbox: 0,
    inFlightOutbox: 0,
    attemptEventCount: 2, attemptEventWatermark: "2026-10-28T00:00:00.000Z", jobCount: 1,
    outboxCount: 1,
    succeededJobs: 1,
    jobWatermark: "2026-10-27T00:00:00.000Z",
    outboxWatermark: "2026-10-27T00:00:00.000Z",
  } as const
}

function recoveryBinding() {
  const checkpoint = backupCheckpoint()
  const checkpointDigest = hashCanonical(checkpoint)
  const backupManifest = {
    contract: "pilot.backup-manifest.v1",
    backupId: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-10-27T00:00:00.000Z",
    quiescence: { composeWritersStopped: true, checkpoint, checkpointDigest },
    postgres: { file: "postgres.dump", bytes: 128, sha256: "1".repeat(64) },
    objects: { directory: "objects", files: 3, bytes: 256, digest: "2".repeat(64), manifestSha256: "3".repeat(64) },
    journal: { directory: "journal", files: 2, bytes: 64, digest: "4".repeat(64), journalSha256: "5".repeat(64), entries: 2, headSeq: 2, headHash: "a".repeat(64), blobs: 1, blobBytes: 8 },
  }
  return {
    backupManifest,
    backupVerification: {
      contract: "pilot.backup-verification.v1",
      backupId: backupManifest.backupId,
      backupManifestSha256: hashCanonical(backupManifest),
      checkpointDigest,
      postgresDumpSha256: backupManifest.postgres.sha256,
      objectManifestSha256: backupManifest.objects.manifestSha256,
      objectCorpusSha256: backupManifest.objects.digest,
      journalFileSha256: backupManifest.journal.journalSha256,
      journalCorpusSha256: backupManifest.journal.digest,
      journalReplayed: true,
      journalEntries: 2,
      journalHeadSeq: 2,
      journalHeadHash: "a".repeat(64),
      result: "passed",
    },
    encryptionManifest: {
      contract: "pilot.encrypted-backup.v1",
      algorithm: "aes-256-gcm",
      iv: Buffer.alloc(12, 1).toString("base64"),
      tag: Buffer.alloc(16, 2).toString("base64"),
      plaintextSha256: "7".repeat(64),
      ciphertextSha256: "8".repeat(64),
    },
    archivePlaintextSha256: "7".repeat(64),
    archiveCiphertextSha256: "8".repeat(64),
  }
}

function computeObject(tenantId: string, jobId: string, outputDigest: string) {
  return snapshotEntry(`tenants/${tenantId}/compute/${jobId}/results/${outputDigest}.json`, { sha256: outputDigest, tenant: tenantId })
}

function plainObject(key: string) {
  return snapshotEntry(key, { sha256: "f".repeat(64), tenant: "tenant-a" })
}

function snapshotEntry(key: string, metadata: Record<string, string>) {
  return {
    key,
    file: `${createHash("sha256").update(key).digest("hex")}.bin`,
    bytes: 16,
    ciphertextSha256: "c".repeat(64),
    etag: null,
    lastModified: "2026-10-27T00:00:00.000Z",
    contentType: "application/octet-stream",
    metadata,
  }
}

function objectManifest(objects: ReturnType<typeof snapshotEntry>[]) {
  return {
    contract: "pilot.object-snapshot.v1",
    generatedAt: "2026-10-27T00:00:00.000Z",
    source: { provider: "r2", endpoint: "https://account.r2.cloudflarestorage.com", bucket: "pilot-source", retentionMode: "bucket-lock", retentionPolicyId: "pilot-30d" },
    objects,
  }
}
function custodyFixture() {
  const lock = createCompleteReleaseLock({ release: "restore-unit", commit: "a".repeat(40), images: Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`])), configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "b".repeat(64)])) })
  return { lock, imageLockSha256: "c".repeat(64), generatedAt: "2026-10-28T12:00:00.000Z",
    component: { contract: "pilot.restore-rehearsal.v4", result: "passed", schemaVersion: SCALE_SCHEMA_VERSION, postgresTables: 35, computeResults: 2, computeResultObjectsVerified: true, journalReplayed: true, liveVolumesModified: false },
    database: { contract: "pilot.postgres-restore.v4", result: "passed", schemaVersion: SCALE_SCHEMA_VERSION, scaleRuntimeTables: 35, exactCatalogIdentities: "passed", apiReviewerAclPreflight: "passed", metricsAclPreflight: "passed", liveVolumeModified: false },
    results: [{ tenantId: "tenant-b", jobId: "job-2", outputDigest: "e".repeat(64) }, { tenantId: "tenant-a", jobId: "job-1", outputDigest: "d".repeat(64) }],
  }
}
const digest = (byte: string) => byte.repeat(64);
const images = { app: `sha256:${digest('1')}`, node: `sha256:${digest('2')}`, python: `sha256:${digest('3')}`, rust: `sha256:${digest('4')}`, julia: `sha256:${digest('5')}`, twin: `sha256:${digest('6')}`, gateway: `sha256:${digest('7')}`, object: `sha256:${digest('8')}`, metrics: `sha256:${digest('9')}`, postgres: `sha256:${digest('a')}`, redis: `sha256:${digest('b')}` };
const lock = { source: { commit: 'a'.repeat(40), dirty: false as const }, images }, lockHash = digest('c');

function fixtures() {
  const proof = (jobId: string, outputDigest: string, attempt: number) => ({ contract: 'orphic.local-stack-storage-proof.v1', tenantId: 'pilot-huron-south', jobId, outputDigest, attempt, state: 'succeeded', imageDigest: images.node, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outboxPublications: 1, journalPublications: 1, admission: 'UNADMITTED' });
  const first = proof('first-real-job', digest('d'), 1), recovered = proof('recovered-real-job', digest('e'), 2);
  const jobs = actualRecoveryJobIdentities(first, recovered, images);
  const encryption = { contract: 'pilot.encrypted-backup.v1', algorithm: 'aes-256-gcm', ciphertextSha256: digest('f'), plaintextSha256: digest('0') };
  const receipt = { contract: 'pilot.restore-rehearsal.v6', generatedAt: '2026-10-28T00:00:00.000Z', result: 'passed', sourceCommit: lock.source.commit, imageLockSha256: lockHash, images, sourceDirty: false, sourceUnchangedAtCompletion: true,
    schemaVersion: SCALE_SCHEMA_VERSION, postgresTables: 35, databaseOwner: 'pilot_admin', databaseAclsPreserved: true, sourceRoleCredentialsRestored: false,
    databaseValidation: { contract: 'pilot.postgres-restore.v4', result: 'passed', schemaVersion: SCALE_SCHEMA_VERSION, scaleRuntimeTables: 35, exactCatalogIdentities: 'passed', apiReviewerAclPreflight: 'passed', metricsAclPreflight: 'passed' },
    computeResultObjectsVerified: true, journalReplayed: true, liveVolumesModified: false, generatedResourcesRemoved: true, admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false,
    executionProvenance: 'CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT', archiveCiphertextSha256: encryption.ciphertextSha256, archivePlaintextSha256: encryption.plaintextSha256,
    restoredComputeResults: [...jobs, { tenantId: 'pilot-huron-south', jobId: 'another-completed-job', outputDigest: digest('1') }], computeResults: 3 };
  return { first, recovered, jobs, encryption, receipt };
}

const manifest=objectManifest([computeObject('tenant-a','job-1','d'.repeat(64)),plainObject('tenants/tenant-a/evidence/source.json')]);
const valid={postgresTables:35,schemaVersion:SCALE_SCHEMA_VERSION,objectFiles:2,recoveryBucket:'pilot-recovery',objectReport:{contract:'pilot.object-restore.v1',operation:'import',bucket:'pilot-recovery',objects:2,restored:1,duplicates:1,result:'passed'},journalReport:{contract:'pilot.journal-snapshot.v1',operation:'verify',entries:2,headSeq:2,headHash:'a'.repeat(64),blobs:1,blobBytes:8,result:'passed'},computeResults:[{tenantId:'tenant-a',jobId:'job-1',outputDigest:'d'.repeat(64)}],objectManifest:manifest,...recoveryBinding()};
assert.equal(buildRecoveryReceipt(valid).schemaVersion,SCALE_SCHEMA_VERSION);validateBackupManifest(valid.backupManifest);bindRestoreReleaseCustody(custodyFixture());const h=fixtures();correlateImageJobRestore(h.receipt,h.jobs,lock,lockHash,h.encryption)
const wrong=['0011','0013','9999','',null,12,'0012-suffix'];assert.ok(!wrong.includes(SCALE_SCHEMA_VERSION));let refusals=0;
for(const schema of wrong){
 const m=structuredClone(valid.backupManifest) as any;m.quiescence.checkpoint.schemaVersion=schema;m.quiescence.checkpointDigest=hashCanonical(m.quiescence.checkpoint);assert.throws(()=>validateBackupManifest(m));refusals++;
 assert.throws(()=>buildRecoveryReceipt({...valid,schemaVersion:schema}));refusals++;
 for(const part of ['component','database','both']){const input=custodyFixture() as any;if(part!=='database')input.component.schemaVersion=schema;if(part!=='component')input.database.schemaVersion=schema;assert.throws(()=>bindRestoreReleaseCustody(input));refusals++}
 for(const part of ['outer','database','both']){const receipt=structuredClone(h.receipt) as any;if(part!=='database')receipt.schemaVersion=schema;if(part!=='outer')receipt.databaseValidation.schemaVersion=schema;assert.throws(()=>correlateImageJobRestore(receipt,h.jobs,lock,lockHash,h.encryption));refusals++}
}
console.log(JSON.stringify({contract:'independent.owner-schema-core-probe.v1',passed:true,ownerSchema:SCALE_SCHEMA_VERSION,wrongVersions:wrong,refusals,validCurrentOwnerAccepted:true,consistentSelfDeclaredWrongVersionsRefused:true,scope:'PURE_SYNTHETIC_RECEIPT_CONTRACTS_NO_DB_OR_DOCKER'},null,2))
