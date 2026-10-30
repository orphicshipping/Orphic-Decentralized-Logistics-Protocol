import assert from 'node:assert/strict';
import test from 'node:test';
import { BoundedLocationPublisher, displayOrigin } from '../src/geo/boundedLocation.ts';

test('a new bounded location disposes the previous one and does not mint an entity', () => {
  const publisher = new BoundedLocationPublisher();
  const first = publisher.publish(displayOrigin('port-a', -79.8, 44.1));
  assert.equal(first.disposed, null);
  const second = publisher.publish(displayOrigin('port-b', -73.5, 45.5));
  assert.equal(second.disposed?.anchorEntityId, 'port-a');
  assert.equal(second.published.anchorEntityId, 'port-b');
  assert.equal(second.published.provenance.kind, 'display-origin');
  assert.equal(second.published.vertical.status, 'unspecified');
  assert.equal(publisher.pick(1).anchorEntityId, 'port-b');
  assert.equal(publisher.pick(1).northM, 12);
  assert.ok(Math.hypot(...publisher.pick(0).originEcefM) > 6_000_000);
});

test('a refused publication leaves the current location unchanged', () => {
  const publisher = new BoundedLocationPublisher();
  publisher.publish(displayOrigin('port-a', 0, 0));
  const request = displayOrigin('port-a', 0, 0);
  request.contract.rights = 'retained-evidence';
  assert.throws(() => publisher.publish(request), /retained evidence/);
  assert.equal(publisher.current?.anchorEntityId, 'port-a');
  request.provenance = { kind: 'retained-ellipsoid', anchorEntityId: 'port-a', evidenceId: '' };
  assert.throws(() => publisher.publish(request), /evidence id/);
  assert.equal(publisher.pick(0).anchorEntityId, 'port-a');
});
