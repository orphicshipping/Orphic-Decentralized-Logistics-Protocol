import assert from 'node:assert/strict';
import test from 'node:test';

import { WGS84, eastNorthUpFrame, ecefToGeodetic, geodeticToEcef, localEnuToEcef, localMeshOffsets } from '../src/geo/referenceFrames.ts';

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

test('geodetic coordinates round-trip and local meshes stay in metre offsets', () => {
  const source = { longitudeDeg: -79.866, latitudeDeg: 44.153, ellipsoidalHeightM: 220 };
  const recovered = ecefToGeodetic(geodeticToEcef(source));
  close(recovered.longitudeDeg, source.longitudeDeg, 1e-8);
  close(recovered.latitudeDeg, source.latitudeDeg, 1e-8);
  close(recovered.ellipsoidalHeightM, source.ellipsoidalHeightM, 1e-3);
  const placed = localMeshOffsets({
    contract: 'twin.local-mesh.v1', horizontalCrs: 'OGC:CRS84', verticalDatum: 'WGS84_ELLIPSOID',
    epoch: '2026-10-30', rights: 'declared-display', origin: source,
    boundsM: { east: [-50, 50], north: [-50, 50], up: [-5, 20] },
  }, [[4, -2, 1]]);
  assert.equal(placed.offsetsM.length, 3);
  assert.ok(Math.abs(placed.offsetsM[0]) < 100);
  assert.ok(Math.hypot(...placed.originEcefM) > 6_000_000);
  assert.throws(() => localMeshOffsets({ ...{
    contract: 'twin.local-mesh.v1', horizontalCrs: 'OGC:CRS84', verticalDatum: 'EGM2008',
    epoch: '2026-10-30', rights: 'declared-display', origin: source,
    boundsM: { east: [-50, 50], north: [-50, 50], up: [-5, 20] },
  } }, [[0, 0, 0]]), /ellipsoidal/);
  assert.throws(() => localMeshOffsets({
    contract: 'twin.local-mesh.v1', horizontalCrs: 'OGC:CRS84', verticalDatum: 'WGS84_ELLIPSOID',
    epoch: '2026-10-30', rights: 'declared-display', origin: source,
    boundsM: { east: [-50, 50], north: [-50, 50], up: [-5, 20] },
  }, [[80, 0, 0]]), /bounds/);
});
