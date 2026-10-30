import { SCALE_SCHEMA_TABLE_COUNT } from "../../platform/industrial-data-platform/src/scaling/schema-inventory"
import { SCALE_SCHEMA_VERSION } from "../../platform/industrial-data-platform/src/scaling/postgres"
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { actualRecoveryJobIdentities, correlateImageJobRestore, readNestedRestoreOwnership, reconcileRecoveryResources, recoveryObjectIdentity, selectedBackupCheckpointSql, waitForRecoveryObjectReady } from './backup-recovery';
import { OwnedCommandRunner } from './owned-command';
import { alertRecoveryFixture } from '../../platform/industrial-data-platform/tests/fixtures/alert-recovery';

const digest = (byte: string) => byte.repeat(64);
const images = { app: `sha256:${digest('1')}`, node: `sha256:${digest('2')}`, python: `sha256:${digest('3')}`, rust: `sha256:${digest('4')}`, julia: `sha256:${digest('5')}`, twin: `sha256:${digest('6')}`, gateway: `sha256:${digest('7')}`, object: `sha256:${digest('8')}`, metrics: `sha256:${digest('9')}`, postgres: `sha256:${digest('a')}`, redis: `sha256:${digest('b')}` };
const lock = { source: { commit: 'a'.repeat(40), dirty: false as const }, images }, lockHash = digest('c');

test('the recovery object identity grants Admin only for its exact owned bucket', () => {
  const bucket = `image-stack-recovery-${'a'.repeat(32)}`, identity = recoveryObjectIdentity(bucket, 'private-access', 'private-secret');
  assert.deepEqual(identity.identities[0].actions, [`Admin:${bucket}`]);
  for (const value of ['*', 'pilot-evidence', `${bucket}:*`, `${bucket}/*`, 'image-stack-recovery-*']) {
    assert.throws(() => recoveryObjectIdentity(value, 'private-access', 'private-secret'), /exact owned target bucket/);
  }
});

test('recovery waits for successful readiness and exhausts bounded failures before bucket initialization', async () => {
  let calls = 0, pauses = 0;
  const ready = await waitForRecoveryObjectReady(() => { calls++; if (calls === 1) throw new Error('not listening'); return calls === 3; }, async () => { pauses++; }, 3);
  assert.deepEqual(ready, { attempts: 3, maxAttempts: 3 }); assert.equal(calls, 3); assert.equal(pauses, 2);
  calls = 0; pauses = 0;
  await assert.rejects(waitForRecoveryObjectReady(() => { calls++; return false; }, async () => { pauses++; }, 3), /bucket initialization withheld/);
  assert.equal(calls, 3); assert.equal(pauses, 2);
  for (const attempts of [0, -1, 1.5, 31, NaN]) await assert.rejects(waitForRecoveryObjectReady(() => true, async () => {}, attempts), /bounded/);
});

function fixtures() {
  const alerts = alertRecoveryFixture();
  const proof = (jobId: string, outputDigest: string, attempt: number) => ({ contract: 'orphic.local-stack-storage-proof.v1', tenantId: 'pilot-huron-south', jobId, outputDigest, attempt, state: 'succeeded', imageDigest: images.node, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outboxPublications: 1, journalPublications: 1, admission: 'UNADMITTED' });
  const first = proof('first-real-job', digest('d'), 1), recovered = proof('recovered-real-job', digest('e'), 2);
  const jobs = actualRecoveryJobIdentities(first, recovered, images);
  const encryption = { contract: 'pilot.encrypted-backup.v1', algorithm: 'aes-256-gcm', ciphertextSha256: digest('f'), plaintextSha256: digest('0') };
  const receipt = { contract: 'pilot.restore-rehearsal.v6', generatedAt: '2026-10-28T00:00:00.000Z', result: 'passed', sourceCommit: lock.source.commit, imageLockSha256: lockHash, images, sourceDirty: false, sourceUnchangedAtCompletion: true,
    schemaVersion: SCALE_SCHEMA_VERSION, postgresTables: SCALE_SCHEMA_TABLE_COUNT, databaseOwner: 'pilot_admin', databaseAclsPreserved: true, sourceRoleCredentialsRestored: false, checkpointDigest: alerts.checkpointDigest, alertRecovery: alerts.alertRecovery, objectManifestSha256: alerts.objectManifestSha256, recoveryBucket: alerts.recoveryBucket,
    databaseValidation: { contract: 'pilot.postgres-restore.v4', result: 'passed', schemaVersion: SCALE_SCHEMA_VERSION, scaleRuntimeTables: SCALE_SCHEMA_TABLE_COUNT, exactCatalogIdentities: 'passed', apiReviewerAclPreflight: 'passed', metricsAclPreflight: 'passed' },
    computeResultObjectsVerified: true, journalReplayed: true, liveVolumesModified: false, generatedResourcesRemoved: true, admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false,
    executionProvenance: 'CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT', archiveCiphertextSha256: encryption.ciphertextSha256, archivePlaintextSha256: encryption.plaintextSha256,
    restoredComputeResults: [...jobs, { tenantId: 'pilot-huron-south', jobId: 'another-completed-job', outputDigest: digest('1') }], computeResults: 3 };
  return { first, recovered, jobs, encryption, receipt };
}

test('actual recovery requires two distinct encrypted and published original worker storage proofs', () => {
  const f = fixtures(); assert.equal(f.jobs.length, 2);
  for (const changed of [{ authenticatedDecryption: false }, { outboxPublications: 0 }, { journalPublications: 2 }, { state: 'queued' }, { admission: 'ADMITTED' }, { imageDigest: images.postgres }, { outputDigest: 'not-a-digest' }]) {
    assert.throws(() => actualRecoveryJobIdentities({ ...f.first, ...changed }, f.recovered, images));
  }
  assert.throws(() => actualRecoveryJobIdentities(f.first, { ...f.first, attempt: 2 }, images), /distinct/);
  assert.throws(() => actualRecoveryJobIdentities(f.first, { ...f.recovered, attempt: 1 }, images));
});

test('v6 correlation matches both original tenant/job/output tuples while allowing other restored jobs', () => {
  const f = fixtures(), matched = correlateImageJobRestore(f.receipt, f.jobs, lock, lockHash, f.encryption);
  assert.equal(matched.length, 2); assert.ok(matched.every(job => job.restoredIdentityAndDigestMatched));
  for (const field of ['tenantId', 'jobId', 'outputDigest'] as const) {
    const receipt = structuredClone(f.receipt); receipt.restoredComputeResults[1][field] = field === 'outputDigest' ? digest('1') : 'foreign';
    assert.throws(() => correlateImageJobRestore(receipt, f.jobs, lock, lockHash, f.encryption), /Both original worker job/);
  }
  const duplicate = structuredClone(f.receipt); duplicate.restoredComputeResults.push(f.jobs[0]); duplicate.computeResults++;
  assert.throws(() => correlateImageJobRestore(duplicate, f.jobs, lock, lockHash, f.encryption), /exactly once/);
  assert.throws(() => correlateImageJobRestore(f.receipt, [], lock, lockHash, f.encryption), /both be correlated/);
});

test('restored identities alone cannot bypass source/image/archive/ACL/journal and cleanup custody', () => {
  const f = fixtures();
  for (const changed of [{ contract: 'pilot.restore-rehearsal.v5' }, { sourceCommit: 'b'.repeat(40) }, { imageLockSha256: digest('d') }, { images: { ...images, node: images.postgres } }, { sourceDirty: true }, { sourceUnchangedAtCompletion: false }, { schemaVersion: '0011' }, { postgresTables: 34 }, { databaseAclsPreserved: false }, { sourceRoleCredentialsRestored: true }, { computeResultObjectsVerified: false }, { journalReplayed: false }, { generatedResourcesRemoved: false }, { archiveCiphertextSha256: digest('2') }, { archivePlaintextSha256: digest('3') }, { productionAuthorized: true }, { physicalActionAuthorized: true }, { executionProvenance: 'SOLVER_EXECUTED' }]) {
    assert.throws(() => correlateImageJobRestore({ ...f.receipt, ...changed }, f.jobs, lock, lockHash, f.encryption));
  }
  assert.throws(() => correlateImageJobRestore({ ...f.receipt, databaseValidation: { ...f.receipt.databaseValidation, metricsAclPreflight: 'failed' } }, f.jobs, lock, lockHash, f.encryption));
});

test('checkpoint SQL comes from the selected backup producer and preserves shell quote semantics', () => {
  const script = fs.readFileSync(new URL('../../platform/industrial-data-platform/scripts/pilot-backup.sh', import.meta.url), 'utf8');
  const start = script.indexOf('checkpoint_sql="'), end = script.indexOf('\n\ncapture_checkpoint()', start);
  assert.ok(start >= 0 && end > start);
  const expected = execFileSync('bash', ['-c', `${script.slice(start, end)}\nprintf '%s' "$checkpoint_sql"`], { encoding: 'utf8' });
  assert.equal(selectedBackupCheckpointSql(script).trim(), expected.trim());
  assert.throws(() => selectedBackupCheckpointSql('checkpoint_sql="\n$(unexpected-command)"\n\ncapture_checkpoint()'), /literal/);
});

test('recovery correlation rejects missing, changed or retargeted alert history even with both worker results intact', () => {
  const f = fixtures();
  assert.throws(() => correlateImageJobRestore({ ...f.receipt, alertRecovery: undefined }, f.jobs, lock, lockHash, f.encryption));
  for (const field of ['alertStateDigest', 'alertDeliveryEventCount'] as const) {
    const changed = structuredClone(f.receipt);
    if (field === 'alertStateDigest') changed.alertRecovery.restored.alertStateDigest = digest('f');
    else changed.alertRecovery.restored.alertDeliveryEventCount--;
    assert.throws(() => correlateImageJobRestore(changed, f.jobs, lock, lockHash, f.encryption), /Restored alert state differs/);
  }
  const retargeted = structuredClone(f.receipt); retargeted.alertRecovery.checkpoint.walLsn = '0/123';
  assert.throws(() => correlateImageJobRestore(retargeted, f.jobs, lock, lockHash, f.encryption), /not bound/);
});

test('recovery cleanup drains creators, reconciles exact nested ownership, and leaves unrelated resources intact', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owned-recovery-census-')), nonce = 'a'.repeat(32), nestedOwner = 'b'.repeat(32), project = `orphic-recovery-${nonce}`, file = path.join(root, 'ownership.json');
  const nested = { contract: 'pilot.restore-owned-resources.v1', owner: nestedOwner, postgresContainer: `idp-pilot-restore-pg-${nestedOwner}`, network: `idp-pilot-restore-${nestedOwner}`, postgresImage: images.postgres, cleanupCompleted: false };
  type Row = { name: string; id: string; owner: string; image?: string; internal?: boolean; project?: string };
  const original: Row[] = [{ name: `${project}-objects`, id: 'a'.repeat(12), owner: nonce, image: images.object }, { name: `${project}-init`, id: 'b'.repeat(12), owner: nonce, image: images.node }, { name: nested.postgresContainer, id: 'c'.repeat(12), owner: nestedOwner, image: images.postgres }, { name: nested.network, id: 'd'.repeat(12), owner: nestedOwner, internal: true }, { name: 'unrelated-control', id: 'e'.repeat(12), owner: 'unrelated', image: images.object }, { name: `${project}_journal`, id: `${project}_journal`, owner: nonce, project }];
  let rows = structuredClone(original); const calls: string[][] = []; const events: string[] = [], runner = new OwnedCommandRunner();
  const realDrain = runner.drain.bind(runner); runner.drain = async () => { events.push('drain'); await realDrain(); };
  const docker = async (args: string[]) => {
    events.push('docker'); calls.push(args);
    if (args[0] === 'rm' || args[1] === 'rm') { const id = args.at(-1)!; rows = rows.filter(row => row.id !== id); return ''; }
    if (args[0] === 'inspect' || args[1] === 'inspect') { const row = rows.find(row => row.id === args.at(-1))!; return JSON.stringify(row.image ? { name: `/${row.name}`, owner: row.owner, image: row.image } : { name: row.name, owner: row.owner, internal: row.internal }); }
    const filter = args[args.indexOf('--filter') + 1];
    if (filter.startsWith('name=')) { const name = filter.replace(/^name=\^\/?/, '').replace(/\$$/, ''); return rows.filter(row => row.name === name).map(row => row.id).join('\n'); }
    assert.equal(filter, `label=com.docker.compose.project=${project}`);
    return rows.filter(row => row.project === project && (args[0] === 'volume' ? !row.image && row.internal === undefined : args[0] === 'network' ? row.internal !== undefined : !!row.image)).map(row => row.id).join('\n');
  };
  const options = { commands: runner, docker, project, nonce, server: `${project}-objects`, initializer: `${project}-init`, images, nestedOwnershipFile: file, pause: async () => {} };
  try {
    fs.writeFileSync(file, JSON.stringify(nested), { mode: 0o600 });
    const result = await reconcileRecoveryResources(options); assert.equal(events[0], 'drain'); assert.equal(result.resourcesRemoved, true);
    assert.deepEqual(rows.map(row => row.name), ['unrelated-control']);
    assert.ok(calls.filter(args => args[0] === 'rm').every(args => args.includes('--volumes')));
    rows = structuredClone(original); rows.find(row => row.name === options.server)!.owner = 'foreign'; calls.length = 0;
    await assert.rejects(reconcileRecoveryResources(options), /without exact owned image\/label/);
    assert.ok(rows.some(row => row.name === options.server && row.owner === 'foreign'));
    assert.equal(calls.filter(args => args[0] === 'rm').some(args => args.includes('a'.repeat(12))), false, 'A same-named foreign container is never removed.');
    fs.writeFileSync(file, JSON.stringify({ ...nested, postgresImage: images.object })); assert.throws(() => readNestedRestoreOwnership(file, images.postgres));
    fs.writeFileSync(file, JSON.stringify({ ...nested, network: 'unrelated-network' })); assert.throws(() => readNestedRestoreOwnership(file, images.postgres));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
