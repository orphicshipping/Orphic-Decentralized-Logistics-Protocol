/** Test-only DOM observer of the existing synthetic acquisition controller.
 * It never completes jobs, installs checkpoints, mints identities or fetches a provider. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonical, hashCanonical } from '../../platform/industrial-data-platform/src/foundation/canonical';
import { captureCleanReleaseSource } from '../../platform/industrial-data-platform/src/pilot/release-source';
import type { AcquisitionPlanControl } from '../../platform/industrial-data-platform/src/pilot/acquisition-control';
import { importApplicationInput, type RehearsalSourceCustody } from './source-custody';

// One bounded dynamic boundary: actual API/SQL JSON and browser response objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Reference = { observationId: string; observationDigest: string };
type StorageReference = Reference & { objectKey: string };
type Reply = { status: number; value: Row; headers: Record<string, string> };
type BrowserResponse = { status(): number; url(): string; headers(): Record<string, string>; request(): { method(): string; postDataJSON(): Row } };
type Locator = { click(): Promise<void>; waitFor(options?: { state?: 'detached' }): Promise<void>; innerText(): Promise<string> };
type Download = { failure(): Promise<string | null>; path(): Promise<string | null> };
type Page = { getByLabel(name: string, options: { exact: boolean }): Locator; getByRole(role: string, options?: { name?: string; exact?: boolean }): Locator; waitForResponse(predicate: (response: BrowserResponse) => boolean): Promise<BrowserResponse>; waitForEvent(event: 'download'): Promise<Download> };
type Registered = { id: string; version: string; runtime: string; imageDigest: string };
export const ACQUISITION_REHEARSAL_PLAN_ID = 'synthetic-huron-usgs';
export const ACQUISITION_REHEARSAL_TENANT = 'pilot-huron-south';
export type AcquisitionRehearsalOptions = {
  sourceCustody: RehearsalSourceCustody; page: Page;
  originalResponseJson(response: BrowserResponse): Promise<Row>;
  images: Record<string, string>; catalog: Row; registered: Registered[];
  stage(target: string, body: unknown, status?: number): Promise<Row>;
  command(text: string, route?: string, status?: number): Promise<unknown>;
  browserFetch(route: string, purpose: string, method?: string, body?: unknown): Promise<Reply>;
  waitFor(label: string, predicate: () => Promise<boolean>, timeout?: number): Promise<void>;
  check(label: string): void; startController(): Promise<void>;
  /** Root-owned read-only inspector; protected HTTP reads alone do not witness ciphertext or journal publication. */
  inspectStorage(jobId: string, observations: StorageReference[]): Promise<Row>;
};
const digest = (value: unknown) => `sha256:${hashCanonical(value)}`;
const plaintextHash = (value: unknown) => createHash('sha256').update(`${canonical(value)}\n`).digest('hex');
function object(value: unknown): Row { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as Row; }
function sha(value: unknown): string { assert.equal(typeof value, 'string'); assert.match(value as string, /^[a-f0-9]{64}$/); return value as string; }
function reference(value: unknown): Reference { const r = object(value); assert.match(r.observationId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/); assert.match(r.observationDigest, /^sha256:[a-f0-9]{64}$/); return { observationId: r.observationId, observationDigest: r.observationDigest }; }
function readHash(reply: Reply): string { assert.equal(reply.status, 200); return sha(reply.headers['x-read-receipt-hash']); }
function scope(value: Row) { assert.equal(value.tenantId, ACQUISITION_REHEARSAL_TENANT); }
function unadmitted(value: Row) { assert.equal(value.standing ?? value.admission, 'UNADMITTED'); assert.equal(value.authoritative, false); assert.equal(value.executionAuthorized, false); }
const statusRoute = `/api/pilot/acquisition?planId=${ACQUISITION_REHEARSAL_PLAN_ID}`;

export function acquisitionStackControl(source: Reference): AcquisitionPlanControl {
  reference(source);
  return { contract: 'pilot.acquisition-plan-control.v1', controllerServiceId: 'acquisition-controller', bounds: { maxPages: 4, maxItems: 8, maxBytes: 65536, maxDurationMs: 180000, maxAttempts: 3 },
    plan: { planId: ACQUISITION_REHEARSAL_PLAN_ID, enabled: false, sourceEnabled: true, mode: 'incremental', intervalSeconds: 86400,
      source: { sourceId: 'synthetic-usgs', adapterId: 'synthetic.usgs-pages.v1', adapterVersion: '1', configurationDigest: digest({ portfolio: ACQUISITION_REHEARSAL_PLAN_ID }), parameters: { portfolio: ACQUISITION_REHEARSAL_PLAN_ID } },
      cursorPolicy: { kind: 'opaque', parameterName: 'cursor', lookbackSeconds: 0 }, sourceObservationIds: [source.observationId] }, sourceEvidence: [source] };
}
export function acquisitionStackImplementation(catalog: Row, images: Record<string, string>, registered: Registered[]): Row {
  scope(catalog); assert.equal(catalog.contract, 'instrumentation.local-catalog.v1'); assert.equal(catalog.executionAuthorized, false);
  const methods = catalog.transformations.filter((m: Row) => m.id === 'acquisition.extract-usgs' && m.version === 'acquisition.extract-usgs.v1'); assert.equal(methods.length, 1);
  const choices = object(catalog.capabilities).implementations.filter((m: Row) => m.transformationId === methods[0].id && m.transformationVersion === methods[0].version); assert.equal(choices.length, 1);
  const selected = object(choices[0]), { bindingDigest, ...body } = selected; assert.equal(sha(bindingDigest), hashCanonical(body));
  assert.equal(selected.runtime, 'node'); assert.equal(selected.imageDigest, images.node); assert.match(selected.imageDigest, /^sha256:[a-f0-9]{64}$/); assert.equal(selected.sourceDigest, methods[0].sourceDigest); sha(selected.sourceDigest); sha(selected.specDigest);
  assert.equal(selected.network, 'none'); assert.equal(selected.resources.gpuCount, 0);
  const installed = registered.filter(m => m.id === selected.transformationId && m.version === selected.transformationVersion); assert.equal(installed.length, 1); assert.equal(installed[0].runtime, 'node'); assert.equal(installed[0].imageDigest, selected.imageDigest);
  return structuredClone(selected);
}
export function assertAcquisitionCheckpoint(status: Row, control: AcquisitionPlanControl): { checkpoint: Row; run: Row; pages: Row[] } {
  scope(status); unadmitted(status); assert.equal(status.contract, 'pilot.acquisition-status.v1'); assert.equal(status.planId, control.plan.planId);
  assert.equal(status.sourceAuthenticityEstablished, false); assert.equal(status.scientificCompletenessEstablished, false);
  assert.equal(status.control.revision, 2); assert.deepEqual(status.control.control, control); assert.equal(status.control.controlDigest, digest(control));
  const checkpoint = object(status.checkpoint), { contentDigest, ...body } = checkpoint; assert.equal(contentDigest, digest(body));
  scope(checkpoint); unadmitted(checkpoint); assert.equal(checkpoint.contract, 'pilot.acquisition-checkpoint.v1'); assert.equal(checkpoint.planId, control.plan.planId); assert.equal(checkpoint.revision, 2); assert.equal(checkpoint.bindingDigest, status.control.bindingDigest);
  assert.equal(checkpoint.sequence, 1); assert.equal(checkpoint.previousCheckpointDigest, null); assert.equal(checkpoint.position, 'synthetic-revision-2'); assert.equal(checkpoint.checkpointInstalled, true); assert.equal(checkpoint.storageSupport, "LOCAL_AUTHENTICATED_REREAD");
  assert.equal(checkpoint.bucketPolicyEnforcementVerified, false); assert.equal(checkpoint.sourceAuthenticityEstablished, false); assert.equal(checkpoint.scientificCompletenessEstablished, false); assert.equal(checkpoint.listingCompletenessSupport, 'ADAPTER_DECLARED_ONLY');
  reference(checkpoint.installationEvidence); assert.equal(checkpoint.pageSupport.length, 2);
  const matches = status.runs.filter((r: Row) => r.runId === checkpoint.runId); assert.equal(matches.length, 1); const run = object(matches[0]); assert.equal(run.revision, 2); assert.equal(run.state, 'succeeded'); assert.ok(Number.isSafeInteger(run.attempt) && run.attempt >= 1 && run.attempt <= 3);
  const pages = run.pages.filter((p: Row) => p.stage === 'VERIFIED').sort((a: Row, b: Row) => a.index - b.index); assert.deepEqual(pages.map((p: Row) => p.index), [0, 1]); assert.equal(run.pages.length, 4);
  for (const p of pages) { const captures = run.pages.filter((v: Row) => v.stage === 'CAPTURED' && v.index === p.index); assert.equal(captures.length, 1); assert.deepEqual(captures[0].body, { manifest: p.body.manifest, capture: p.body.capture }); assert.equal(p.body.manifest.index, p.index);
    const support = checkpoint.pageSupport[p.index]; assert.deepEqual(support, { index: p.index, manifestDigest: p.body.manifest.manifestDigest, jobId: p.body.capture.jobId, outputDigest: p.body.outputDigest }); }
  assert.equal(pages[0].body.manifest.requestToken, null); assert.equal(pages[0].body.manifest.nextPageToken, pages[1].body.manifest.requestToken); assert.equal(pages[1].body.manifest.nextPageToken, null); assert.equal(pages[0].body.manifest.listingId, pages[1].body.manifest.listingId);
  return { checkpoint, run, pages };
}
export function assertAcquisitionChild(implementation: Row, page: Row, sourceEnvelope: Row, requestEnvelope: Row, status: Reply, result: Reply, expected: { inputDigest: string; parameterDigest: string }): void {
  readHash(status); readHash(result); const job = object(status.value.job), value = object(result.value.result.value), request = object(requestEnvelope.observation.request), raw = object(sourceEnvelope.observation);
  scope(sourceEnvelope); scope(requestEnvelope); scope(raw); scope(job); scope(value); assert.equal(job.inputDigest, expected.inputDigest); assert.equal(job.state, 'succeeded'); assert.equal(job.admission, 'UNADMITTED'); assert.equal(job.id, page.body.capture.jobId); assert.equal(job.outputDigest, page.body.outputDigest); assert.deepEqual(result.value.job, job);
  assert.deepEqual(job.transformation, { id: implementation.transformationId, version: implementation.transformationVersion });
  assert.equal(status.headers["x-result-digest"], hashCanonical(status.value)); assert.equal(result.headers["x-result-digest"], job.outputDigest);
  const retained = object(result.value.result); assert.equal(retained.jobId, job.id); assert.equal(retained.contractId, implementation.transformationId); assert.equal(retained.contractVersion, implementation.transformationVersion); assert.equal(retained.imageDigest, implementation.imageDigest); assert.equal(retained.admission, 'UNADMITTED'); assert.equal(plaintextHash(retained), job.outputDigest);
  assert.deepEqual(job.inputObservationIds, [sourceEnvelope.observationId]); assert.deepEqual(reference(sourceEnvelope), reference(page.body.capture.source)); assert.deepEqual(reference(requestEnvelope), reference(page.body.capture.request));
  assert.equal(raw.contract, 'pilot.acquired-document.v1'); assert.equal(raw.rawUtf8Digest, `sha256:${createHash("sha256").update(Buffer.from(raw.rawDocumentJson,"utf8")).digest("hex")}`); assert.equal(raw.coverage, 'PARTIAL_OR_UNKNOWN'); assert.equal(raw.sourceAuthenticityEstablished, false);
  assert.equal(requestEnvelope.observation.contract, 'pilot.operational-request.v1'); assert.equal(request.contract, 'acquisition.extract-usgs.request.v1'); scope(request); assert.equal(request.rawDocumentJson, raw.rawDocumentJson); assert.equal(request.partial, true); assert.deepEqual(request.conflictsWith, []); assert.deepEqual(request.inputObservationIds, [raw.id]);
  assert.equal(value.contract, 'acquisition.extract-usgs.receipt.v1'); assert.equal(value.methodVersion, implementation.transformationVersion); assert.equal(value.extractionId, request.extractionId); assert.equal(value.inputDigest, digest(request)); assert.equal(value.rawUtf8Digest, raw.rawUtf8Digest); assert.equal(value.rawUtf8Digest, page.body.manifest.rawUtf8Digest);
  assert.equal(value.rawByteCount, Buffer.byteLength(raw.rawDocumentJson)); assert.equal(value.document.partial, true); assert.equal(value.status, 'HELD'); assert.deepEqual(value.sourceObservationIds, request.sourceObservationIds); assert.equal(value.coverage.completenessEstablished, false); assert.equal(value.coverage.truncated, false); unadmitted(value); assert.equal(value.measurementSupportEstablished, false);
  const { contentDigest, ...body } = value; assert.equal(contentDigest, digest(body)); assert.equal(value.records.length, 1);
  const feature = JSON.parse(raw.rawDocumentJson).features[0], record = value.records[0]; assert.equal(record.fields.eventId, feature.id); assert.equal(record.fields.magnitude.value, feature.properties.mag); assert.equal(record.partial, true); assert.equal(record.status, 'HELD'); assert.deepEqual(record.sourceObservationIds, request.sourceObservationIds); assert.deepEqual(record.conflictsWithRecordIds, []); assert.equal(record.fields.physicalValidityEstablished, false); assert.equal(record.fields.location.verticalReference, null); assert.equal(record.fields.magnitude.uncertainty, null); assert.equal(record.fields.magnitude.unit, "1"); assert.equal(record.fields.location.depthKm, feature.geometry.coordinates[2]);
  const history = object(status.value.attemptHistory); assert.equal(history.contract, 'scale.compute-attempt-history.v1'); assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.truncated, false); assert.equal(history.latestGenerationsLimit, 50); assert.equal(job.maxAttempts, 3);
  const starts = history.events.filter((e: Row) => e.phase === 'started'), ends = history.events.filter((e: Row) => e.phase === 'terminal'); assert.equal(starts.length, job.attempt); assert.equal(ends.length, job.attempt); assert.equal(history.events.length, starts.length + ends.length); assert.ok(job.attempt >= 1 && job.attempt <= 3);
  assert.equal(new Set(history.events.map((event: Row) => event.eventId)).size, history.events.length);
  for (let i = 0; i < starts.length; i++) { const a = starts[i], b = ends[i]; for (const event of [a, b]) { assert.equal(typeof event.eventId, 'string'); assert.ok(event.eventId.length > 0); assert.equal(typeof event.attemptId, 'string'); assert.ok(event.attemptId.length > 0); sha(event.leaseTokenHash); assert.equal(event.partialResult, 'none-retained'); assert.ok(Number.isFinite(Date.parse(event.recordedAt))); } assert.equal(a.leaseTokenHash, b.leaseTokenHash); assert.equal(a.generation, i + 1); assert.equal(b.generation, i + 1); assert.equal(a.attemptId, b.attemptId); assert.equal(a.inputDigest, job.inputDigest); assert.equal(b.inputDigest, job.inputDigest); assert.equal(a.parameterDigest, expected.parameterDigest); assert.equal(b.parameterDigest, expected.parameterDigest);
    for (const event of [a, b]) { assert.deepEqual(event.selection, { contractId: implementation.transformationId, contractVersion: implementation.transformationVersion, specDigest: implementation.specDigest, runtime: 'node', sourceDigest: implementation.sourceDigest, imageDigest: implementation.imageDigest, resources: implementation.resources }); assert.equal(event.admission, 'UNADMITTED'); assert.equal(event.authoritative, false); }
  }
  const final = ends.at(-1); assert.equal(final.outcome, 'succeeded'); assert.equal(final.outputDigest, job.outputDigest); assert.deepEqual(final.outputObservationIds, job.outputObservationIds); assert.deepEqual(final.outputArtifactIds, job.outputArtifactIds); assert.equal(final.resultKey, `compute/${job.id}/results/${job.outputDigest}.json`);
}
export function assertAcquisitionStorage(proof: Row, job: Row, implementation: Row, envelopes: Row[]): void {
  assert.equal(proof.contract, 'orphic.local-stack-storage-proof.v1'); scope(proof); assert.equal(proof.jobId, job.id); assert.equal(proof.state, 'succeeded'); assert.equal(proof.attempt, job.attempt); assert.equal(proof.contractId, implementation.transformationId); assert.equal(proof.imageDigest, implementation.imageDigest); assert.equal(proof.outputDigest, job.outputDigest); assert.equal(proof.admission, 'UNADMITTED'); assert.equal(proof.encryptedMagic, 'IDPOBJ01'); assert.equal(proof.authenticatedDecryption, true); assert.equal(proof.outboxPublications, 1); assert.equal(proof.journalPublications, 1); assert.equal(proof.outboxEventId, proof.journalEventId); assert.equal(typeof proof.outboxEventId, 'string'); assert.ok(proof.outboxEventId.length > 0);
  assert.equal(new Set(envelopes.map(e => e.observationId)).size, envelopes.length); assert.equal(proof.encryptedObservations.length, envelopes.length);
  for (const envelope of envelopes) { const matches = proof.encryptedObservations.filter((r: Row) => r.observationId === envelope.observationId); assert.equal(matches.length, 1); const r = matches[0]; assert.deepEqual(reference(r), reference(envelope)); assert.equal(r.objectKey, envelope.objectKey); assert.equal(r.encryptedMagic, 'IDPOBJ01'); assert.equal(r.authenticatedDecryption, true); assert.equal(r.plaintextSha256, plaintextHash(envelope)); }
}


/** Publication can lag the completed protected read; only a fully bound witness can pass. */
export async function waitForAcquisitionStorage(options: Pick<AcquisitionRehearsalOptions, 'waitFor' | 'inspectStorage'>, job: Row, implementation: Row, envelopes: Row[]): Promise<Row> {
  let storage: Row | undefined;
  await options.waitFor(`actual extraction ${job.id} encrypted/outbox/journal custody`, async () => {
    try { storage = await options.inspectStorage(job.id, envelopes.map(e => ({ ...reference(e), objectKey: e.objectKey }))); }
    catch { return false; }
    if (storage.outboxPublications !== 1 || storage.journalPublications !== 1) return false;
    assertAcquisitionStorage(storage, job, implementation, envelopes); return true;
  }, 30000);
  assert.ok(storage); assertAcquisitionStorage(storage, job, implementation, envelopes); return storage;
}

async function acquisitionApplication(custody: RehearsalSourceCustody) {
  assert.deepEqual(captureCleanReleaseSource(custody.application.root), custody.application);
  const files = ['src/pilot/acquisition-control.ts', 'src/pilot/acquisition-plans.ts'].map(relative => path.join(custody.application.root, 'platform/industrial-data-platform', relative));
  const hashes = Object.fromEntries(files.map(file => { assert.equal(fs.realpathSync(file), file); assert.ok(fs.statSync(file).isFile()); return [file, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]; }));
  const [control, plans, retained] = await Promise.all([import(pathToFileURL(files[0]).href), import(pathToFileURL(files[1]).href), importApplicationInput(custody, 'custody')]);
  const verify = () => { assert.deepEqual(captureCleanReleaseSource(custody.application.root), custody.application); for (const file of files) assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), hashes[file]); };
  verify(); return { control, plans, retained, hashes, verify };
}
async function freshExport(options: AcquisitionRehearsalOptions, text: string, source: Row, identity: (value: Row) => void): Promise<Row> {
  await options.command(text, source.kind === 'acquisition' ? '/api/pilot/acquisition' : '/api/pilot/compute');
  identity(JSON.parse(await options.page.getByLabel('Exact response JSON', { exact: true }).innerText()));
  await options.page.getByRole('button', { name: 'Review fresh export…', exact: true }).click(); await options.page.getByRole('dialog').waitFor();
  const pending = options.page.waitForResponse(r => new URL(r.url()).pathname === '/api/pilot/read' && r.request().method() === 'POST').then(async r => ({ status: r.status(), value: await options.originalResponseJson(r), headers: r.headers(), body: r.request().postDataJSON() })); void pending.catch(() => {});
  const downloaded = options.page.waitForEvent('download'); void downloaded.catch(() => {});
  await options.page.getByRole('button', { name: 'Confirm this exact request', exact: true }).click(); const reply = await pending, download = await downloaded;
  readHash(reply); assert.equal(reply.headers['x-read-surface'], 'export'); assert.deepEqual(reply.body, { surface: 'export', source }); sha(reply.headers['x-source-read-receipt-hash']); assert.notEqual(reply.headers['x-read-receipt-hash'], reply.headers['x-source-read-receipt-hash']); identity(reply.value);
  assert.equal(await download.failure(), null); const file = await download.path(); assert.ok(file); assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), reply.value); await options.page.getByRole('dialog').waitFor({ state: 'detached' });
  return { readReceiptHash: reply.headers['x-read-receipt-hash'], sourceReadReceiptHash: reply.headers['x-source-read-receipt-hash'], resultDigest: sha(reply.headers['x-result-digest']), downloadedCanonicalDigest: hashCanonical(reply.value) };
}

export async function rehearseAcquisition(options: AcquisitionRehearsalOptions): Promise<Row> {
  const app = await acquisitionApplication(options.sourceCustody);
  const catalogReply = await options.browserFetch('/api/pilot/instruments', 'instrumentation-catalog-inspection'); readHash(catalogReply); assert.equal(catalogReply.headers["x-result-digest"], hashCanonical(catalogReply.value)); assert.deepEqual(catalogReply.value, options.catalog);
  const implementation = acquisitionStackImplementation(catalogReply.value, options.images, options.registered);
  const observation = { id: 'local-stack-acquisition-plan-evidence', tenantId: ACQUISITION_REHEARSAL_TENANT, synthetic: true, partial: true, conflictsWith: [], sourceRightsEstablished: false };
  const receipt = await options.stage('observation', { observation }, 201); assert.equal(receipt.standing, 'UNADMITTED'); assert.equal(receipt.authoritative, false); assert.equal(receipt.observationDigest, app.retained.createRetainedObservationEnvelope(ACQUISITION_REHEARSAL_TENANT, observation).observationDigest);
  const control = acquisitionStackControl(reference(receipt)); app.control.validateAcquisitionControl(control);
  const disabled = await options.stage('acquisition', { operation: 'configure', expectedRevision: 0, control }, 200); assert.equal(disabled.revision, 1); assert.equal(disabled.controlDigest, app.control.acquisitionControlDigest(control));
  const disabledRead = await options.browserFetch(statusRoute, 'acquisition-status-inspection'); readHash(disabledRead); assert.equal(disabledRead.headers['x-result-digest'], hashCanonical(disabledRead.value)); scope(disabledRead.value); unadmitted(disabledRead.value); assert.equal(disabledRead.value.control.revision, 1); assert.deepEqual(disabledRead.value.control.control, control); assert.equal(disabledRead.value.control.controlDigest, digest(control)); assert.equal(disabledRead.value.checkpoint, null);
  control.plan.enabled = true; const enabled = await options.stage('acquisition', { operation: 'configure', expectedRevision: 1, control }, 200); assert.equal(enabled.revision, 2); assert.equal(enabled.controlDigest, app.control.acquisitionControlDigest(control));
  await options.startController(); let observed: Reply | undefined;
  await options.waitFor('actual synthetic acquisition controller checkpoint', async () => { observed = await options.browserFetch(statusRoute, 'acquisition-status-inspection'); readHash(observed); assert.equal(observed.headers['x-result-digest'], hashCanonical(observed.value)); scope(observed.value); for (const run of observed.value.runs) if (['failed', 'cancelled', 'partial', 'dead-letter'].includes(run.state)) throw new Error(`Actual acquisition run failed: ${String(run.errorCode ?? run.state)}`); return observed.value.checkpoint !== null; }, 180000);
  assert.ok(observed); const parent = assertAcquisitionCheckpoint(observed.value, control); assert.equal(parent.checkpoint.bindingDigest, app.plans.acquisitionPlanBindingDigest(control.plan));
  const observationReads: Row[] = [];
  const readObservation = async (ref: Reference): Promise<Row> => { const reply = await options.browserFetch(`/api/pilot/observations?${new URLSearchParams(ref)}`, 'observation-inspection'); readHash(reply); const envelope = app.retained.validateRetainedObservationEnvelope(reply.value, ACQUISITION_REHEARSAL_TENANT, app.retained.retainedObservationReferences([ref])[0]); assert.equal(reply.headers['x-observation-digest'], ref.observationDigest); assert.equal(reply.headers['x-result-digest'], ref.observationDigest.slice(7)); observationReads.push({ ...ref, readReceiptHash: reply.headers['x-read-receipt-hash'] }); return envelope; };
  const installation = await readObservation(reference(parent.checkpoint.installationEvidence)); scope(installation.observation); assert.equal(installation.observation.planId, control.plan.planId); assert.equal(installation.observation.revision, 2); assert.equal(installation.observation.bindingDigest, parent.checkpoint.bindingDigest); for (const flag of ["bucketPolicyEnforcementVerified", "sourceAuthenticityEstablished", "scientificCompletenessEstablished"]) assert.equal(installation.observation[flag], false); assert.equal(installation.observation.storageSupport, "LOCAL_AUTHENTICATED_REREAD"); assert.equal(installation.observation.contract, 'pilot.acquisition-installation-support.v1'); assert.equal(installation.observation.runId, parent.run.runId); assert.deepEqual(installation.observation.pageSupport, parent.checkpoint.pageSupport); assert.equal(installation.observation.standing, 'UNADMITTED'); assert.equal(installation.observation.authoritative, false);
  const children: Row[] = [];
  for (const page of parent.pages) {
    const source = await readObservation(reference(page.body.capture.source)), request = await readObservation(reference(page.body.capture.request));
    const m = page.body.manifest, prepared = app.control.prepareAcquisitionPage(ACQUISITION_REHEARSAL_TENANT, control, { index: m.index, requestToken: m.requestToken, nextPageToken: m.nextPageToken, listingId: m.listingId, documentJson: source.observation.rawDocumentJson, itemCount: m.itemCount, nextPosition: m.nextPosition, positionRelation: m.positionRelation });
    assert.deepEqual(prepared.manifest, m); assert.deepEqual(prepared.prepared.sourceObservation, source.observation); assert.deepEqual(prepared.prepared.requestObservation, request.observation); assert.ok(source.observation.rawDocumentJson.includes('\r\n')); assert.ok(source.observation.rawDocumentJson.includes('π'));
    const jobId = page.body.capture.jobId, status = await options.browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(jobId)}`, 'compute-status'), result = await options.browserFetch(`/api/pilot/compute?jobId=${encodeURIComponent(jobId)}&include=result`, 'compute-result-inspection');
    const expected = app.retained.prepareGovernedComputeSubmission({ tenantId: ACQUISITION_REHEARSAL_TENANT, contractId: implementation.transformationId, contractVersion: implementation.transformationVersion, idempotencyKey: m.capture.idempotencyKey, payload: prepared.prepared.payload, sourceEvidence: [reference(source)], requestEvidence: reference(request) });
    assertAcquisitionChild(implementation, page, source, request, status, result, { inputDigest: expected.inputDigest, parameterDigest: hashCanonical(expected.parameters) }); const envelopes = [source, request, installation];
    const storage = await waitForAcquisitionStorage(options, status.value.job, implementation, envelopes);
    const exported = await freshExport(options, `result ${jobId}`, { kind: 'compute', jobId, include: 'result' }, value => { scope(value.job); assert.equal(value.job.id, jobId); assert.equal(value.job.outputDigest, result.value.job.outputDigest); assert.deepEqual(value.result, result.value.result); });
    children.push({ index: page.index, jobId, manifestDigest: m.manifestDigest, rawUtf8Digest: m.rawUtf8Digest, source: reference(source), request: reference(request), outputDigest: result.value.job.outputDigest, method: { id: implementation.transformationId, version: implementation.transformationVersion, sourceDigest: implementation.sourceDigest, specDigest: implementation.specDigest, imageDigest: implementation.imageDigest }, attemptHistory: status.value.attemptHistory, statusReadReceipt: readHash(status), resultReadReceipt: readHash(result), export: exported, storage, admission: 'UNADMITTED' });
  }
  const parentExport = await freshExport(options, `acquisition ${ACQUISITION_REHEARSAL_PLAN_ID}`, { kind: 'acquisition', planId: ACQUISITION_REHEARSAL_PLAN_ID }, value => { const v = assertAcquisitionCheckpoint(value, control); assert.equal(v.checkpoint.contentDigest, parent.checkpoint.contentDigest); assert.equal(v.run.runId, parent.run.runId); });
  app.verify(); options.check('Actual DOM acquisition revisions, locked-image controller checkpoint, encrypted raw/request/result custody and fresh protected exports agree');
  return { contract: 'orphic.actual-acquisition-stack-rehearsal.v1', tenantId: ACQUISITION_REHEARSAL_TENANT, planId: ACQUISITION_REHEARSAL_PLAN_ID, runId: parent.run.runId, revision: 2, checkpointDigest: parent.checkpoint.contentDigest, checkpointReference: { planId: ACQUISITION_REHEARSAL_PLAN_ID, runId: parent.run.runId, revision: 2, checkpointDigest: parent.checkpoint.contentDigest }, installationEvidence: reference(installation), declaration: reference(observed.value.control.declaration), sourceCommit: options.sourceCustody.application.commit, applicationModuleSha256: app.hashes, catalogReadReceipt: catalogReply.headers['x-read-receipt-hash'], parentReadReceipt: observed.headers['x-read-receipt-hash'], parentExport, observationReads, children, controllerImageBinding: options.images.node, controllerStartup: 'ROOT_OWNED_LOCKED_PROFILE_CALLBACK', adapter: 'synthetic.usgs-pages.v1', scientificCompletenessEstablished: false, sourceAuthenticityEstablished: false, sourceRightsEstablished: false, corridorInputsDerived: false, admission: 'UNADMITTED', productionAuthorized: false, physicalActionAuthorized: false };
}
