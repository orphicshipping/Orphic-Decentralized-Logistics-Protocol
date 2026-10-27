import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { GovernedPlatformProvider } from '../src/data/platform/provider.ts';
import { buildWorldSnapshot } from '../src/data/synthetic/world.ts';
import { WorldStore } from '../src/data/store.ts';

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

function governedOverlay(tenantId = 'tenant-a', settlementTenantId) {
  const graphRetrievals = [{
    contract: 'governed-system-graph.retrieval.v1', graphDigest: `sha256:${'b'.repeat(64)}`,
    query: { seedNodeIds: ['obs-rate'], direction: 'both', maxDepth: 0, maxNodes: 1 },
    nodes: [{ id: 'obs-rate', tenantId, kind: 'observation', contentDigest: `sha256:${'c'.repeat(64)}`, sourceObservationIds: ['source-rate'], partial: true, attributes: { amount: 240, capacity: null } }],
    edges: [], depthByNode: { 'obs-rate': 0 }, truncated: false, standing: 'UNADMITTED', authoritative: false,
  }];
  const settlements = settlementTenantId === undefined ? [] : [{ tenantId: settlementTenantId, decisionId: 'decision-1', stage: 'reconciled', recordedObservationIds: [], absentMetrics: [], observations: [] }];
  const base = { contract: 'twin.governed-overlay.v1', tenantId, graphRetrievals, settlements, sourceObservationIds: ['source-rate'], standing: 'UNADMITTED', authoritative: false };
  return { ...base, overlayDigest: createHash('sha256').update(canonical(base)).digest('hex') };
}

function envelope(overlay) {
  const snapshot = buildWorldSnapshot();
  snapshot.meta = { ...snapshot.meta, label: 'Governed corridor projection', disclaimer: 'UNADMITTED / READ-ONLY TEST PROJECTION' };
  const stateRecords = [
    ...snapshot.nodes.map((entity) => ({ entityId: entity.id, utilization: 0.4, congestion: 0.2, status: entity.status })),
    ...snapshot.routes.map((entity) => ({ entityId: entity.id, utilization: entity.utilization, congestion: 0.3, status: entity.status })),
    ...snapshot.flows.map((entity) => ({ entityId: entity.id, utilization: entity.intensity, congestion: 0.1, status: 'active' })),
  ];
  const base = { contract: 'twin.world-projection.v1', tenantId: 'tenant-a', projectionId: 'current', sourceDigest: 'a'.repeat(64), generatedAt: '2026-10-26T12:00:00.000Z', authority: 'UNADMITTED', stateMode: 'held-constant', spatialReference: snapshot.meta.spatialReference, snapshot, stateRecords, ...(overlay ? { governedOverlay: overlay } : {}) };
  return { ...base, projectionDigest: createHash('sha256').update(canonical(base)).digest('hex') };
}

const accessToken = () => 'test-access-token';

test('governed platform provider validates identity, digest, complete state, and deterministic reads', async () => {
  const body = envelope();
  const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken, fetcher: async (url, init) => {
    assert.equal(new URL(String(url)).searchParams.get('projectionId'), 'current');
    assert.equal(new Headers(init.headers).get('x-tenant-id'), 'tenant-a');
    assert.equal(new Headers(init.headers).get('x-read-purpose'), 'twin-inspection');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-access-token');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'x-projection-digest': body.projectionDigest } });
  } });
  const snapshot = await provider.load();
  assert.equal(snapshot.meta.label, 'Governed corridor projection');
  assert.equal(provider.projectionAuthority(), 'UNADMITTED');
  const entity = snapshot.nodes[0];
  const state = provider.stateAt(entity.id, snapshot.timeRange.now);
  assert.equal(state.entityId, entity.id);
  assert.equal(state.utilization, 0.4);
  assert.equal(state.t, snapshot.timeRange.now);
});

test('governed platform provider refuses a body or header outside the digest contract', async () => {
  const body = envelope();
  body.snapshot.meta.label = 'tampered';
  const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken, fetcher: async () => new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } }) });
  await assert.rejects(provider.load(), /projection digest contract/);
});

test('governed platform provider exposes a detached frozen evidence overlay', async () => {
  const body = envelope(governedOverlay());
  const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken, fetcher: async () => new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } }) });
  const store = new WorldStore();
  await store.init(provider);
  assert.equal(store.projectionAuthority(), 'UNADMITTED');
  const first = store.governedEvidence();
  const second = store.governedEvidence();
  assert.equal(first.overlayDigest, body.governedOverlay.overlayDigest);
  assert.notEqual(first, second);
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.graphRetrievals[0].nodes[0].attributes), true);
  assert.throws(() => { first.graphRetrievals[0].nodes[0].attributes.amount = 0; }, TypeError);
  assert.equal(second.graphRetrievals[0].nodes[0].attributes.amount, 240);
});

test('governed platform provider refuses a caller-asserted accepted authority', async () => {
  const body = { ...envelope(), authority: 'ACCEPTED_PROJECTION' };
  const provider = new GovernedPlatformProvider({
    endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken,
    fetcher: async () => new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } }),
  });
  await assert.rejects(provider.load(), /invalid authority label/);
});

test('governed platform provider refuses cross-tenant or digest-invalid evidence', async () => {
  for (const overlay of [governedOverlay('tenant-b'), governedOverlay('tenant-a', 'tenant-b'), { ...governedOverlay(), overlayDigest: '0'.repeat(64) }]) {
    const body = envelope(overlay);
    const provider = new GovernedPlatformProvider({ endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken, fetcher: async () => new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } }) });
    await assert.rejects(provider.load(), /Governed twin/);
  }
});

test('governed platform provider resolves a fresh token for each request and refuses unsafe token values before fetch', async () => {
  const body = envelope();
  let tokenCalls = 0;
  let fetchCalls = 0;
  const provider = new GovernedPlatformProvider({
    endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current',
    accessToken: () => `rotated-token-${++tokenCalls}`,
    fetcher: async (_url, init) => {
      fetchCalls += 1;
      assert.equal(new Headers(init.headers).get('authorization'), `Bearer rotated-token-${fetchCalls}`);
      return new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } });
    },
  });
  await provider.load();
  await provider.load();
  assert.equal(tokenCalls, 2);
  assert.equal(fetchCalls, 2);

  for (const invalid of ['', ' short ', 'Bearer already-prefixed', 'line\nbreak']) {
    let called = false;
    const refused = new GovernedPlatformProvider({
      endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current',
      accessToken: () => invalid,
      fetcher: async () => { called = true; return new Response(); },
    });
    await assert.rejects(refused.load(), /invalid token/);
    assert.equal(called, false);
  }
});

test('browser provider refuses to send its bearer token to a different origin', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: 'https://twin.example' } });
  let tokenCalls = 0;
  let fetchCalls = 0;
  try {
    const provider = new GovernedPlatformProvider({
      endpoint: 'https://other.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current',
      accessToken: () => { tokenCalls += 1; return 'must-not-leave-origin'; },
      fetcher: async () => { fetchCalls += 1; return new Response(); },
    });
    await assert.rejects(provider.load(), /same-origin/);
    assert.equal(tokenCalls, 0);
    assert.equal(fetchCalls, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  }
});

test('platform provider enforces its response bound while streaming', async () => {
  const chunk = new Uint8Array(4 * 1024 * 1024 + 1);
  const provider = new GovernedPlatformProvider({
    endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', accessToken,
    fetcher: async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(chunk); controller.enqueue(chunk); controller.close(); },
    })),
  });
  await assert.rejects(provider.load(), /response limit/);
});

test('gateway session transport relies on the HttpOnly session and sends no browser bearer token', async () => {
  const body = envelope();
  const provider = new GovernedPlatformProvider({
    endpoint: 'https://platform.example/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', gatewaySession: true,
    fetcher: async (_url, init) => {
      const headers = new Headers(init.headers);
      assert.equal(headers.has('authorization'), false);
      assert.equal(init.credentials, 'include');
      return new Response(JSON.stringify(body), { headers: { 'x-projection-digest': body.projectionDigest } });
    },
  });
  await provider.load();
  assert.throws(
    () => new GovernedPlatformProvider({ endpoint: '/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current' }),
    /exactly one authenticated transport/,
  );
  assert.throws(
    () => new GovernedPlatformProvider({ endpoint: '/api/pilot/twin', tenantId: 'tenant-a', projectionId: 'current', gatewaySession: true, accessToken }),
    /exactly one authenticated transport/,
  );
});
