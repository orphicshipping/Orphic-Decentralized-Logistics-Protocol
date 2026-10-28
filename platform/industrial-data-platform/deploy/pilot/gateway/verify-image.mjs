#!/usr/bin/env node
// Host-only verifier. No Node, Go SDK, shell or verifier is added to the image.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_VERSION = 'v7.15.5-orphic.2';
export const GO_VERSION = 'go1.26.10';
const JOSE_SUM = 'h1:sNRkftxFJxwsILiQukqp5z83QBSmntVwmgRY7AqBDO4=';
const NET_SUM = 'h1:79p50tfZlm0J9YfoDsSi639qSXNGVwEzOPLCxM2FsYU=';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const insist = (condition, message) => { if (!condition) throw new Error(message); };

function relativeFile(root, relative) {
  insist(typeof relative === 'string' && relative.length > 0 && !relative.includes('\\') && !/[\0\r\n]/u.test(relative), 'Unsafe manifest path');
  insist(!path.isAbsolute(relative) && path.posix.normalize(relative) === relative && !relative.split('/').includes('..'), 'Manifest path escapes its root');
  let current = root;
  const parts = relative.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    current = path.join(current, parts[i]);
    const info = fs.lstatSync(current);
    insist(!info.isSymbolicLink(), 'Manifest path crosses a symlink');
    insist(i === parts.length - 1 ? info.isFile() : info.isDirectory(), 'Manifest path has an unexpected file type');
  }
  return current;
}

function regularBytes(root, relative) { return fs.readFileSync(relativeFile(root, relative)); }

function allFiles(root) {
  const result = [];
  function visit(directory, prefix) {
    for (const name of fs.readdirSync(directory).sort()) {
      const full = path.join(directory, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      const info = fs.lstatSync(full);
      insist(!info.isSymbolicLink(), 'Source tree contains a symlink');
      if (info.isDirectory()) visit(full, relative);
      else { insist(info.isFile(), 'Source tree contains a nonregular file'); result.push(relative); }
    }
  }
  insist(fs.lstatSync(root).isDirectory() && !fs.lstatSync(root).isSymbolicLink(), 'Source root must be a real directory');
  visit(root, '');
  return result;
}

export function verifySource(sourceDirectory) {
  const raw = regularBytes(sourceDirectory, 'orphic-source.json');
  const source = JSON.parse(raw);
  insist(source.contract === 'orphic/oauth2-proxy-source/v1' && source.version === APP_VERSION, 'Unsupported gateway source contract');
  insist(source.upstream?.commit === 'bea3f04bf87b93f5354f392fe2216a88e6031350', 'Unexpected upstream source commit');
  insist(source.upstream?.archiveSha256 === '4b62ea81dce2014981fa62e19cf1c2c03400de1c3e6a8107b57cc6190285e133', 'Unexpected upstream source archive');
  insist(Array.isArray(source.files) && source.files.length >= 200 && source.files.length <= 1024, 'Unexpected source file count');
  const expected = new Set(['orphic-source.json']);
  for (const file of source.files) {
    insist(!expected.has(file.path) && /^[a-f0-9]{64}$/u.test(file.sha256), 'Duplicate or invalid source record');
    expected.add(file.path);
    insist(hash(regularBytes(sourceDirectory, file.path)) === file.sha256, `Source hash mismatch: ${file.path}`);
    if (file.disposition === 'unchanged-upstream') insist(file.upstreamSha256 === file.sha256, 'Unchanged upstream source record differs');
    else if (file.disposition === 'modified-upstream') insist(['go.mod', 'go.sum', 'providers/logingov.go', 'providers/logingov_test.go'].includes(file.path) && /^[a-f0-9]{64}$/u.test(file.upstreamSha256), 'Undeclared upstream code modification');
    else insist(file.disposition === 'orphic-regression' && ['pkg/sessions/persistence/orphic_cookie_secret_file_test.go', 'providers/orphic_jose_test.go'].includes(file.path) && file.upstreamSha256 === undefined, 'Unexpected local upstream source addition');
  }
  const actual = allFiles(sourceDirectory);
  insist(actual.length === expected.size && actual.every((name) => expected.has(name)), 'Source closure contains unrecorded files');
  insist(source.requiredFlags?.length === 31 && new Set(source.requiredFlags).size === 31 && source.requiredFlags.every((name) => /^[a-z0-9-]+$/u.test(name)), 'Unexpected required flag contract');
  return { source, raw, sha256: hash(raw) };
}

function number64(bytes, offset) {
  insist(offset >= 0 && offset + 8 <= bytes.length, 'ELF offset is out of bounds');
  const value = bytes.readBigUInt64LE(offset);
  insist(value <= BigInt(Number.MAX_SAFE_INTEGER), 'ELF offset exceeds safe integer range');
  return Number(value);
}

function range(bytes, start, length) {
  insist(Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 && length >= 0 && start + length <= bytes.length, 'Binary range is out of bounds');
  return bytes.subarray(start, start + length);
}

function inlineString(bytes, start) {
  let length = 0n;
  let cursor = start;
  for (let i = 0; i < 10; i += 1) {
    insist(cursor < bytes.length, 'Truncated Go build information');
    const byte = bytes[cursor++];
    length |= BigInt(byte & 127) << BigInt(7 * i);
    if ((byte & 128) === 0) {
      insist(length <= 4_194_304n, 'Oversized Go build information');
      const value = range(bytes, cursor, Number(length));
      return { value, next: cursor + Number(length) };
    }
  }
  throw new Error('Malformed Go build information length');
}

// The supported target is deliberately narrow: little-endian Linux AMD64 ELF
// with Go's inline build-information format. Offsets and framing are checked
// before parsing; arbitrary strings found elsewhere in a binary are ignored.
export function parseGoBinary(bytes) {
  insist(bytes.length >= 64 && bytes.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])), 'Gateway is not ELF');
  insist(bytes[4] === 2 && bytes[5] === 1 && bytes.readUInt16LE(18) === 62, 'Gateway must be ELF64/LSB/AMD64');
  const programs = number64(bytes, 32);
  const programSize = bytes.readUInt16LE(54);
  const programCount = bytes.readUInt16LE(56);
  insist(programSize >= 56 && programCount > 0 && programCount < 1024, 'Invalid ELF program table');
  range(bytes, programs, programSize * programCount);
  for (let i = 0; i < programCount; i += 1) {
    const type = bytes.readUInt32LE(programs + i * programSize);
    insist(type !== 2 && type !== 3, 'Gateway contains a dynamic loader or interpreter');
  }
  const sections = number64(bytes, 40);
  const sectionSize = bytes.readUInt16LE(58);
  const sectionCount = bytes.readUInt16LE(60);
  const namesIndex = bytes.readUInt16LE(62);
  insist(sectionSize >= 64 && sectionCount > 0 && sectionCount < 4096 && namesIndex < sectionCount, 'Invalid ELF section table');
  range(bytes, sections, sectionSize * sectionCount);
  const namesSection = sections + namesIndex * sectionSize;
  const names = range(bytes, number64(bytes, namesSection + 24), number64(bytes, namesSection + 32));
  let info;
  for (let i = 0; i < sectionCount; i += 1) {
    const section = sections + i * sectionSize;
    const nameOffset = bytes.readUInt32LE(section);
    insist(nameOffset < names.length, 'ELF section name is out of bounds');
    const end = names.indexOf(0, nameOffset);
    insist(end >= nameOffset, 'Unterminated ELF section name');
    if (names.subarray(nameOffset, end).toString('utf8') === '.go.buildinfo') {
      insist(info === undefined, 'Duplicate Go build-information section');
      info = range(bytes, number64(bytes, section + 24), number64(bytes, section + 32));
    }
  }
  insist(info?.length >= 32 && info.subarray(0, 14).equals(Buffer.from('\xff Go buildinf:', 'latin1')), 'Missing Go build-information magic');
  insist(info[14] === 8 && info[15] === 2, 'Unsupported Go build-information encoding');
  const version = inlineString(info, 32);
  const moduleData = inlineString(info, version.next).value;
  insist(moduleData.length >= 32 && moduleData.subarray(0, 16).equals(Buffer.from('3077af0c9274080241e1c107e6d618e6', 'hex')) && moduleData.subarray(-16).equals(Buffer.from('f932433186182072008242104116d8f2', 'hex')), 'Invalid Go module framing');
  const lines = moduleData.subarray(16, -16).toString('utf8').split('\n');
  const result = { goVersion: version.value.toString('utf8'), path: '', settings: {}, modules: [], elf: 'ELF64/LSB/AMD64/static' };
  for (const line of lines) {
    const fields = line.split('\t');
    if (fields[0] === 'path') result.path = fields[1];
    if (fields[0] === '=>') throw new Error('Replaced Go dependency is not qualified');
    if (fields[0] === 'dep') {
      insist(fields.length === 4 && fields[1] && fields[2] && fields[3].startsWith('h1:'), 'Malformed Go dependency information');
      result.modules.push({ path: fields[1], version: fields[2], sum: fields[3] });
    }
    if (fields[0] === 'build') {
      const separator = fields[1].indexOf('=');
      if (separator > 0) result.settings[fields[1].slice(0, separator)] = fields[1].slice(separator + 1);
    }
  }
  insist(result.path === 'github.com/oauth2-proxy/oauth2-proxy/v7', 'Unexpected binary main module');
  insist(result.modules.length > 0 && result.modules.length <= 128 && new Set(result.modules.map((m) => m.path)).size === result.modules.length, 'Unexpected binary dependency count');
  return result;
}

function readInventory(directory) {
  const files = [];
  const packages = [];
  const seen = new Set();
  for (const name of fs.readdirSync(directory).sort()) {
    if (name.endsWith('.md5sums')) continue;
    const bytes = regularBytes(directory, name);
    const fields = {};
    for (const line of bytes.toString('utf8').split('\n')) {
      const match = /^(Package|Version|Architecture): (.+)$/u.exec(line);
      if (match) { insist(fields[match[1]] === undefined, 'Duplicate package inventory field'); fields[match[1]] = match[2]; }
    }
    insist(fields.Package && fields.Version && fields.Architecture, 'Malformed runtime package inventory');
    const identity = `${fields.Package}:${fields.Architecture}`;
    insist(!seen.has(identity), 'Duplicate runtime package inventory'); seen.add(identity);
    files.push({ path: name, sha256: hash(bytes) });
    packages.push({ name: fields.Package, version: fields.Version, architecture: fields.Architecture });
  }
  insist(packages.length >= 14 && packages.length <= 128, 'Unexpected runtime package count');
  return { files, packages };
}

export function verifyContents(extracted, sourceDirectory) {
  const custody = verifySource(sourceDirectory);
  const binary = regularBytes(extracted, 'bin/oauth2-proxy');
  const rawSource = regularBytes(extracted, 'share/orphic/gateway-source.json');
  insist(rawSource.equals(custody.raw), 'Image source provenance differs from the selected source closure');
  const rawBuild = regularBytes(extracted, 'share/orphic/gateway-build.json');
  const build = JSON.parse(rawBuild);
  insist(build.contract === 'orphic/oauth2-proxy-build/v1' && build.version === APP_VERSION && build.goVersion === GO_VERSION, 'Unexpected gateway build contract');
  insist(build.sourceManifestSha256 === custody.sha256 && build.binarySha256 === hash(binary), 'Binary or source provenance hash differs from actual content');
  insist(build.runtimeImage === custody.source.runtime.image, 'Gateway runtime differs from its pinned source contract');
  if (build.buildMethod === 'verified-sdk-host-compile; isolated-container-qualification') {
    insist(build.goImage === undefined && build.sdkArchiveSha256 === custody.source.toolchain.officialSdkSha256 && build.sdkFileManifestSha256 === '432550818391e1c9c5a0635c965855550047c98d4a63f14aade3220532ffbf12', 'Gateway host SDK differs from its verified source contract');
    const profile = JSON.parse(fs.readFileSync(new URL('./build.json', import.meta.url), 'utf8'));
    insist(profile.binarySha256 === hash(binary) && profile.sourceManifestSha256 === custody.sha256 && profile.buildManifestSha256 === hash(rawBuild), 'Gateway differs from the exact qualified prepared build');
  } else {
    insist(build.buildMethod === 'pinned-container-source-build' && [custody.source.toolchain.image, ...(custody.source.toolchain.mirrors ?? [])].includes(build.goImage), 'Gateway builder differs from its pinned source contract');
  }
  const info = parseGoBinary(binary);
  insist(info.goVersion === GO_VERSION && info.settings.CGO_ENABLED === '0' && info.settings.GOARCH === 'amd64' && info.settings.GOOS === 'linux', 'Binary toolchain or static build settings differ');
  insist(build.cgoEnabled === '0' && build.elf === info.elf, 'Build manifest misstates the ELF target');
  const modules = [...info.modules].sort((a, b) => a.path.localeCompare(b.path));
  const declared = build.modules?.map(({ path: modulePath, version, sum }) => ({ path: modulePath, version, sum })).sort((a, b) => a.path.localeCompare(b.path));
  insist(JSON.stringify(modules) === JSON.stringify(declared), 'Actual linked dependencies differ from build provenance');
  insist(modules.some((m) => m.path === 'golang.org/x/net' && m.version === 'v0.60.0' && m.sum === NET_SUM), 'Gateway lacks the checksum-bound patched x/net');
  insist(modules.some((m) => m.path === 'github.com/go-jose/go-jose/v4' && m.version === 'v4.1.6' && m.sum === JOSE_SUM), 'Gateway lacks the checksum-bound patched go-jose/v4');
  insist(!modules.some((m) => m.path === 'github.com/go-jose/go-jose/v3'), 'Gateway links unpatched go-jose/v3');
  insist(JSON.stringify(build.requiredFlags) === JSON.stringify(custody.source.requiredFlags), 'Required gateway flag contract differs');
  insist(Array.isArray(build.licenses) && build.licenses.length >= modules.length + 3 && build.licenses.length < 4096, 'Incomplete license custody');
  const licensePaths = new Set();
  for (const license of build.licenses) {
    insist(license.path.startsWith('licenses/oauth2-proxy/') && !licensePaths.has(license.path), 'Invalid or duplicate license record');
    licensePaths.add(license.path);
    const file = relativeFile(path.join(extracted, 'share'), license.path);
    insist((fs.statSync(file).mode & 0o444) === 0o444 && hash(fs.readFileSync(file)) === license.sha256, 'License is unreadable or differs from retained bytes');
  }
  for (const moduleEntry of build.modules) {
    insist(moduleEntry.licenses?.length > 0 && moduleEntry.licenses.every((file) => build.licenses.some((license) => license.path === file.path && license.sha256 === file.sha256 && license.modulePath === moduleEntry.path && license.moduleVersion === moduleEntry.version)), 'Linked dependency has no retained upstream license');
  }
  insist(regularBytes(extracted, 'share/licenses/oauth2-proxy/LICENSE').equals(regularBytes(sourceDirectory, 'LICENSE')), 'Upstream MIT license bytes changed');
  insist(licensePaths.has('licenses/oauth2-proxy/go/LICENSE') && licensePaths.has('licenses/oauth2-proxy/go/PATENTS'), 'Go runtime notices are missing');
  const actualInventory = readInventory(path.join(extracted, 'status.d'));
  const canonicalInventory = (value) => JSON.stringify({ files: [...value.files].sort((a, b) => a.path.localeCompare(b.path)), packages: [...value.packages].sort((a, b) => `${a.name}:${a.architecture}`.localeCompare(`${b.name}:${b.architecture}`)) });
  insist(canonicalInventory(actualInventory) === canonicalInventory(build.runtimeInventory), 'Runtime Debian package inventory differs from its copied base');
  return { contract: 'orphic/oauth2-proxy-image-content/v1', version: APP_VERSION, goVersion: info.goVersion, binarySha256: hash(binary), sourceManifestSha256: custody.sha256, buildManifestSha256: hash(rawBuild), linkedModules: modules.length, licenseFiles: build.licenses.length, runtimePackages: actualInventory.packages, requiredFlags: build.requiredFlags, elf: info.elf, cgoEnabled: info.settings.CGO_ENABLED };
}

export function localDockerClient(args, environment = process.env) {
  const env = { ...environment };
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete env[name];
  return { args: ['--host', 'unix:///var/run/docker.sock', ...args], env };
}

function docker(args, allowFailure = false) {
  const local = localDockerClient(args);
  const result = spawnSync('docker', local.args, { env: local.env, encoding: 'utf8', timeout: 90_000, maxBuffer: 4 * 1024 * 1024 });
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`Docker ${args[0]} failed: ${result.error?.message ?? result.stderr?.slice(0, 1500) ?? result.status}`);
  return result;
}

export function verifyImage(image, sourceDirectory) {
  insist(typeof image === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_./:@-]*$/u.test(image), 'Invalid image reference');
  const inspected = JSON.parse(docker(['image', 'inspect', image]).stdout);
  insist(inspected.length === 1 && /^sha256:[a-f0-9]{64}$/u.test(inspected[0].Id), 'Image must resolve to one immutable image ID');
  const identity = inspected[0].Id;
  const config = inspected[0].Config;
  insist(['65532', '65532:65532'].includes(config.User), 'Gateway image must declare the nonroot identity');
  insist(JSON.stringify(config.Entrypoint) === JSON.stringify(['/bin/oauth2-proxy']) && config.Labels?.['org.opencontainers.image.version'] === APP_VERSION, 'Unexpected gateway entrypoint or version label');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-gateway-verify-'));
  const name = `orphic-gateway-verify-${randomBytes(10).toString('hex')}`;
  const probes = [];
  const run = (argument) => {
    const probe = `${name}-${probes.length}`; probes.push(probe);
    return docker(['run', '--rm', '--name', probe, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', '65532:65532', identity, argument]);
  };
  let created = false;
  try {
    const version = run('--version').stdout.trim();
    insist(version === `oauth2-proxy ${APP_VERSION} (built with ${GO_VERSION})`, 'Actual gateway version differs');
    const helpRun = run('--help');
    const help = helpRun.stdout + helpRun.stderr;
    const { source } = verifySource(sourceDirectory);
    for (const flag of source.requiredFlags) insist(new RegExp(`^\\s+--${flag}(?:[ =]|$)`, 'm').test(help), `Actual gateway lacks required flag ${flag}`);
    docker(['create', '--name', name, '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--user', '65532:65532', identity]); created = true;
    fs.mkdirSync(path.join(temporary, 'bin'));
    fs.mkdirSync(path.join(temporary, 'share'));
    docker(['cp', `${name}:/bin/oauth2-proxy`, path.join(temporary, 'bin/oauth2-proxy')]);
    docker(['cp', `${name}:/usr/local/share/orphic`, path.join(temporary, 'share/orphic')]);
    docker(['cp', `${name}:/usr/local/share/licenses`, path.join(temporary, 'share/licenses')]);
    docker(['cp', `${name}:/var/lib/dpkg/status.d`, path.join(temporary, 'status.d')]);
    const result = verifyContents(temporary, sourceDirectory);
    return { ...result, imageId: identity, actualVersion: version, dockerClient: { host: 'unix:///var/run/docker.sock', inheritedConnectionOverridesRemoved: true }, runtime: { user: '65532:65532', readOnly: true, network: 'none', capDrop: ['ALL'], noNewPrivileges: true }, helpFlagsPassed: source.requiredFlags.length, cleanup: { verificationContainersRemoved: true, temporaryDirectoryRemoved: true } };
  } finally {
    const cleanupFailures = [];
    try {
      if (created && docker(['rm', '-f', name], true).status !== 0) cleanupFailures.push(name);
      for (const probe of probes) {
        if (docker(['rm', '-f', probe], true).status !== 0) {
          const inspectedProbe = docker(['container', 'inspect', probe], true);
          if (inspectedProbe.status !== 1 || !/No such (?:object|container)/iu.test(inspectedProbe.stderr)) cleanupFailures.push(probe);
        }
      }
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
    insist(cleanupFailures.length === 0, 'Cannot remove all verification containers');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let output;
  try {
    const args = process.argv.slice(2);
    const options = new Map();
    insist(args.length % 2 === 0, 'Expected --image IMAGE --source-dir DIRECTORY [--output FILE]');
    for (let i = 0; i < args.length; i += 2) { insist(['--image', '--source-dir', '--output'].includes(args[i]) && !options.has(args[i]), 'Unknown or repeated verifier option'); options.set(args[i], args[i + 1]); }
    output = options.get('--output');
    insist(options.has('--image') && options.has('--source-dir'), 'Image and source directory are required');
    const result = verifyImage(options.get('--image'), path.resolve(options.get('--source-dir')));
    const encoded = `${JSON.stringify({ ...result, result: 'passed' }, null, 2)}\n`;
    if (output) fs.writeFileSync(output, encoded, { mode: 0o644 });
    process.stdout.write(encoded);
  } catch (error) {
    const encoded = `${JSON.stringify({ contract: 'orphic/oauth2-proxy-image-content/v1', result: 'failed', failure: error.message }, null, 2)}\n`;
    if (output) fs.writeFileSync(output, encoded, { mode: 0o644 });
    process.stderr.write(encoded); process.exitCode = 1;
  }
}
