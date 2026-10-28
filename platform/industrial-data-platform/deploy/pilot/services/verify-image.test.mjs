import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { declaredVolumeTmpfs, extractCopiedArchive, localDocker, parseApkInventory, removeOwnedTree, verifyBinary } from './verify-image.mjs';
import { parseGoBinary } from './elf.mjs';

const directory = path.dirname(new URL(import.meta.url).pathname);
const source = JSON.parse(fs.readFileSync(path.join(directory, 'provenance.json')));

test('Docker connection overrides cannot redirect local verification', () => {
  const result = localDocker(['image', 'inspect', 'x'], { DOCKER_HOST: 'tcp://remote', DOCKER_CONTEXT: 'remote', DOCKER_TLS: '1', DOCKER_TLS_VERIFY: '1', DOCKER_CERT_PATH: '/secret', DOCKER_CONFIG: '/retained' });
  assert.deepEqual(result.args.slice(0, 2), ['--host', 'unix:///var/run/docker.sock']);
  assert.deepEqual(result.env, { DOCKER_CONFIG: '/retained' });
});

test('APK identities reject incomplete and duplicate package records', () => {
  assert.deepEqual(parseApkInventory(Buffer.from('P:a\nV:1-r0\nA:x86_64\n\nP:b\nV:2-r0\nA:x86_64\n')), [{ name: 'a', version: '1-r0', architecture: 'x86_64' }, { name: 'b', version: '2-r0', architecture: 'x86_64' }]);
  assert.throws(() => parseApkInventory(Buffer.from('P:a\nA:x86_64\n')), /malformed/);
  assert.throws(() => parseApkInventory(Buffer.from('P:a\nV:1\nA:x\n\nP:a\nV:2\nA:x\n')), /repeats/);
});

test('Docker archive extraction preserves readable read-only notices and permits owned cleanup under private umask', () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-copy-test-'));
  const old = process.umask(0o077);
  try {
    fs.mkdirSync(path.join(temporary, 'source', 'go'), { recursive: true });
    fs.writeFileSync(path.join(temporary, 'source', 'go', 'LICENSE'), 'Exact notice\r\n', { mode: 0o444 });
    fs.chmodSync(path.join(temporary, 'source', 'go', 'LICENSE'), 0o444);
    fs.chmodSync(path.join(temporary, 'source', 'go'), 0o555);
    assert.equal(spawnSync('tar', ['-cf', path.join(temporary, 'copy.tar'), '-C', temporary, 'source']).status, 0);
    extractCopiedArchive(path.join(temporary, 'copy.tar'), path.join(temporary, 'copied'));
    assert.equal(fs.readFileSync(path.join(temporary, 'copied', 'go', 'LICENSE'), 'utf8'), 'Exact notice\r\n');
    assert.equal(fs.statSync(path.join(temporary, 'copied', 'go', 'LICENSE')).mode & 0o777, 0o444);
    removeOwnedTree(path.join(temporary, 'copied'));
    assert.equal(fs.existsSync(path.join(temporary, 'copied')), false);
  } finally { process.umask(old); removeOwnedTree(temporary); }
});

test('qualified binary hashes and malformed ELF cannot be accepted as retained Go payloads', () => {
  assert.throws(() => verifyBinary(Buffer.from('substitute'), source.roles.object.binaries[0]), /differs/);
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(64), Buffer.from('\x7fELF')]) assert.throws(() => parseGoBinary(bytes));
});

test('retained notice census exactly covers every linked module and byte', () => {
  for (const [role, definition] of Object.entries(source.roles)) {
    assert.equal(definition.licenseModuleManifestComplete, true);
    const census = JSON.parse(fs.readFileSync(path.join(directory, 'licenses', role, 'modules.json')));
    const expected = new Set(definition.binaries.flatMap((binary) => binary.buildInfo.Deps.map((entry) => `${entry.Path}@${entry.Version}:${entry.Sum}`)));
    assert.deepEqual(new Set(census.modules.map((entry) => `${entry.path}@${entry.version}:${entry.sum}`)), expected);
    assert.ok(census.modules.every((entry) => entry.notices.length));
  }
});


test('image-declared data volumes become bounded private tmpfs without unsafe paths', () => {
  assert.deepEqual(declaredVolumeTmpfs({ Volumes: { '/var/lib/postgresql/data': {} } }), ['--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,nodev,size=1m']);
  assert.deepEqual(declaredVolumeTmpfs({ Volumes: null }), []);
  for (const name of ['/', 'relative', '/data/../etc', '/data,bad', '/data:bad', '/data\n']) assert.throws(() => declaredVolumeTmpfs({ Volumes: { [name]: {} } }));
  assert.throws(() => declaredVolumeTmpfs({ Volumes: [] }));
});
