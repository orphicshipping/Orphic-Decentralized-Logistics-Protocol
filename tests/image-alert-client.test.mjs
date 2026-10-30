import assert from 'node:assert/strict';
import test from 'node:test';
import { requestImageAlert, ALERT_FIXTURE_ENDPOINT } from '../scripts/local-stack-rehearsal/image-alert-client.mjs';

const body = { operation: 'claim', ruleId: 'image-temperature' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

test('the private image client binds every service call to the fixed API, tenant and credential header', async () => {
  let calls = 0;
  const result = await requestImageAlert('controller', body, 'private-fixture-token', async (url, init) => {
    calls++;
    assert.equal(url, ALERT_FIXTURE_ENDPOINT); assert.equal(url, 'http://app:4317/api/pilot/alerts');
    assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error'); assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, { authorization: 'Bearer private-fixture-token', 'x-tenant-id': 'pilot-huron-south', 'content-type': 'application/json' });
    assert.deepEqual(JSON.parse(init.body), body);
    return json({ claimed: false });
  });
  assert.equal(calls, 1); assert.deepEqual(result, { status: 200, value: { claimed: false } });
  assert.ok(!JSON.stringify(result).includes('private-fixture-token'));
});

test('unrecognized identities, rule routing, operations and unbounded requests fail before transport', async () => {
  let calls = 0; const fetcher = async () => { calls++; return json({}); };
  for (const [actor, request, token] of [
    ['__proto__', body, 'token'], ['controller', { ...body, ruleId: 'foreign-rule' }, 'token'],
    ['controller', { ...body, operation: 'configure' }, 'token'], ['controller', [], 'token'],
    ['controller', { ...body, pad: 'x'.repeat(16_384) }, 'token'], ['controller', body, ''],
    ['controller', body, 'x'.repeat(8193)], ['controller', body, 'header\ninjection'],
  ]) await assert.rejects(requestImageAlert(actor, request, token, fetcher));
  assert.equal(calls, 0);
});

test('authenticated refusal statuses are preserved for negative authority checks', async () => {
  for (const [actor, status] of [['controller', 403], ['foreign', 403], ['receiver', 409]]) {
    const result = await requestImageAlert(actor, { ...body, operation: 'ack' }, 'token', async () => json({ error: 'refused' }, status));
    assert.deepEqual(result, { status, value: { error: 'refused' } });
  }
});

test('non-JSON, oversized and invalid UTF-8 responses cannot create an alert receipt', async () => {
  for (const response of [new Response('not-json'), json({ pad: 'x'.repeat(256 * 1024) }),
    new Response(new Uint8Array([0xff, 0xfe]), { headers: { 'content-type': 'application/json' } }),
    new Response('{', { headers: { 'content-type': 'application/json' } })]) {
    await assert.rejects(requestImageAlert('controller', body, 'token', async () => response));
  }
});
