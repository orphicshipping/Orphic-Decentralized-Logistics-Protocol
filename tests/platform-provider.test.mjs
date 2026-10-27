import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { GovernedPlatformProvider } from '../src/data/platform/provider.ts';
import { buildWorldSnapshot } from '../src/data/synthetic/world.ts';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function envelope() {
  const snapshot = buildWorldSnapshot();
  snapshot.meta = { ...snapshot.meta, label: 'Governed corridor projection', disclaimer: 'UNADMITTED / READ-ONLY TEST PROJECTION' };
  const stateRecords = [
    ...snapshot.nodes.map((entity) => ({ entityId: entity.id, utilization: 0.4, congestion: 0.2, status: entity.status })),
    ...snapshot.routes.map((entity) => ({ entityId: entity.id, utilization: entity.utilization, congestion: 0.3, status: entity.status })),
    ...snapshot.flows.map((entity) => ({ entityId: entity.id, utilization: entity.intensity, congestion: 0.1, status: 'active' })),
  ];
  const base = { contract: 'twin.world-projection.v1', tenantId: 'tenant-a', projectionId: 'current', sourceDigest: 'a'.repeat(64), generatedAt: '2026-10-26T12:00:00.000Z', authority: 'UNADMITTED', stateMode: 'held-constant', spatialReference: snapshot.meta.spatialReference, snapshot, stateRecords };
  return { ...base, projectionDigest: createHash('sha256').update(canonical(base)).digest('hex') };
}

test('governed platform provider validates identity, digest, complete state, and deterministic reads', async () => {
  const body = envelope();
  const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', fetcher: async (url, init) => {
    assert.equal(new URL(String(url)).searchParams.get('projectionId'), 'current');
    assert.equal(new Headers(init.headers).get('x-tenant-id'), 'tenant-a');
    assert.equal(new Headers(init.headers).get('x-read-purpose'), 'twin-inspection');
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'x-projection-digest': body.projectionDigest } });
  } });
  const snapshot = await provider.load();
  assert.equal(snapshot.meta.label, 'Governed corridor projection');
  const entity = snapshot.nodes[0];
  const state = provider.stateAt(entity.id, snapshot.timeRange.now);
  assert.equal(state.entityId, entity.id);
  assert.equal(state.utilization, 0.4);
  assert.equal(state.t, snapshot.timeRange.now);
});

test('governed platform provider refuses a body or header outside the digest contract', async () => {
  const body = envelope();
  body.snapshot.meta.label = 'tampered';
  const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', fetcher: async () => new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } }) });
  await assert.rejects(provider.load(), /projection digest contract/);
});
