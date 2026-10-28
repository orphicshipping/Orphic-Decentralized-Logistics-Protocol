#!/usr/bin/env node
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGoBinary } from './elf.mjs';

const insist = (condition, message) => { if (!condition) throw new Error(message); };
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const roles = new Set(['object', 'metrics', 'postgres']);

export function localDocker(args, environment = process.env) {
  const env = { ...environment };
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete env[key];
  return { args: ['--host', 'unix:///var/run/docker.sock', ...args], env };
}

function docker(args, allowedFailure = false) {
  const local = localDocker(args);
  const result = spawnSync('docker', local.args, { env: local.env, encoding: 'utf8', timeout: 90_000, maxBuffer: 8 * 1024 * 1024 });
  if (!allowedFailure && (result.error || result.status !== 0)) throw new Error(`Local Docker ${args[0]} failed: ${result.error?.message ?? result.stderr?.slice(0, 1500) ?? result.status}`);
  return result;
}

export function declaredVolumeTmpfs(config) {
  insist(config.Volumes == null || (typeof config.Volumes === 'object' && !Array.isArray(config.Volumes)), 'Malformed image volume declarations');
  const names = Object.keys(config.Volumes ?? {}).sort();
  insist(names.length <= 8, 'Image declares too many data volumes');
  for (const name of names) insist(name.startsWith('/') && name !== '/' && path.posix.normalize(name) === name && !name.split('/').includes('..') && !/[,:\s\0]/u.test(name), 'Unsafe declared image volume path');
  return names.flatMap((name) => ['--tmpfs', `${name}:rw,noexec,nosuid,nodev,size=1m`]);
}

function relativeName(name) {
  return typeof name === 'string' && name.length > 0 && !path.isAbsolute(name) && path.posix.normalize(name) === name && !name.split('/').includes('..') && !/[\\\0\r\n]/u.test(name);
}

function regularFile(root, name) {
  insist(relativeName(name), 'Unsafe retained file path');
  let current = root;
  const parts = name.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    current = path.join(current, parts[i]);
    const info = fs.lstatSync(current);
    insist(!info.isSymbolicLink() && (i === parts.length - 1 ? info.isFile() : info.isDirectory()), 'Retained file path crosses an unexpected type or symlink');
  }
  return current;
}

function read(root, name, maximum = 288 * 1024 * 1024) {
  const fd = fs.openSync(regularFile(root, name), 'r');
  try {
    const size = fs.fstatSync(fd).size;
    insist(Number.isSafeInteger(size) && size >= 0 && size <= maximum, 'Retained/extracted file exceeds its byte bound');
    const bytes = Buffer.alloc(size); let offset = 0;
    while (offset < size) { const count = fs.readSync(fd, bytes, offset, size - offset); insist(count > 0, 'Retained/extracted file truncated during read'); offset += count; }
    insist(fs.readSync(fd, Buffer.alloc(1), 0, 1) === 0, 'Retained/extracted file grew during read');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function json(root, name) { return JSON.parse(read(root, name, 8 * 1024 * 1024)); }

function normalizedModules(modules) {
  return modules.map((entry) => ({ path: entry.Path ?? entry.path, version: entry.Version ?? entry.version, sum: entry.Sum ?? entry.sum })).sort((a, b) => a.path.localeCompare(b.path));
}

export function verifyBinary(bytes, expected) {
  insist(hash(bytes) === expected.sha256, 'Runtime Go executable differs from its exact qualified payload');
  const actual = parseGoBinary(bytes);
  insist(actual.path === expected.buildInfo.Path && actual.goVersion === expected.buildInfo.GoVersion, 'Actual Go executable main/toolchain identity differs');
  insist(actual.settings.CGO_ENABLED === '0' && actual.settings.GOARCH === 'amd64' && actual.settings.GOOS === 'linux', 'Runtime Go executable is not the qualified static Linux AMD64 target');
  insist(JSON.stringify(normalizedModules(actual.modules)) === JSON.stringify(normalizedModules(expected.buildInfo.Deps)), 'Actual linked Go module versions/checksums differ');
  return { path: expected.path, sha256: hash(bytes), goVersion: actual.goVersion, mainPath: actual.path, linkedModules: actual.modules.length, moduleIdentitySha256: hash(JSON.stringify(normalizedModules(actual.modules))), cgoEnabled: '0', elf: actual.elf, vendorVcsModified: expected.buildInfo.Settings?.find((entry) => entry.Key === 'vcs.modified')?.Value === 'true', vcsModifiedDeclaration: actual.settings['vcs.modified'] ?? null, declaredModuleVersion: expected.buildInfo.Main.Version };
}

export function parseApkInventory(bytes) {
  const packages = [];
  for (const paragraph of bytes.toString('utf8').split(/\n\n+/u)) {
    if (!paragraph.trim()) continue;
    const fields = {};
    for (const line of paragraph.split('\n')) if (/^[PVA]:/u.test(line)) {
      insist(fields[line[0]] === undefined, 'Duplicate APK identity field'); fields[line[0]] = line.slice(2);
    }
    insist(fields.P && fields.V && fields.A, 'APK package inventory is malformed');
    packages.push({ name: fields.P, version: fields.V, architecture: fields.A });
  }
  insist(new Set(packages.map((entry) => `${entry.name}:${entry.architecture}`)).size === packages.length, 'APK inventory repeats a package');
  return packages;
}

// Docker's host extractor can restore read-only directory permissions before
// writing children. Keep extraction writable only in this private host workspace;
// neither image permissions nor payload bytes are changed.
export function removeOwnedTree(directory) {
  if (!fs.existsSync(directory)) return;
  function writable(current) {
    const info = fs.lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink()) return;
    fs.chmodSync(current, info.mode | 0o700);
    for (const name of fs.readdirSync(current)) writable(path.join(current, name));
  }
  writable(directory);
  fs.rmSync(directory, { recursive: true, force: true });
}

const COPY_HELPER = fileURLToPath(new URL('./bounded-image-copy.py', import.meta.url));
export function extractCopiedArchive(archive, destination, maximum = 288 * 1024 * 1024, workspace = path.dirname(destination)) {
  const result = spawnSync('python3', [COPY_HELPER, 'extract', '--archive', archive, '--destination', destination, '--maximum', String(maximum), '--workspace', workspace], { encoding: 'utf8', timeout: 90_000, maxBuffer: 65536 });
  insist(result.status === 0, result.stderr?.trim() || 'Bounded copied archive extraction failed');
  return JSON.parse(result.stdout);
}

function boundedCopied(container, source, destination, maximum, workspace) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const result = spawnSync('python3', [COPY_HELPER, 'copy', '--container', container, '--source', source, '--destination', destination, '--maximum', String(maximum), '--workspace', workspace], { encoding: 'utf8', timeout: 90_000, maxBuffer: 65536 });
  insist(result.status === 0, result.stderr?.trim() || 'Bounded local Docker copy failed');
  return JSON.parse(result.stdout);
}

function assertLicenses(extracted, sourceDirectory, role, definition) {
  insist(definition.licenseModuleManifestComplete === true, 'Source license custody is incomplete');
  insist(Array.isArray(definition.licenseFiles) && definition.licenseFiles.length > 0 && definition.licenseFiles.length < 4096, 'Missing license-file census');
  const sourceRoot = path.join(sourceDirectory, 'licenses', role);
  for (const entry of definition.licenseFiles) {
    const bytes = read(extracted, `licenses/${entry.path}`);
    insist(hash(bytes) === entry.sha256 && bytes.equals(read(sourceRoot, entry.path)), 'Original retained license/notice bytes changed');
    insist((fs.statSync(regularFile(extracted, `licenses/${entry.path}`)).mode & 0o444) === 0o444, 'Retained notice is unreadable to the runtime identity');
  }
  const census = json(extracted, 'licenses/modules.json');
  insist(census.contract === 'orphic.vendor-go-license-custody.v1' && census.role === role && census.modules.length > 0, 'Module license custody has an unexpected contract');
  const expectedModules = new Map();
  for (const binary of definition.binaries) for (const entry of binary.buildInfo.Deps) expectedModules.set(`${entry.Path}@${entry.Version}`, entry.Sum);
  insist(census.modules.length === expectedModules.size, 'License custody does not cover every actual linked module');
  for (const entry of census.modules) {
    insist(expectedModules.get(`${entry.path}@${entry.version}`) === entry.sum && entry.notices?.length > 0, 'Module license custody changed module identity or omitted notices');
    for (const notice of entry.notices) insist(hash(read(extracted, `licenses/${notice.path}`)) === notice.sha256, 'Module notice differs from its authenticated source receipt');
  }
  return { files: definition.licenseFiles.length, linkedModuleIdentities: expectedModules.size, censusSha256: hash(read(extracted, 'licenses/modules.json')) };
}

export async function verifyImage({ role, image, sourceDirectory }) {
  insist(roles.has(role) && /^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$/u.test(image), 'Unknown role or unsafe image identity');
  const sourceBytes = read(sourceDirectory, 'provenance.json', 8 * 1024 * 1024);
  const source = JSON.parse(sourceBytes);
  insist(source.contract === 'orphic.auxiliary-runtime-source.v1' && source.platform === 'linux/amd64', 'Unexpected auxiliary source contract');
  const definition = source.roles[role];
  insist(definition && definition.licenseModuleManifestComplete, 'Selected source role is incomplete');
  const inspected = JSON.parse(docker(['image', 'inspect', image]).stdout);
  insist(inspected.length === 1 && /^sha256:[a-f0-9]{64}$/u.test(inspected[0].Id), 'Image does not resolve to one immutable local identity');
  const imageId = inspected[0].Id, config = inspected[0].Config;
  const dataTmpfs = declaredVolumeTmpfs(config);
  insist(JSON.stringify(Object.keys(config.Volumes ?? {}).sort()) === JSON.stringify(definition.volumePaths), 'Runtime image data-volume declarations changed');
  insist((config.User ?? '') === definition.user && JSON.stringify(config.Entrypoint) === JSON.stringify(definition.entrypoint) && JSON.stringify(config.Cmd) === JSON.stringify(definition.command), 'Runtime UID, entrypoint or command defaults changed');
  for (const [key, value] of Object.entries(definition.environment ?? {})) insist(config.Env?.includes(`${key}=${value}`), 'A required original runtime environment default changed');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-services-verify-'));
  const copied = (container, sourcePath, destination, maximum = 16 * 1024 * 1024) => boundedCopied(container, sourcePath, destination, maximum, temporary);
  const prefix = `orphic-services-verify-${randomBytes(9).toString('hex')}`;
  const containers = [];
  const networks = [];
  const ownedVolumes = new Set();
  const mountSnapshots = new Map();
  const inspectOwned = (name) => {
    const result = JSON.parse(docker(['container', 'inspect', name]).stdout)[0];
    for (const mount of result.Mounts ?? []) if (mount.Type === 'volume') { insist(/^[a-f0-9]{64}$/u.test(mount.Name ?? ''), 'Unexpected named volume on owned test container'); ownedVolumes.add(mount.Name); }
    mountSnapshots.set(name, { name, anonymousVolumes: (result.Mounts ?? []).filter((mount) => mount.Type === 'volume').map((mount) => mount.Name), tmpfs: Object.keys(result.HostConfig.Tmpfs ?? {}).sort() });
    return result;
  };
  const run = (entrypoint, args, extra = []) => {
    const name = `${prefix}-${containers.length}`; containers.push(name);
    return docker(['run', '--rm', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', ...dataTmpfs, ...extra, '--entrypoint', entrypoint, imageId, ...args]);
  };
  try {
    const name = `${prefix}-copy`; containers.push(name);
    docker(['create', '--name', name, '--network', 'none', '--read-only', ...dataTmpfs, '--entrypoint', definition.binaries[0].path, imageId]);
    inspectOwned(name);
    const binaries = [];
    for (const binary of definition.binaries) {
      const relative = `payload${binary.path}`;
      copied(name, binary.path, path.join(temporary, relative), binary.bytes ?? 288 * 1024 * 1024);
      binaries.push(verifyBinary(read(temporary, relative), binary));
    }
    for (const asset of definition.assets) {
      const relative = `assets${asset.path}`;
      copied(name, asset.path, path.join(temporary, relative));
      insist(hash(read(temporary, relative)) === asset.sha256, 'An original configuration, binary or OS inventory changed');
    }
    const licenseRoot = role === 'postgres' ? '/usr/local/share/licenses/gosu' : `/usr/local/share/licenses/${role}`;
    copied(name, licenseRoot, path.join(temporary, 'licenses'), 8 * 1024 * 1024);
    const licenses = assertLicenses(temporary, sourceDirectory, role, definition);
    let inventory, runtime;
    if (role === 'postgres') {
      const bytes = read(temporary, 'assets/lib/apk/db/installed');
      const packages = parseApkInventory(bytes);
      insist(packages.length === definition.apkPackageCount, 'Original45-package PostgreSQL APK inventory changed');
      copied(name, '/usr/local/share/orphic/gosu-source.json', path.join(temporary, 'gosu-source.json'));
      copied(name, '/usr/local/share/orphic/gosu-build.json', path.join(temporary, 'gosu-build.json'));
      const build = json(temporary, 'gosu-build.json');
      insist(build.contract === 'orphic.gosu-build.v1' && build.goVersion === 'go1.26.10' && build.cgoEnabled === false && build.version === '1.19' && build.binarySha256 === binaries[0].sha256, 'Gosu build custody differs from its actual executable');
      insist(hash(read(temporary, 'gosu-source.json')) === definition.sourceManifestSha256 && read(temporary, 'gosu-source.json').equals(read(sourceDirectory, 'gosu/source.json')), 'Gosu source custody changed');
      const version = run('/usr/local/bin/gosu', ['--version']).stdout.trim();
      insist(version === '1.19 (go1.26.10 on linux/amd64; gc)', 'Actual gosu CLI version changed');
      const pgVersion = run('/usr/local/bin/postgres', ['--version']).stdout.trim();
      insist(pgVersion === 'postgres (PostgreSQL) 16.15', 'PostgreSQL vendor version changed');
      const uid = run('/usr/local/bin/gosu', ['postgres', '/bin/sh', '-c', 'id -u; id -g; id -G'], ['--cap-add', 'SETUID', '--cap-add', 'SETGID']).stdout.trim();
      insist(uid === '70\n70\n70', 'Actual gosu failed its named PostgreSQL UID/GID drop');
      inventory = { family: 'alpine', version: '3.24.3', packages: packages.length, installedDatabaseSha256: hash(bytes), vendorInventoryUnchanged: true };
      runtime = { gosuVersion: version, postgresVersion: pgVersion, uidDrop: { uid: 70, gid: 70, supplementaryGroups: [70] }, network: 'none', filesystem: 'read-only root; declared data directory replaced by bounded private tmpfs', postgresInitTested: false };
    } else {
      copied(name, '/usr/local/bin/orphic-http-health', path.join(temporary, 'health'));
      copied(name, '/usr/local/share/orphic/health-build.json', path.join(temporary, 'health-build.json'));
      copied(name, '/usr/local/share/licenses/health', path.join(temporary, 'health-licenses'));
      const helper = read(temporary, 'health');
      insist(hash(helper) === source.healthBinarySha256, 'Health helper differs from the exact source-built static payload');
      const build = json(temporary, 'health-build.json');
      insist(build.contract === 'orphic.http-health-build.v1' && build.binarySha256 === hash(helper) && build.sourceSha256 === source.healthSourceSha256 && build.sourceSha256 === hash(read(sourceDirectory, 'health.c')) && build.compilerProfileSha256 === source.healthCompilerProfileSha256 && build.compilerProfileSha256 === hash(read(sourceDirectory, 'health-compiler.json')) && build.static === true && build.compilerVersion === '15.2.0' && build.muslVersion === '1.2.6-r3', 'Health helper source/compiler custody differs');
      for (const notice of source.healthLicenses) insist(hash(read(temporary, `health-licenses/${notice.path}`)) === notice.sha256 && read(temporary, `health-licenses/${notice.path}`).equals(read(sourceDirectory, `licenses/health/${notice.path}`)), 'Static health helper license/notice bytes changed');
      let sourceBuild;
      if (role === 'object') {
        insist(definition.vendorSourceModified === true && definition.sourceBuild?.contract === 'orphic.seaweed-build.v1', 'Internally patched object identity is missing');
        for (const entry of definition.sourceBuild.custodyFiles) {
          const target = path.join(temporary, 'source-build', path.basename(entry.path));
          copied(name, entry.path, target);
          insist(hash(fs.readFileSync(target)) === entry.sha256 && fs.readFileSync(target).equals(read(sourceDirectory, entry.retainedPath)), 'Internal Seaweed source/build/patch/test custody differs');
        }
        const build = json(temporary, 'source-build/seaweed-build.json');
        const internalSource = json(temporary, 'source-build/seaweed-source.json');
        const qualification = json(temporary, 'source-build/seaweed-tests.json');
        insist(build.contract === 'orphic.seaweed-build.v1' && build.version === '4.50-orphic.1' && build.binarySha256 === binaries[0].sha256 && build.goVersion === 'go1.26.10' && build.cgoEnabled === false && build.goamd64 === 'v1' && build.trimpath === true && build.buildvcs === false && build.tags.length === 0 && build.buildMethod === 'verified-official-host-go-sdk' && build.hostApplicationSourceExecuted === false && build.vendorSourceModified === true, 'Internal Seaweed build claims differ from qualified policy');
        insist(build.sourceManifestSha256 === hash(read(temporary, 'source-build/seaweed-source.json')) && build.sourceFileManifestSha256 === hash(read(temporary, 'source-build/seaweed-source-files.sha256')) && build.patchSha256 === hash(read(temporary, 'source-build/seaweed-patch.diff')) && build.sdkArchiveSha256 === 'ccfe7ae822d2c2f41f4fe7c956199967a4dac22d0ee0d2b2bfdb440aab3b20c5' && build.sdkFileManifestSha256 === '432550818391e1c9c5a0635c965855550047c98d4a63f14aade3220532ffbf12' && build.sdkFileCount === 15045, 'Internal Seaweed source/patch/SDK identity changed');
        insist(internalSource.sourceCommit === 'ec8f9793502c59ce3381cc4151bfc0806afd92e8' && internalSource.sourceArchiveSha256 === build.sourceArchiveSha256 && internalSource.patchSha256 === build.patchSha256 && qualification.result === 'passed' && qualification.binarySha256 === binaries[0].sha256 && qualification.joseBeforeAfter.before.result === 'expected_failure' && qualification.joseBeforeAfter.after.result === 'passed', 'Internal Seaweed upstream or regression custody changed');
        const old = json(sourceDirectory, 'seaweed/blocked-vendor.json').vendorRoleDefinition.binaries[0].buildInfo.Deps;
        const actual = definition.binaries[0].buildInfo.Deps;
        insist(old.length === actual.length && actual.length === 243, 'Internal Seaweed linked module count changed');
        const prior = new Map(old.map((entry) => [entry.Path, entry]));
        for (const entry of actual) {
          const previous = prior.get(entry.Path);
          insist(previous, 'Internal Seaweed added an unreviewed linked module');
          if (entry.Path === 'github.com/go-jose/go-jose/v4') insist(previous.Version === 'v4.1.5' && entry.Version === 'v4.1.6' && entry.Sum === 'h1:sNRkftxFJxwsILiQukqp5z83QBSmntVwmgRY7AqBDO4=', 'Internal JOSE dependency repair identity changed');
          else insist(entry.Version === previous.Version && entry.Sum === previous.Sum, 'Internal Seaweed introduced transitive module drift');
        }
        sourceBuild = { method: build.buildMethod, version: build.version, upstreamCommit: internalSource.sourceCommit, sourceManifestSha256: build.sourceManifestSha256, patchSha256: build.patchSha256, sdkArchiveSha256: build.sdkArchiveSha256, onlyLinkedModuleChange: 'github.com/go-jose/go-jose/v4 v4.1.5 -> v4.1.6', otherLinkedModuleChanges: 0, qualifiedBeforeAfterRegression: true, vendorBinaryRetained: false };
      }
      const usageName = `${prefix}-health-usage`; containers.push(usageName);
      const usage = docker(['run', '--name', usageName, '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', definition.user, '--entrypoint', '/usr/local/bin/orphic-http-health', imageId, 'https://example.com'], true);
      insist(usage.status === 64, 'Health helper accepted an arbitrary destination');
      copied(name, '/var/lib/dpkg/status.d', path.join(temporary, 'status.d'), 2 * 1024 * 1024);
      const actual = fs.readdirSync(path.join(temporary, 'status.d')).filter((file) => !file.endsWith('.md5sums')).sort();
      insist(actual.length === source.runtimePackageCount && actual.length === source.runtimeInventory.length, 'Minimal Debian package inventory count changed');
      for (const entry of source.runtimeInventory) insist(hash(read(temporary, `status.d/${entry.path}`)) === entry.sha256, 'Approved Debian package inventory changed');
      inventory = { family: 'debian', version: '13.7', packages: actual.length, inventorySha256: hash(JSON.stringify(source.runtimeInventory)), approvedBase: source.runtimeBase };
      const version = run(definition.binaries[0].path, role === 'object' ? ['version'] : ['--version'], ['--user', definition.user]).stdout.trim();
      insist(version.includes(definition.version), 'Actual vendor CLI version differs');
      runtime = await verifyServiceProfile({ role, imageId, definition, sourceDirectory, temporary, prefix, containers, networks, imageConfig: config, inspectOwned });
      runtime.version = version;
      if (sourceBuild) runtime.sourceBuild = sourceBuild;
      runtime.healthHelper = { sha256: hash(helper), sourceSha256: build.sourceSha256, compilerProfileSha256: build.compilerProfileSha256, arbitraryDestinationRejected: true, originalNoticesVerified: source.healthLicenses.length };
    }
    return { contract: 'orphic.auxiliary-runtime-image.v1', role, imageId, result: 'passed', sourceProvenanceSha256: hash(sourceBytes), vendorReference: definition.vendorReference, vendorSourceModified: definition.vendorSourceModified ?? false, binaries, licenses, assetsVerified: definition.assets.length, inventory, runtime, dockerClient: { host: 'unix:///var/run/docker.sock', inheritedConnectionOverridesRemoved: true }, cleanup: { ownedContainersRemoved: true, privateDirectoryRemoved: true, declaredImageVolumesOverriddenWithTmpfs: Object.keys(config.Volumes ?? {}).sort(), ownedAnonymousVolumesRecorded: [...ownedVolumes], ownedAnonymousVolumesRemoved: true, mountSnapshots: [...mountSnapshots.values()] }, limits: role === 'postgres' ? ['Verifies unchanged vendor bytes/inventory, new gosu source/build/licenses/version and UID drop. Does not initialize PostgreSQL, access an existing database, or qualify the full application.'] : ['Standalone bounded service profile only; full application qualification remains a separate gate.'] };
  } finally {
    const failures = [];
    try {
      for (const name of containers.reverse()) {
        if (docker(['rm', '-f', '--volumes', name], true).status !== 0) {
          const exists = docker(['container', 'inspect', name], true);
          if (exists.status !== 1 || !/No such (?:object|container)/iu.test(exists.stderr)) failures.push(name);
        }
      }
      for (const volume of ownedVolumes) {
        const exists = docker(['volume', 'inspect', volume], true);
        if (exists.status !== 1 || !/no such volume/iu.test(exists.stderr)) failures.push(`owned-volume:${volume}`);
      }
      for (const name of networks.reverse()) if (docker(['network', 'rm', name], true).status !== 0) failures.push(name);
    } finally { removeOwnedTree(temporary); }
    insist(failures.length === 0, 'Owned service verification resources were not completely removed');
  }
}

async function verifyServiceProfile({ role, imageId, definition, temporary, prefix, containers, networks, imageConfig, inspectOwned }) {
  const network = `${prefix}-internal`; networks.push(network);
  docker(['network', 'create', '--internal', network]);
  const name = `${prefix}-service`; containers.push(name);
  let identityFile, credentialFile;
  if (role === 'object') {
    const directory = path.join(temporary, 'synthetic-identity'); fs.mkdirSync(directory, { mode: 0o700 });
    const bucket = `orphic-probe-${randomBytes(16).toString('hex')}`;
    const accessKey = `ORPHICPROBE${randomBytes(12).toString('hex')}`;
    const secretKey = randomBytes(32).toString('hex');
    identityFile = path.join(directory, 'server.json'); credentialFile = path.join(directory, 'probe.json');
    fs.writeFileSync(identityFile, JSON.stringify({ identities: [{ name: 'orphic-owned-probe', credentials: [{ accessKey, secretKey }], actions: [`Admin:${bucket}`] }] }), { mode: 0o444, flag: 'wx' });
    fs.writeFileSync(credentialFile, JSON.stringify({ accessKey, secretKey, bucket }), { mode: 0o444, flag: 'wx' });
    fs.chmodSync(identityFile, 0o444); fs.chmodSync(credentialFile, 0o444);
  }
  const args = ['run', '--detach', '--name', name, '--network', network, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', definition.user, '--cpus', '1.5', '--memory', '512m', '--pids-limit', '128', '--env', 'GOMAXPROCS=2',
    '--tmpfs', `/tmp:rw,noexec,nosuid,nodev,size=32m,uid=${definition.user.split(':')[0]},gid=${definition.user.split(':')[1]}`,
    '--tmpfs', `${definition.dataDirectory}:rw,noexec,nosuid,nodev,size=192m,uid=${definition.user.split(':')[0]},gid=${definition.user.split(':')[1]}`];
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) args.push('--env', `${key}=`);
  args.push('--env', 'NO_PROXY=*', '--env', 'no_proxy=*', '--log-driver', 'none');
  if (identityFile) args.push('--mount', `type=bind,src=${identityFile},dst=/run/orphic-object-identity.json,readonly`);
  args.push(imageId);
  if (role === 'object') args.push('-logtostderr=true', '-v=0', 'server', '-s3', '-s3.port=9000', '-dir=/data', '-ip=127.0.0.1', '-ip.bind=0.0.0.0', '-master.volumePreallocate=false', '-master.volumeSizeLimitMB=8', '-volume.max=8', '-s3.config=/run/orphic-object-identity.json');
  else args.push('--config.file=/etc/prometheus/prometheus.yml', '--storage.tsdb.path=/prometheus', '--storage.tsdb.retention.time=1h', '--web.listen-address=0.0.0.0:9090');
  docker(args);
  const inspected = inspectOwned(name);
  insist(inspected.NetworkSettings.Networks[network] && Object.keys(inspected.NetworkSettings.Networks).length === 1 && Object.keys(inspected.HostConfig.PortBindings ?? {}).length === 0, 'Service is not isolated on its owned private bridge without published ports');
  let ready = false;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (docker(['exec', name, '/usr/local/bin/orphic-http-health', definition.healthProfile], true).status === 0) { ready = true; break; }
    insist(inspectOwned(name).State.Running, 'Bounded service exited before readiness');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  insist(ready, 'Bounded service did not become ready');
  const helper = spawnSync('python3', [fileURLToPath(new URL('./ensure-http-probe.py', import.meta.url))], { encoding: 'utf8', timeout: 180_000, maxBuffer: 65536 });
  insist(helper.status === 0, 'Qualified test-only HTTP probe could not be prepared');
  const probe = JSON.parse(helper.stdout);
  insist(path.isAbsolute(probe.binaryPath) && !/[,\0\r\n]/u.test(probe.binaryPath), 'Unsafe fixed HTTP probe bind path');
  const probeBytes = read(path.dirname(probe.binaryPath), path.basename(probe.binaryPath), 16 * 1024 * 1024);
  const info = parseGoBinary(probeBytes, { allowNoDependencies: true });
  insist(hash(probeBytes) === probe.binarySha256 && probe.sourceBuildSha256 === hash(read(path.dirname(COPY_HELPER), 'http-probe/build.json')) && info.goVersion === 'go1.26.10' && info.settings.CGO_ENABLED === '0' && info.settings.GOOS === 'linux' && info.settings.GOARCH === 'amd64' && info.settings.GOAMD64 === 'v1' && probe.sdkArchiveSha256 === 'ccfe7ae822d2c2f41f4fe7c956199967a4dac22d0ee0d2b2bfdb440aab3b20c5' && probe.sdkFileManifestSha256 === '432550818391e1c9c5a0635c965855550047c98d4a63f14aade3220532ffbf12' && info.modules.length === 0 && probe.linkedThirdPartyModules === 0 && probe.testOnly === true, 'Fixed HTTP probe source/SDK/static/no-dependency identity changed');
  const clientName = `${prefix}-fixed-probe`; containers.push(clientName);
  const credentialMount = credentialFile ? ['--mount', `type=bind,src=${credentialFile},dst=/run/orphic-probe-credentials.json,readonly`] : [];
  const result = docker(['run', '--rm', '--name', clientName, '--network', `container:${name}`, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', definition.user, '--cpus', '0.5', '--memory', '64m', '--pids-limit', '32', '--env', 'GOMAXPROCS=1', ...declaredVolumeTmpfs(imageConfig), ...credentialMount, '--mount', `type=bind,src=${probe.binaryPath},dst=/usr/local/bin/orphic-test-http-probe,readonly`, '--entrypoint', '/usr/local/bin/orphic-test-http-probe', imageId, role]);
  const answer = JSON.parse(result.stdout);
  insist(answer.contract === 'orphic.fixed-service-http-probe.v1' && answer.role === role && answer.result === 'passed' && answer.readiness === true, 'Isolated fixed HTTP probe did not qualify this role');
  const profile = { user: definition.user, readOnlyRoot: true, capabilities: [], cpus: 1.5, memoryBytes: 512 * 1024 * 1024, pidsLimit: 128, gomaxprocs: 2, network: 'owned internal bridge; no published ports', storage: 'owned bounded ephemeral tmpfs', healthProfile: definition.healthProfile, healthProbe: 'passed', httpClient: { imageId, kind: 'test-only static fixed-loopback probe', sourcePath: 'http-probe/main.go', boundBinaryPath: probe.binaryPath, elf: info.elf, goVersion: info.goVersion, binarySha256: probe.binarySha256, sourceBuildSha256: probe.sourceBuildSha256, sdkArchiveSha256: probe.sdkArchiveSha256, sdkFileManifestSha256: probe.sdkFileManifestSha256, linkedThirdPartyModules: 0, readOnlyBind: true, arbitraryUrlProxyAuthRedirectInput: false, clientCpus: 0.5 } };
  if (role === 'object') {
    insist(['bucketCreate', 'objectPutGetDelete', 'deletedObjectMissing', 'bucketDelete', 'wrongKeyDenied', 'wrongSecretDenied', 'anonymousDenied'].every((key) => answer.s3?.[key] === true), 'Isolated fixed S3 CRUD failed');
    profile.s3 = { ...answer.s3, requestDeadlineSeconds: 30, authentication: 'SigV4 with owned synthetic bucket-scoped identity; wrong key, wrong secret and anonymous requests rejected403; no existing endpoint accessed', syntheticIdentity: { parentMode: '0700', fileMode: '0444', serverLogDriver: 'none', scope: 'Admin:one-owned-random-bucket', filesRemovedWithPrivateDirectory: true } };
  } else {
    insist(answer.prometheus?.queryVectorOne === true, 'Prometheus query API did not evaluate vector one');
    insist(docker(['exec', name, '/bin/promtool', 'check', 'config', '/etc/prometheus/prometheus.yml']).stdout.includes('SUCCESS'), 'Original Prometheus configuration did not pass promtool');
    profile.prometheus = { originalConfigPromtoolCheck: true, queryVectorOne: true };
  }
  return profile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let output, role, image;
  try {
    const args = process.argv.slice(2), options = new Map();
    insist(args.length % 2 === 0, 'Expected paired verifier options');
    for (let i = 0; i < args.length; i += 2) { insist(['--role', '--image', '--source-dir', '--output'].includes(args[i]) && !options.has(args[i]), 'Unknown or repeated verifier option'); options.set(args[i], args[i + 1]); }
    role = options.get('--role'); image = options.get('--image'); output = options.get('--output');
    insist(role && image && output && options.has('--source-dir'), 'Role, image, source directory and fresh output are required');
    insist(!fs.existsSync(output), 'Verifier output must be a fresh private receipt');
    const receipt = await verifyImage({ role, image, sourceDirectory: path.resolve(options.get('--source-dir')) });
    const encoded = `${JSON.stringify(receipt, null, 2)}\n`;
    fs.writeFileSync(output, encoded, { mode: 0o600, flag: 'wx' }); process.stdout.write(encoded);
  } catch (error) {
    const encoded = `${JSON.stringify({ contract: 'orphic.auxiliary-runtime-image.v1', role: role ?? null, imageId: /^sha256:[a-f0-9]{64}$/u.test(image ?? '') ? image : null, result: 'failed', failure: error.message }, null, 2)}\n`;
    if (output && !fs.existsSync(output)) fs.writeFileSync(output, encoded, { mode: 0o600, flag: 'wx' });
    process.stderr.write(encoded); process.exitCode = 1;
  }
}
