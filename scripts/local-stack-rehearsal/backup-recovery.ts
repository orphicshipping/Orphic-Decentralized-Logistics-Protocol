import { SCALE_SCHEMA_TABLE_COUNT } from "../../platform/industrial-data-platform/src/scaling/schema-inventory"
import { validateAlertRecoveryProof } from "../../platform/industrial-data-platform/src/pilot/alert-recovery"
import { SCALE_SCHEMA_VERSION } from "../../platform/industrial-data-platform/src/scaling/postgres"
/** Back up actual locked-worker results before retiring the owned source stack,
 * then use the production restore entrypoint on separate disposable resources.
 * Receipt correlation does not invent an execution witness or grant admission.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CompleteReleaseLock } from '../../platform/industrial-data-platform/src/pilot/release-inventory';
import { OwnedCommandRunner } from './owned-command';
import { importApplicationInput, verifyRehearsalSource, type RehearsalSourceCustody } from './source-custody';

type JobIdentity = { tenantId: string; jobId: string; outputDigest: string };
type StorageProof = JobIdentity & { contract: string; state: string; imageDigest: string; attempt: number; encryptedMagic: string; authenticatedDecryption: boolean; outboxPublications: number; journalPublications: number; admission: string };
export type BackupRecoveryContext = {
  sourceRoot: string; backend: string; directory: string; lock: CompleteReleaseLock; imageLockSha256: string;
  sourceCustody: RehearsalSourceCustody; firstJob: unknown; recoveredJob: unknown;
  compose(args: string[], timeout?: number): Promise<string>;
  command(program: string, args: string[], timeout?: number, cwd?: string): Promise<string>;
  /** Remove only the main owned project/volumes and clear its outer cleanup flag. */
  retireSourceProject(): Promise<void>;
  check(label: string): void;
  dockerProgram?: string;
  commands: OwnedCommandRunner; signal?: AbortSignal;
  recordLifecycle?(state: Record<string, unknown>): void;
};
const MAX_DUMP_BYTES = 64 * 1024 * 1024, MAX_CORPUS_BYTES = 128 * 1024 * 1024;
const WRITERS = ['app', 'reviewer', 'worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'outbox', 'acquisition-controller', 'workflow-controller', 'install', 'journal-init', 'minio-init', 'object-restore', 'r2-verify'];
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const json = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const privateJson = (file: string, value: unknown) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });

export function recoveryObjectIdentity(targetBucket: string, accessKey: string, secretKey: string) {
  assert.match(targetBucket, /^image-stack-recovery-[a-f0-9]{32}$/, 'The recovery identity must select one exact owned target bucket.');
  return { identities: [{ name: 'owned-image-stack-recovery', credentials: [{ accessKey, secretKey }], actions: [`Admin:${targetBucket}`] }] };
}

export async function waitForRecoveryObjectReady(probe: () => boolean | Promise<boolean>, pause = () => new Promise<void>(resolve => setTimeout(resolve, 1_000)), maxAttempts = 30, signal?: AbortSignal) {
  assert.ok(Number.isSafeInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 30, 'Recovery readiness attempts must be bounded.');
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal?.throwIfAborted();
    try { if (await probe()) return { attempts: attempt, maxAttempts }; } catch { /* A starting server may refuse the bounded health probe. */ }
    signal?.throwIfAborted();
    if (attempt < maxAttempts) await pause();
  }
  throw new Error('Owned recovery object server did not become ready within the bounded health checks; bucket initialization withheld.');
}

export function selectedBackupCheckpointSql(script: string): string {
  const match = /^checkpoint_sql="\n([\s\S]*?)"\n\ncapture_checkpoint\(\)/m.exec(script);
  assert.ok(match && !/[`$]/.test(match[1]), 'The selected backup producer must retain a literal checkpoint SQL assignment.');
  return match[1].replace(/\\(["\\\n])/g, '$1');
}

export function actualRecoveryJobIdentities(first: unknown, recovered: unknown, images: Record<string, string>): JobIdentity[] {
  const proofs = [first, recovered] as StorageProof[];
  return proofs.map((proof, index) => {
    assert.ok(proof && proof.contract === 'orphic.local-stack-storage-proof.v1' && proof.state === 'succeeded');
    assert.match(proof.tenantId, /^[a-z0-9][a-z0-9_-]{0,62}$/i); assert.match(proof.jobId, /^[a-z0-9][a-z0-9_.:-]{0,255}$/i); assert.match(proof.outputDigest, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(proof.attempt) && proof.attempt >= (index === 1 ? 2 : 1));
    assert.ok(['node', 'python', 'rust', 'julia'].some(role => images[role] === proof.imageDigest), 'Original jobs must bind a qualified worker image.');
    assert.equal(proof.encryptedMagic, 'IDPOBJ01'); assert.equal(proof.authenticatedDecryption, true);
    assert.equal(proof.outboxPublications, 1); assert.equal(proof.journalPublications, 1); assert.equal(proof.admission, 'UNADMITTED');
    assert.ok(index === 0 || proof.tenantId !== proofs[0].tenantId || proof.jobId !== proofs[0].jobId, 'Two distinct original executed jobs are required.');
    return { tenantId: proof.tenantId, jobId: proof.jobId, outputDigest: proof.outputDigest };
  });
}

export function correlateImageJobRestore(receipt: any, jobs: JobIdentity[], lock: Pick<CompleteReleaseLock, 'source' | 'images'>, imageLockSha256: string, encryption: any) {
  assert.equal(jobs.length, 2, 'The first and interrupted/recovered worker jobs must both be correlated.');
  assert.notEqual(`${jobs[0].tenantId}\0${jobs[0].jobId}`, `${jobs[1].tenantId}\0${jobs[1].jobId}`);
  assert.equal(receipt.contract, 'pilot.restore-rehearsal.v6'); assert.equal(receipt.result, 'passed');
  validateAlertRecoveryProof(receipt.alertRecovery, receipt.checkpointDigest, receipt.objectManifestSha256, receipt.recoveryBucket);
  assert.equal(receipt.sourceCommit, lock.source.commit); assert.equal(receipt.imageLockSha256, imageLockSha256); assert.deepEqual(receipt.images, lock.images);
  assert.equal(receipt.sourceDirty, false); assert.equal(receipt.sourceUnchangedAtCompletion, true);
  assert.equal(new Date(receipt.generatedAt).toISOString(), receipt.generatedAt);
  assert.equal(receipt.schemaVersion, SCALE_SCHEMA_VERSION); assert.equal(receipt.postgresTables, SCALE_SCHEMA_TABLE_COUNT);
  assert.equal(receipt.databaseOwner, 'pilot_admin'); assert.equal(receipt.databaseAclsPreserved, true); assert.equal(receipt.sourceRoleCredentialsRestored, false);
  assert.equal(receipt.databaseValidation?.contract, 'pilot.postgres-restore.v4'); assert.equal(receipt.databaseValidation?.result, 'passed'); assert.equal(receipt.databaseValidation?.schemaVersion, SCALE_SCHEMA_VERSION); assert.equal(receipt.databaseValidation?.scaleRuntimeTables, SCALE_SCHEMA_TABLE_COUNT);
  assert.equal(receipt.databaseValidation?.exactCatalogIdentities, 'passed'); assert.equal(receipt.databaseValidation?.apiReviewerAclPreflight, 'passed'); assert.equal(receipt.databaseValidation?.metricsAclPreflight, 'passed');
  assert.equal(receipt.computeResultObjectsVerified, true); assert.equal(receipt.journalReplayed, true); assert.equal(receipt.liveVolumesModified, false); assert.equal(receipt.generatedResourcesRemoved, true);
  assert.equal(receipt.admission, 'UNADMITTED'); assert.equal(receipt.productionAuthorized, false); assert.equal(receipt.physicalActionAuthorized, false);
  assert.equal(receipt.executionProvenance, 'CORRELATE_WITH_SEPARATE_LOCKED_WORKER_EXECUTION_RECEIPT');
  assert.equal(encryption.contract, 'pilot.encrypted-backup.v1'); assert.equal(encryption.algorithm, 'aes-256-gcm');
  assert.match(encryption.ciphertextSha256, /^[a-f0-9]{64}$/); assert.match(encryption.plaintextSha256, /^[a-f0-9]{64}$/);
  assert.equal(receipt.archiveCiphertextSha256, encryption.ciphertextSha256); assert.equal(receipt.archivePlaintextSha256, encryption.plaintextSha256);
  assert.ok(Array.isArray(receipt.restoredComputeResults) && receipt.computeResults === receipt.restoredComputeResults.length);
  for (const job of jobs) assert.equal(receipt.restoredComputeResults.filter((row: JobIdentity) => row.tenantId === job.tenantId && row.jobId === job.jobId && row.outputDigest === job.outputDigest).length, 1, 'Both original worker job identity/digest tuples must occur exactly once in the restored database.');
  return jobs.map(job => ({ ...job, encryptedObjectAndJournalSourceProof: true, restoredIdentityAndDigestMatched: true }));
}

function localEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'COMPOSE_FILE', 'COMPOSE_ENV_FILES', 'COMPOSE_PROJECT_NAME', 'COMPOSE_PROFILES', 'COMPOSE_PATH_SEPARATOR', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete env[key];
  return env;
}
function ordinaryDirectory(directory: string) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory); assert.ok(stat.isDirectory() && !stat.isSymbolicLink()); assert.equal(fs.realpathSync(directory), directory);
}
function corpusBytes(directory: string): number {
  let bytes = 0;
  for (const name of fs.readdirSync(directory)) {
    const file = path.join(directory, name), stat = fs.lstatSync(file);
    assert.ok(!stat.isSymbolicLink(), 'Backup staging must not follow symlinks.');
    bytes += stat.isDirectory() ? corpusBytes(file) : (assert.ok(stat.isFile() && stat.nlink === 1), stat.size);
    assert.ok(bytes <= MAX_CORPUS_BYTES, 'Actual rehearsal backup corpus exceeds its private disk reserve bound.');
  }
  return bytes;
}

export function readNestedRestoreOwnership(file: string, postgresImage: string) {
  if (!fs.existsSync(file)) return null;
  const stat = fs.lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size <= 16_384 && fs.realpathSync(file) === file);
  const value = json(file);
  assert.deepEqual(Object.keys(value).sort(), ['cleanupCompleted', 'contract', 'network', 'owner', 'postgresContainer', 'postgresImage']);
  assert.equal(value.contract, 'pilot.restore-owned-resources.v1'); assert.match(value.owner, /^[a-f0-9]{32}$/);
  assert.equal(value.postgresContainer, `idp-pilot-restore-pg-${value.owner}`); assert.equal(value.network, `idp-pilot-restore-${value.owner}`);
  assert.equal(value.postgresImage, postgresImage); assert.equal(typeof value.cleanupCompleted, 'boolean');
  return value as { owner: string; postgresContainer: string; network: string; postgresImage: string; cleanupCompleted: boolean; contract: string };
}

/** Private exact-name/label census after all creator process groups settle.
 * Daemon work is still bounded by repeated absence checks, never a global scan. */
export async function reconcileRecoveryResources(options: {
  commands: OwnedCommandRunner; docker(args: string[]): Promise<string>; project: string; nonce: string; server: string; initializer: string;
  images: CompleteReleaseLock['images']; nestedOwnershipFile: string; down?: () => Promise<unknown>; pause?: () => Promise<void>;
}) {
  const { commands, docker, project, nonce, server, initializer, images } = options;
  assert.match(nonce, /^[a-f0-9]{32}$/); assert.equal(project, `orphic-recovery-${nonce}`); assert.equal(server, `${project}-objects`); assert.equal(initializer, `${project}-init`);
  await commands.drain();
  const nested = readNestedRestoreOwnership(options.nestedOwnershipFile, images.postgres);
  const ids = (output: string) => { const result = output.split(/\s+/).filter(Boolean); assert.ok(result.length <= 256 && result.every(id => /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,255}$/.test(id))); return result; };
  const removeContainer = async (name: string, label: string, owner: string, image: string) => {
    const found = ids(await docker(['ps', '--all', '--filter', `name=^/${name}$`, '--format', '{{.ID}}']));
    assert.ok(found.length <= 1 && found.every(id => /^[a-f0-9]{12,64}$/.test(id)));
    if (!found.length) return;
    const observed = JSON.parse(await docker(['inspect', '--format', `{"name":{{json .Name}},"image":{{json .Image}},"owner":{{json (index .Config.Labels "${label}")}}}`, found[0]]));
    assert.deepEqual(observed, { name: `/${name}`, image, owner }, 'Refusing to remove a same-named container without exact owned image/label custody.');
    await docker(['rm', '--force', '--volumes', found[0]]);
  };
  const removeNested = async () => {
    if (!nested) return;
    await removeContainer(nested.postgresContainer, 'io.orphic.restore.owner', nested.owner, images.postgres);
    const found = ids(await docker(['network', 'ls', '--filter', `name=^${nested.network}$`, '--format', '{{.ID}}'])); assert.ok(found.length <= 1);
    if (!found.length) return;
    const observed = JSON.parse(await docker(['network', 'inspect', '--format', '{"name":{{json .Name}},"owner":{{json (index .Labels "io.orphic.restore.owner")}},"internal":{{json .Internal}}}', found[0]]));
    assert.deepEqual(observed, { name: nested.network, owner: nested.owner, internal: true }, 'Refusing to remove a same-named network without exact owned label custody.');
    await docker(['network', 'rm', found[0]]);
  };
  await removeContainer(initializer, 'io.orphic.rehearsal.recovery', nonce, images.node);
  await removeContainer(server, 'io.orphic.rehearsal.recovery', nonce, images.object);
  await removeNested(); if (options.down) await options.down().catch(() => {});
  await commands.drain();
  const selected = async (kind: string) => ids(await docker(kind === 'container' ? ['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`] : [kind, 'ls', '-q', '--filter', `label=com.docker.compose.project=${project}`]));
  let empty = 0;
  for (let round = 0; round < 14 && empty < 4; round++) {
    await removeContainer(initializer, 'io.orphic.rehearsal.recovery', nonce, images.node); await removeContainer(server, 'io.orphic.rehearsal.recovery', nonce, images.object); await removeNested();
    const containers = await selected('container'); if (containers.length) await docker(['rm', '--force', '--volumes', ...containers]);
    for (const kind of ['volume', 'network']) for (const id of await selected(kind)) { await docker([kind, 'rm', id]).catch(() => {}); await commands.drain(); }
    const remaining = (await Promise.all(['container', 'volume', 'network'].map(selected))).flat();
    for (const name of [initializer, server, ...(nested ? [nested.postgresContainer] : [])]) remaining.push(...ids(await docker(['ps', '--all', '--filter', `name=^/${name}$`, '--format', '{{.ID}}'])));
    if (nested) remaining.push(...ids(await docker(['network', 'ls', '--filter', `name=^${nested.network}$`, '--format', '{{.ID}}'])));
    empty = remaining.length ? 0 : empty + 1;
    if (empty < 4) await (options.pause?.() ?? new Promise<void>(resolve => setTimeout(resolve, 600)));
  }
  assert.equal(empty, 4, 'Owned recovery project resources did not remain absent; private failure witness retained.');
  await commands.drain();
  return { nestedOwnership: nested, producerCommandsQuiesced: true, resourcesRemoved: true };
}

export async function rehearseImageJobBackupRecovery(ctx: BackupRecoveryContext) {
  verifyRehearsalSource(ctx.sourceCustody);
  assert.equal(fs.realpathSync(ctx.sourceRoot), ctx.sourceCustody.application.root);
  assert.equal(fs.realpathSync(ctx.backend), path.join(ctx.sourceRoot, 'platform/industrial-data-platform'));
  const releaseModule = await importApplicationInput(ctx.sourceCustody, 'releaseLock');
  const release = releaseModule.readCompleteReleaseLock(ctx.backend); assert.deepEqual(release.lock, ctx.lock); assert.equal(release.sha256, ctx.imageLockSha256);
  const jobs = actualRecoveryJobIdentities(ctx.firstJob, ctx.recoveredJob, ctx.lock.images);
  const dockerProgram = ctx.dockerProgram ?? 'docker', uid = `${process.getuid!()}:${process.getgid!()}`;
  const commands = ctx.commands;
  const docker = async (args: string[], maximum = 8 * 1024 * 1024, timeout = 120_000, cleanup = false) => (await commands.run(dockerProgram, ['--host=unix:///var/run/docker.sock', ...args], { env: localEnvironment(), timeoutMs: timeout, maxBufferBytes: maximum, signal: cleanup ? undefined : ctx.signal })).stdout.toString('utf8').trim();
  const capacity = async (copies: Record<string, number>) => {
    const storage = JSON.parse(await docker(['info', '--format', '{"driver":{{json .Driver}},"root":{{json .DockerRootDir}}}']));
    assert.ok(typeof storage.driver === 'string' && path.isAbsolute(storage.root));
    const images: Record<string, { image: string; copies: number; sizeBytes: number }> = {};
    for (const [role, count] of Object.entries(copies)) {
      const image = ctx.lock.images[role as keyof typeof ctx.lock.images], value = JSON.parse(await docker(['image', 'inspect', image, '--format', '{"id":{{json .Id}},"size":{{json .Size}}}']));
      assert.equal(value.id, image); assert.ok(Number.isSafeInteger(value.size) && value.size > 0);
      images[role] = { image, copies: count, sizeBytes: value.size };
    }
    const estimatedContainerCopiesBytes = Object.values(images).reduce((sum, value) => sum + value.copies * value.sizeBytes, 0);
    const stat = fs.statfsSync(storage.root), availableBytes = stat.bavail * stat.bsize, requiredBytes = Math.ceil(estimatedContainerCopiesBytes * 1.4 + 512 * 1024 * 1024);
    assert.ok(Number.isSafeInteger(requiredBytes) && Number.isSafeInteger(availableBytes) && availableBytes >= requiredBytes, 'Insufficient Docker root capacity; actual backup/recovery resource creation withheld.');
    return { scope: 'additional-peak-full-image-copies', driver: storage.driver, images, estimatedContainerCopiesBytes, requiredBytes, availableBytes };
  };
  const backupCapacity = await capacity({ node: 1 });
  const deployment = path.join(ctx.backend, 'deploy/pilot'), backups = path.join(deployment, 'backups'); ordinaryDirectory(backups);
  const work = fs.mkdtempSync(path.join(backups, '.image-stack-')), archive = path.join(work, 'archive'), control = path.join(work, 'control');
  fs.mkdirSync(archive, { mode: 0o700 }); fs.mkdirSync(control, { mode: 0o700 });
  const nonce = randomUUID().replaceAll('-', ''), project = `orphic-recovery-${nonce}`, server = `${project}-objects`, initializer = `${project}-init`;
  const recoveryDirectory = path.join(ctx.directory, `recovery-${nonce}`), cloneRoot = path.join(recoveryDirectory, 'source');
  const nestedOwnershipFile = path.join(control, 'restore-owned-resources.json');
  const lifecycleFile = path.join(control, 'recovery-lifecycle.json');
  const lifecycle: Record<string, unknown> = { project, server, initializer, nestedOwnershipFile, resourcesRemoved: false, privateDirectoriesRemoved: false, producerCommandsQuiesced: false };
  const backupKey = path.join(control, 'backup_encryption_key'), encrypted = path.join(work, 'actual-jobs.tar.enc');
  let recoveryBackend = '', recoveryEnv: NodeJS.ProcessEnv = {}, projectPrepared = false, sourceRetired = false;
  let receipt: any, backupVerification: any, manifest: any, encryption: any, restoreCapacity: unknown, matched: unknown, targetReadiness: unknown;
  const sourceCli = (script: string, args: string[], timeout = 120_000) => ctx.command(process.execPath, ['--import', 'tsx', path.join(ctx.backend, 'scripts', script), ...args], timeout, ctx.backend);
  const sourceSql = (query: string) => ctx.compose(['exec', '-T', 'postgres', 'psql', '--username', 'pilot_admin', '--dbname', 'pilot', '--quiet', '--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', '--command', query]);
  const recoveryCompose = async (args: string[], cleanup = false) => (await commands.run(process.execPath, ['--import', 'tsx', 'scripts/pilot-compose.ts', '--project', project, '--profile', 'recovery', '--', ...args], { cwd: recoveryBackend, env: recoveryEnv, timeoutMs: 120_000, maxBufferBytes: 8 * 1024 * 1024, signal: cleanup ? undefined : ctx.signal })).stdout.toString('utf8').trim();
  try {
    privateJson(lifecycleFile, lifecycle);
    ctx.recordLifecycle?.({ ...lifecycle });
    for (const relative of [`deploy/pilot/backups/${path.basename(work)}`, `deploy/pilot/reports/image-job-recovery-${nonce}.json`]) {
      await commands.run('git', ['--no-replace-objects', '-C', ctx.backend, 'check-ignore', '--no-index', '--quiet', relative], { env: localEnvironment(), signal: ctx.signal });
    }
    fs.copyFileSync(path.join(ctx.directory, 'secrets/backup_encryption_key'), backupKey); fs.chmodSync(backupKey, 0o600);
    await ctx.compose(['stop', ...WRITERS]);
    const running = (await ctx.compose(['ps', '--status', 'running', '--services'])).split('\n');
    assert.ok(WRITERS.every(service => !running.includes(service)), 'Every backup writer must be stopped.');
    const sourceJobs = JSON.parse(await sourceSql("SELECT coalesce(json_agg(json_build_object('tenantId',tenant_id,'jobId',id,'outputDigest',output_digest)), '[]'::json) FROM scale_runtime.compute_job WHERE state='succeeded'"));
    for (const job of jobs) assert.equal(sourceJobs.filter((row: JobIdentity) => row.tenantId === job.tenantId && row.jobId === job.jobId && row.outputDigest === job.outputDigest).length, 1);
    const schema = JSON.parse(await sourceSql("SELECT json_build_object('version',(SELECT max(version) FROM scale_runtime.schema_version),'tables',(SELECT count(*) FROM information_schema.tables WHERE table_schema='scale_runtime'))"));
    assert.equal(schema.version, SCALE_SCHEMA_VERSION); assert.equal(schema.tables, SCALE_SCHEMA_TABLE_COUNT);
    const postgres = (await ctx.compose(['ps', '-aq', 'postgres'])).trim(); assert.match(postgres, /^[a-f0-9]{12,64}$/);
    assert.equal(await docker(['inspect', postgres, '--format', '{{.Image}}']), ctx.lock.images.postgres);
    const dump = async () => (await commands.run(dockerProgram, ['--host=unix:///var/run/docker.sock', 'exec', postgres, 'pg_dump', '--username', 'pilot_admin', '--dbname', 'pilot', '--format=custom'], { env: localEnvironment(), timeoutMs: 120_000, maxBufferBytes: MAX_DUMP_BYTES, signal: ctx.signal })).stdout;
    await dump(); await sourceSql('CHECKPOINT;');
    const checkpointSql = selectedBackupCheckpointSql(fs.readFileSync(path.join(ctx.backend, 'scripts/pilot-backup.sh'), 'utf8'));
    const checkpoints = [JSON.parse(await sourceSql(checkpointSql))];
    assert.equal(checkpoints[0].contract, 'pilot.backup-checkpoint.v5'); assert.equal(checkpoints[0].schemaVersion, SCALE_SCHEMA_VERSION);
    fs.writeFileSync(path.join(archive, 'postgres.dump'), await dump(), { flag: 'wx', mode: 0o600 });
    checkpoints.push(JSON.parse(await sourceSql(checkpointSql)));
    const relativeArchive = `/backups/${path.basename(work)}/archive`;
    const backupRun = (service: string, args: string[]) => ctx.compose(['--profile', 'backup', 'run', '--rm', '--no-deps', '-T', '--user', uid, service, ...args], 120_000);
    const journalBefore = JSON.parse(await backupRun('journal-backup', ['verify', '/ledger']));
    await backupRun('object-backup', ['export', `${relativeArchive}/objects`]);
    const journalAfter = JSON.parse(await backupRun('journal-backup', ['export', '/ledger', `${relativeArchive}/journal`]));
    checkpoints.push(JSON.parse(await sourceSql(checkpointSql)));
    const checkpointFiles = checkpoints.map((value, index) => { const file = path.join(control, `checkpoint-${index}.json`); privateJson(file, value); return file; });
    const beforeFile = path.join(control, 'journal-before.json'), afterFile = path.join(control, 'journal-after.json'); privateJson(beforeFile, journalBefore); privateJson(afterFile, journalAfter);
    await sourceCli('pilot-backup-manifest.ts', ['create', archive, randomUUID(), new Date().toISOString(), ...checkpointFiles, beforeFile, afterFile, path.join(archive, 'backup-manifest.json')]);
    backupVerification = JSON.parse(await sourceCli('pilot-backup-manifest.ts', ['verify', archive])); manifest = json(path.join(archive, 'backup-manifest.json'));
    assert.equal(backupVerification.result, 'passed'); assert.equal(backupVerification.journalReplayed, true); corpusBytes(archive);
    const tar = path.join(work, 'actual-jobs.tar'); await ctx.command('tar', ['-C', archive, '-cf', tar, 'backup-manifest.json', 'postgres.dump', 'objects', 'journal']);
    await sourceCli('pilot-crypt.ts', ['encrypt', tar, encrypted, backupKey]); encryption = json(`${encrypted}.json`);
    const authenticated = path.join(control, 'authenticated.tar'); await sourceCli('pilot-crypt.ts', ['decrypt', encrypted, authenticated, backupKey]);
    assert.equal(hash(fs.readFileSync(authenticated)), encryption.plaintextSha256); assert.equal(hash(fs.readFileSync(encrypted)), encryption.ciphertextSha256);
    verifyRehearsalSource(ctx.sourceCustody); assert.equal(releaseModule.readCompleteReleaseLock(ctx.backend).sha256, ctx.imageLockSha256);
    ctx.check('Actual locked-worker jobs, encrypted objects and replayed journal form one authenticated quiescent backup');
    fs.rmSync(archive, { recursive: true }); fs.unlinkSync(tar); fs.unlinkSync(authenticated);
    await ctx.retireSourceProject(); sourceRetired = true;
    assert.equal((await ctx.compose(['ps', '-aq'])).trim(), '', 'The main owned stack must be retired before restore copies are allocated.');
    restoreCapacity = await capacity({ postgres: 1, object: 1, node: 2 });
    ordinaryDirectory(recoveryDirectory);
    const git = (...args: string[]) => commands.run('git', ['-c', 'core.hooksPath=/dev/null', ...args], { env: localEnvironment(), timeoutMs: 30_000, signal: ctx.signal });
    await git('clone', '--shared', '--no-checkout', '--', ctx.sourceRoot, cloneRoot); await git('-C', cloneRoot, 'checkout', '--detach', ctx.lock.source.commit);
    recoveryBackend = path.join(cloneRoot, 'platform/industrial-data-platform');
    fs.symlinkSync(fs.realpathSync(path.join(ctx.backend, 'node_modules')), path.join(recoveryBackend, 'node_modules'), 'dir');
    const targetDeployment = path.join(recoveryBackend, 'deploy/pilot'), secrets = path.join(targetDeployment, 'secrets'); ordinaryDirectory(secrets); ordinaryDirectory(path.join(targetDeployment, 'backups'));
    const render = await importApplicationInput(ctx.sourceCustody, 'releaseImages');
    fs.writeFileSync(path.join(targetDeployment, 'image-lock.json'), fs.readFileSync(release.file), { mode: 0o600 });
    fs.writeFileSync(path.join(targetDeployment, '.image-digests.env'), render.renderReleaseImageEnvironment(ctx.lock.images), { mode: 0o600 });
    fs.writeFileSync(path.join(targetDeployment, 'compose.images.yml'), render.renderReleaseOverlay(ctx.lock.images), { mode: 0o600 });
    const targetBucket = `image-stack-recovery-${nonce}`, accessKey = randomBytes(24).toString('hex'), secretKey = randomBytes(32).toString('hex');
    assert.notEqual(targetBucket, 'pilot-evidence');
    for (const [name, value] of Object.entries({ restore_object_access_key: accessKey, restore_object_secret_key: secretKey })) fs.writeFileSync(path.join(secrets, name), value, { mode: 0o600 });
    fs.copyFileSync(backupKey, path.join(secrets, 'backup_encryption_key'));
    fs.copyFileSync(path.join(ctx.directory, 'secrets/object_encryption_key'), path.join(secrets, 'object_encryption_key'));
    const environment = { PILOT_COMPOSE_PROJECT: project, PILOT_BACKUP_UID: String(process.getuid!()), PILOT_BACKUP_GID: String(process.getgid!()), PILOT_RESTORE_OBJECT_PROVIDER: 'minio', PILOT_RESTORE_OBJECT_ENDPOINT: 'http://minio:9000', PILOT_RESTORE_OBJECT_BUCKET: targetBucket, PILOT_RESTORE_OBJECT_REGION: 'us-east-1', PILOT_RESTORE_OBJECT_FORCE_PATH_STYLE: 'true', PILOT_RESTORE_OBJECT_RETENTION_MODE: 'object-lock', PILOT_RESTORE_OBJECT_RETENTION_POLICY_ID: 'synthetic-image-stack-recovery', PILOT_RETENTION_DAYS: '1', PILOT_GOSU_GO_SDK_CONTEXT: targetDeployment, PILOT_HEALTH_COMPILER_CONTEXT: targetDeployment, PILOT_SEAWEED_BUILD_CONTEXT: targetDeployment, PILOT_GATEWAY_BUILD_CONTEXT: targetDeployment };
    recoveryEnv = localEnvironment({ ...environment, PILOT_RESTORE_OWNERSHIP_FILE: nestedOwnershipFile });
    fs.writeFileSync(path.join(targetDeployment, '.env.pilot'), fs.readFileSync(path.join(targetDeployment, '.env.pilot.example'), 'utf8') + '\n' + Object.entries(environment).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 });
    projectPrepared = true; await recoveryCompose(['up', '--no-start', '--no-deps', 'object-restore']);
    const auth = path.join(recoveryDirectory, 's3.json'); privateJson(auth, recoveryObjectIdentity(targetBucket, accessKey, secretKey)); fs.chmodSync(auth, 0o644);
    await docker(['run', '--detach', '--rm', '--pull=never', '--label', `io.orphic.rehearsal.recovery=${nonce}`, '--name', server, '--network', `${project}_backend`, '--network-alias', 'minio', '--read-only', '--tmpfs', '/tmp', '--tmpfs', '/data:mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--memory', '768m', '--cpus', '1', '--pids-limit', '256', '--mount', `type=bind,src=${auth},dst=/run/s3.json,readonly`, ctx.lock.images.object, 'server', '-ip=127.0.0.1', '-ip.bind=0.0.0.0', '-dir=/data', '-s3', '-s3.port=9000', '-s3.config=/run/s3.json', '-master.volumeSizeLimitMB=1', '-volume.max=128']);
    targetReadiness = { profile: 'seaweedfs', perProbeTimeoutMs: 3_000, pauseMs: 1_000, ...await waitForRecoveryObjectReady(async () => {
      await docker(['exec', server, '/usr/local/bin/orphic-http-health', 'seaweedfs'], 256 * 1024, 3_000); return true;
    }, undefined, 30, ctx.signal) };
    const initEnvironment = { PILOT_OBJECT_PROVIDER: 'minio', PILOT_OBJECT_ENDPOINT: 'http://minio:9000', PILOT_OBJECT_BUCKET: targetBucket, PILOT_OBJECT_REGION: 'us-east-1', PILOT_OBJECT_FORCE_PATH_STYLE: 'true', PILOT_OBJECT_RETENTION_MODE: 'object-lock', PILOT_RETENTION_DAYS: '1', PILOT_OBJECT_ACCESS_KEY_FILE: '/run/secrets/restore_object_access_key', PILOT_OBJECT_SECRET_KEY_FILE: '/run/secrets/restore_object_secret_key', PILOT_OBJECT_ENCRYPTION_KEY_FILE: '/run/secrets/object_encryption_key' };
    const initialized = JSON.parse(await docker(['run', '--rm', '--pull=never', '--label', `io.orphic.rehearsal.recovery=${nonce}`, '--name', initializer, '--network', `${project}_backend`, '--user', uid, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', ...Object.entries(initEnvironment).flatMap(([key, value]) => ['--env', `${key}=${value}`]), ...['restore_object_access_key', 'restore_object_secret_key', 'object_encryption_key'].flatMap(name => ['--mount', `type=bind,src=${path.join(secrets, name)},dst=/run/secrets/${name},readonly`]), ctx.lock.images.node, 'node', '--import', 'tsx', 'scripts/initialize-local-object-storage.ts']));
    assert.equal(initialized.result, 'ready'); assert.equal(initialized.bucket, targetBucket); assert.equal(initialized.versioning, 'Enabled'); assert.equal(initialized.objectLock, 'Enabled');
    ctx.check('Source stack retired before allocating separate sealed restore services and a private versioned object-lock target');
    receipt = JSON.parse((await commands.run('bash', ['scripts/pilot-restore-rehearsal.sh', encrypted], { cwd: recoveryBackend, env: recoveryEnv, timeoutMs: 180_000, maxBufferBytes: 8 * 1024 * 1024, signal: ctx.signal })).stdout.toString('utf8'));
    assert.ok(fs.existsSync(nestedOwnershipFile), 'The locked restore source must retain pre-create ownership intent.');
    matched = correlateImageJobRestore(receipt, jobs, ctx.lock, ctx.imageLockSha256, encryption);
    assert.equal(receipt.backupManifestSha256, backupVerification.backupManifestSha256); assert.equal(receipt.checkpointDigest, backupVerification.checkpointDigest);
    verifyRehearsalSource(ctx.sourceCustody); assert.equal(releaseModule.readCompleteReleaseLock(ctx.backend).sha256, ctx.imageLockSha256);
  } finally {
    const errors: unknown[] = [];
    try {
      Object.assign(lifecycle, await reconcileRecoveryResources({ commands, docker: args => docker(args, 8 * 1024 * 1024, 30_000, true), project, nonce, server, initializer, images: ctx.lock.images, nestedOwnershipFile,
        down: projectPrepared ? () => recoveryCompose(['down', '--volumes', '--remove-orphans'], true) : undefined }));
    } catch (error) { errors.push(error); }
    lifecycle.sourceProjectRetired = sourceRetired;
    fs.writeFileSync(lifecycleFile, `${JSON.stringify(lifecycle)}\n`, { mode: 0o600 }); ctx.recordLifecycle?.({ ...lifecycle });
    if (!errors.length) for (const directory of [recoveryDirectory, work]) try { fs.rmSync(directory, { recursive: true, force: true }); } catch (error) { errors.push(error); }
    lifecycle.privateDirectoriesRemoved = errors.length === 0; ctx.recordLifecycle?.({ ...lifecycle });
    if (errors.length) throw new AggregateError(errors, 'Owned image-job recovery cleanup is incomplete; exact ownership and private failure witness retained.');
  }
  assert.equal(sourceRetired, true); verifyRehearsalSource(ctx.sourceCustody);
  const reports = path.join(deployment, 'reports'); ordinaryDirectory(reports);
  const backupFile = path.join(reports, `image-job-backup-${nonce}.json`), restoreFile = path.join(reports, `image-job-restore-${nonce}.json`), correlationFile = path.join(reports, `image-job-recovery-${nonce}.json`);
  const backupReport = { contract: 'orphic.actual-image-job-backup.v1', generatedAt: new Date().toISOString(), sourceCommit: ctx.lock.source.commit, sourceDirty: false, sourceUnchangedAtCompletion: true, imageLockSha256: ctx.imageLockSha256, images: ctx.lock.images, result: 'passed', jobs, verification: backupVerification, backupManifest: manifest, encryption, capacityPreflight: backupCapacity, sourceProjectRetired: true, admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false };
  privateJson(backupFile, backupReport); privateJson(restoreFile, receipt);
  const correlation = { contract: 'orphic.actual-image-job-backup-recovery.v1', generatedAt: new Date().toISOString(), sourceCommit: ctx.lock.source.commit, sourceDirty: false, imageLockSha256: ctx.imageLockSha256, images: ctx.lock.images, result: 'passed', jobs: matched, checkpointDigest: receipt.checkpointDigest, alertRecovery: receipt.alertRecovery, archiveCiphertextSha256: encryption.ciphertextSha256, archivePlaintextSha256: encryption.plaintextSha256, backupReceiptSha256: hash(fs.readFileSync(backupFile)), restoreReceiptSha256: hash(fs.readFileSync(restoreFile)), capacityPreflight: restoreCapacity, targetObjectIdentityScope: 'exact-recovery-bucket', targetReadiness, sourceProjectRetired: true, ownRecoveryResourcesRemoved: true, sourceUnchangedAtCompletion: true, executionProvenance: 'CORRELATED_WITH_ORIGINAL_LOCKED_WORKER_STORAGE_PROOFS', admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false };
  privateJson(correlationFile, correlation);
  ctx.check('Production v6 restore preserved both original image-job identity/digest tuples, exact database ACLs, encrypted object custody and replayed journal; owned recovery resources removed');
  return { backupFile, restoreFile, correlationFile, backup: backupReport, restore: receipt, correlation };
}
