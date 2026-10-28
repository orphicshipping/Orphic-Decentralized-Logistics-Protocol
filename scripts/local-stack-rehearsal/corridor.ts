/** Actual browser/controller/worker qualification of the closed corridor graph.
 * This helper observes existing authorities; it never submits a child, advances
 * a controller lease, synthesizes an outcome, or changes a numerical method.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hashCanonical } from '../../platform/industrial-data-platform/src/foundation/canonical';
import { CORRIDOR_STEPS, type CorridorDefinition, type CorridorMapping, type CorridorScenario } from '../../platform/industrial-data-platform/src/pilot/corridor-workflow';
import { importApplicationInput, type RehearsalSourceCustody } from './source-custody';

// SQL/JSON projections have no exported static shape. Runtime assertions below
// keep this one dynamic boundary distinct from the typed fixture and browser.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type BrowserResponse = { status(): number; url(): string; headers(): Record<string, string>; request(): { method(): string; postDataJSON(): Row } };
type Locator = { fill(value: string): Promise<void>; click(): Promise<void>; waitFor(options?: { state?: 'detached' }): Promise<void> };
type Download = { failure(): Promise<string | null>; path(): Promise<string | null> };
type Page = { getByLabel(name: string, options: { exact: boolean }): Locator; getByRole(role: string, options?: { name?: string; exact?: boolean }): Locator; waitForResponse(predicate: (response: BrowserResponse) => boolean): Promise<BrowserResponse>; waitForEvent(event: 'download'): Promise<Download> };
type Reference = { observationId: string; observationDigest: string };
type Fixture = { raw: Row[]; scenario: CorridorScenario; mapping: CorridorMapping; definition: CorridorDefinition };
type Reply = { status: number; value: Row; headers: Record<string, string> };
type Registered = { id: string; version: string; runtime: string; imageDigest: string };
export const CORRIDOR_REHEARSAL_PLAN_ID = 'abstract-corridor-plan';
export const CORRIDOR_REHEARSAL_TENANT = 'pilot-huron-south';
export type CorridorRehearsalOptions = {
  sourceCustody: RehearsalSourceCustody; page: Page;
  originalResponseJson: (response: BrowserResponse) => Promise<Row>;
  images: Record<string, string>; catalog: Row; registered: Registered[];
  stage: (target: string, body: unknown, status?: number) => Promise<Row>;
  command: (text: string, route?: string, status?: number) => Promise<unknown>;
  browserFetch: (route: string, purpose: string, method?: string, body?: unknown) => Promise<Reply>;
  waitFor: (label: string, predicate: () => Promise<boolean>, timeout?: number) => Promise<void>;
  check: (label: string) => void; startController: () => Promise<void>;
};
function object(value: unknown): Row { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as Row; }
function sha(value: unknown): string { assert.equal(typeof value, 'string'); assert.match(value as string, /^[a-f0-9]{64}$/); return value as string; }
function reference(value: unknown): Reference {
  const row = object(value); assert.equal(typeof row.observationId, 'string'); assert.match(row.observationId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/);
  assert.equal(typeof row.observationDigest, 'string'); assert.match(row.observationDigest, /^sha256:[a-f0-9]{64}$/);
  return { observationId: row.observationId, observationDigest: row.observationDigest };
}
function unadmitted(value: Row) { assert.equal(value.standing ?? value.admission, 'UNADMITTED'); assert.equal(value.authoritative, false); assert.equal(value.executionAuthorized, false); }
function readHash(reply: Reply): string { assert.equal(reply.status, 200); return sha(reply.headers['x-read-receipt-hash']); }
function runRoute(planId: string, runId?: string) { return `/api/pilot/workflows?${new URLSearchParams({ planId, ...(runId ? { runId } : {}) })}`; }

/** Pure adaptation of a source-owned fixture using the actual public catalog.
 * Installed summaries expose four identity fields, not full registered specs.
 */
export function adaptCorridorFixture(seed: Fixture, catalog: Row, registered: Registered[], images: Record<string, string>): Fixture {
  assert.equal(catalog.tenantId, CORRIDOR_REHEARSAL_TENANT);
  const fixture = structuredClone(seed), implementations = object(catalog.capabilities).implementations;
  assert.ok(Array.isArray(implementations)); assert.equal(fixture.definition.implementations.length, 4);
  fixture.definition.planId = CORRIDOR_REHEARSAL_PLAN_ID;
  fixture.raw.forEach(row => { row.tenantId = CORRIDOR_REHEARSAL_TENANT; });
  fixture.scenario.tenantId = CORRIDOR_REHEARSAL_TENANT; fixture.scenario.routing.tenantId = CORRIDOR_REHEARSAL_TENANT; fixture.mapping.tenantId = CORRIDOR_REHEARSAL_TENANT;
  fixture.definition.implementations = CORRIDOR_STEPS.map((stage, index) => {
    assert.equal(seed.definition.implementations[index].id, stage.id); assert.equal(seed.definition.implementations[index].version, stage.version);
    const choices = implementations.filter((row: Row) => row.transformationId === stage.id && row.transformationVersion === stage.version);
    assert.equal(choices.length, 1, 'Each fixed corridor stage must select one advertised implementation.');
    const selected = object(choices[0]), { bindingDigest, ...committed } = selected; assert.equal(sha(bindingDigest), hashCanonical(committed), 'Advertised implementation bytes must match their binding digest.'); assert.equal(selected.runtime, stage.runtime); sha(selected.specDigest); sha(selected.sourceDigest);
    assert.equal(selected.imageDigest, images[stage.runtime]); assert.match(selected.imageDigest, /^sha256:[a-f0-9]{64}$/);
    assert.equal(selected.network, 'none'); assert.equal(selected.resources.gpuCount, 0); assert.deepEqual(Object.keys(selected.resources).sort(), ['cpuMillis', 'gpuCount', 'maxConcurrency', 'memoryMiB', 'timeoutMs']);
    for (const key of ['cpuMillis', 'memoryMiB', 'timeoutMs', 'maxConcurrency']) assert.ok(Number.isSafeInteger(selected.resources[key]) && selected.resources[key] > 0);
    const installed = registered.filter(row => row.id === stage.id && row.version === stage.version);
    assert.equal(installed.length, 1); assert.equal(installed[0].runtime, stage.runtime); assert.equal(installed[0].imageDigest, selected.imageDigest);
    return { id: stage.id, version: stage.version, runtime: stage.runtime, specDigest: selected.specDigest, imageDigest: selected.imageDigest, resources: structuredClone(selected.resources) };
  });
  const resources = fixture.definition.implementations.map(binding => binding.resources);
  fixture.definition.bounds.reservedCpuMillis = 3 * (resources.reduce((sum, r) => sum + r.cpuMillis, 0) + Math.max(...resources.map(r => r.cpuMillis)));
  fixture.definition.bounds.peakMemoryMiB = 2 * Math.max(...resources.map(r => r.memoryMiB));
  return fixture;
}

/** Only actual returned retention references become definition source custody. */
export function bindCorridorReferences(fixture: Fixture, rawReceipts: unknown[], scenarioReceipt: unknown, mappingReceipt: unknown | null): CorridorDefinition {
  const raw = rawReceipts.map(reference), scenario = reference(scenarioReceipt), mapping = mappingReceipt === null ? null : reference(mappingReceipt);
  assert.deepEqual(raw.map(row => row.observationId).sort(), fixture.raw.map(row => row.id).sort());
  assert.equal(scenario.observationId, fixture.scenario.id); if (mapping) assert.equal(mapping.observationId, fixture.mapping.id);
  const sourceEvidence = [...raw, scenario, ...(mapping ? [mapping] : [])].sort((a, b) => a.observationId.localeCompare(b.observationId));
  assert.equal(new Set(sourceEvidence.map(row => row.observationId)).size, sourceEvidence.length, 'Retained source references must not alias.');
  return { ...structuredClone(fixture.definition), enabled: false, scenario, mapping, sourceEvidence };
}

/** Pure checks over protected owner evidence, reused by the live observer. */
export function assertCorridorChildEvidence(parent: Row, index: number, binding: Row, implementation: Row, status: Reply, result: Reply, derived: Row) {
  readHash(status); readHash(result); const job = object(status.value.job), history = object(status.value.attemptHistory);
  assert.equal(job.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(job.maxAttempts, 3); assert.equal(job.state, 'succeeded'); assert.equal(job.admission, 'UNADMITTED');
  assert.deepEqual(job.transformation, { id: binding.id, version: binding.version }); sha(job.inputDigest); sha(job.outputDigest);
  const accepted = parent.steps.filter((step: Row) => step.index === index && step.stage === 'COMPLETED'); assert.equal(accepted.length, 1);
  const step = accepted[0]; assert.equal(step.body.jobId, job.id); assert.equal(step.body.inputDigest, job.inputDigest); assert.equal(step.body.outputDigest, job.outputDigest);
  assert.deepEqual(result.value.job, job); assert.equal(result.value.result.jobId, job.id); assert.equal(result.value.result.contractId, binding.id); assert.equal(result.value.result.contractVersion, binding.version);
  assert.equal(result.value.result.imageDigest, binding.imageDigest); assert.equal(result.value.result.admission, 'UNADMITTED');
  assert.equal(history.contract, 'scale.compute-attempt-history.v1'); assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.truncated, false);
  assert.ok(history.events.length >= 2 && history.events.length <= 6); const starts = history.events.filter((event: Row) => event.phase === 'started'), terminals = history.events.filter((event: Row) => event.phase === 'terminal');
  assert.ok(Number.isSafeInteger(job.attempt) && job.attempt >= 1 && job.attempt <= 3); assert.equal(history.latestGenerationsLimit, 50); assert.equal(starts.length, job.attempt); assert.equal(terminals.length, job.attempt);
  for (const event of history.events) {
    assert.ok(Number.isSafeInteger(event.generation) && event.generation >= 1 && event.generation <= job.attempt); assert.match(event.eventId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i); assert.match(event.attemptId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i); assert.equal(event.inputDigest, job.inputDigest); sha(event.parameterDigest); assert.equal(event.parameterDigest, history.events[0].parameterDigest); sha(event.leaseTokenHash); assert.equal(event.admission, 'UNADMITTED'); assert.equal(event.authoritative, false);
    assert.deepEqual(event.selection, { contractId: binding.id, contractVersion: binding.version, specDigest: binding.specDigest, runtime: binding.runtime, sourceDigest: implementation.sourceDigest, imageDigest: binding.imageDigest, resources: binding.resources });
  }
  for (const start of starts) { const terminal = terminals.filter((event: Row) => event.generation === start.generation); assert.equal(terminal.length, 1); assert.equal(terminal[0].attemptId, start.attemptId); assert.equal(terminal[0].leaseTokenHash, start.leaseTokenHash); }
  const success = terminals.filter((event: Row) => event.generation === job.attempt && event.outcome === 'succeeded'); assert.equal(success.length, 1); assert.equal(success[0].outputDigest, job.outputDigest); assert.deepEqual(success[0].outputObservationIds, job.outputObservationIds); assert.deepEqual(success[0].outputArtifactIds, job.outputArtifactIds);
  assert.equal(derived.contract, 'pilot.workflow-step-result.v1'); assert.equal(derived.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(derived.runId, parent.runId); assert.equal(derived.index, index);
  assert.equal(derived.definitionDigest, parent.definition.contentDigest); assert.equal(derived.producer.jobId, job.id); assert.equal(derived.producer.methodId, binding.id); assert.equal(derived.producer.methodVersion, binding.version); assert.equal(derived.producer.specDigest, binding.specDigest); assert.equal(derived.producer.inputDigest, job.inputDigest); assert.equal(derived.producer.outputDigest, job.outputDigest);
  assert.deepEqual(derived.methodReceipt, result.value.result.value); assert.deepEqual(derived.attemptHistory, history); unadmitted(derived);
  const child = parent.childJobs.filter((row: Row) => row.jobId === job.id); assert.equal(child.length, 1); assert.equal(child[0].acceptance, 'ACCEPTED_CHILD'); assert.equal(child[0].index, index);
  return { step, job, history };
}

export async function rehearseCorridorWorkflow(options: CorridorRehearsalOptions) {
  const { page, stage, browserFetch, waitFor, check } = options;
  const [{ corridorFixture }, { createRetainedObservationEnvelope }] = await Promise.all([importApplicationInput(options.sourceCustody, 'corridorFixture'), importApplicationInput(options.sourceCustody, 'custody')]);
  const fixture = adaptCorridorFixture(corridorFixture(path.join(options.sourceCustody.application.root, 'platform/industrial-data-platform')), options.catalog, options.registered, options.images), planId = fixture.definition.planId;
  const retain = async (observation: Row) => { const receipt = await stage('observation', { observation }, 201); assert.equal(receipt.standing, 'UNADMITTED'); assert.equal(receipt.authoritative, false); assert.equal(receipt.observationDigest, createRetainedObservationEnvelope(CORRIDOR_REHEARSAL_TENANT, observation).observationDigest); return receipt; };
  const raw = []; for (const observation of fixture.raw) raw.push(await retain(observation));
  const scenario = await retain(fixture.scenario); fixture.mapping.scenarioDigest = reference(scenario).observationDigest; const mapping = await retain(fixture.mapping);
  const full = bindCorridorReferences(fixture, raw, scenario, mapping), route = (runId?: string) => runRoute(planId, runId);
  const plan = async () => { const reply = await browserFetch(route(), 'workflow-inspection'); readHash(reply); assert.equal(reply.value.contract, 'pilot.workflow-plan-status.v1'); assert.equal(reply.value.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(reply.value.planId, planId); unadmitted(reply.value); return reply.value; };
  const configure = async (definition: CorridorDefinition, expectedRevision: number) => {
    const configured = await stage('workflow', { operation: 'configure', expectedRevision, definition }, 200), current = await plan();
    assert.equal(configured.revision, expectedRevision + 1); assert.equal(current.revision, configured.revision); assert.equal(current.definitionDigest, configured.definitionDigest); assert.deepEqual(current.definition, definition); return current;
  };
  await configure(full, 0); const enabled = await configure({ ...full, enabled: true }, 1);
  const start = async (current: Row, key: string) => { const reply = await stage('workflow', { operation: 'start', planId, expectedRevision: current.revision, expectedDefinitionDigest: current.definitionDigest, idempotencyKey: key }, 200); assert.equal(reply.state, 'queued'); assert.equal(reply.duplicate, false); assert.match(reply.runId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/); return reply.runId as string; };
  const runId = await start(enabled, 'local-stack-corridor-computed');
  const claim = await browserFetch('/api/pilot/workflows', '', 'POST', { operation: 'claim', planId }); assert.equal(claim.status, 403); assert.ok(['forbidden', 'workflow-scope'].includes(claim.value.error));
  await options.startController();
  const terminal = async (id: string, expected: string) => { let reply: Reply | undefined; await waitFor(`corridor parent ${id} ${expected}`, async () => { reply = await browserFetch(route(id), 'workflow-inspection'); readHash(reply); if (['failed', 'cancelled'].includes(reply.value.run.state)) throw new Error(`Corridor parent ${id} ${reply.value.run.state}`); return reply.value.run.state === expected; }, 240_000); return reply!; };
  const completed = await terminal(runId, 'succeeded'), parent = object(completed.value); unadmitted(parent);
  assert.equal(parent.contract, 'pilot.workflow-run-status.v1'); assert.equal(parent.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(parent.planId, planId); assert.deepEqual(parent.definition.value, enabled.definition); assert.equal(parent.runId, runId); assert.equal(parent.run.revision, 2); assert.equal(parent.definition.contentDigest, enabled.definitionDigest);
  assert.equal(parent.steps.filter((step: Row) => step.stage === 'COMPLETED').length, 4); assert.equal(parent.childJobs.length, 4);
  const observation = async (ref: unknown) => { const r = reference(ref), reply = await browserFetch(`/api/pilot/observations?${new URLSearchParams(r)}`, 'observation-inspection'); readHash(reply); assert.equal(reply.value.observationId, r.observationId); assert.equal(reply.value.observationDigest, r.observationDigest); assert.equal(reply.value.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(reply.value.standing, 'UNADMITTED'); assert.equal(reply.value.authoritative, false); return reply.value.observation as Row; };
  const children: Row[] = [];
  for (const index of [0, 1, 2, 3]) {
    const binding = enabled.definition.implementations[index], implementation = options.catalog.capabilities.implementations.find((row: Row) => row.transformationId === binding.id && row.transformationVersion === binding.version);
    const step = parent.steps.find((entry: Row) => entry.index === index && entry.stage === 'COMPLETED'); assert.ok(step);
    const status = await browserFetch(`/api/pilot/compute?${new URLSearchParams({ jobId: step.body.jobId, include: 'status' })}`, 'compute-status');
    const result = await browserFetch(`/api/pilot/compute?${new URLSearchParams({ jobId: step.body.jobId, include: 'result' })}`, 'compute-result-inspection');
    const request = await observation(step.body.request), derived = await observation(step.body.derived);
    assert.equal(request.contract, 'pilot.operational-request.v1'); assert.equal(request.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(request.request.tenantId, CORRIDOR_REHEARSAL_TENANT); assert.equal(step.body.payloadDigest, `sha256:${hashCanonical(request.request)}`);
    const supports: Reference[] = [...full.sourceEvidence, reference(parent.definition.declaration), ...children.map(row => reference(row.derivedResult))];
    assert.deepEqual(step.body.sourceEvidence.map((row: Row) => row.observationId).sort(), [...request.request.inputObservationIds].sort());
    for (const source of step.body.sourceEvidence) assert.deepEqual(source, supports.find(row => row.observationId === source.observationId));
    assert.deepEqual(derived.handoff.scenario, full.scenario); assert.deepEqual(derived.handoff.mapping, full.mapping); assert.deepEqual(derived.handoff.source, fixture.scenario.source); assert.equal(derived.handoff.support, 'DECLARED_ABSTRACT_ONLY'); assert.equal(derived.handoff.physicalCompatibilityEstablished, false);
    const inspected = assertCorridorChildEvidence(parent, index, binding, implementation, status, result, derived);
    children.push({ index, generation: step.generation, jobId: inspected.job.id, methodId: binding.id, methodVersion: binding.version, specDigest: binding.specDigest, runtime: binding.runtime, imageDigest: binding.imageDigest, sourceDigest: implementation.sourceDigest, resources: binding.resources, maxAttempts: inspected.job.maxAttempts, inputDigest: inspected.job.inputDigest, outputDigest: inspected.job.outputDigest, request: reference(step.body.request), sourceEvidence: step.body.sourceEvidence, derivedResult: reference(step.body.derived), statusRead: { kind: 'compute', jobId: inspected.job.id, include: 'status' }, statusReadReceiptHash: readHash(status), resultReadReceiptHash: readHash(result), attemptHistory: inspected.history });
  }
  const last = parent.occurrences.at(-1); assert.equal(last.kind, 'COMPLETED'); const finalResult = reference(last.body.result), assessment = await observation(finalResult);
  assert.ok(Number.isFinite(Date.parse(parent.run.deadlineAt))); assert.equal(Date.parse(assessment.deadline), Date.parse(parent.run.deadlineAt));
  assert.equal(assessment.contract, 'pilot.abstract-corridor-assessment-result.v1'); assert.equal(assessment.runId, runId); assert.equal(assessment.definitionDigest, parent.definition.contentDigest); assert.deepEqual(assessment.scenario, full.scenario); assert.deepEqual(assessment.mapping, full.mapping); unadmitted(assessment);
  for (const field of ['sourceRights', 'independentValidation', 'domainQualification']) { assert.equal(assessment[field], 'UNRESOLVED'); assert.equal(assessment.summary[field], 'UNRESOLVED'); }
  assert.deepEqual(assessment.summary.source, fixture.scenario.source); assert.equal(assessment.summary.admission, 'UNADMITTED'); assert.equal(assessment.summary.executionAuthorized, false); assert.equal(assessment.summary.physicalCompatibilityEstablished, false); assert.equal(assessment.summary.status, 'ENGINEERING_ASSESSMENT_COMPUTED'); assert.equal(assessment.summary.solver, 'CANDIDATE_FEASIBLE'); assert.equal(assessment.summary.candidateCheck, 'CANDIDATE_FEASIBLE'); assert.equal(assessment.summary.candidateCheckingIndependence, 'SAME_IMPLEMENTATION_RECOMPUTATION');
  assert.equal(assessment.measurementSupportEstablished, false); assert.equal(assessment.physicalCompatibilityEstablished, false);
  assert.deepEqual(assessment.childSupport.map((row: Row) => [row.index, row.jobId, row.outputDigest, row.result]), children.map(row => [row.index, row.jobId, row.outputDigest, row.derivedResult]));
  check('Actual corridor parent completed four bound Rust/Julia/Node jobs with protected owner attempt history and unresolved scientific authority');

  const response = (predicate: (reply: BrowserResponse) => boolean) => { const pending = page.waitForResponse(predicate).then(async (reply: BrowserResponse) => { assert.equal(reply.status(), 200); return { value: await options.originalResponseJson(reply), headers: reply.headers(), requestBody: reply.request().method() === 'POST' ? reply.request().postDataJSON() : null }; }); void pending.catch(() => {}); return pending; };
  await options.command('open operations'); await page.getByLabel('Workflow plan ID', { exact: true }).fill(planId); await page.getByLabel('Workflow run ID', { exact: true }).fill(runId);
  const inspectedParent = response((reply: BrowserResponse) => { const url = new URL(reply.url()); return reply.request().method() === 'GET' && url.pathname === '/api/pilot/workflows' && url.searchParams.get('planId') === planId && url.searchParams.get('runId') === runId; });
  await page.getByRole('button', { name: 'Inspect parent evidence', exact: true }).click(); const ui = await inspectedParent; assert.deepEqual(ui.value, parent); sha(ui.headers['x-read-receipt-hash']);
  await page.getByRole('button', { name: 'Review fresh export…', exact: true }).click(); await page.getByRole('dialog').waitFor();
  const exportedParent = response((reply: BrowserResponse) => new URL(reply.url()).pathname === '/api/pilot/read' && reply.request().method() === 'POST'), downloaded = page.waitForEvent('download'); void downloaded.catch(() => {});
  await page.getByRole('button', { name: 'Confirm this exact request', exact: true }).click(); const exported = await exportedParent, download = await downloaded;
  assert.equal(await download.failure(), null); const file = await download.path(); assert.ok(file); assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), exported.value); assert.deepEqual(exported.value, parent);
  const selector = { kind: 'workflow', mode: 'run', planId, runId }; assert.ok(exported.requestBody); assert.deepEqual(exported.requestBody.source, selector); assert.equal(exported.headers['x-read-surface'], 'export');
  for (const field of ['x-read-receipt-hash', 'x-source-read-receipt-hash', 'x-result-digest']) sha(exported.headers[field]);
  assert.equal(exported.headers['x-result-digest'], ui.headers['x-result-digest']); assert.notEqual(exported.headers['x-read-receipt-hash'], exported.headers['x-source-read-receipt-hash']); assert.notEqual(exported.headers['x-source-read-receipt-hash'], ui.headers['x-read-receipt-hash']);
  check('Actual corridor parent evidence fields and fresh DOM download retain linked protected read/export custody');

  const withoutMapping = bindCorridorReferences(fixture, raw, scenario, null); await configure(withoutMapping, 2); const heldControl = await configure({ ...withoutMapping, enabled: true }, 3), heldId = await start(heldControl, 'local-stack-corridor-missing-mapping');
  const heldReply = await terminal(heldId, 'held'), held = object(heldReply.value); unadmitted(held); assert.equal(held.runId, heldId); assert.equal(held.planId, planId); assert.equal(held.run.revision, 4); assert.equal(held.definition.contentDigest, heldControl.definitionDigest); assert.equal(held.definition.value.mapping, null); assert.ok(Number.isFinite(Date.parse(held.run.deadlineAt))); assert.equal(held.childJobs.length, 0); assert.equal(held.steps.length, 0);
  const heldOccurrence = held.occurrences.at(-1); assert.equal(heldOccurrence.kind, 'HELD'); const heldResult = reference(heldOccurrence.body.result), heldAssessment = await observation(heldResult);
  for (const field of ['sourceRights', 'independentValidation', 'domainQualification']) { assert.equal(heldAssessment[field], 'UNRESOLVED'); assert.equal(heldAssessment.summary[field], 'UNRESOLVED'); }
  assert.equal(Date.parse(heldAssessment.deadline), Date.parse(held.run.deadlineAt)); assert.deepEqual(heldAssessment.scenario, withoutMapping.scenario); assert.equal(heldAssessment.mapping, null); assert.equal(heldAssessment.summary.solver, 'NOT_EXECUTED'); assert.equal(heldAssessment.summary.candidateCheck, 'NOT_EXECUTED'); assert.equal(heldAssessment.summary.status, 'HELD'); assert.ok(heldAssessment.summary.handoff.reasons.includes('explicit-scenario-mapping-unobserved')); assert.equal(heldAssessment.childSupport.length, 0); unadmitted(heldAssessment);
  const preserved = await browserFetch(route(runId), 'workflow-inspection'); readHash(preserved); assert.equal(preserved.value.run.state, 'succeeded'); assert.deepEqual(preserved.value.definition, parent.definition); assert.deepEqual(preserved.value.steps, parent.steps); assert.deepEqual(preserved.value.childJobs, parent.childJobs); assert.deepEqual(preserved.value.occurrences, parent.occurrences);
  const history = await plan(); assert.equal(history.revision, 4); assert.equal(history.totalRunCount, 2); assert.deepEqual(history.runs.map((row: Row) => row.runId).sort(), [runId, heldId].sort());
  check('Missing corridor mapping is HELD before child dispatch and later revisions preserve the original completed parent history');
  return { contract: 'orphic.actual-corridor-stack-rehearsal.v1', sourceCommit: options.sourceCustody.application.commit, tenantId: options.catalog.tenantId, planId, runId, revision: 2, definitionDigest: parent.definition.contentDigest, deadline: parent.run.deadlineAt, state: parent.run.state, sourceEvidence: full.sourceEvidence, scenario: full.scenario, mapping: full.mapping, children, finalResult,
    parentUi: { readReceiptHash: ui.headers['x-read-receipt-hash'], resultDigest: sha(ui.headers['x-result-digest']) }, parentExport: { readReceiptHash: exported.headers['x-read-receipt-hash'], sourceReadReceiptHash: exported.headers['x-source-read-receipt-hash'], resultDigest: exported.headers['x-result-digest'], source: selector, downloadMatches: true },
    held: { runId: heldId, revision: 4, definitionDigest: held.definition.contentDigest, deadline: held.run.deadlineAt, state: held.run.state, childJobs: held.childJobs.length, finalResult: heldResult, readReceiptHash: readHash(heldReply), priorRunHistoryPreserved: true }, operatorClaimDenied: true,
    sourceRights: 'UNRESOLVED', independentValidation: 'UNRESOLVED', domainQualification: 'UNRESOLVED', admission: 'UNADMITTED', measurementSupportEstablished: false, executionAuthorized: false, productionAuthorized: false, physicalActionAuthorized: false, scope: 'ACTUAL_COMPOSED_BROWSER_CONTROLLER_WORKERS_PROTECTED_DOCUMENT_CUSTODY_NO_NEW_SCIENTIFIC_AUTHORITY' };
}
