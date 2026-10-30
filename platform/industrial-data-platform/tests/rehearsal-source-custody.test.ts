import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { catalog, capabilityCatalog } from './catalog-public-fixture'
import { assertExactCatalogRows, captureRehearsalSource, importApplicationInput, verifyRehearsalSource } from '../../../scripts/local-stack-rehearsal/source-custody'

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-source-custody-'))
  const harness = path.join(directory, 'harness'), application = path.join(directory, 'application')
  fs.mkdirSync(harness)
  const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Local qualification fixture', '-c', 'user.email=fixture@example.invalid', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git(harness, 'init', '--initial-branch=main')
  const backend = 'platform/industrial-data-platform'
  function write(root: string, relative: string, value: string) { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value) }
  write(harness, 'package.json', '{"type":"module"}\n')
  write(harness, `${backend}/package.json`, '{"name":"source-fixture","type":"module"}\n')
  write(harness, `${backend}/package-lock.json`, '{"lockfileVersion":3}\n')
  const modules = ['src/pilot/operations-rehearsal.ts', 'src/pilot/governed-compute.ts', 'src/pilot/approval.ts', 'src/pilot/rehearsal.ts', 'tests/catalog-public-fixture.ts', 'tests/fixtures/corridor-workflow.ts', 'src/pilot/acquisition-control.ts', 'src/pilot/acquisition-plans.ts', 'src/pilot/release-readiness.ts', 'src/pilot/release-inventory.ts', 'src/pilot/release-lock-file.ts']
  for (const file of modules) write(harness, `${backend}/${file}`, 'export const marker = "APPLICATION_SOURCE";\n')
  write(harness, `${backend}/src/pilot/transitive.ts`, 'export const marker = "TRANSITIVE_SOURCE";\n')
  git(harness, 'add', '.'); git(harness, 'commit', '--no-gpg-sign', '-m', 'Application fixture')
  const commit = git(harness, 'rev-parse', 'HEAD')
  git(harness, 'worktree', 'add', '--detach', application, commit)
  write(harness, `${backend}/src/pilot/approval.ts`, 'export const marker = "LATER_HARNESS_CHECKOUT";\n')
  write(harness, 'test-driver.txt', 'separately versioned qualification implementation\n')
  git(harness, 'add', '.'); git(harness, 'commit', '--no-gpg-sign', '-m', 'Later qualification fixture')
  const lock = { contract: 'pilot.image-lock.v3', source: { commit, dirty: false } }
  return { directory, harness, application, lock, git, write, backend, close: () => fs.rmSync(directory, { recursive: true, force: true }) }
}

test('separate clean qualification and application versions retain original image source and import only its code', async () => {
  const f = fixture()
  try {
    const captured = captureRehearsalSource(f.harness, f.application, f.lock)
    assert.notEqual(captured.harness.commit, captured.application.commit)
    assert.equal(captured.application.commit, f.lock.source.commit)
    assert.equal((await importApplicationInput(captured, 'approvals')).marker, 'APPLICATION_SOURCE')
    verifyRehearsalSource(captured)
    assert.throws(() => captureRehearsalSource(f.harness, f.harness, f.lock), /original image-source/)
    assert.throws(() => captureRehearsalSource(f.harness, f.application, { ...f.lock, source: { ...f.lock.source, dirty: true } }))
    assert.throws(() => captureRehearsalSource(f.harness, f.application, { ...f.lock, contract: 'pilot.image-lock.v1' }), /eleven-role/)
    await assert.rejects(importApplicationInput(captured, '../outside' as never), /fixed application/)
  } finally { f.close() }
})

test('dirty application or harness and changed dependency declarations cannot qualify images', () => {
  const f = fixture()
  try {
    f.write(f.application, 'untracked.txt', 'not reviewed')
    assert.throws(() => captureRehearsalSource(f.harness, f.application, f.lock), /remain clean/)
    fs.unlinkSync(path.join(f.application, 'untracked.txt'))
    f.write(f.harness, 'untracked.txt', 'not reviewed')
    assert.throws(() => captureRehearsalSource(f.harness, f.application, f.lock), /remain clean/)
    fs.unlinkSync(path.join(f.harness, 'untracked.txt'))
    f.write(f.harness, `${f.backend}/package-lock.json`, '{"lockfileVersion":3,"changed":true}\n')
    f.git(f.harness, 'add', '.'); f.git(f.harness, 'commit', '--no-gpg-sign', '-m', 'Different dependency fixture')
    assert.throws(() => captureRehearsalSource(f.harness, f.application, f.lock), /dependency declarations/)
  } finally { f.close() }
})

test('another repository cannot supply a qualification implementation even for a clean application', () => {
  const f = fixture(), foreign = fixture()
  try { assert.throws(() => captureRehearsalSource(foreign.harness, f.application, f.lock), /same repository/) }
  finally { f.close(); foreign.close() }
})

test('source changes before import or completion and later commits invalidate a captured run', async () => {
  const f = fixture()
  try {
    const captured = captureRehearsalSource(f.harness, f.application, f.lock)
    f.write(f.application, `${f.backend}/src/pilot/approval.ts`, 'export const marker = "CHANGED";\n')
    await assert.rejects(importApplicationInput(captured, 'approvals'), /changed before import/)
    assert.throws(() => verifyRehearsalSource(captured), /remain clean/)
    f.git(f.application, 'restore', '.')
    verifyRehearsalSource(captured)
    f.write(f.harness, 'test-driver.txt', 'later version\n')
    f.git(f.harness, 'add', '.'); f.git(f.harness, 'commit', '--no-gpg-sign', '-m', 'Changed qualification fixture')
    assert.throws(() => verifyRehearsalSource(captured), /changed during execution/)
  } finally { f.close() }
})

test('linked application input paths are refused instead of importing a different tree', () => {
  const f = fixture()
  try {
    const relative = `${f.backend}/src/pilot/approval.ts`, file = path.join(f.application, relative)
    fs.unlinkSync(file); fs.symlinkSync(path.join(f.harness, relative), file)
    f.git(f.application, 'add', '.'); f.git(f.application, 'commit', '--no-gpg-sign', '-m', 'Linked application input fixture')
    const lock = { ...f.lock, source: { commit: f.git(f.application, 'rev-parse', 'HEAD'), dirty: false } }
    assert.throws(() => captureRehearsalSource(f.harness, f.application, lock), /ordinary files/)
  } finally { f.close() }
})

test('hidden index flags cannot conceal changes to direct, transitive or harness source', () => {
  const f = fixture()
  try {
    const captured = captureRehearsalSource(f.harness, f.application, f.lock)
    for (const [root, relative, flag] of [
      [f.application, `${f.backend}/src/pilot/approval.ts`, 'assume-unchanged'],
      [f.application, `${f.backend}/src/pilot/transitive.ts`, 'skip-worktree'],
      [f.harness, 'test-driver.txt', 'assume-unchanged'],
    ]) {
      f.git(root, 'update-index', `--${flag}`, relative)
      f.write(root, relative, 'export const marker = "UNCOMMITTED_SOURCE";\n')
      assert.equal(f.git(root, 'status', '--porcelain'), '')
      assert.throws(() => captureRehearsalSource(f.harness, f.application, f.lock), /index flags/)
      assert.throws(() => verifyRehearsalSource(captured), /index flags/)
      f.git(root, 'update-index', `--no-${flag}`, relative)
      f.write(root, relative, `${f.git(root, 'show', `HEAD:${relative}`)}\n`)
      f.git(root, 'update-index', '--refresh')
    }
    verifyRehearsalSource(captured)
  } finally { f.close() }
})

test('committed blob checks catch changed bytes even when Git trusts unchanged stat metadata', () => {
  const f = fixture()
  try {
    const captured = captureRehearsalSource(f.harness, f.application, f.lock)
    f.git(f.application, 'config', 'core.trustctime', 'false')
    f.git(f.application, 'config', 'core.checkStat', 'minimal')
    const file = path.join(f.application, f.backend, 'src/pilot/transitive.ts')
    const oldTime = new Date('2020-01-01T00:00:00.000Z')
    fs.utimesSync(file, oldTime, oldTime)
    f.git(f.application, 'update-index', '--refresh')
    const stat = fs.statSync(file)
    const original = fs.readFileSync(file, 'utf8')
    const changed = original.replace('TRANSITIVE_SOURCE', 'TRANSITIVE_MUTANT')
    assert.notEqual(changed, original); assert.equal(changed.length, original.length)
    fs.writeFileSync(file, changed); fs.utimesSync(file, stat.atime, stat.mtime)
    assert.equal(f.git(f.application, 'status', '--porcelain'), '')
    assert.throws(() => captureRehearsalSource(f.harness, f.application, f.lock), /committed Git blobs/)
    assert.throws(() => verifyRehearsalSource(captured), /committed Git blobs/)
  } finally { f.close() }
})


test('the current selected catalog qualifies without fixed method/definition counts or input ordering', () => {
  const imageByRuntime = Object.fromEntries(['node', 'python', 'rust', 'julia'].map((runtime, index) => [runtime, `sha256:${String(index + 1).repeat(64)}`]))
  const installed = catalog.map(spec => ({ id: spec.id, version: spec.version, runtime: spec.runtime, imageDigest: imageByRuntime[spec.runtime] }))
  assertExactCatalogRows([...installed].reverse(), installed, ['id', 'version', 'runtime', 'imageDigest'], 'Installed worker catalog')
  assertExactCatalogRows([...catalog].reverse(), catalog, ['id', 'version', 'runtime', 'sourceDigest'], 'Presented method catalog')
  const definitions = capabilityCatalog(catalog).definitions
  assertExactCatalogRows([...definitions].reverse(), definitions, ['id', 'version', 'definitionDigest'], 'Presented capability catalog')
})

test('same-count substitutions, duplicate identities, omissions and extras cannot qualify a catalog', () => {
  const expected: Record<string, string>[] = catalog.map(spec => ({ id: spec.id, version: spec.version, runtime: spec.runtime, sourceDigest: spec.sourceDigest }))
  const fields = ['id', 'version', 'runtime', 'sourceDigest']
  for (const field of fields) {
    const changed = structuredClone(expected); changed[0][field as keyof typeof changed[number]] = 'changed'
    assert.throws(() => assertExactCatalogRows(changed, expected, fields, 'Presented method catalog'), /differs/)
  }
  assert.throws(() => assertExactCatalogRows(expected.slice(1), expected, fields, 'Presented method catalog'), /differs/)
  assert.throws(() => assertExactCatalogRows([...expected, { ...expected[0], id: 'unexpected.method' }], expected, fields, 'Presented method catalog'), /differs/)
  const duplicate = structuredClone(expected); duplicate[0] = duplicate[1]
  assert.throws(() => assertExactCatalogRows(duplicate, expected, fields, 'Presented method catalog'), /duplicate/)
  assert.throws(() => assertExactCatalogRows([{ id: 'missing-fields' }], expected, fields, 'Presented method catalog'), /missing bounded/)
})

test('installed runtime images and presented capability definition digests bind exact source identities', () => {
  const expectedInstalled = catalog.map(spec => ({ id: spec.id, version: spec.version, runtime: spec.runtime, imageDigest: `sha256:${'a'.repeat(64)}` }))
  const wrongImage = structuredClone(expectedInstalled); wrongImage[0].imageDigest = `sha256:${'b'.repeat(64)}`
  assert.throws(() => assertExactCatalogRows(wrongImage, expectedInstalled, ['id', 'version', 'runtime', 'imageDigest'], 'Installed worker catalog'), /differs/)
  const definitions = capabilityCatalog(catalog).definitions, changed = structuredClone(definitions)
  changed[0].definitionDigest = 'f'.repeat(64)
  assert.throws(() => assertExactCatalogRows(changed, definitions, ['id', 'version', 'definitionDigest'], 'Presented capability catalog'), /differs/)
})
