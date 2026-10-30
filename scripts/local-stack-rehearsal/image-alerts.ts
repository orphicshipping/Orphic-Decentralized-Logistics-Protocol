import assert from 'node:assert/strict';
import { hashCanonical } from '../../platform/industrial-data-platform/src/foundation/canonical';
import { importApplicationInput, type RehearsalSourceCustody } from './source-custody';
// Protected heterogeneous API records are checked before receipt construction.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
type Ref = { observationId: string; observationDigest: string };
export const IMAGE_ALERT_CHECK = 'Cookie-governed image alerts retain exact evidence, require distinct authenticated receiver ACKs and drain ALERT plus HELD custody before recovery';
export const IMAGE_ALERT_RULE_ID = 'image-temperature';
export const IMAGE_ALERT_TENANT = 'pilot-huron-south';
export type ImageAlertOptions = {
  sourceCustody: RehearsalSourceCustody; apiImage: string;
  stage(target: string, body: unknown, status?: number): Promise<Row>;
  browserFetch(route: string, purpose: string, method?: string, body?: unknown): Promise<Row>;
  serviceCall(actor: 'controller' | 'receiver' | 'foreign', body: Record<string, unknown>): Promise<Row>;
  check(label: string): void;
};
function ref(value: Row): Ref {
  assert.match(value.observationId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/); assert.match(value.observationDigest, /^sha256:[a-f0-9]{64}$/);
  return { observationId: value.observationId, observationDigest: value.observationDigest };
}
/** Cookie controls and separate service identities exercise the actual compiled
 * application. No SQL writes or service token appear in the browser session. */
export async function rehearseImageAlerts(options: ImageAlertOptions) {
  const { createRetainedObservationEnvelope } = await importApplicationInput(options.sourceCustody, 'custody');
  return exerciseImageAlerts(options, createRetainedObservationEnvelope);
}
export async function exerciseImageAlerts(options: ImageAlertOptions, envelope: (tenant: string, value: Row) => Row) {
  const tenantId = IMAGE_ALERT_TENANT, ruleId = IMAGE_ALERT_RULE_ID, retainedReferences: Ref[] = [], occurrences: Row[] = [];
  const rule = { contract: 'pilot.alert-rule.v1', ruleId, sourceId: 'image-logger', metric: 'temperature', unit: 'Celsius', comparison: 'ABOVE', threshold: 8,
    maxAgeMs: 180_000, deliveryDeadlineMs: 180_000, maxAttempts: 3, backoffMs: 100, retentionMs: 180_000,
    controllerServiceId: 'image-alert-controller', receiverServiceId: 'image-alert-receiver', enabled: false };
  for (const expectedRevision of [0, 1]) {
    rule.enabled = expectedRevision === 1;
    const result = await options.stage('alerts', { operation: 'configure', ruleId, expectedRevision, rule: structuredClone(rule) }, 200);
    assert.equal(result.revision, expectedRevision + 1);
    const declaration = { id: `alert-rule-${hashCanonical(rule)}`, tenantId, contract: 'pilot.alert-rule-declaration.v1', rule: structuredClone(rule), authoritative: false };
    const expected = ref(envelope(tenantId, declaration));
    const read = await options.browserFetch(`/api/pilot/observations?${new URLSearchParams(expected)}`, 'observation-inspection');
    assert.equal(read.status, 200); assert.deepEqual(read.value.observation, declaration); assert.match(read.headers['x-read-receipt-hash'], /^[a-f0-9]{64}$/);
    retainedReferences.push(expected);
  }
  const call = async (actor: 'controller' | 'receiver' | 'foreign', body: Record<string, unknown>, expectedStatus = 200) => {
    const response = await options.serviceCall(actor, { ruleId, ...body }); assert.equal(response.status, expectedStatus); return response.value;
  };
  for (const sequence of [0, 1]) {
    const at = new Date().toISOString(), sample = { contract: 'pilot.telemetry-sample.v1', id: `image-alert-sample-${sequence}`, tenantId, sourceId: rule.sourceId,
      sequence, metric: rule.metric, unit: rule.unit, value: sequence === 0 ? 9 : 0, observedAt: at, receivedAt: at, partial: sequence === 1, conflictsWith: [] };
    const saved = await options.stage('observation', { observation: sample }, 201), observation = ref(saved); retainedReferences.push(observation);
    assert.equal(observation.observationDigest, envelope(tenantId, sample).observationDigest);
    const finding = sequence === 0 ? 'ALERT' : 'HELD';
    assert.equal((await call('controller', { operation: 'ingest', revision: 2, observation })).finding, finding);
    assert.equal((await call('controller', { operation: 'ingest', revision: 2, observation })).duplicate, true);
    const lease = await call('controller', { operation: 'claim' }); assert.equal(lease.claimed, true); assert.equal(lease.finding, finding); assert.equal(lease.attempt, 1);
    const binding = { occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken, messageDigest: lease.messageDigest };
    await call('controller', { operation: 'ack', ...binding }, 403);
    await call('foreign', { operation: 'ack', ...binding }, 403);
    await call('receiver', { operation: 'ack', ...binding, messageDigest: `sha256:${'f'.repeat(64)}` }, 409);
    assert.equal((await call('receiver', { operation: 'ack', ...binding })).acknowledged, true);
    assert.equal((await call('receiver', { operation: 'ack', ...binding })).duplicate, true);
    assert.match(lease.occurrenceId, /^alert-[a-f0-9]{64}$/); assert.match(lease.messageDigest, /^sha256:[a-f0-9]{64}$/);
    occurrences.push({ occurrenceId: lease.occurrenceId, messageDigest: lease.messageDigest, finding, attempt: 1, state: 'ACKNOWLEDGED' });
  }
  const status = await options.stage('alerts', { operation: 'status', ruleId }, 200);
  assert.equal(status.nextSequence, 2); assert.equal(status.occurrences, 2); assert.equal(status.recent.length, 2);
  assert.deepEqual(status.recent.map((row: Row) => row.finding).sort(), ['ALERT', 'HELD']);
  for (const row of status.recent) { assert.equal(row.state, 'ACKNOWLEDGED'); assert.equal(row.attempt, 1); assert.ok(occurrences.some(item => item.occurrenceId === row.occurrence_id && item.finding === row.finding)); }
  assert.notEqual(occurrences[0].occurrenceId, occurrences[1].occurrenceId);
  options.check(IMAGE_ALERT_CHECK);
  return { contract: 'orphic.image-alert-rehearsal.v1', sourceCommit: options.sourceCustody.application.commit, tenantId, ruleId, apiImage: options.apiImage,
    ruleRevisions: 2, retainedReferences: retainedReferences.sort((a, b) => a.observationId < b.observationId ? -1 : a.observationId > b.observationId ? 1 : 0), occurrences,
    cursor: 2, activeDeliveries: 0, duplicateIngestDeduplicated: true, duplicateAckDeduplicated: true, wrongActorAndForeignAcksRefused: true,
    changedMessageAckRefused: true, cookieControlsVerified: true, partialHeld: true, physicalActionAuthorized: false };
}
