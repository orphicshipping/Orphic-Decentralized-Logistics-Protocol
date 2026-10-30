import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureCleanReleaseSource, type ReleaseSourceCheckout } from '../../platform/industrial-data-platform/src/pilot/release-source';

const applicationModules = {
  operations: 'src/pilot/operations-rehearsal.ts',
  custody: 'src/pilot/governed-compute.ts',
  approvals: 'src/pilot/approval.ts',
  rehearsal: 'src/pilot/rehearsal.ts',
  fixtures: 'tests/catalog-public-fixture.ts',
  corridorFixture: 'tests/fixtures/corridor-workflow.ts',
  acquisitionControl: 'src/pilot/acquisition-control.ts',
  acquisitionPlans: 'src/pilot/acquisition-plans.ts',
  releaseImages: 'src/pilot/release-readiness.ts',
  releaseInventory: 'src/pilot/release-inventory.ts',
  releaseLock: 'src/pilot/release-lock-file.ts',
} as const;
type ModuleKind = keyof typeof applicationModules;
type ImageSource = { contract: string; source: { commit: string; dirty: boolean } };
type Checkout = ReleaseSourceCheckout;
export type RehearsalSourceCustody = {
  contract: 'orphic.rehearsal-source-custody.v2';
  harness: Checkout;
  application: Checkout;
  dependencyManifests: Record<string, string>;
  applicationInputs: Record<ModuleKind, { file: string; sha256: string }>;
};
const hash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function checkout(directory: string): Checkout {
  const source = captureCleanReleaseSource(directory);
  assert.equal(source.root, fs.realpathSync(directory), 'An exact repository checkout root is required.');
  return source;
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
  assert.equal(lock.contract, 'pilot.image-lock.v3', 'The complete eleven-role image lock contract is required.'); assert.equal(lock.source.dirty, false);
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

// Fixed application modules have heterogeneous callable exports, bound to committed bytes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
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

/** Compare complete catalog identities without collapsing duplicates. Expected
 * rows must come from the selected application input, never an API reply. */
export function assertExactCatalogRows(actual: unknown, expected: readonly Record<string, unknown>[], fields: readonly string[], label: string): void {
  assert.ok(Array.isArray(actual) && Array.isArray(expected) && actual.length <= 10_000 && expected.length > 0 && expected.length <= 10_000, `${label}: bounded catalog rows required.`);
  assert.ok(fields.length >= 2 && fields[0] === 'id' && fields[1] === 'version');
  const tuples = (rows: readonly unknown[]) => {
    const identities = new Set<string>();
    return rows.map(value => {
      assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${label}: catalog object required.`);
      const row = value as Record<string, unknown>;
      const tuple = fields.map(field => { assert.ok(typeof row[field] === 'string' && row[field].length > 0 && row[field].length <= 512, `${label}: missing bounded ${field}.`); return row[field]; });
      const identity = JSON.stringify(tuple.slice(0, 2));
      assert.ok(!identities.has(identity), `${label}: duplicate catalog identity.`); identities.add(identity);
      return JSON.stringify(tuple);
    }).sort();
  };
  assert.deepEqual(tuples(actual), tuples(expected), `${label}: catalog differs from the selected application.`);
}
