import { SCALE_SCHEMA_VERSION } from "../platform/industrial-data-platform/src/scaling/postgres"
/** Repeatable synthetic LOCAL rehearsal of the existing immutable Compose stack.
 * Run with the backend's tsx loader. Requires Docker, OpenSSL, NSS certutil and
 * Chromium/Playwright. It creates and removes only its own project and secrets.
 * No TLS/JWT/cookie verification is disabled and no live source is admitted.
 */
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, statfs, writeFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rehearseImageAlerts, IMAGE_ALERT_RULE_ID } from './local-stack-rehearsal/image-alerts';
import { rehearseAcquisition, ACQUISITION_REHEARSAL_PLAN_ID } from './local-stack-rehearsal/acquisition';
import { rehearseCorridorWorkflow } from './local-stack-rehearsal/corridor';
import { rehearseAdvancedMethods } from './local-stack-rehearsal/advanced-methods';
import { OwnedCommandRunner } from './local-stack-rehearsal/owned-command';
import { rehearseImageJobBackupRecovery } from './local-stack-rehearsal/backup-recovery';
import { installBrowserResponseCapture } from './local-stack-rehearsal/browser-response-capture';
import { assertExactCatalogRows, captureRehearsalSource, importApplicationInput, verifyRehearsalSource, type RehearsalSourceCustody } from './local-stack-rehearsal/source-custody';
import { localDockerEnvironment } from '../platform/industrial-data-platform/src/pilot/local-docker';
import { publishReleaseEvidence } from '../platform/industrial-data-platform/src/pilot/release-artifacts';

// The fixture observes heterogeneous Docker, Playwright and protected API values.
// Each gate below asserts the observed contract before retaining its witness.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LiveValue = any;

const producerCommands = new OwnedCommandRunner();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const helpers = path.join(root, 'scripts/local-stack-rehearsal');
const args = process.argv.slice(2);
function option(name: string, fallback: string): string { const at = args.indexOf(name); return at < 0 ? fallback : args[at + 1] || ''; }
const source = path.resolve(option('--source-root', root));
const backend = path.join(source, 'platform/industrial-data-platform');
const composeFile = path.resolve(option('--compose-file', path.join(backend, 'deploy/pilot/compose.yml')));
const requestedOutput = args.includes('--output') ? option('--output', '') : undefined;
if (requestedOutput !== undefined && !requestedOutput.trim()) throw new Error('--output requires a fresh file path.');
const output = requestedOutput === undefined ? undefined : path.resolve(requestedOutput);
const docker = process.env.ORPHIC_DOCKER || 'docker';
const project = `orphic-local-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
const corridorPlanId = 'abstract-corridor-plan';
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const secretValues: string[] = [];
const checks: { case: string; result: 'passed' }[] = [];
const requests: { method: string; path: string; status: number }[] = [];
const pageErrors: string[] = [];
const cleanup: { composeRemoved: boolean; privateDirectoryRemoved: boolean } = { composeRemoved: false, privateDirectoryRemoved: false };
const check = (label: string) => { checks.push({ case: label, result: 'passed' }); console.log(label); };
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let directory = '', override = '', envFile = '', selectedCompose = composeFile, browser: LiveValue = null, browserContext: LiveValue = null, responseCapture: Awaited<ReturnType<typeof installBrowserResponseCapture>> | null = null, resourcesMayExist = false;
const cancellation = new AbortController();
const interpolationEnvironment: Record<string, string> = {};
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => cancellation.abort(new Error(`Rehearsal interrupted by ${signal}`)));
const harnessFiles = ['scripts/rehearse-local-image-stack.ts', 'scripts/local-stack-rehearsal/identity-and-tls.mjs', 'scripts/local-stack-rehearsal/inspect-storage.mjs', 'scripts/local-stack-rehearsal/tsconfig.json', 'scripts/local-stack-rehearsal/advanced-methods.ts', 'scripts/local-stack-rehearsal/backup-recovery.ts', 'scripts/local-stack-rehearsal/owned-command.ts', 'scripts/local-stack-rehearsal/corridor.ts', 'scripts/local-stack-rehearsal/acquisition.ts', 'scripts/local-stack-rehearsal/image-alerts.ts', 'scripts/local-stack-rehearsal/image-alert-client.mjs', 'scripts/local-stack-rehearsal/browser-response-capture.ts', 'scripts/local-stack-rehearsal/browser-fetch-observer.js', 'scripts/local-stack-rehearsal/source-custody.ts', 'platform/industrial-data-platform/src/pilot/release-source.ts', 'platform/industrial-data-platform/src/pilot/release-artifacts.ts', 'platform/industrial-data-platform/src/pilot/local-docker.ts'];
const initialHarnessHashes = Object.fromEntries(await Promise.all(harnessFiles.map(async file => [file, sha(await readFile(path.join(root, file)))])));
let lock: LiveValue = null, imageLockSha256: string | null = null, configurationDigest: string | null = null, browserVersion: string | null = null;
let sourceCustody: RehearsalSourceCustody | null = null;
let failure: string | null = null;
const generatedAt = new Date().toISOString();
const evidence: Record<string, unknown> = {};
function redact(raw: string): string { let value = raw; for (const secret of secretValues) if (secret) value = value.split(secret).join('[REDACTED]'); return value.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]').slice(0, 20_000); }
function cookieMetadata(line: string) {
  const [pair, ...attributes] = line.split(';'); const equal = pair.indexOf('=');
  const name = pair.slice(0, equal); if (equal < 1 || !/^[A-Za-z0-9_-]{1,200}$/.test(name)) return null;
  const flags = attributes.map(value => value.trim().toLowerCase());
  return { name, valueLength: pair.length - equal - 1, secure: flags.includes('secure'), httpOnly: flags.includes('httponly'), rootPath: flags.includes('path=/'), hasDomain: flags.some(value => value.startsWith('domain=')), sameSite: flags.find(value => /^samesite=(lax|strict|none)$/.test(value))?.slice(9) || null };
}
async function command(program: string, values: string[], timeout = 120_000, cwd = root, cleanupCommand = false) {
  const env = { ...process.env, ...interpolationEnvironment };
  try { const result = await producerCommands.run(program, program === docker ? ['--host=unix:///var/run/docker.sock', ...values] : values, { cwd, timeoutMs: timeout, maxBufferBytes: 16 * 1024 * 1024, env: program === docker ? localDockerEnvironment(env) : env, signal: cleanupCommand ? undefined : cancellation.signal }); return result.stdout.toString('utf8').trim(); }
  catch (error: LiveValue) { throw new Error(`${program} failed: ${redact(String(error.stderr || error.message))}`); }
}
function composeArgs(values: string[]) { return ['compose', '--project-name', project, '--project-directory', path.dirname(composeFile), '--env-file', envFile, '-f', selectedCompose, '-f', override, '--profile', 'local-object-storage', '--profile', 'local-inspection', '--profile', 'workflow-local', '--profile', 'acquisition-local', ...values]; }
async function compose(values: string[], timeout = 120_000) { return command(docker, composeArgs(values), timeout); }
async function waitFor(label: string, predicate: () => Promise<boolean>, timeout = 120_000) { const until = Date.now() + timeout; while (Date.now() < until) { cancellation.signal.throwIfAborted(); if (await predicate()) return; await pause(700); } throw new Error(`Timed out: ${label}`); }
async function container(service: string): Promise<string> { const id = await compose(['ps', '-aq', service]); assert.match(id, /^[a-f0-9]{12,64}$/); return id; }
async function inspect(service: string): Promise<LiveValue> { return JSON.parse(await command(docker, ['inspect', await container(service)]))[0]; }
async function healthy(service: string) { await waitFor(`${service} healthy`, async () => { try { return (await inspect(service)).State.Health?.Status === 'healthy'; } catch { return false; } }, 180_000); }
async function sql(query: string): Promise<LiveValue> { return JSON.parse(await compose(['exec', '-T', 'postgres', 'psql', '-U', 'pilot_admin', '-d', 'pilot', '-At', '-v', 'ON_ERROR_STOP=1', '-c', query])); }
async function randomPort(): Promise<number> { const s = createServer(); await new Promise<void>(resolve => s.listen(0, '127.0.0.1', resolve)); const p = (s.address() as LiveValue).port; await new Promise<void>((resolve, reject) => s.close(error => error ? reject(error) : resolve())); return p; }
async function tlsCall(origin: string, ca: string, route: string, method = 'GET', headers: Record<string, string> = {}, body?: string): Promise<{ status: number; headers: LiveValue; body: string }> {
  const target = new URL(route, origin);
  return new Promise((resolve, reject) => {
    const request = httpsRequest({ hostname: '127.0.0.1', port: target.port, servername: target.hostname, ca, path: `${target.pathname}${target.search}`, method, headers: { Host: target.host, ...headers }, timeout: 40_000 }, response => {
      const chunks: Buffer[] = []; let bytes = 0;
      response.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) request.destroy(new Error('bounded local TLS response exceeded')); else chunks.push(chunk); });
      response.on('end', () => resolve({ status: response.statusCode || 0, headers: response.headers, body: Buffer.concat(chunks).toString() }));
    }); request.on('timeout', () => request.destroy(new Error('local TLS timeout'))); request.on('error', reject); request.end(body);
  });
}

async function closeBrowser() {
  if (responseCapture) { responseCapture.close(); evidence.responseCapture = responseCapture.metadata(); responseCapture = null; }
  if (browserContext && typeof evidence.localOrigin === 'string') {
    try { evidence.browserCookieStore = (await browserContext.cookies(evidence.localOrigin)).map((cookie: LiveValue) => ({ name: cookie.name, domain: cookie.domain, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite, valueLength: cookie.value.length })); } catch { /* A failed browser may no longer supply cookie metadata. */ }
  }
  if (browser) await browser.close();
  browser = null; browserContext = null;
}

async function retireSourceProject() {
  await producerCommands.drain();
  const cleanupCommand = (program: string, values: string[]) => command(program, values, 120_000, root, true);
  if (!resourcesMayExist) { cleanup.composeRemoved = true; return; }
  await cleanupCommand(docker, composeArgs(['down', '--volumes', '--remove-orphans', '--timeout', '10'])).catch(() => {});
  await producerCommands.drain();
  // A failed parallel create can finish after down. Restrict every sweep to
  // this unpredictable project's label and verify repeated quiescence.
  let empty = 0;
  for (let round = 0; round < 14 && empty < 4; round++) {
    const selected = async (kind: string) => (await cleanupCommand(docker, kind === 'container' ? ['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`] : [kind, 'ls', '-q', '--filter', `label=com.docker.compose.project=${project}`])).split(/\s+/).filter(Boolean);
    const containers = await selected('container'); if (containers.length) await cleanupCommand(docker, ['rm', '-f', '--volumes', ...containers]);
    const volumes = await selected('volume'); for (const volume of volumes) { await cleanupCommand(docker, ['volume', 'rm', volume]).catch(() => {}); await producerCommands.drain(); }
    const networks = await selected('network'); for (const network of networks) { await cleanupCommand(docker, ['network', 'rm', network]).catch(() => {}); await producerCommands.drain(); }
    const remaining = (await Promise.all(['container', 'volume', 'network'].map(selected))).flat(); empty = remaining.length ? 0 : empty + 1;
    await pause(600);
  }
  assert.equal(empty, 4, 'Project resources must remain absent after parallel-create cleanup');
  await producerCommands.drain();
  cleanup.composeRemoved = true; resourcesMayExist = false;
}

try {
  assert.equal(process.env.ORPHIC_LOCAL_IMAGE_STACK, 'true', 'Set ORPHIC_LOCAL_IMAGE_STACK=true to create this disposable local project.');
  lock = JSON.parse(await readFile(path.join(backend, 'deploy/pilot/image-lock.json'), 'utf8'));
  sourceCustody = captureRehearsalSource(await realpath(root), await realpath(source), lock);
  const [{ operationsRehearsalCases }, { createOperationsRequestObservation }, { PILOT_APPROVALS }, { RELEASE_SERVICES, RELEASE_IMAGE_NAMES }, { verifyResolvedReleaseConfiguration }, { readCompleteReleaseLock }, { catalog: sourceCatalog, capabilityCatalog }] = await Promise.all([
    importApplicationInput(sourceCustody, 'operations'), importApplicationInput(sourceCustody, 'custody'), importApplicationInput(sourceCustody, 'approvals'), importApplicationInput(sourceCustody, 'releaseImages'),
    importApplicationInput(sourceCustody, 'releaseInventory'), importApplicationInput(sourceCustody, 'releaseLock'), importApplicationInput(sourceCustody, 'fixtures'),
  ]);
  const validatedLock = readCompleteReleaseLock(backend); assert.deepEqual(validatedLock.lock, lock); imageLockSha256 = validatedLock.sha256;
  assert.equal(lock.contract, 'pilot.image-lock.v3'); assert.equal(lock.source.dirty, false);
  assert.equal(lock.source.commit, await command('git', ['rev-parse', 'HEAD'], 10_000, source));
  assert.equal(await command('git', ['status', '--porcelain'], 10_000, source), '', 'The image source checkout must remain clean.');
  const lockedNames = RELEASE_IMAGE_NAMES;
  for (const name of lockedNames) { assert.match(lock.images[name], /^sha256:[a-f0-9]{64}$/); assert.equal(JSON.parse(await command(docker, ['image', 'inspect', lock.images[name]]))[0].Id, lock.images[name]); }
  check(`${lockedNames.length} physical immutable images match a clean source-bound lock`);
  directory = await mkdtemp(path.join(tmpdir(), 'orphic-local-image-stack-')); await chmod(directory, 0o700);
  const composeBytes = await readFile(composeFile);
  assert.equal(sha(composeBytes), sha(await readFile(path.join(backend, 'deploy/pilot/compose.yml'))), 'The selected Compose bytes must match the clean release definition.');
  selectedCompose = path.join(directory, 'compose.source.yml'); await writeFile(selectedCompose, composeBytes, { mode: 0o600 });
  evidence.composeSourceFile = composeFile; evidence.composeSourceSha256 = sha(composeBytes);
  evidence.composeSnapshotSha256 = sha(await readFile(selectedCompose));
  const secrets = path.join(directory, 'secrets'), tls = path.join(directory, 'tls'), home = path.join(directory, 'browser-home'), mountedHelpers = path.join(directory, 'helpers'), mountedPostgres = path.join(directory, 'postgres');
  await Promise.all([mkdir(secrets, { mode: 0o700 }), mkdir(tls, { mode: 0o700 }), mkdir(home, { mode: 0o700 }), mkdir(mountedHelpers, { mode: 0o755 }), mkdir(mountedPostgres, { mode: 0o755 })]);
  await chmod(mountedHelpers, 0o755); await chmod(mountedPostgres, 0o755);
  for (const name of ['identity-and-tls.mjs', 'inspect-storage.mjs', 'image-alert-client.mjs']) { await writeFile(path.join(mountedHelpers, name), await readFile(path.join(helpers, name)), { mode: 0o444 }); await chmod(path.join(mountedHelpers, name), 0o444); }
  const bindSourceHashes: Record<string, string> = {};
  for (const name of ['010-runtime-roles.sh', 'healthcheck.sh']) { const bytes = await readFile(path.join(backend, 'deploy/pilot/postgres', name)); bindSourceHashes[name] = sha(bytes); await writeFile(path.join(mountedPostgres, name), bytes, { mode: 0o555 }); await chmod(path.join(mountedPostgres, name), 0o555); }
  evidence.postgresBindSourceHashes = bindSourceHashes;
  // Host directory 0700 protects these files; each container receives only its
  // named read-only secret mounts. 0444 permits the production UID 10001.
  const secretNames = new Set<string>();
  const putSecret = async (name: string, value: string) => { secretNames.add(name); secretValues.push(value); await writeFile(path.join(secrets, name), value, { mode: 0o444 }); await chmod(path.join(secrets, name), 0o444); };
  for (const role of ['admin', 'worker_node', 'worker_python', 'worker_rust', 'worker_julia', 'publisher', 'api', 'metrics', 'reviewer']) {
    const password = randomBytes(24).toString('hex'); await putSecret(`postgres_${role}_password`, password);
    await putSecret(`postgres_${role}_url`, `postgres://pilot_${role}:${password}@postgres:5432/pilot`);
  }
  for (const name of ['object_access_key', 'object_secret_key', 'restore_object_access_key', 'restore_object_secret_key', 'metrics_token', 'minio_root_user', 'minio_root_password', 'twin_oidc_client_secret']) await putSecret(name, randomBytes(24).toString('hex'));
  for (const name of ['object_encryption_key', 'backup_encryption_key']) await putSecret(name, randomBytes(32).toString('base64'));
  await putSecret('object_server_identity', JSON.stringify({ identities: [{ name: 'pilot-application', credentials: [{ accessKey: (await readFile(path.join(secrets, 'object_access_key'), 'utf8')).trim(), secretKey: (await readFile(path.join(secrets, 'object_secret_key'), 'utf8')).trim() }], actions: ['Admin:pilot-evidence'] }] }));
  // OAuth2 Proxy reads key-file bytes directly; a textual encoding plus LF is
  // not interchangeable with a 32-byte AES key. Keep other secrets textual.
  const cookieKey = randomBytes(32); secretNames.add('twin_cookie_secret'); secretValues.push(cookieKey.toString('base64'), cookieKey.toString('hex'));
  await writeFile(path.join(secrets, 'twin_cookie_secret'), cookieKey, { mode: 0o444 }); await chmod(path.join(secrets, 'twin_cookie_secret'), 0o444);
  const port = await randomPort(), origin = `https://orphic-stack.test:${port}`;
  const caKey = path.join(directory, 'ca-key.pem'), caFile = path.join(directory, 'ca.pem');
  await command('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '2', '-keyout', caKey, '-out', caFile, '-subj', `/CN=Orphic synthetic local stack ${project}`, '-addext', 'basicConstraints=critical,CA:TRUE']);
  await command('openssl', ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(tls, 'server-key.pem'), '-out', path.join(directory, 'server.csr'), '-subj', '/CN=orphic-stack.test']);
  await writeFile(path.join(directory, 'server.ext'), 'subjectAltName=DNS:orphic-stack.test\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n');
  await command('openssl', ['x509', '-req', '-in', path.join(directory, 'server.csr'), '-CA', caFile, '-CAkey', caKey, '-CAcreateserial', '-days', '2', '-sha256', '-out', path.join(tls, 'server-cert.pem'), '-extfile', path.join(directory, 'server.ext')]);
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }); await writeFile(path.join(tls, 'signing-key.pem'), pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o444 });
  const issueControllerToken = (service: 'workflow-controller' | 'acquisition-controller') => {
    const issuedAt = Math.floor(Date.now() / 1000), workflow = service === 'workflow-controller';
    const claims = { iss: `${origin}/oidc`, aud: 'orphic-local-pilot', sub: `synthetic-${service}`, tenant_id: 'pilot-huron-south', client_id: service, ...(workflow ? { workflow_plan: corridorPlanId } : { acquisition_plan: ACQUISITION_REHEARSAL_PLAN_ID }), roles: workflow ? ['pilot:workflow-run', 'pilot:workflow-read'] : ['pilot:acquisition-run', 'pilot:acquisition-read'], iat: issuedAt, exp: issuedAt + 900 };
    const body = [JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-local-1' }), JSON.stringify(claims)].map(value => Buffer.from(value).toString('base64url')).join('.');
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), pair.privateKey).toString('base64url')}`;
  };
  const issueAlertToken = (actor: 'controller' | 'receiver' | 'foreign') => {
    const issuedAt = Math.floor(Date.now() / 1000), controller = actor === 'controller';
    const claims = { iss: `${origin}/oidc`, aud: 'orphic-local-pilot', sub: `synthetic-image-alert-${actor}`, tenant_id: actor === 'foreign' ? 'foreign-tenant' : 'pilot-huron-south',
      client_id: controller ? 'image-alert-controller' : 'image-alert-receiver', alert_rule: IMAGE_ALERT_RULE_ID,
      roles: controller ? ['pilot:alerts-run', 'pilot:alerts-ingest', 'pilot:observation-read'] : ['pilot:alerts-ack'], iat: issuedAt, exp: issuedAt + 900 };
    const body = [JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-local-1' }), JSON.stringify(claims)].map(value => Buffer.from(value).toString('base64url')).join('.');
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), pair.privateKey).toString('base64url')}`;
  };
  for (const actor of ['controller', 'receiver', 'foreign'] as const) await putSecret(`image_alert_${actor}_token`, issueAlertToken(actor));
  await putSecret('workflow_controller_token', issueControllerToken('workflow-controller'));
  await putSecret('acquisition_controller_token', issueControllerToken('acquisition-controller'));
  await chmod(path.join(tls, 'signing-key.pem'), 0o444);
  for (const name of ['server-key.pem', 'server-cert.pem']) await chmod(path.join(tls, name), 0o444); await chmod(tls, 0o755);
  const nss = path.join(home, '.pki/nssdb'); await mkdir(nss, { recursive: true, mode: 0o700 });
  await command('certutil', ['-N', '--empty-password', '-d', `sql:${nss}`]); await command('certutil', ['-A', '-d', `sql:${nss}`, '-n', 'Orphic local stack CA', '-t', 'C,,', '-i', caFile]);
  const environment: Record<string, string> = { PILOT_OIDC_ISSUER: `${origin}/oidc`, PILOT_OIDC_JWKS_URL: `${origin}/oidc/jwks`, PILOT_OIDC_AUDIENCE: 'orphic-local-pilot', PILOT_TWIN_PUBLIC_URL: origin, PILOT_TWIN_OIDC_CLIENT_ID: 'orphic-local-control', PILOT_TENANT_ID: 'pilot-huron-south', PILOT_OBJECT_ENDPOINT: 'http://minio:9000', PILOT_OBJECT_BUCKET: 'pilot-evidence', PILOT_RELEASE: lock.release, PILOT_TWIN_AUTH_IMAGE: lock.images.gateway, PILOT_NODE_IMAGE_DIGEST: lock.images.node, PILOT_PYTHON_IMAGE_DIGEST: lock.images.python, PILOT_RUST_IMAGE_DIGEST: lock.images.rust, PILOT_JULIA_IMAGE_DIGEST: lock.images.julia };
  Object.assign(environment, { PILOT_APP_IMAGE_DIGEST: lock.images.app, PILOT_TWIN_IMAGE_DIGEST: lock.images.twin, PILOT_POSTGRES_IMAGE: lock.images.postgres, PILOT_OBJECT_SERVER_IMAGE: lock.images.object, PILOT_METRICS_IMAGE: lock.images.metrics, PILOT_TWIN_SESSION_IMAGE: lock.images.redis, PILOT_GOSU_GO_SDK_CONTEXT: path.dirname(composeFile), PILOT_HEALTH_COMPILER_CONTEXT: path.dirname(composeFile), PILOT_SEAWEED_BUILD_CONTEXT: path.dirname(composeFile), PILOT_GATEWAY_BUILD_CONTEXT: path.dirname(composeFile) });
  environment.PILOT_WORKFLOW_PLAN_ID = corridorPlanId; environment.PILOT_ACQUISITION_PLAN_ID = ACQUISITION_REHEARSAL_PLAN_ID;
  Object.assign(interpolationEnvironment, environment);
  envFile = path.join(directory, 'local.env'); await writeFile(envFile, Object.entries(environment).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600 });
  const localBypass = [...new Set([...(process.env.NO_PROXY || process.env.no_proxy || '').split(',').filter(Boolean), 'orphic-stack.test', 'twin', 'twin-auth', 'twin-auth-session', 'minio', 'postgres', 'localhost', '127.0.0.1'])].join(',');
  const serviceOverrides: Record<string, LiveValue> = { postgres: { volumes: [{ type: 'bind', source: path.join(mountedPostgres, '010-runtime-roles.sh'), target: '/docker-entrypoint-initdb.d/010-runtime-roles.sh', read_only: true }, { type: 'bind', source: path.join(mountedPostgres, 'healthcheck.sh'), target: '/usr/local/bin/pilot-healthcheck', read_only: true }] }, 'postgres-role-reconcile': { volumes: [{ type: 'bind', source: path.join(mountedPostgres, '010-runtime-roles.sh'), target: '/usr/local/bin/reconcile-runtime-roles', read_only: true }] } };
  for (const [name, image] of Object.entries(RELEASE_SERVICES) as [string, string][]) serviceOverrides[name] = { ...(serviceOverrides[name] || {}), image: lock.images[image] };
  for (const name of ['app', 'reviewer']) Object.assign(serviceOverrides[name], { environment: { NODE_EXTRA_CA_CERTS: '/local-trust/ca.pem', NO_PROXY: localBypass, no_proxy: localBypass }, volumes: [{ type: 'bind', source: caFile, target: '/local-trust/ca.pem', read_only: true }] });
  Object.assign(serviceOverrides.app.environment, { PILOT_LOCAL_REHEARSAL: 'true', PILOT_WORKFLOW_LOCAL: 'true', PILOT_ACQUISITION_SYNTHETIC: 'true' });
  serviceOverrides['worker-node'].environment = { PILOT_WORKER_LEASE_MS: '30000' };
  serviceOverrides['twin-auth'] = { ...(lock.images.gateway ? { image: lock.images.gateway } : {}), environment: { SSL_CERT_FILE: '/etc/ssl/certs/ca-certificates.crt', NO_PROXY: localBypass, no_proxy: localBypass }, volumes: [{ type: 'bind', source: caFile, target: '/local-trust/ca.pem', read_only: true }] };
  // Append CA trust through the provider's supported flag, preserving every
  // existing secure cookie, PKCE, Redis and token-privacy argument.
  // A small private seal lets the authoritative renderer inspect canonical
  // configuration without resolving a mutable build or a default vendor tag.
  const seal = path.join(directory, 'images.override.yml');
  await writeFile(seal, `services:\n${Object.entries(RELEASE_SERVICES).map(([name, role]) => `  ${name}: { image: "${lock.images[role as string]}", build: !reset null }`).join('\n')}\n`, { mode: 0o600 });
  const originalResolved = await command(docker, ['compose', '--project-name', project, '--project-directory', path.dirname(composeFile), '--env-file', envFile, '-f', selectedCompose, '-f', seal, '--profile', '*', 'config', '--format', 'json']);
  const originalConfiguration = JSON.parse(originalResolved);
  evidence.canonicalReleaseConfiguration = verifyResolvedReleaseConfiguration(originalConfiguration, lock);
  serviceOverrides['twin-auth'].command = [...originalConfiguration.services['twin-auth'].command, '--provider-ca-file=/local-trust/ca.pem'];
  evidence.resolvedBaseComposeSha256 = sha(originalResolved);
  serviceOverrides['local-fixture'] = { image: lock.images.node, command: ['node', '/local/identity-and-tls.mjs'], environment: { ORPHIC_LOCAL_FIXTURE: 'synthetic-only', LOCAL_TLS_PORT: String(port), LOCAL_PUBLIC_ORIGIN: origin }, volumes: [{ type: 'bind', source: mountedHelpers, target: '/local', read_only: true }, { type: 'bind', source: tls, target: '/local-tls', read_only: true }], secrets: ['twin_oidc_client_secret'], networks: { edge: { aliases: ['orphic-stack.test'] } }, ports: [`127.0.0.1:${port}:${port}`], read_only: true, tmpfs: ['/tmp'], cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], mem_limit: '256m', cpus: 0.5, pids_limit: 64 };
  serviceOverrides['local-inspect'] = { image: lock.images.node, profiles: ['local-inspection'], environment: { ORPHIC_LOCAL_FIXTURE: 'synthetic-only' }, command: ['node', '/local/inspect-storage.mjs'], volumes: [{ type: 'bind', source: mountedHelpers, target: '/local', read_only: true }, 'pilot-journal:/journal:ro'], secrets: ['postgres_admin_url', 'object_access_key', 'object_secret_key', 'object_encryption_key', 'image_alert_controller_token', 'image_alert_receiver_token', 'image_alert_foreign_token'], networks: ['backend'], read_only: true, tmpfs: ['/tmp'], cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], mem_limit: '256m', cpus: 0.5, pids_limit: 64 };
  const lines = [`name: ${project}`, 'services:'];
  for (const [name, body] of Object.entries(serviceOverrides)) {
    lines.push(`  ${name}:`);
    for (const [key, value] of Object.entries(body)) lines.push(`    ${key}: ${JSON.stringify(value)}`);
    // Compose requires a reset tag to remove inherited builds, including for
    // vendor-only services. Emit it independently of per-service field updates.
    if (Object.hasOwn(RELEASE_SERVICES, name)) lines.push('    build: !reset null');
    if (['app', 'reviewer', 'twin', 'minio'].includes(name)) lines.push('    ports: !override []');
  }
  lines.push('secrets:'); for (const name of secretNames) lines.push(`  ${name}:`, `    file: ${JSON.stringify(path.join(secrets, name))}`);
  override = path.join(directory, 'local.override.yml'); await writeFile(override, lines.join('\n') + '\n', { mode: 0o600 });
  // Inspect every declared binding, including inactive backup/restore profiles.
  // Execution uses the explicit storage, inspection and workflow profiles.
  const resolved = await command(docker, [...composeArgs([]), '--profile', '*', 'config', '--format', 'json']); configurationDigest = sha(resolved); const configuration = JSON.parse(resolved);
  evidence.configurationScope = { inspectedProfiles: 'all', executionProfiles: ['local-object-storage', 'local-inspection', 'workflow-local', 'acquisition-local'], lockedServiceBindings: Object.keys(RELEASE_SERVICES).length, lockedArtifactRoles: lockedNames.length };
  evidence.configuredServiceImages = Object.fromEntries(Object.entries(configuration.services).map(([name, service]: [string, LiveValue]) => [name, service.image]));
  for (const [name, image] of Object.entries(RELEASE_SERVICES) as [string, string][]) { assert.equal(configuration.services[name].image, lock.images[image], `Every declared service must use its locked image: ${name}`); assert.equal(configuration.services[name].build, undefined); }
  for (const runtime of ['node', 'python', 'rust', 'julia']) { const kernel = configuration.services[`kernel-${runtime}`]; assert.equal(kernel.network_mode, 'none'); assert.equal(kernel.secrets, undefined); assert.equal(kernel.read_only, true); assert.equal(kernel.image, lock.images[runtime]); }
  assert.equal(configuration.services.app.image, lock.images.app); assert.equal(configuration.services.twin.image, lock.images.twin);
  for (const service of ['app', 'reviewer', 'twin', 'minio', 'postgres']) assert.ok(!configuration.services[service].ports?.length, `${service} cannot publish a host port`);
  check('Generated local override preserves production identities, isolated executors and private service ports');
  const dockerStorage = JSON.parse(await command(docker, ['info', '--format', '{{json .}}']));
  if (dockerStorage.Driver === 'vfs') {
    const peakServices = ['app', 'reviewer', 'twin', 'worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'kernel-node', 'kernel-python', 'kernel-rust', 'kernel-julia', 'outbox', 'workflow-controller', 'acquisition-controller', 'local-fixture', 'local-inspect', 'kernel-socket-init', 'journal-init', 'postgres', 'postgres-role-reconcile', 'minio', 'twin-auth', 'twin-auth-session'];
    const sizes = new Map<string, number>(); let estimatedContainerCopiesBytes = 0;
    for (const name of peakServices) { const image = configuration.services[name].image; if (!sizes.has(image)) sizes.set(image, JSON.parse(await command(docker, ['image', 'inspect', image]))[0].Size); estimatedContainerCopiesBytes += sizes.get(image)!; }
    const fs = await statfs(dockerStorage.DockerRootDir); const availableBytes = fs.bavail * fs.bsize;
    const requiredBytes = Math.ceil(estimatedContainerCopiesBytes * 1.40 + 512 * 1024 * 1024);
    evidence.capacityPreflight = { driver: 'vfs', availableBytes, estimatedContainerCopiesBytes, requiredBytes };
    assert.ok(availableBytes >= requiredBytes, `VFS full-stack rehearsal requires approximately ${requiredBytes} free bytes; observed ${availableBytes}. No stack resources were created.`);
  }
  await chmod(caFile, 0o444); const ca = await readFile(caFile, 'utf8'); evidence.localCaSha256 = sha(ca); evidence.localOrigin = origin;
  resourcesMayExist = true;
  await compose(['up', '-d', '--no-build', 'postgres', 'minio', 'local-fixture', 'twin-auth-session']); await healthy('postgres'); await healthy('minio'); await healthy('twin-auth-session');
  await waitFor('TLS fixture', async () => { try { return (await tlsCall(origin, ca, '/local-fixture/health')).status === 200; } catch { return false; } });
  await compose(['up', '-d', '--no-build', 'postgres-role-reconcile']); await waitFor('role reconciliation', async () => { const s = (await inspect('postgres-role-reconcile')).State; if (s.Status === 'exited' && s.ExitCode !== 0) throw new Error('Role reconciliation failed'); return s.Status === 'exited' && s.ExitCode === 0; });
  await compose(['run', '--rm', '--no-deps', 'minio-init']); const installed = JSON.parse(await compose(['run', '--rm', '--no-deps', 'install'])); assertExactCatalogRows(installed.registered, sourceCatalog.map((spec: LiveValue) => ({ id: spec.id, version: spec.version, runtime: spec.runtime, imageDigest: lock.images[spec.runtime] })), ['id', 'version', 'runtime', 'imageDigest'], 'Installed worker catalog'); assert.equal(installed.version, SCALE_SCHEMA_VERSION, "The application and qualification driver must declare the same schema version."); evidence.installedSchema = installed.version; evidence.catalogCount = installed.registered.length;
  check('Actual pinned PostgreSQL/S3 services install the complete implementation catalog with locked runtime identities');
  if (evidence.capacityPreflight) { const fs = await statfs(dockerStorage.DockerRootDir); const availableBytes = fs.bavail * fs.bsize; const initial = evidence.capacityPreflight as LiveValue; const requiredRemainingBytes = Math.ceil(initial.estimatedContainerCopiesBytes * 1.35); evidence.capacityBeforeSupervisors = { availableBytes, requiredRemainingBytes }; assert.ok(availableBytes >= requiredRemainingBytes, 'VFS free capacity changed during installation; full service creation withheld.'); }
  await compose(['up', '-d', '--no-build', 'app', 'reviewer', 'kernel-node', 'kernel-python', 'kernel-rust', 'kernel-julia', 'worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'outbox', 'twin-auth', 'twin']);
  for (const service of ['app', 'reviewer', 'kernel-node', 'kernel-python', 'kernel-rust', 'kernel-julia', 'twin']) await healthy(service);
  for (const service of ['worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'outbox', 'twin-auth']) { const state = await inspect(service); assert.equal(state.State.Running, true); assert.equal(state.RestartCount, 0); }
  assert.equal((await tlsCall(origin, ca, '/health')).status, 200); check('Four supervised executor pairs, outbox, API/reviewer, twin and real session gateway are healthy');
  const unauthenticated = await tlsCall(origin, ca, '/api/pilot/instruments', 'GET', { 'x-tenant-id': 'pilot-huron-south', 'x-read-purpose': 'instrumentation-catalog-inspection', Authorization: 'Bearer attacker-controlled' }); assert.equal(unauthenticated.status, 401);
  const publicAuth = await tlsCall(origin, ca, '/oauth2/auth'); assert.equal(publicAuth.status, 404);
  // The pinned gateway returns 500 for undecodable state before checking CSRF.
  // Exercise missing CSRF custody with a genuine authorization response instead.
  const malformed = await tlsCall(origin, ca, '/oauth2/callback?code=invalid&state=invalid'); assert.equal(malformed.status, 500);
  const beforeCsrf = JSON.parse((await tlsCall(origin, ca, '/local-fixture/counters')).body); assert.equal(typeof beforeCsrf.token, 'number');
  const authorizationResponse = async () => {
    const start = await tlsCall(origin, ca, '/oauth2/start?rd=%2F'); assert.equal(start.status, 302);
    const authorization = new URL(start.headers.location, origin); assert.equal(authorization.origin, origin); assert.equal(authorization.pathname, '/oidc/authorize');
    for (const name of ['state', 'nonce', 'code_challenge']) { const value = authorization.searchParams.get(name); assert.ok(value); secretValues.push(value); }
    const csrfCookie = (start.headers['set-cookie'] || []).map((value: string) => value.split(';')[0]).join('; '); assert.ok(csrfCookie); secretValues.push(csrfCookie);
    const authorized = await tlsCall(origin, ca, `${authorization.pathname}${authorization.search}`); assert.equal(authorized.status, 302);
    const callback = new URL(authorized.headers.location, origin); assert.equal(callback.origin, origin); assert.equal(callback.pathname, '/oauth2/callback');
    const code = callback.searchParams.get('code'); assert.ok(code); secretValues.push(code);
    return { path: `${callback.pathname}${callback.search}`, csrfCookie };
  };
  // No cookie jar is used by tlsCall: deliberately discard the CSRF cookie.
  const missingCsrf = await authorizationResponse(); const noCsrf = await tlsCall(origin, ca, missingCsrf.path); assert.equal(noCsrf.status, 403);
  assert.ok(!(noCsrf.headers['set-cookie'] || []).some((value: string) => /^__Host-orphic_twin_session=[^;]/.test(value)), 'A callback without CSRF custody must not issue an authenticated session.');
  const afterCsrf = JSON.parse((await tlsCall(origin, ca, '/local-fixture/counters')).body); assert.equal(afterCsrf.token, beforeCsrf.token, 'Missing CSRF custody must be rejected before code redemption.');
  evidence.gatewayDenials = { forgedNoCookie: unauthenticated.status, publicAuth: publicAuth.status, malformedState: malformed.status, genuineCallbackWithoutCsrf: noCsrf.status, noCsrfCodeRedemptions: afterCsrf.token - beforeCsrf.token, upstreamMalformedStateConvention: 'The pinned OAuth2 Proxy decodeState returns 500; distinct from its missing-CSRF 403 boundary' };
  check('No-cookie forged identity, public OAuth auth endpoint and genuine callback without CSRF custody are refused before code redemption');
  assert.equal((await tlsCall(origin, ca, '/local-fixture/nonce-mismatch-once', 'POST')).status, 200);
  const wrongNonce = await authorizationResponse(); const rejectedNonce = await tlsCall(origin, ca, wrongNonce.path, 'GET', { cookie: wrongNonce.csrfCookie }); assert.equal(rejectedNonce.status, 403);
  assert.ok(!(rejectedNonce.headers['set-cookie'] || []).some((value: string) => /^__Host-orphic_twin_session=[^;]/.test(value)), 'A correctly signed ID token with the wrong nonce must not issue an authenticated session.');
  const afterNonce = JSON.parse((await tlsCall(origin, ca, '/local-fixture/counters')).body); assert.equal(afterNonce.token, afterCsrf.token + 1); assert.equal(afterNonce.mismatchedNonceTokens, 1);
  evidence.nonceEnforcement = { status: rejectedNonce.status, codeRedemptions: afterNonce.token - afterCsrf.token, correctlySignedWrongNonceTokens: afterNonce.mismatchedNonceTokens, authenticatedSessionIssued: false };
  check('Actual gateway rejects a correctly signed wrong-nonce ID token after a valid CSRF and PKCE exchange');
  const validAuthorization = await authorizationResponse(); const validCallback = await tlsCall(origin, ca, validAuthorization.path, 'GET', { cookie: validAuthorization.csrfCookie });
  evidence.validCallback = { status: validCallback.status, cookies: (validCallback.headers['set-cookie'] || []).map(cookieMetadata) }; assert.equal(validCallback.status, 302);
  const validSessionCookie = (validCallback.headers['set-cookie'] || []).find((value: string) => /^__Host-orphic_twin_session=[^;]/.test(value))?.split(';')[0]; assert.ok(validSessionCookie, 'A valid callback must issue its host session cookie.'); secretValues.push(validSessionCookie);
  const validSessionRead = await tlsCall(origin, ca, '/api/pilot/instruments', 'GET', { cookie: validSessionCookie, 'x-tenant-id': 'pilot-huron-south', 'x-read-purpose': 'instrumentation-catalog-inspection' });
  evidence.validSessionRead = { status: validSessionRead.status }; assert.equal(validSessionRead.status, 200, 'The issued host cookie must authenticate an immediate governed API read.'); check('A valid TLS/CSRF/PKCE/nonce callback issues a session that authenticates its immediate API read');
  const moduleName = process.env.ORPHIC_BROWSER_MODULE || '/tmp/orphic-read-browser/node_modules/playwright-core/index.mjs';
  const driver = await import(path.isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName);
  browser = await driver.chromium.launch({ executablePath: process.env.ORPHIC_CHROMIUM || '/usr/bin/chromium', headless: true, env: { ...process.env, HOME: home }, args: ['--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP orphic-stack.test 127.0.0.1', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); browserVersion = await browser.version();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true }); browserContext = context;
  responseCapture = await installBrowserResponseCapture(context, origin); const originalResponseJson = responseCapture.json;
  const page = await context.newPage(); page.setDefaultTimeout(20_000); page.on('pageerror', (error: Error) => pageErrors.push(error.message));
  const cookieDiagnostics: unknown[] = []; evidence.browserCookieDiagnostics = cookieDiagnostics;
  const network = await context.newCDPSession(page); await network.send('Network.enable');
  network.on('Network.responseReceivedExtraInfo', (event: LiveValue) => {
    if (cookieDiagnostics.length >= 100) return;
    const header = Object.entries(event.headers || {}).find(([name]) => name.toLowerCase() === 'set-cookie')?.[1];
    const cookies = String(header || '').split('\n').filter(Boolean).map(cookieMetadata);
    const blocked = (event.blockedCookies || []).map((entry: LiveValue) => ({ cookie: cookieMetadata(entry.cookieLine || ''), reasons: entry.blockedReasons }));
    if (cookies.length || blocked.length) cookieDiagnostics.push({ status: event.statusCode, cookies, blocked });
  });
  const privacyFailures: string[] = []; page.on('response', (response: LiveValue) => { void (async () => { const url = new URL(response.url()); if (url.origin !== origin) privacyFailures.push('unexpected outbound origin'); requests.push({ method: response.request().method(), path: url.pathname, status: response.status() }); const headers = await response.allHeaders(); for (const name of ['authorization', 'proxy-authorization', 'x-auth-request-access-token', 'x-forwarded-access-token', 'x-auth-request-authorization', 'x-forwarded-authorization']) if (headers[name]) privacyFailures.push(`credential response header ${name}`); })(); });
  await page.goto(`${origin}/oauth2/start?rd=${encodeURIComponent('/?tenant=pilot-huron-south')}`); await page.waitForURL((url: URL) => url.pathname === '/');
  await page.getByRole('heading', { name: 'Control panel', exact: true }).waitFor();
  const cookies = await context.cookies(origin), session = cookies.find((cookie: LiveValue) => cookie.name === '__Host-orphic_twin_session'); assert.ok(session); assert.equal(session.secure, true); assert.equal(session.httpOnly, true); assert.equal(session.path, '/'); assert.equal(session.sameSite, 'Lax'); assert.ok(!session.value.startsWith('eyJ'));
  assert.equal(await page.evaluate(() => document.cookie.includes('__Host-orphic_twin_session')), false); check('Actual PKCE authorization/callback establishes a Secure HttpOnly host session through trusted local TLS');
  const cookieHeader = cookies.map((cookie: LiveValue) => `${cookie.name}=${cookie.value}`).join('; '); secretValues.push(cookieHeader, session.value);
  const badOrigin = await tlsCall(origin, ca, '/api/pilot/observations', 'POST', { cookie: cookieHeader, origin: 'https://attacker.test', 'content-type': 'application/json' }, '{}'); assert.equal(badOrigin.status, 403);
  assert.equal((await tlsCall(origin, ca, '/api/pilot/observations', 'POST', { cookie: cookieHeader, 'content-type': 'application/json' }, '{}')).status, 403);
  assert.equal((await tlsCall(origin, ca, '/api/pilot/observations', 'POST', { cookie: cookieHeader, origin, 'content-type': 'text/plain' }, '{}')).status, 415); check('Cookie-authenticated writes reject missing/foreign origin and non-JSON content');
  const read = async () => JSON.parse(await page.getByLabel('Exact response JSON', { exact: true }).innerText());
  const run = async (text: string, route?: string, status = 200) => { await page.getByLabel('Query or application command', { exact: true }).fill(text); const waiting = route ? page.waitForResponse((r: LiveValue) => new URL(r.url()).pathname === route && r.status() === status) : null; await page.getByRole('button', { name: 'Run', exact: true }).click(); const response = waiting ? await waiting : null; await page.waitForFunction(() => !(document.querySelector('.os-command-form button') as HTMLButtonElement)?.disabled); return response; };
  const stage = async (target: string, body: unknown, status = 201) => {
    await page.locator('nav [data-view="operations"]').click();
    if (!await page.locator('.os-editor').evaluate((node: HTMLDetailsElement) => node.open)) await page.locator('.os-editor summary').click();
    await page.getByLabel('Request target', { exact: true }).selectOption(target);
    await page.getByLabel('Exact request JSON', { exact: true }).fill(JSON.stringify(body));
    if (!await page.locator('.os-editor').evaluate((node: HTMLDetailsElement) => node.open)) await page.locator('.os-editor summary').click();
    await page.getByRole('button', { name: 'Review exact request…', exact: true }).click();
    const route = target === 'observation' ? '/api/pilot/observations' : target === 'package' ? '/api/pilot/packages' : target === 'workflow' ? '/api/pilot/workflows' : `/api/pilot/${target}`;
    const waiting = page.waitForResponse((response: LiveValue) => new URL(response.url()).pathname === route && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Confirm this exact request', exact: true }).click();
    const response = await waiting;
    if (response.status() !== status) {
      let detail = 'Response body unavailable; status and request remain retained.';
      try { detail = await response.text(); } catch { /* Preserve the actual status failure when Chromium evicts body data. */ }
      assert.equal(response.status(), status, `Stage ${target}: ${detail}`);
    }
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.waitForFunction(() => !(document.querySelector('.os-command-form button') as HTMLButtonElement)?.disabled);
    return read();
  };
  const browserFetch = async (route: string, purpose: string, method = 'GET', body?: unknown) => page.evaluate(async (input: LiveValue) => { const response = await fetch(input.route, { method: input.method, credentials: 'same-origin', headers: { 'x-tenant-id': 'pilot-huron-south', 'x-read-purpose': input.purpose, ...(input.body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }) }); return { status: response.status, headers: Object.fromEntries(response.headers), value: await response.json() }; }, { route, purpose, method, body });
  await run('catalog', '/api/pilot/instruments'); const catalog = await read(); assertExactCatalogRows(catalog.transformations, sourceCatalog, ['id', 'version', 'runtime', 'sourceDigest'], 'Presented method catalog'); assertExactCatalogRows(catalog.capabilities.definitions, capabilityCatalog(sourceCatalog).definitions, ['id', 'version', 'definitionDigest'], 'Presented capability catalog'); evidence.capabilityDefinitionCount = catalog.capabilities.definitions.length; check('Built control panel reads the complete implementation and capability catalogs through its cookie gateway');
  const item = operationsRehearsalCases().find((entry: { transformationId: string }) => entry.transformationId === 'acquisition.extract-usgs')!; const payload = structuredClone(item.payload) as LiveValue;
  const sourceId = payload.inputObservationIds[0]; const partial = { id: sourceId, tenantId: 'pilot-huron-south', synthetic: true, partial: true, zero: 0, unknown: null, coverage: { status: 'partial', fraction: 0.25 }, valid: { from: '2026-10-27T12:00:00.000Z', to: '2026-10-27T13:00:00.000Z' }, conflictsWith: ['synthetic-competing-capture'], rawDocumentJson: payload.rawDocumentJson };
  const retained = await stage('observation', { observation: partial }); assert.equal(retained.standing, 'UNADMITTED'); const reference = { observationId: retained.observationId, observationDigest: retained.observationDigest };
  await run(`observation ${reference.observationId} ${reference.observationDigest}`, '/api/pilot/observations'); assert.deepEqual((await read()).observation, partial); check('Panel retains and reads exact encrypted partial observation with zero, null, interval and conflict lineage');
  const request = await stage('observation', { observation: createOperationsRequestObservation('local-stack-request', 'pilot-huron-south', payload) });
  const spec = catalog.transformations.find((entry: LiveValue) => entry.id === item.transformationId); assert.ok(spec); assert.equal(installed.registered.find((entry: LiveValue) => entry.id === spec.id && entry.version === spec.version)?.imageDigest, lock.images.node, 'Actual installed worker binding must match the immutable Node image.');
  const submission = { contractId: spec.id, contractVersion: spec.version, idempotencyKey: `local-stack-${project}`, payload, sourceEvidence: [reference], requestEvidence: { observationId: request.observationId, observationDigest: request.observationDigest } };
  const submitted = await stage('compute', submission, 202); const jobId = submitted.job.id; assert.match(jobId, /^[a-zA-Z0-9_-]{1,256}$/);
  let completed: LiveValue;
  await waitFor('actual supervised Node result', async () => { const response = await browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(jobId)}`, 'compute-status'); assert.equal(response.status, 200); completed = response.value; if (completed.job.state === 'dead-letter') throw new Error('Supervised Node job dead-lettered'); return completed.job.state === 'succeeded'; });
  const completedResult = await browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(jobId)}&include=result`, 'compute-result-inspection'); assert.equal(completedResult.status, 200); completed = completedResult.value;
  assert.equal(completed.result.admission, 'UNADMITTED'); assert.equal(completed.result.imageDigest, lock.images.node); check('Browser request executes through real queue, Node supervisor/RPC, isolated executor and encrypted retained result');
  await run(`result ${jobId}`, '/api/pilot/compute');
  await page.getByRole('button', { name: 'Review fresh export…', exact: true }).click(); await page.getByRole('dialog').waitFor(); const exportResponse = page.waitForResponse((r: LiveValue) => new URL(r.url()).pathname === '/api/pilot/read' && r.status() === 200).then(async (r: LiveValue) => ({ headers: r.headers(), body: await originalResponseJson(r) })); const download = page.waitForEvent('download'); void exportResponse.catch(() => {}); void download.catch(() => {}); await page.getByRole('button', { name: 'Confirm this exact request', exact: true }).click(); const exported = await exportResponse, file = await download; assert.equal(await file.failure(), null); assert.deepEqual(JSON.parse(await readFile(await file.path(), 'utf8')), exported.body); assert.equal(exported.headers['x-read-surface'], 'export'); assert.notEqual(exported.headers['x-read-receipt-hash'], exported.headers['x-source-read-receipt-hash']); check('Actual panel download reopens the exact result with fresh source and export custody');
  const dossier = await stage('package', { operation: 'create', draft: { id: 'local-stack-dossier', version: '1', members: [{ id: 'evidence', dependsOn: [], source: { kind: 'observation', ...reference } }, { id: 'estimate', dependsOn: ['evidence'], source: { kind: 'compute-result', jobId, outputDigest: completed.job.outputDigest } }] } }); assert.equal(dossier.package.members.length, 2);
  const grant = await stage('package', { operation: 'propose-grant', draft: { id: 'local-stack-grant', packageId: 'local-stack-dossier', version: '1', recipientId: 'local-stack-operator', purpose: 'synthetic-local-stack', expiresAt: new Date(Date.now() + 600_000).toISOString(), evidence: reference } }); assert.equal(grant.deliveryAuthorized, false);
  const deliveryRoute = '/api/pilot/packages?mode=delivery&grantId=local-stack-grant&deliveryId=local-stack-delivery'; assert.equal((await browserFetch(deliveryRoute, 'synthetic-local-stack')).status, 403);
  for (const kind of PILOT_APPROVALS) await stage('review', { operation: 'review', actionDigest: grant.action.actionDigest, kind, decision: 'APPROVED', evidenceDigest: reference.observationDigest.slice(7), expiresAt: new Date(Date.now() + 300_000).toISOString() });
  const delivery = await browserFetch(deliveryRoute, 'synthetic-local-stack'); assert.equal(delivery.status, 200); assert.equal(delivery.value.bundle.artifacts.length, 2); assert.equal(delivery.value.receipt.recipientId, 'local-stack-operator'); check('Separate reviewer service gates a synthetic exact-action dossier delivery');
  await waitFor('outbox publication', async () => (await sql(`SELECT json_build_object('n',count(*)) FROM scale_runtime.compute_outbox WHERE job_id='${jobId}' AND published_at IS NOT NULL`)).n === 1);
  evidence.firstJob = JSON.parse(await compose(['run', '--rm', '--no-deps', 'local-inspect', 'node', '/local/inspect-storage.mjs', jobId])); check('Read-only probe verifies AES-GCM bytes, exact result digest and one outbox/journal publication');
  // Freeze only this project's executor before queueing, then kill only its
  // supervisor. The committed lease must expire; no test SQL changes job state.
  await command(docker, ['pause', await container('kernel-node')]);
  const retrySubmission = { ...submission, idempotencyKey: `local-stack-fault-${project}` }; const queued = await browserFetch('/api/pilot/compute', '', 'POST', retrySubmission); assert.equal(queued.status, 202); const retryId = queued.value.job.id; assert.match(retryId, /^[a-zA-Z0-9_-]{1,256}$/);
  await waitFor('leased attempt while executor paused', async () => (await sql(`SELECT row_to_json(v) FROM (SELECT state,attempt FROM scale_runtime.compute_job WHERE id='${retryId}') v`)).state === 'leased');
  const workerBefore = await inspect('worker-node'); assert.equal(workerBefore.Image, lock.images.node);
  await waitFor('supervisor startup monitoring active', async () => Date.now() - Date.parse(workerBefore.State.StartedAt) >= 11_000, 30_000);
  // Docker kill is an operator stop and suppresses restart policies. Crash the
  // one matching Node supervisor inside this project's own container instead.
  const crashProgram = String.raw`const fs=require('node:fs');
const matches=fs.readdirSync('/proc').filter(value=>/^[0-9]+$/.test(value)&&Number(value)>1&&Number(value)!==process.pid).map(Number).filter(pid=>{
  try { const argv=fs.readFileSync('/proc/'+pid+'/cmdline','utf8').split(String.fromCharCode(0)); return (argv[0]==='node'||argv[0].endsWith('/node'))&&(argv.includes('scripts/run-pilot-worker.ts')||argv.includes('/app/scripts/run-pilot-worker.ts')); } catch { return false; }
});
if(matches.length!==1)throw Error('Expected exactly one owned Node supervisor');
fs.writeSync(1,JSON.stringify({contract:'orphic.owned-supervisor-crash.v1',targetPid:matches[0],signal:'SIGKILL'})+'\n');
process.kill(matches[0],'SIGKILL');`;
  let crashStdout = '', crashExitCode = 0;
  try {
    crashStdout = (await producerCommands.run(docker, ['--host=unix:///var/run/docker.sock', 'exec', '--user', '10001:10001', workerBefore.Id, 'node', '-e', crashProgram], { timeoutMs: 15_000, maxBufferBytes: 64 * 1024, env: localDockerEnvironment({ ...process.env, ...interpolationEnvironment }), signal: cancellation.signal })).stdout.toString('utf8');
  } catch (error: LiveValue) {
    // The container's init exits with its crashed child and may terminate this
    // temporary exec helper too. Accept that code only with its prior proof;
    // an observed automatic restart is still mandatory below.
    if (error.code !== 137 || !Buffer.isBuffer(error.stdout) || error.ownedProcessesQuiesced !== true) throw error;
    crashExitCode = 137; crashStdout = error.stdout.toString('utf8');
  }
  const crashProof = JSON.parse(crashStdout.trim()); assert.equal(crashProof.contract, 'orphic.owned-supervisor-crash.v1'); assert.equal(crashProof.signal, 'SIGKILL'); assert.ok(Number.isInteger(crashProof.targetPid) && crashProof.targetPid > 1);
  evidence.supervisorCrash = { ...crashProof, helperExitCode: crashExitCode, image: workerBefore.Image, restartCountBefore: workerBefore.RestartCount };
  await command(docker, ['unpause', await container('kernel-node')]); await compose(['restart', '-t', '1', 'kernel-node']);
  await healthy('kernel-node'); await waitFor('supervisor restarted', async () => (await inspect('worker-node')).RestartCount > workerBefore.RestartCount);
  let recovered: LiveValue; await waitFor('expired lease recovered after supervisor/executor fault', async () => { const response = await browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(retryId)}`, 'compute-status'); assert.equal(response.status, 200); recovered = response.value; if (recovered.job.state === 'dead-letter') throw new Error('Fault rehearsal dead-lettered'); return recovered.job.state === 'succeeded'; }, 120_000);
  assert.ok(recovered.job.attempt >= 2); const recoveredResult = await browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(retryId)}&include=result`, 'compute-result-inspection'); assert.equal(recoveredResult.status, 200); await waitFor('recovered outbox publication', async () => (await sql(`SELECT json_build_object('n',count(*)) FROM scale_runtime.compute_outbox WHERE job_id='${retryId}' AND published_at IS NOT NULL`)).n === 1); evidence.recoveredJob = JSON.parse(await compose(['run', '--rm', '--no-deps', 'local-inspect', 'node', '/local/inspect-storage.mjs', retryId])); check('Real supervisor/executor interruption recovers through lease expiry and publishes one fenced successful result');
  const duplicate = await browserFetch('/api/pilot/compute', '', 'POST', retrySubmission); assert.equal(duplicate.status, 200); assert.equal(duplicate.value.duplicate, true); assert.equal(duplicate.value.job.id, retryId); check('Retrying the same browser request returns its durable idempotent job');
  evidence.advancedMethods = await rehearseAdvancedMethods({ sourceCustody, page, originalResponseJson, images: lock.images, registered: installed.registered, stage, command: run, waitFor, check });
  const startScopedController = async (service: 'workflow-controller' | 'acquisition-controller') => {
    const declared = configuration.services[service];
    assert.equal(declared.image, lock.images.node); assert.equal(declared.environment[service === 'workflow-controller' ? 'PILOT_WORKFLOW_API' : 'PILOT_ACQUISITION_API'], `http://app:4317/api/pilot/${service === 'workflow-controller' ? 'workflows' : 'acquisition'}`);
    assert.deepEqual(declared.secrets.map((entry: LiveValue) => entry.source), [service === 'workflow-controller' ? 'workflow_controller_token' : 'acquisition_controller_token']);
    // Refresh before this first mount: preparation time must not consume the
    // application's fixed15-minute token-age allowance. No auth rule is widened.
    const tokenName = service === 'workflow-controller' ? 'workflow_controller_token' : 'acquisition_controller_token';
    await chmod(path.join(secrets, tokenName), 0o600); await putSecret(tokenName, issueControllerToken(service));
    await compose(['up', '-d', '--no-build', '--no-deps', service]); await healthy(service);
    const actual = await inspect(service); assert.equal(actual.Image, lock.images.node); assert.equal(actual.State.Running, true); assert.equal(actual.RestartCount, 0); assert.equal(actual.HostConfig.ReadonlyRootfs, true);
    assert.ok(!actual.Config.Env.some((value: string) => /(?:DATABASE|OBJECT_|OIDC|SECRET|PASSWORD)/i.test(value)));
    const mounts = actual.Mounts.filter((mount: LiveValue) => mount.Destination.startsWith('/run/secrets/'));
    assert.equal(mounts.length, 1); assert.equal(mounts[0].Destination, `/run/secrets/${service === 'workflow-controller' ? 'workflow_controller_token' : 'acquisition_controller_token'}`); assert.equal(mounts[0].RW, false);
    check(`Actual ${service}: locked Node image, private governed API, one scoped service token and no storage credentials`);
  };
  evidence.acquisitionWorkflow = await rehearseAcquisition({ sourceCustody, page, originalResponseJson, images: lock.images, catalog, registered: installed.registered, stage, command: run, browserFetch, waitFor, check, startController: () => startScopedController('acquisition-controller'), inspectStorage: async (id, refs) => JSON.parse(await compose(['run', '--rm', '--no-deps', 'local-inspect', 'node', '--import', 'tsx', '/local/inspect-storage.mjs', id, JSON.stringify(refs)])) });
  evidence.corridorWorkflow = await rehearseCorridorWorkflow({ sourceCustody, page, originalResponseJson, images: lock.images, catalog, registered: installed.registered, stage, command: run, browserFetch, waitFor, check, startController: () => startScopedController('workflow-controller') });
  // Refresh private service files after the scientific workloads; token age
  // remains bounded by the application's normal verifier. No JWT goes to UI.
  for (const actor of ['controller', 'receiver', 'foreign'] as const) { const name = `image_alert_${actor}_token`; await chmod(path.join(secrets, name), 0o600); await putSecret(name, issueAlertToken(actor)); }
  evidence.alertWorkflow = await rehearseImageAlerts({ sourceCustody, apiImage: lock.images.app, stage, browserFetch, check, serviceCall: async (actor, body) => {
    const file = path.join(mountedHelpers, 'image-alert-request.json');
    await rm(file, { force: true }); await writeFile(file, JSON.stringify(body), { flag: 'wx', mode: 0o444 }); await chmod(file, 0o444);
    try { return JSON.parse(await compose(['run', '--rm', '--no-deps', '-T', 'local-inspect', 'node', '/local/image-alert-client.mjs', actor, '/local/image-alert-request.json'])); }
    finally { await rm(file, { force: true }); }
  } });
  // Backup is meaningful only after every executed result has reached the one
  // durable publisher; a successful child state alone does not establish this.
  await waitFor('all actual result publications before recovery', async () => (await sql("SELECT json_build_object('n',count(*)) FROM scale_runtime.compute_outbox WHERE published_at IS NULL")).n === 0);
  const identities: Record<string, unknown> = {};
  for (const service of ['app', 'reviewer', 'twin', 'worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'kernel-node', 'kernel-python', 'kernel-rust', 'kernel-julia', 'outbox', 'postgres', 'minio', 'twin-auth', 'twin-auth-session', 'workflow-controller', 'acquisition-controller']) { const state = await inspect(service); identities[service] = { imageId: state.Image, running: state.State.Running, restartCount: state.RestartCount, networkMode: state.HostConfig.NetworkMode, readOnly: state.HostConfig.ReadonlyRootfs, pidLimit: state.HostConfig.PidsLimit }; if (service.startsWith('kernel-')) { assert.equal(state.HostConfig.NetworkMode, 'none'); assert.ok(!state.Config.Env.some((value: string) => /(?:DATABASE|OBJECT_|OIDC|TOKEN|SECRET|PASSWORD)/i.test(value))); assert.ok(!state.Mounts.some((mount: LiveValue) => mount.Destination.startsWith('/run/secrets'))); } }
  evidence.serviceIdentities = identities; const counters = await tlsCall(origin, ca, '/local-fixture/counters'); evidence.identityCounters = JSON.parse(counters.body); assert.ok((evidence.identityCounters as LiveValue).token >= 1); assert.ok((evidence.identityCounters as LiveValue).jwks >= 1);
  await pause(200); assert.deepEqual(privacyFailures, []); assert.deepEqual(pageErrors, []); check('Kernel containers retain no storage/identity credentials and browser responses expose no server-side token headers');
  // Stop browser polling before deliberately retiring the source services.
  // Its retained observations describe the live workflow, not this teardown.
  await closeBrowser();
  evidence.backupRecovery = await rehearseImageJobBackupRecovery({ sourceRoot: source, backend, directory, lock, imageLockSha256: imageLockSha256!, sourceCustody, firstJob: evidence.firstJob, recoveredJob: evidence.recoveredJob, compose, command, retireSourceProject, check, dockerProgram: docker, commands: producerCommands, signal: cancellation.signal, recordLifecycle: state => { evidence.recoveryLifecycle = state; } });
} catch (error: LiveValue) {
  failure = redact(String(error?.stack || error)); console.error(failure);
  // Retain bounded service states before removing this disposable project.
  // Never retain environment, raw logs, callback queries or credential bytes.
  const states: Record<string, unknown> = {};
  if (resourcesMayExist) for (const service of ['app', 'reviewer', 'twin', 'twin-auth', 'twin-auth-session', 'postgres', 'minio', 'worker-node', 'worker-python', 'worker-rust', 'worker-julia', 'kernel-node', 'kernel-python', 'kernel-rust', 'kernel-julia', 'outbox']) {
    try { const state = await inspect(service); states[service] = { image: state.Image, status: state.State.Status, exitCode: state.State.ExitCode, restartCount: state.RestartCount, health: state.State.Health?.Status || null }; }
    catch { states[service] = { inspection: 'unavailable' }; }
  }
  evidence.failureServices = states;
}
finally {
  await closeBrowser().catch(() => {});
  cancellation.abort(new Error('Producer entered final cleanup.'));
  let commandsQuiesced = false;
  try { await producerCommands.drain(); commandsQuiesced = true; } catch (error) { failure ||= redact(String(error)); }
  if (commandsQuiesced && !resourcesMayExist) cleanup.composeRemoved = true;
  else if (commandsQuiesced && directory && override) {
    try {
      await retireSourceProject();
    } catch (error) { failure ||= redact(String(error)); }
  }
  if (directory && cleanup.composeRemoved && (!evidence.recoveryLifecycle || (evidence.recoveryLifecycle as LiveValue).resourcesRemoved === true)) { await rm(directory, { recursive: true, force: true }); cleanup.privateDirectoryRemoved = true; }
  const sourceHashes = initialHarnessHashes; const finalHarnessHashes = Object.fromEntries(await Promise.all(harnessFiles.map(async file => [file, sha(await readFile(path.join(root, file)))])));
  if (JSON.stringify(sourceHashes) !== JSON.stringify(finalHarnessHashes)) failure ||= 'Harness source changed during execution; this run cannot qualify the final harness bytes.';
  try {
    assert.ok(sourceCustody, 'A complete rehearsal/application source identity is required.'); verifyRehearsalSource(sourceCustody);
    assert.equal(await command('git', ['rev-parse', 'HEAD'], 10_000, source, true), lock?.source?.commit);
    assert.equal(await command('git', ['status', '--porcelain'], 10_000, source, true), '');
    assert.equal(sha(await readFile(path.join(backend, 'deploy/pilot/image-lock.json'))), imageLockSha256, 'Generated image lock changed during execution.');
    evidence.sourceUnchangedAtCompletion = true;
  } catch (error) { evidence.sourceUnchangedAtCompletion = false; failure ||= redact(String(error)); }
  try { await producerCommands.drain(); evidence.ownedProducerCommandsQuiesced = true; } catch (error) { evidence.ownedProducerCommandsQuiesced = false; cleanup.composeRemoved = false; cleanup.privateDirectoryRemoved = false; failure ||= redact(String(error)); }
  const result = { contract: 'orphic.local-immutable-image-stack-rehearsal.v3', generatedAt, completedAt: new Date().toISOString(), project, sourceCommit: lock?.source?.commit || null, sourceCustody, imageLock: lock, imageLockSha256, resolvedComposeSha256: configurationDigest, sourceHashes, checks, checkCount: checks.length, requests, browserVersion, pageErrors, cleanup, ...evidence, result: failure ? 'failed' : 'passed', failure, limits: ['Synthetic local identity and data only; no hosted provider, Cloudflare IAM or actual commercial rights qualification', 'Rehearsal and image-source commits are separately identified; images remain bound to their original clean application checkout. This run does not qualify a later production setup generator.', 'One operational Node method, six catalog-input methods, the fixed synthetic acquisition controller and the abstract four-stage corridor use actual supervised services; wider model/hardware qualification is separate', 'Synthetic exact-action reviews do not grant production or hardware operating authority', 'No general throughput, soak, GPU, physical-model accuracy or zero-failure guarantee'] };
  const evidencePath = publishReleaseEvidence({ root: backend, release: lock?.release || 'unconfigured', kind: 'local-stack', evidence: result, output, validateSource: () => { if (!failure) { assert.ok(sourceCustody); verifyRehearsalSource(sourceCustody); } } });
  console.log(JSON.stringify({ result: result.result, checks: checks.length, output: evidencePath, cleanup })); if (failure) process.exitCode = 1;
}
