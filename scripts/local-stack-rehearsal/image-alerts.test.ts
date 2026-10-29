import assert from 'node:assert/strict';
import test from 'node:test';
import { createRetainedObservationEnvelope } from '../../platform/industrial-data-platform/src/pilot/governed-compute';
import { hashCanonical } from '../../platform/industrial-data-platform/src/foundation/canonical';
import { exerciseImageAlerts, IMAGE_ALERT_CHECK, type ImageAlertOptions } from './image-alerts';
import type { RehearsalSourceCustody } from './source-custody';
// Heterogeneous transport fixtures deliberately exercise proof refusal paths.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
function fixture(attack = '') {
  const values = new Map<string, Row>(), rows: Row[] = [], checked: string[] = []; let revision = 0, current: Row;
  const options: ImageAlertOptions = {
    sourceCustody: { application: { commit: 'a'.repeat(40) } } as RehearsalSourceCustody,
    apiImage: `sha256:${'b'.repeat(64)}`, check: value => checked.push(value),
    stage: async (target, raw, status) => {
      const body = raw as Row;
      if (target === 'observation') {
        assert.equal(status, 201); const envelope = createRetainedObservationEnvelope('pilot-huron-south', body.observation);
        values.set(envelope.observationId, envelope.observation); return envelope;
      }
      assert.equal(target, 'alerts'); assert.equal(status, 200);
      if (body.operation === 'configure') {
        assert.equal(body.expectedRevision, revision++);
        const id = `alert-rule-${hashCanonical(body.rule)}`;
        values.set(id, { id, tenantId: 'pilot-huron-south', contract: 'pilot.alert-rule-declaration.v1', rule: body.rule, authoritative: false });
        return { revision };
      }
      assert.equal(body.operation, 'status');
      return { nextSequence: 2, occurrences: 2, recent: rows.map(row => ({ ...row, state: attack === 'pending' ? 'PENDING' : row.state })) };
    },
    browserFetch: async route => {
      const id = new URL(route, 'http://fixture').searchParams.get('observationId')!;
      return { status: 200, value: { observation: attack === 'declaration' ? { wrong: true } : values.get(id) }, headers: { 'x-read-receipt-hash': 'c'.repeat(64) } };
    },
    serviceCall: async (actor, body) => {
      if (body.operation === 'ingest') {
        assert.equal(actor, 'controller'); assert.equal(body.revision, 2);
        const reference = body.observation as Row, sample = values.get(reference.observationId)!;
        const finding = sample.partial ? 'HELD' : 'ALERT';
        if (rows.some(row => row.observationId === reference.observationId)) return { status: 200, value: { duplicate: true, finding } };
        current = { observationId: reference.observationId, occurrence_id: `alert-${hashCanonical(reference)}`, finding, state: 'PENDING', attempt: 1 };
        rows.push(current); return { status: 200, value: { finding } };
      }
      if (body.operation === 'claim') return { status: 200, value: { claimed: true, finding: attack === 'finding' ? 'NO_ALERT' : current.finding,
        attempt: 1, occurrenceId: current.occurrence_id, leaseToken: 'private-fence', messageDigest: `sha256:${hashCanonical(current.observationId)}` } };
      assert.equal(body.operation, 'ack');
      if (actor !== 'receiver') return { status: attack === 'authority' ? 200 : 403, value: {} };
      if (body.messageDigest !== `sha256:${hashCanonical(current.observationId)}`) return { status: attack === 'digest' ? 200 : 409, value: {} };
      const duplicate = current.state === 'ACKNOWLEDGED'; current.state = 'ACKNOWLEDGED';
      return { status: 200, value: { acknowledged: true, duplicate } };
    },
  };
  return { options, checked };
}

test('image evidence requires cookie-retained declarations, ALERT plus HELD and exact scoped ACKs', async () => {
  const f = fixture(), proof = await exerciseImageAlerts(f.options, createRetainedObservationEnvelope);
  assert.deepEqual(f.checked, [IMAGE_ALERT_CHECK]); assert.equal(proof.retainedReferences.length, 4);
  assert.equal(proof.activeDeliveries, 0); assert.deepEqual(proof.occurrences.map(row => row.finding), ['ALERT', 'HELD']);
  assert.equal(new Set(proof.retainedReferences.map(row => row.observationId)).size, 4);
  assert.equal(proof.sourceCommit, 'a'.repeat(40)); assert.equal(proof.apiImage, `sha256:${'b'.repeat(64)}`);
  assert.equal(proof.physicalActionAuthorized, false); assert.ok(!JSON.stringify(proof).includes('private-fence'));
});

test('authority, message, retained declaration, partial finding and undrained state defects withhold evidence', async () => {
  for (const attack of ['authority', 'digest', 'declaration', 'finding', 'pending']) {
    const f = fixture(attack); await assert.rejects(exerciseImageAlerts(f.options, createRetainedObservationEnvelope), attack);
    assert.deepEqual(f.checked, [], attack);
  }
});
