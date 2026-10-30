import assert from 'node:assert/strict';
import test from 'node:test';
import { TransportSandbox, handlingClass } from '../src/interaction/transportSandbox.ts';

const road = { id: 'route-a', mode: 'road', geometryBasis: 'synthetic_corridor' };
const same = { id: 'route-a', mode: 'road', geometryBasis: 'routed' };
const air = { id: 'route-b', mode: 'air' };

test('an older transport session cannot publish over a newer one', () => {
  const sandbox = new TransportSandbox();
  const first = sandbox.begin('port-a');
  const second = sandbox.begin('port-b');
  assert.equal(sandbox.finish(first, [road]), null);
  const session = sandbox.finish(second, [road, same, air]);
  assert.equal(session.anchorEntityId, 'port-b');
  assert.equal(session.vertical, 'unspecified');
  assert.equal(session.actors.length, 2);
  assert.equal(session.actors[0].geometryBasis, 'synthetic_corridor');
  assert.equal(session.actors[1].geometryBasis, 'unspecified');
  assert.notEqual(session.actors[1].inferredLabel, session.actors[1].geometryBasis);
  assert.equal(handlingClass('road'), handlingClass('road'));
  assert.notEqual(handlingClass('maritime'), handlingClass('road'));
});

test('a local checkpoint is not authority and a stale one does not replace the session', () => {
  const sandbox = new TransportSandbox();
  const generation = sandbox.begin('port-a');
  sandbox.finish(generation, [road]);
  const checkpoint = sandbox.mark('route-a', 0);
  assert.equal(checkpoint.authority, 'none');
  assert.equal(checkpoint.deployable, false);
  assert.equal(sandbox.session.actors.length, 1);
  assert.equal(sandbox.inspect('route-a').state, 'inspected');
  assert.deepEqual(sandbox.resume(checkpoint), { ok: true, routeId: 'route-a', sequence: 0 });
  const next = sandbox.begin('port-b');
  sandbox.finish(next, [air]);
  assert.deepEqual(sandbox.resume(checkpoint), { ok: false, reason: 'stale', priorRetained: true });
  assert.equal(sandbox.session.anchorEntityId, 'port-b');
  sandbox.release('route-b');
  assert.throws(() => sandbox.mark('route-b', 1), /released/);
});
