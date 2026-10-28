import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { localDockerClient, parseGoBinary, verifySource } from './verify-image.mjs';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../vendor/oauth2-proxy');

function sourceFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-gateway-source-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(source, root, { recursive: true });
  return root;
}

test('vendored source retains exact upstream bytes except declared locks, JOSE import migration and regressions', () => {
  const { source: manifest } = verifySource(source);
  assert.deepEqual(manifest.files.filter((file) => file.disposition === 'modified-upstream').map((file) => file.path), ['go.mod', 'go.sum', 'providers/logingov.go', 'providers/logingov_test.go']);
  assert.deepEqual(manifest.files.filter((file) => file.disposition === 'orphic-regression').map((file) => file.path), ['pkg/sessions/persistence/orphic_cookie_secret_file_test.go', 'providers/orphic_jose_test.go']);
  assert.equal(manifest.requiredFlags.length, 31);
  for (const name of ['providers/logingov.go', 'providers/logingov_test.go']) {
    const restored = fs.readFileSync(path.join(source, name), 'utf8').replace('github.com/go-jose/go-jose/v4', 'github.com/go-jose/go-jose/v3');
    assert.equal(createHash('sha256').update(restored).digest('hex'), manifest.files.find((file) => file.path === name).upstreamSha256, 'The only login.gov change is the patched JOSE import');
  }
  assert.ok(fs.readFileSync(path.join(source, 'go.mod'), 'utf8').includes('github.com/go-jose/go-jose/v4 v4.1.6'));
  assert.ok(fs.readFileSync(path.join(source, 'providers/logingov.go'), 'utf8').includes('github.com/go-jose/go-jose/v4'));
  assert.ok(!fs.readFileSync(path.join(source, 'go.sum'), 'utf8').includes('github.com/go-jose/go-jose/v4 v4.1.5'));
  assert.equal(manifest.dependencyDelta.find((delta) => delta.module === 'github.com/go-jose/go-jose/v4').sum, 'h1:sNRkftxFJxwsILiQukqp5z83QBSmntVwmgRY7AqBDO4=');
  assert.ok(fs.readFileSync(path.join(source, 'go.mod'), 'utf8').includes('golang.org/x/net v0.60.0'));
  assert.ok(!fs.readFileSync(path.join(source, 'go.sum'), 'utf8').includes('golang.org/x/net v0.59.0'));
});

test('source custody rejects changed, missing and extra source bytes', (t) => {
  const root = sourceFixture(t);
  const original = fs.readFileSync(path.join(root, 'go.mod'));
  fs.appendFileSync(path.join(root, 'go.mod'), '\n');
  assert.throws(() => verifySource(root), /Source hash mismatch/u);
  fs.writeFileSync(path.join(root, 'go.mod'), original);
  fs.renameSync(path.join(root, 'go.mod'), path.join(root, 'extra'));
  assert.throws(() => verifySource(root), /ENOENT/u);
  fs.renameSync(path.join(root, 'extra'), path.join(root, 'go.mod'));
  fs.writeFileSync(path.join(root, 'extra'), 'unexpected source');
  assert.throws(() => verifySource(root), /unrecorded files/u);
});

test('source custody rejects byte-identical symlinks and manifest path traversal', (t) => {
  const root = sourceFixture(t);
  fs.rmSync(path.join(root, 'go.mod'));
  fs.symlinkSync(path.join(source, 'go.mod'), path.join(root, 'go.mod'));
  assert.throws(() => verifySource(root), /symlink/u);
  fs.rmSync(path.join(root, 'go.mod'));
  fs.copyFileSync(path.join(source, 'go.mod'), path.join(root, 'go.mod'));
  const manifestPath = path.join(root, 'orphic-source.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.files[0].path = '../outside';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => verifySource(root), /escapes/u);
});

test('source custody refuses undeclared upstream implementation changes even with a matching local hash', (t) => {
  const root = sourceFixture(t);
  const manifestPath = path.join(root, 'orphic-source.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const implementation = manifest.files.find((file) => file.path === 'oauthproxy.go');
  implementation.disposition = 'modified-upstream';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => verifySource(root), /Undeclared upstream code modification/u);
});

test('binary verifier rejects non-ELF, truncated and foreign-architecture binaries', () => {
  assert.throws(() => parseGoBinary(Buffer.from('not executable')), /not ELF/u);
  const elf = Buffer.alloc(64);
  elf.set([127, 69, 76, 70, 2, 1]);
  elf.writeUInt16LE(183, 18);
  assert.throws(() => parseGoBinary(elf), /AMD64/u);
  elf.writeUInt16LE(62, 18);
  elf.writeBigUInt64LE(10_000n, 32);
  elf.writeUInt16LE(56, 54);
  elf.writeUInt16LE(1, 56);
  assert.throws(() => parseGoBinary(elf), /out of bounds/u);
});

test('binary verifier refuses dynamic interpreters instead of relying on a static-build declaration', () => {
  const elf = Buffer.alloc(120);
  elf.set([127, 69, 76, 70, 2, 1]);
  elf.writeUInt16LE(62, 18);
  elf.writeBigUInt64LE(64n, 32);
  elf.writeUInt16LE(56, 54);
  elf.writeUInt16LE(1, 56);
  elf.writeUInt32LE(3, 64); // PT_INTERP
  assert.throws(() => parseGoBinary(elf), /dynamic loader or interpreter/u);
});

test('Docker qualification selects only the local Unix daemon and preserves managed proxy, CA and credential configuration', () => {
  const inherited = { DOCKER_HOST: 'tcp://remote.invalid:2376', DOCKER_CONTEXT: 'remote', DOCKER_TLS: '1', DOCKER_TLS_VERIFY: '1', DOCKER_CERT_PATH: '/remote/certs', DOCKER_CONFIG: '/managed/docker', HTTPS_PROXY: 'http://proxy.invalid:3128', NODE_EXTRA_CA_CERTS: '/managed/ca.pem', PATH: '/managed/bin' };
  const original = { ...inherited };
  const local = localDockerClient(['image', 'inspect', 'sha256:fixture'], inherited);
  assert.deepEqual(local.args, ['--host', 'unix:///var/run/docker.sock', 'image', 'inspect', 'sha256:fixture']);
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) assert.equal(local.env[name], undefined);
  for (const name of ['DOCKER_CONFIG', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'PATH']) assert.equal(local.env[name], inherited[name]);
  assert.deepEqual(inherited, original);
});
