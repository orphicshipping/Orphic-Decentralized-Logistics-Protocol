import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const applicationModules = {
  operations: 'src/pilot/operations-rehearsal.ts',
  custody: 'src/pilot/governed-compute.ts',
  approvals: 'src/pilot/approval.ts',
  rehearsal: 'src/pilot/rehearsal.ts',
  fixtures: 'tests/catalog-public-fixture.ts',
} as const;
type ModuleKind = keyof typeof applicationModules;
type ImageSource = { contract: string; source: { commit: string; dirty: boolean } };
type Checkout = { root: string; commit: string; commonDirectory: string };
export type RehearsalSourceCustody = {
  contract: 'orphic.rehearsal-source-custody.v2';
  harness: Checkout;
  application: Checkout;
  dependencyManifests: Record<string, string>;
  applicationInputs: Record<ModuleKind, { file: string; sha256: string }>;
};
const hash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function git(root: string, args: string[]): string {
  return execFileSync('git', ['--no-replace-objects', '-C', root, ...args], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function verifyTrackedBytes(root: string): void {
  for (const entry of git(root, ['ls-files', '-v', '-z']).split('\0').filter(Boolean)) {
    assert.equal(entry[0], 'H', 'Qualification checkouts must not hide tracked files with index flags.');
  }
  const algorithm = git(root, ['rev-parse', '--show-object-format']);
  assert.ok(algorithm === 'sha1' || algorithm === 'sha256', 'Unsupported Git object format.');
  for (const entry of git(root, ['ls-tree', '-r', '-z', 'HEAD']).split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const [mode, type, expected] = entry.slice(0, tab).split(' ');
    assert.equal(type, 'blob', 'Qualification checkouts must contain retained source rather than unverified submodules.');
    const file = path.join(root, entry.slice(tab + 1));
    const stat = fs.lstatSync(file);
    let bytes: Buffer;
    if (mode === '120000') {
      assert.ok(stat.isSymbolicLink(), 'A tracked source link changed type.');
      bytes = fs.readlinkSync(file, { encoding: 'buffer' });
    } else {
      assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'A tracked source file changed type.');
      assert.equal(fs.realpathSync(file), file, 'Tracked source must not pass through a redirected directory.');
      assert.equal(Boolean(stat.mode & 0o111), mode === '100755', 'Tracked source executable permissions changed.');
      bytes = fs.readFileSync(file);
    }
    const actual: string = createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    assert.equal(actual, expected, 'Tracked source bytes must match the committed Git blobs.');
  }
}
function checkout(directory: string): Checkout {
  const root = fs.realpathSync(directory);
  assert.equal(fs.realpathSync(git(root, ['rev-parse', '--show-toplevel'])), root, 'An exact repository checkout root is required.');
  assert.equal(git(root, ['status', '--porcelain']), '', 'Application and rehearsal checkouts must remain clean.');
  verifyTrackedBytes(root);
  return { root, commit: git(root, ['rev-parse', 'HEAD']), commonDirectory: fs.realpathSync(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])) };
}
function moduleFile(application: Checkout, kind: ModuleKind): string {
  assert.ok(Object.hasOwn(applicationModules, kind), 'Only fixed application qualification modules may be imported.');
  const file = path.join(application.root, 'platform/industrial-data-platform', applicationModules[kind]);
  assert.equal(fs.realpathSync(file), file, 'Qualification inputs must be ordinary files in the selected application checkout.');
  assert.ok(fs.statSync(file).isFile());
  return file;
}

/** Test implementation and application implementation have distinct identities.
 * Every executable application helper comes from the clean image-source tree;
 * no image is rebound to a later test-only commit. */
export function captureRehearsalSource(harnessRoot: string, applicationRoot: string, lock: ImageSource): RehearsalSourceCustody {
  assert.equal(lock.contract, 'pilot.image-lock.v1'); assert.equal(lock.source.dirty, false);
  const harness = checkout(harnessRoot), application = checkout(applicationRoot);
  assert.equal(harness.commonDirectory, application.commonDirectory, 'Rehearsal and application must belong to the same repository.');
  assert.equal(application.commit, lock.source.commit, 'The selected application must match the original image-source commit.');
  const dependencyManifests: Record<string, string> = {};
  for (const relative of ['platform/industrial-data-platform/package.json', 'platform/industrial-data-platform/package-lock.json']) {
    const sourceHash = hash(path.join(application.root, relative));
    assert.equal(hash(path.join(harness.root, relative)), sourceHash, 'Qualification host dependency declarations must match the selected application.');
    dependencyManifests[relative] = sourceHash;
  }
  const applicationInputs = Object.fromEntries((Object.keys(applicationModules) as ModuleKind[]).map(kind => {
    const file = moduleFile(application, kind); return [kind, { file, sha256: hash(file) }];
  })) as RehearsalSourceCustody['applicationInputs'];
  return { contract: 'orphic.rehearsal-source-custody.v2', harness, application, dependencyManifests, applicationInputs };
}

export async function importApplicationInput(custody: RehearsalSourceCustody, kind: ModuleKind): Promise<Record<string, any>> {
  const file = moduleFile(custody.application, kind);
  assert.equal(hash(file), custody.applicationInputs[kind]?.sha256, 'Application qualification input changed before import.');
  return import(pathToFileURL(file).href);
}

export function verifyRehearsalSource(custody: RehearsalSourceCustody): void {
  for (const original of [custody.harness, custody.application]) assert.deepEqual(checkout(original.root), original, 'A qualification checkout changed during execution.');
  for (const [relative, digest] of Object.entries(custody.dependencyManifests)) {
    for (const root of [custody.harness.root, custody.application.root]) assert.equal(hash(path.join(root, relative)), digest);
  }
  for (const kind of Object.keys(applicationModules) as ModuleKind[]) assert.equal(hash(moduleFile(custody.application, kind)), custody.applicationInputs[kind].sha256);
}
