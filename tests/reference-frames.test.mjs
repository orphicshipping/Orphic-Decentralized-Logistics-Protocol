import assert from 'node:assert/strict';
import test from 'node:test';

import { WGS84, eastNorthUpFrame, geodeticToEcef, localEnuToEcef } from '../src/geo/referenceFrames.ts';

const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('WGS84 geodetic positions map to known ECEF axes', () => {
  const equator = geodeticToEcef({ longitudeDeg: 0, latitudeDeg: 0, ellipsoidalHeightM: 0 });
  close(equator[0], WGS84.semiMajorM); close(equator[1], 0); close(equator[2], 0);
  const pole = geodeticToEcef({ longitudeDeg: 0, latitudeDeg: 90, ellipsoidalHeightM: 0 });
  close(pole[0], 0); close(pole[1], 0); close(pole[2], WGS84.semiMinorM);
});

test('east-north-up frame is right handed and places local metre offsets', () => {
  const frame = eastNorthUpFrame({ longitudeDeg: 0, latitudeDeg: 0, ellipsoidalHeightM: 0 });
  frame.east.forEach((value, index) => close(value, [0, 1, 0][index]));
  frame.north.forEach((value, index) => close(value, [0, 0, 1][index]));
  frame.up.forEach((value, index) => close(value, [1, 0, 0][index]));
  const placed = localEnuToEcef([10, 20, 30], frame);
  close(placed[0], WGS84.semiMajorM + 30); close(placed[1], 10); close(placed[2], 20);
});

test('reference-frame boundary rejects ambiguous or nonfinite coordinates', () => {
  assert.throws(() => geodeticToEcef({ longitudeDeg: 181, latitudeDeg: 0, ellipsoidalHeightM: 0 }), /Longitude/);
  assert.throws(() => geodeticToEcef({ longitudeDeg: 0, latitudeDeg: Number.NaN, ellipsoidalHeightM: 0 }), /Latitude/);
  assert.throws(() => localEnuToEcef([0, Infinity, 0], eastNorthUpFrame({ longitudeDeg: 0, latitudeDeg: 0, ellipsoidalHeightM: 0 })), /finite/);
});
