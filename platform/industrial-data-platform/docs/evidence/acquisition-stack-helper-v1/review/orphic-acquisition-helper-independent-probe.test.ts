import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canonical, hashCanonical } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/foundation/canonical';
import { configuredCapabilityRuntimeCatalog } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/capabilities/runtime-catalog';
import { capabilityCatalog } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/capabilities/catalog';
import { createRetainedObservationEnvelope, prepareGovernedComputeSubmission, retainedComputeResultDigest } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/pilot/governed-compute';
import { acquisitionControlDigest, acquisitionDigest, prepareAcquisitionPage, validateAcquisitionControl } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/pilot/acquisition-control';
import { acquisitionPlanBindingDigest } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/pilot/acquisition-plans';
import { executeAcquisitionExtractor } from '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/src/scientific/acquisition-extractors';
import { ACQUISITION_REHEARSAL_TENANT as tenant, acquisitionStackControl, acquisitionStackImplementation, assertAcquisitionCheckpoint, assertAcquisitionChild, assertAcquisitionStorage, waitForAcquisitionStorage } from '/workspace/orphic-acquisition-stack-helper/scripts/local-stack-rehearsal/acquisition';

const root = '/workspace/orphic-acquisition-stack-helper/platform/industrial-data-platform/';
function setup() {
  const image = `sha256:${'1'.repeat(64)}`, images = { node: image }, specs = configuredCapabilityRuntimeCatalog(root, { PILOT_NODE_IMAGE_DIGEST: image });
  const spec = specs.find(s => s.id === 'acquisition.extract-usgs')!;
  const catalog = { contract: 'instrumentation.local-catalog.v1', tenantId: tenant, executionAuthorized: false, transformations: [spec], capabilities: capabilityCatalog(specs) };
  const registered = specs.map(s => ({ id: s.id, version: s.version, runtime: s.runtime, imageDigest: s.imageDigest! }));
  const implementation = acquisitionStackImplementation(catalog, images, registered);
  const declaration = createRetainedObservationEnvelope(tenant, { id: 'plan-source', tenantId: tenant, partial: true });
  const ref = (e: { observationId: string; observationDigest: string }) => ({ observationId: e.observationId, observationDigest: e.observationDigest });
  const control = acquisitionStackControl(ref(declaration)); control.plan.enabled = true;
  const pages = [0, 1].map(index => {
    const documentJson = '{\r\n"type":"FeatureCollection","features":' + JSON.stringify([{ type: 'Feature', id: `synthetic-event-${index}`, properties: { mag: index === 0 ? 0 : null, magType: 'mw', time: 1793102400000, updated: 1793102400000, place: 'Synthetic Huron π', status: 'reviewed' }, geometry: { type: 'Point', coordinates: [10 + index, 45, 8] } }]) + '\r\n}';
    const input = { index, requestToken: index === 0 ? null : 'synthetic-page-2', nextPageToken: index === 0 ? 'synthetic-page-2' : null, listingId: 'synthetic-listing', documentJson, itemCount: 1, nextPosition: 'synthetic-revision-2', positionRelation: 'ADVANCE' as const };
    const { prepared, manifest } = prepareAcquisitionPage(tenant, control, input), source = createRetainedObservationEnvelope(tenant, prepared.sourceObservation), request = createRetainedObservationEnvelope(tenant, prepared.requestObservation);
    const submission = prepareGovernedComputeSubmission({ tenantId: tenant, contractId: spec.id, contractVersion: spec.version, idempotencyKey: prepared.idempotencyKey, payload: prepared.payload, sourceEvidence: [ref(source)], requestEvidence: ref(request) });
    const value = executeAcquisitionExtractor(spec.id, prepared.payload), retained = { jobId: `child-${index}`, contractId: spec.id, contractVersion: spec.version, imageDigest: image, admission: 'UNADMITTED', value }, outputDigest = retainedComputeResultDigest(retained);
    const job = { id: `child-${index}`, tenantId: tenant, state: 'succeeded', maxAttempts: 3, attempt: 1, admission: 'UNADMITTED', transformation: { id: spec.id, version: spec.version }, inputDigest: submission.inputDigest, inputObservationIds: [source.observationId], outputDigest, outputObservationIds: [], outputArtifactIds: [value.extractionId] };
    const selection = { contractId: spec.id, contractVersion: spec.version, specDigest: implementation.specDigest, runtime: 'node', sourceDigest: implementation.sourceDigest, imageDigest: image, resources: implementation.resources };
    const event = { leaseTokenHash: 'b'.repeat(64), recordedAt: '2026-10-28T12:00:00.000Z', partialResult: 'none-retained', attemptId: `attempt-${index}`, generation: 1, inputDigest: job.inputDigest, parameterDigest: hashCanonical(submission.parameters), selection, admission: 'UNADMITTED', authoritative: false };
    const headers = { 'x-read-receipt-hash': 'a'.repeat(64) }, history = { contract: 'scale.compute-attempt-history.v1', unrecordedThroughGeneration: 0, truncated: false, latestGenerationsLimit: 50, events: [{ ...event, eventId: `start-${index}`, phase: 'started' }, { ...event, eventId: `terminal-${index}`, phase: 'terminal', outcome: 'succeeded', outputDigest, outputObservationIds: [], outputArtifactIds: [value.extractionId], resultKey: `compute/${job.id}/results/${outputDigest}.json` }] };
    return { source, request, status: { status: 200, headers: {...headers,"x-result-digest":hashCanonical({job,attemptHistory:history})}, value: { job, attemptHistory: history } }, result: { status: 200, headers: {...headers,"x-result-digest":outputDigest}, value: { job, result: retained } }, expected: { inputDigest: submission.inputDigest, parameterDigest: hashCanonical(submission.parameters) }, captured: { index, stage: 'CAPTURED', body: { manifest, capture: { jobId: job.id, source: ref(source), request: ref(request) } } }, verified: { index, stage: 'VERIFIED', body: { manifest, capture: { jobId: job.id, source: ref(source), request: ref(request) }, outputDigest } } };
  });
  const body = { contract: 'pilot.acquisition-checkpoint.v1', tenantId: tenant, planId: control.plan.planId, revision: 2, bindingDigest: acquisitionPlanBindingDigest(control.plan), runId: 'observed-run', sequence: 1, previousCheckpointDigest: null, position: 'synthetic-revision-2', checkpointInstalled: true, storageSupport: "LOCAL_AUTHENTICATED_REREAD", bucketPolicyEnforcementVerified: false, sourceAuthenticityEstablished: false, scientificCompletenessEstablished: false, listingCompletenessSupport: 'ADAPTER_DECLARED_ONLY', installationEvidence: ref(declaration), standing: 'UNADMITTED', authoritative: false, executionAuthorized: false, pageSupport: pages.map(p => ({ index: p.verified.index, manifestDigest: p.verified.body.manifest.manifestDigest, jobId: p.status.value.job.id, outputDigest: p.status.value.job.outputDigest })) };
  const status = { contract: 'pilot.acquisition-status.v1', tenantId: tenant, planId: control.plan.planId, standing: 'UNADMITTED', authoritative: false, executionAuthorized: false, sourceAuthenticityEstablished: false, scientificCompletenessEstablished: false, control: { revision: 2, control, controlDigest: acquisitionControlDigest(control), bindingDigest: acquisitionPlanBindingDigest(control.plan) }, checkpoint: { ...body, contentDigest: acquisitionDigest(body) }, runs: [{ runId: 'observed-run', revision: 2, attempt: 1, state: 'succeeded', pages: pages.flatMap(p => [p.captured, p.verified]) }] };
  return { image, images, spec, catalog, registered, implementation, declaration, control, pages, status };
}

test('fixed control starts disabled, uses only the installed synthetic portfolio and never adds routing or provider authority', () => {
  const f = setup(), control = acquisitionStackControl({ observationId: f.declaration.observationId, observationDigest: f.declaration.observationDigest });
  assert.equal(control.plan.enabled, false); assert.equal(control.plan.intervalSeconds, 86400); assert.equal(control.plan.source.adapterId, 'synthetic.usgs-pages.v1'); assert.equal(control.plan.source.parameters.portfolio, 'synthetic-huron-usgs'); assert.deepEqual(validateAcquisitionControl(control), control);
  assert.throws(() => acquisitionStackControl({ observationId: '../outside', observationDigest: f.declaration.observationDigest }));
  assert.throws(() => validateAcquisitionControl({ ...control, plan: { ...control.plan, source: { ...control.plan.source, parameters: { portfolio: 'external-provider' } } } }));
});
test('catalog selection rejects self-rehashed wrong language/image/source and mismatched installed tuples', () => {
  const f = setup(); assert.equal(f.implementation.runtime, 'node');
  for (const field of ['runtime', 'imageDigest', 'sourceDigest'] as const) { const catalog = structuredClone(f.catalog), selected = catalog.capabilities.implementations.find(r => r.transformationId === f.spec.id)!; if (field === 'runtime') selected.runtime = 'julia'; else selected[field] = field === 'imageDigest' ? `sha256:${'f'.repeat(64)}` : 'f'.repeat(64); const { bindingDigest: _, ...body } = selected; void _; selected.bindingDigest = hashCanonical(body); assert.throws(() => acquisitionStackImplementation(catalog, f.images, f.registered)); }
  assert.throws(() => acquisitionStackImplementation({ ...f.catalog, tenantId: 'foreign' }, f.images, f.registered)); assert.throws(() => acquisitionStackImplementation(f.catalog, f.images, []));
});
test('checkpoint proof preserves actual captured/verified pairs and refuses forged scope, unsupported completeness and changed upstream digests', () => {
  const f = setup(); assert.equal(assertAcquisitionCheckpoint(f.status, f.control).pages.length, 2);
  for (const mutate of [(s: typeof f.status) => { s.tenantId = 'foreign'; }, (s: typeof f.status) => { s.runs[0].state = 'failed'; }, (s: typeof f.status) => { s.checkpoint.pageSupport[0].outputDigest = 'f'.repeat(64); s.checkpoint.contentDigest = acquisitionDigest(Object.fromEntries(Object.entries(s.checkpoint).filter(([k]) => k !== 'contentDigest'))); }, (s: typeof f.status) => { s.checkpoint.scientificCompletenessEstablished = true; s.checkpoint.contentDigest = acquisitionDigest(Object.fromEntries(Object.entries(s.checkpoint).filter(([k]) => k !== 'contentDigest'))); }]) { const status = structuredClone(f.status); mutate(status); assert.throws(() => assertAcquisitionCheckpoint(status, f.control)); }
});
test('actual source bytes, zero/null magnitude and partiality survive extraction; forged outer/attempt identity and missingness refuse', () => {
  const f = setup(); for (const p of f.pages) assertAcquisitionChild(f.implementation, p.verified, p.source, p.request, p.status, p.result, p.expected);
  assert.equal((f.pages[0].result.value.result.value.records[0].fields.magnitude as {value:unknown}).value, 0); assert.equal((f.pages[1].result.value.result.value.records[0].fields.magnitude as {value:unknown}).value, null);
  for (const mutate of [(p: typeof f.pages[number]) => { p.status.value.attemptHistory.events[0].selection.imageDigest = `sha256:${'f'.repeat(64)}`; }, (p: typeof f.pages[number]) => { p.status.value.attemptHistory.unrecordedThroughGeneration = 1; }, (p: typeof f.pages[number]) => { p.result.value.result.imageDigest = `sha256:${'f'.repeat(64)}`; p.status.value.job.outputDigest = retainedComputeResultDigest(p.result.value.result); p.verified.body.outputDigest = p.status.value.job.outputDigest; }, (p: typeof f.pages[number]) => { (p.request.observation.request as {partial:boolean}).partial = false; }, (p: typeof f.pages[number]) => { p.source.observation.rawDocumentJson = (p.source.observation.rawDocumentJson as string).replaceAll('\r\n', '\n'); }]) { const p = structuredClone(f.pages[0]); mutate(p); p.status.headers['x-result-digest'] = hashCanonical(p.status.value); p.result.headers['x-result-digest'] = p.status.value.job.outputDigest; assert.throws(() => assertAcquisitionChild(f.implementation, p.verified, p.source, p.request, p.status, p.result, p.expected)); }
});
test('ciphertext/outbox/journal facts need separate bound witnesses and never follow from protected plaintext alone', () => {
  const f = setup(), p = f.pages[0], envelopes = [p.source, p.request];
  const proof = { contract: 'orphic.local-stack-storage-proof.v1', tenantId: tenant, jobId: p.status.value.job.id, state: 'succeeded', attempt: 1, contractId: f.spec.id, imageDigest: f.image, outputDigest: p.status.value.job.outputDigest, admission: 'UNADMITTED', encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outboxPublications: 1, journalPublications: 1, outboxEventId: 'event-one', journalEventId: 'event-one', encryptedObservations: envelopes.map(e => ({ observationId: e.observationId, observationDigest: e.observationDigest, objectKey: e.objectKey, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, plaintextSha256: createHash('sha256').update(`${canonical(e)}\n`).digest('hex') })) };
  assertAcquisitionStorage(proof, p.status.value.job, f.implementation, envelopes);
  for (const change of [{ authenticatedDecryption: false }, { journalEventId: 'other-event' }, { outboxPublications: 0 }, { encryptedObservations: [] }, { tenantId: 'foreign' }]) assert.throws(() => assertAcquisitionStorage({ ...proof, ...change }, p.status.value.job, f.implementation, envelopes));
  const changed = structuredClone(proof); changed.encryptedObservations[0].plaintextSha256 = p.source.observationDigest.slice(7); assert.throws(() => assertAcquisitionStorage(changed, p.status.value.job, f.implementation, envelopes));
});

test('publication lag retries within the bounded observer, but a published wrong witness fails immediately', async () => {
  const f = setup(), p = f.pages[0], envelopes = [p.source, p.request];
  const proof = { contract: 'orphic.local-stack-storage-proof.v1', tenantId: tenant, jobId: p.status.value.job.id, state: 'succeeded', attempt: 1, contractId: f.spec.id, imageDigest: f.image, outputDigest: p.status.value.job.outputDigest, admission: 'UNADMITTED', encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outboxPublications: 1, journalPublications: 1, outboxEventId: 'event-one', journalEventId: 'event-one', encryptedObservations: envelopes.map(e => ({ observationId: e.observationId, observationDigest: e.observationDigest, objectKey: e.objectKey, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, plaintextSha256: createHash('sha256').update(`${canonical(e)}\n`).digest('hex') })) };
  let calls = 0;
  const waitFor = async (_label: string, predicate: () => Promise<boolean>, timeout?: number) => { assert.equal(timeout, 30000); for (let i = 0; i < 3; i++) if (await predicate()) return; assert.fail('bounded observer did not see publication'); };
  const observed = await waitForAcquisitionStorage({ waitFor, inspectStorage: async (jobId, refs) => { assert.equal(jobId, p.status.value.job.id); assert.equal(refs.length, 2); calls++; if (calls === 1) throw new Error('publication pending'); if (calls === 2) return { ...proof, outboxPublications: 0 }; return proof; } }, p.status.value.job, f.implementation, envelopes);
  assert.deepEqual(observed, proof); assert.equal(calls, 3);
  await assert.rejects(() => waitForAcquisitionStorage({ waitFor, inspectStorage: async () => ({ ...proof, journalEventId: 'wrong' }) }, p.status.value.job, f.implementation, envelopes));
});


test('independent: repaired transport digests cannot hide attempt custody or checkpoint-lineage drift', () => {
  const original = setup(); let refused = 0;
  const mutations = [
    (p) => { p.status.value.job.tenantId = 'foreign'; p.result.value.job.tenantId = 'foreign'; },
    (p) => { p.status.value.attemptHistory.truncated = true; },
    (p) => { p.status.value.attemptHistory.unrecordedThroughGeneration = 1; },
    (p) => { p.status.value.attemptHistory.events[1].attemptId = 'different-lease-attempt'; },
    (p) => { p.status.value.attemptHistory.events[1].leaseTokenHash = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[0].generation = 2; },
    (p) => { p.status.value.attemptHistory.events[0].inputDigest = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[1].parameterDigest = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[1].selection.specDigest = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[0].selection.sourceDigest = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[1].selection.imageDigest = 'sha256:'+'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[1].selection.resources.gpuCount = 1; },
    (p) => { p.status.value.attemptHistory.events[1].outcome = 'failed'; },
    (p) => { p.status.value.attemptHistory.events[1].outputDigest = 'f'.repeat(64); },
    (p) => { p.status.value.attemptHistory.events[1].resultKey = 'compute/foreign/results/forged.json'; },
    (p) => { p.status.value.attemptHistory.events[1].outputArtifactIds = ['foreign']; },
    (p) => { p.status.value.attemptHistory.events[1].authoritative = true; },
    (p) => { p.status.value.attemptHistory.events[1].partialResult = 'retained'; },
  ];
  for (const mutate of mutations) {
    const f = structuredClone(original), p = f.pages[0]; const trustedImplementation = structuredClone(original.implementation); mutate(p);
    p.status.headers['x-result-digest'] = hashCanonical(p.status.value);
    assert.throws(() => assertAcquisitionChild(trustedImplementation, p.verified, p.source, p.request, p.status, p.result, p.expected), String(mutate)); refused++;
  }
  for (const mutate of [
    (s) => { s.checkpoint.revision = 1; }, (s) => { s.checkpoint.sequence = 2; },
    (s) => { s.checkpoint.previousCheckpointDigest = 'sha256:'+'f'.repeat(64); },
    (s) => { s.checkpoint.position = 'foreign-cursor'; },
    (s) => { s.checkpoint.bucketPolicyEnforcementVerified = true; },
    (s) => { s.checkpoint.sourceAuthenticityEstablished = true; },
    (s) => { s.runs[0].pages[1].body.capture.jobId = 'different-child'; },
    (s) => { s.runs[0].pages[3].body.manifest.requestToken = 'different-token'; },
  ]) {
    const f = structuredClone(original); mutate(f.status);
    const {contentDigest, ...body} = f.status.checkpoint; void contentDigest;
    f.status.checkpoint.contentDigest = acquisitionDigest(body);
    assert.throws(() => assertAcquisitionCheckpoint(f.status, f.control)); refused++;
  }
  assert.equal(refused, 26);
});
