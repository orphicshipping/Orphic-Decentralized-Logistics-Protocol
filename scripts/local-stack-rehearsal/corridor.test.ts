import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { capabilityCatalog } from '../../platform/industrial-data-platform/src/capabilities/catalog';
import { configuredCapabilityRuntimeCatalog } from '../../platform/industrial-data-platform/src/capabilities/runtime-catalog';
import { hashCanonical } from '../../platform/industrial-data-platform/src/foundation/canonical';
import { createRetainedObservationEnvelope } from '../../platform/industrial-data-platform/src/pilot/governed-compute';
import { corridorStageInput, validateCorridorDefinition, validateCorridorEvidence } from '../../platform/industrial-data-platform/src/pilot/corridor-workflow';
import { corridorFixture } from '../../platform/industrial-data-platform/tests/fixtures/corridor-workflow';
import { adaptCorridorFixture, assertCorridorChildEvidence, bindCorridorReferences, CORRIDOR_REHEARSAL_PLAN_ID, CORRIDOR_REHEARSAL_TENANT } from './corridor';

const root = fileURLToPath(new URL('../../platform/industrial-data-platform/', import.meta.url));
const digest = (value: string) => value.repeat(64);
function setup() {
  const images = { node: `sha256:${digest('1')}`, rust: `sha256:${digest('2')}`, julia: `sha256:${digest('3')}` };
  const specs = configuredCapabilityRuntimeCatalog(root, { PILOT_NODE_IMAGE_DIGEST: images.node, PILOT_RUST_IMAGE_DIGEST: images.rust, PILOT_JULIA_IMAGE_DIGEST: images.julia });
  const catalog = { tenantId: CORRIDOR_REHEARSAL_TENANT, capabilities: capabilityCatalog(specs) };
  const registered = specs.map(({ id, version, runtime, imageDigest }) => ({ id, version, runtime, imageDigest: imageDigest! }));
  const seed = corridorFixture(root), fixture = adaptCorridorFixture(seed, catalog, registered, images);
  const retain = (observation: unknown) => createRetainedObservationEnvelope(CORRIDOR_REHEARSAL_TENANT, observation);
  const raw = fixture.raw.map(retain), scenario = retain(fixture.scenario); fixture.mapping.scenarioDigest = scenario.observationDigest;
  const mapping = retain(fixture.mapping), definition = bindCorridorReferences(fixture, raw, scenario, mapping);
  return { images, specs, catalog, registered, seed, fixture, raw, scenario, mapping, definition, retain };
}

test('the selected fixture refuses a nonexistent qualification root instead of silently using the harness cwd', () => { assert.throws(() => corridorFixture(root + 'nonexistent-qualification-root'), /entrypoint is missing|ENOENT/); });

test('corridor adaptation uses exact advertised/installed bindings and the real tenant without modifying its source fixture', () => {
  const f = setup(), original = corridorFixture(root);
  assert.deepEqual(f.seed, original); assert.equal(f.definition.planId, CORRIDOR_REHEARSAL_PLAN_ID);
  assert.deepEqual(f.definition.implementations.map(row => row.runtime), ['rust', 'julia', 'node', 'node']);
  assert.equal(f.fixture.scenario.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(f.fixture.scenario.routing.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(f.fixture.mapping.tenantId, CORRIDOR_REHEARSAL_TENANT);
  assert.deepEqual(f.fixture.scenario.spatial, f.seed.scenario.spatial); assert.deepEqual(f.fixture.scenario.corridor, f.seed.scenario.corridor);
  assert.deepEqual(f.fixture.raw.map(row => row.value), [null, null]); assert.deepEqual(f.fixture.scenario.source, f.seed.scenario.source);
  assert.ok('datum' in f.fixture.scenario.spatialSemantics); assert.ok('epoch' in f.fixture.scenario.corridorSemantics); assert.equal(f.fixture.scenario.spatialSemantics.datum, 'UNKNOWN'); assert.equal(f.fixture.scenario.corridorSemantics.epoch, 'UNKNOWN');
  for (const binding of f.definition.implementations) { const publicBinding = f.catalog.capabilities.implementations.find(row => row.transformationId === binding.id)!; assert.equal(binding.specDigest, publicBinding.specDigest); assert.equal(binding.imageDigest, f.images[binding.runtime as keyof typeof f.images]); assert.deepEqual(binding.resources, publicBinding.resources); }
  assert.equal(f.definition.bounds.reservedCpuMillis, 3 * (f.definition.implementations.reduce((sum, row) => sum + row.resources.cpuMillis, 0) + Math.max(...f.definition.implementations.map(row => row.resources.cpuMillis))));
  validateCorridorDefinition(CORRIDOR_REHEARSAL_TENANT, f.definition); validateCorridorEvidence(CORRIDOR_REHEARSAL_TENANT, f.definition, { scenario: f.fixture.scenario, mapping: f.fixture.mapping });
});

test('wrong tenant, missing/duplicate selection, image, runtime and forged public binding refuse before any writes', () => {
  const mutations: ((value: ReturnType<typeof setup>) => void)[] = [
    f => { f.catalog.tenantId = 'foreign' },
    f => { f.catalog.capabilities.implementations = f.catalog.capabilities.implementations.filter(row => row.transformationId !== 'spatial.rtree') },
    f => { f.catalog.capabilities.implementations.push(f.catalog.capabilities.implementations.find(row => row.transformationId === 'spatial.rtree')!) },
    f => { f.images.rust = f.images.node }, f => { f.registered.find(row => row.id === 'spatial.rtree')!.imageDigest = f.images.node },
    f => { f.registered.find(row => row.id === 'spatial.rtree')!.runtime = 'node' },
    f => { const row = f.catalog.capabilities.implementations.find(row => row.transformationId === 'spatial.rtree')!; row.resources.cpuMillis++ },
    f => { f.seed.definition.implementations[0].id = 'unapproved-method' },
    ...['gpu', 'network', 'extra-resource'].map(kind => (f: ReturnType<typeof setup>) => { const row = f.catalog.capabilities.implementations.find(row => row.transformationId === 'spatial.rtree')!; if (kind === 'gpu') row.resources.gpuCount = 1; if (kind === 'network') Object.assign(row, { network: 'unreviewed' }); if (kind === 'extra-resource') Object.assign(row.resources, { command: 'unreviewed' }); const { bindingDigest, ...body } = row; void bindingDigest; row.bindingDigest = hashCanonical(body); }),
  ];
  for (const mutate of mutations) { const f = setup(); mutate(f); assert.throws(() => adaptCorridorFixture(f.seed, f.catalog, f.registered, f.images)); }
});

test('returned scenario/mapping references replace old fixture commitments and exact source union remains sorted', () => {
  const f = setup(); assert.notEqual(f.scenario.observationDigest, f.seed.definition.scenario.observationDigest);
  assert.equal(f.fixture.mapping.scenarioDigest, f.scenario.observationDigest); assert.equal(f.definition.scenario.observationDigest, f.scenario.observationDigest); assert.equal(f.definition.mapping!.observationDigest, f.mapping.observationDigest);
  assert.deepEqual(f.definition.sourceEvidence.map(row => row.observationId), [...f.raw.map(row => row.observationId), f.scenario.observationId, f.mapping.observationId].sort());
  assert.equal(f.definition.enabled, false);
  assert.throws(() => bindCorridorReferences(f.fixture, [f.raw[0], f.raw[0]], f.scenario, f.mapping));
  assert.throws(() => bindCorridorReferences(f.fixture, f.raw, { ...f.scenario, observationId: 'foreign' }, f.mapping));
  assert.throws(() => bindCorridorReferences(f.fixture, f.raw, f.scenario, { ...f.mapping, observationDigest: 'invalid' }));
  const wrongMapping = { ...f.fixture.mapping, scenarioDigest: f.seed.definition.scenario.observationDigest };
  assert.throws(() => validateCorridorEvidence(CORRIDOR_REHEARSAL_TENANT, f.definition, { scenario: f.fixture.scenario, mapping: wrongMapping }));
});

test('missing mapping is held at the actual source stage boundary with no Julia or routing payload or rewritten history', () => {
  const f = setup(), before = structuredClone(f.definition), held = bindCorridorReferences(f.fixture, f.raw, f.scenario, null);
  validateCorridorDefinition(CORRIDOR_REHEARSAL_TENANT, held); assert.equal(held.mapping, null); assert.equal(held.planId, before.planId);
  assert.equal(held.sourceEvidence.some(row => row.observationId === f.mapping.observationId), false);
  for (const index of [0, 1, 2, 3] as const) { const prepared = corridorStageInput(CORRIDOR_REHEARSAL_TENANT, held, { scenario: f.fixture.scenario, mapping: null }, index, [], [], held.sourceEvidence.map(row => row.observationId)); assert.equal(prepared.payload, null); assert.equal(prepared.handoff.status, 'HELD'); assert.ok(prepared.handoff.reasons.includes('explicit-scenario-mapping-unobserved')); }
  assert.deepEqual(f.definition, before); assert.equal(held.bounds.maxChildJobs, 5); assert.equal(held.bounds.maxComputeAttempts, 15);
});

/** Synthetic owner evidence for refusal tests only, never runtime evidence. */
function childEvidence() {
  const f = setup(), binding = f.definition.implementations[0], implementation = f.catalog.capabilities.implementations.find(row => row.transformationId === binding.id)!;
  const job = { id: 'actual-job-selector', tenantId: CORRIDOR_REHEARSAL_TENANT, state: 'succeeded', maxAttempts: 3, admission: 'UNADMITTED', transformation: { id: binding.id, version: binding.version }, inputDigest: digest('4'), outputDigest: digest('5'), attempt: 1, outputObservationIds: [], outputArtifactIds: ['result'] };
  const selection = { contractId: binding.id, contractVersion: binding.version, specDigest: binding.specDigest, runtime: binding.runtime, sourceDigest: implementation.sourceDigest, imageDigest: binding.imageDigest, resources: binding.resources }, attemptId = randomUUID();
  const event = { eventId: randomUUID(), attemptId, generation: 1, phase: 'started', outcome: null, leaseTokenHash: digest('6'), inputDigest: job.inputDigest, parameterDigest: digest('7'), selection, admission: 'UNADMITTED', authoritative: false };
  const history = { contract: 'scale.compute-attempt-history.v1', unrecordedThroughGeneration: 0, latestGenerationsLimit: 50, truncated: false, events: [event, { ...structuredClone(event), eventId: randomUUID(), phase: 'terminal', outcome: 'succeeded', outputDigest: job.outputDigest, outputObservationIds: [], outputArtifactIds: ['result'] }] };
  const result = { status: 200, headers: { 'x-read-receipt-hash': digest('8') }, value: { job, result: { jobId: job.id, contractId: binding.id, contractVersion: binding.version, imageDigest: binding.imageDigest, admission: 'UNADMITTED', value: { contract: 'synthetic-method-stub.v1' } } } };
  const parent = { runId: 'parent', definition: { contentDigest: `sha256:${digest('9')}` }, steps: [{ index: 0, stage: 'COMPLETED', body: { jobId: job.id, inputDigest: job.inputDigest, outputDigest: job.outputDigest } }], childJobs: [{ jobId: job.id, index: 0, acceptance: 'ACCEPTED_CHILD' }] };
  const status = { status: 200, headers: { 'x-read-receipt-hash': digest('a') }, value: { job, attemptHistory: history } };
  const derived = { contract: 'pilot.workflow-step-result.v1', tenantId: CORRIDOR_REHEARSAL_TENANT, runId: parent.runId, index: 0, definitionDigest: parent.definition.contentDigest, producer: { jobId: job.id, methodId: binding.id, methodVersion: binding.version, specDigest: binding.specDigest, inputDigest: job.inputDigest, outputDigest: job.outputDigest }, methodReceipt: result.value.result.value, attemptHistory: history, standing: 'UNADMITTED', authoritative: false, executionAuthorized: false };
  return { binding, implementation, parent, status, result, derived };
}

test('protected child checks reject cache-like missing history, wrong source/spec/image, output rebinding and authority claims', () => {
  const good = childEvidence(); assertCorridorChildEvidence(good.parent, 0, good.binding, good.implementation, good.status, good.result, good.derived);
  const mutations: ((value: ReturnType<typeof childEvidence>) => void)[] = [
    f => { f.status.value.attemptHistory.events = [] }, f => { f.status.value.attemptHistory.unrecordedThroughGeneration = 1 },
    f => { f.status.value.attemptHistory.events[0].selection.sourceDigest = digest('f') }, f => { f.status.value.attemptHistory.events[0].selection.specDigest = digest('f') },
    f => { f.result.value.result.imageDigest = 'sha256:' + digest('f') }, f => { f.parent.steps[0].body.outputDigest = digest('f') },
    f => { f.derived.definitionDigest = 'sha256:' + digest('f') }, f => { f.derived.executionAuthorized = true },
    f => { f.status.headers['x-read-receipt-hash'] = 'unrecorded' },
  ];
  for (const mutate of mutations) { const f = childEvidence(); mutate(f); assert.throws(() => assertCorridorChildEvidence(f.parent, 0, f.binding, f.implementation, f.status, f.result, f.derived)); }
});
