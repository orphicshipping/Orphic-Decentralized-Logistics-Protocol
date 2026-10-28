import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { actualRecoveryJobIdentities, correlateImageJobRestore, recoveryObjectIdentity, selectedBackupCheckpointSql, waitForRecoveryObjectReady } from './backup-recovery';

const digest = (byte: string) => byte.repeat(64);
const images = { app: `sha256:${digest('1')}`, node: `sha256:${digest('2')}`, python: `sha256:${digest('3')}`, rust: `sha256:${digest('4')}`, julia: `sha256:${digest('5')}`, twin: `sha256:${digest('6')}`, gateway: `sha256:${digest('7')}`, object: `sha256:${digest('8')}`, metrics: `sha256:${digest('9')}`, postgres: `sha256:${digest('a')}`, redis: `sha256:${digest('b')}` };
const lock = { source: { commit: 'a'.repeat(40), dirty: false as const }, images }, lockHash = digest('c');

function fixtures() {
  const proof = (jobId: string, outputDigest: string, attempt: number) => ({ contract: 'orphic.local-stack-storage-proof.v1', tenantId: 'pilot-huron-south', jobId, outputDigest, attempt, state: 'succeeded', imageDigest: images.node, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outboxPublications: 1, journalPublications: 1, admission: 'UNADMITTED' });
  const first = proof('first-real-job', digest('d'), 1), recovered = proof('recovered-real-job', digest('e'), 2);
  const jobs = actualRecoveryJobIdentities(first, recovered, images);
  const encryption = { contract: 'pilot.encrypted-backup.v1', algorithm: 'aes-256-gcm', ciphertextSha256: digest('f'), plaintextSha256: digest('0') };
  const receipt = { contract: 'pilot.restore-rehearsal.v6', generatedAt: '2026-10-28T00:00:00.000Z', result: 'passed', sourceCommit: lock.source.commit, imageLockSha256: lockHash, images, sourceDirty: false, sourceUnchangedAtCompletion: true,
    schemaVersion: '0012', postgresTables: 35, databaseOwner: 'pilot_admin', databaseAclsPreserved: true, sourceRoleCredentialsRestored: false,
    databaseValidation: { contract: 'pilot.postgres-restore.v4', result: 'passed', schemaVersion: '0012', scaleRuntimeTables: 35, exactCatalogIdentities: 'passed', apiReviewerAclPreflight: 'passed', metricsAclPreflight: 'passed' },
    computeResultObjectsVerified: true, journalReplayed: true, liveVolumesModified: false, generatedResourcesRemoved: true, admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false,
    executionProvenance: 'CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT', archiveCiphertextSha256: encryption.ciphertextSha256, archivePlaintextSha256: encryption.plaintextSha256,
    restoredComputeResults: [...jobs, { tenantId: 'pilot-huron-south', jobId: 'another-completed-job', outputDigest: digest('1') }], computeResults: 3 };
  return { first, recovered, jobs, encryption, receipt };
}

async function main(){let refused=0;const f=fixtures();
for(const change of [
 {tenantId:''},{tenantId:'../foreign'},{jobId:'../job'},{outputDigest:'F'.repeat(64)},{attempt:0},{attempt:1.5},{encryptedMagic:'plain'},{contract:'synthetic.completed.v1'},
]){assert.throws(()=>actualRecoveryJobIdentities({...f.first,...change},f.recovered,images));refused++}
for(const change of [
 {databaseOwner:'postgres'},{admission:'ADMITTED'},{liveVolumesModified:true},{generatedAt:'not-a-date'},{computeResults:0},{result:'failed'},
 {databaseValidation:{...f.receipt.databaseValidation,contract:'pilot.postgres-restore.v3'}},
 {databaseValidation:{...f.receipt.databaseValidation,exactCatalogIdentities:'missing'}},
 {databaseValidation:{...f.receipt.databaseValidation,apiReviewerAclPreflight:'missing'}},
]){assert.throws(()=>correlateImageJobRestore({...f.receipt,...change},f.jobs,lock,lockHash,f.encryption));refused++}
for(const change of [{contract:'invalid'},{algorithm:'none'},{plaintextSha256:'invalid'},{ciphertextSha256:'invalid'}]){assert.throws(()=>correlateImageJobRestore(f.receipt,f.jobs,lock,lockHash,{...f.encryption,...change}));refused++}
for(const bucket of ['image-stack-recovery-'+ 'a'.repeat(31),'image-stack-recovery-'+ 'A'.repeat(32),'image-stack-recovery-'+ 'a'.repeat(32)+'-extra','image-stack-recovery-'+ 'a'.repeat(32)+':other']){assert.throws(()=>recoveryObjectIdentity(bucket,'opaque','opaque'));refused++}
for(const payload of ['$()','`cmd`','$HOME']){assert.throws(()=>selectedBackupCheckpointSql('checkpoint_sql="\n'+payload+'"\n\ncapture_checkpoint()'));refused++}
let probes=0,pauses=0;await assert.rejects(waitForRecoveryObjectReady(()=>{probes++;throw new Error('unavailable')},async()=>{pauses++},30));assert.equal(probes,30);assert.equal(pauses,29);
const ready=await waitForRecoveryObjectReady(()=>true,async()=>{throw new Error('unexpected pause')},1);assert.deepEqual(ready,{attempts:1,maxAttempts:1});
console.log(JSON.stringify({contract:'independent.backup-recovery-probes.v1',passed:true,extraRefusals:refused,readinessExhausted:{probes,pauses},immediateReadiness:ready,scope:'PURE_SYNTHETIC_CONTRACT_PROBES_NO_DOCKER_OR_DATABASE'},null,2));}
main().catch(error=>{console.error(error);process.exitCode=1})
