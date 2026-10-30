/**
 * WGS84 reference-frame utilities for qualified 3D assets.
 * Inputs are OGC:CRS84 longitude/latitude degrees plus ellipsoidal metres.
 * These functions do not transform orthometric heights or admit source data.
 */

export type Vec3Tuple = readonly [x: number, y: number, z: number];

export type GeodeticPosition = {
  longitudeDeg: number;
  latitudeDeg: number;
  ellipsoidalHeightM: number;
};

export type EastNorthUpFrame = {
  originEcefM: Vec3Tuple;
  east: Vec3Tuple;
  north: Vec3Tuple;
  up: Vec3Tuple;
};

const SEMI_MAJOR_M = 6_378_137;
const INVERSE_FLATTENING = 298.257_223_563;
const FLATTENING = 1 / INVERSE_FLATTENING;
const SEMI_MINOR_M = SEMI_MAJOR_M * (1 - FLATTENING);
const ECCENTRICITY_SQUARED = FLATTENING * (2 - FLATTENING);

export const WGS84 = Object.freeze({
  horizontalCrs: 'OGC:CRS84' as const,
  geocentricCrs: 'EPSG:4978' as const,
  verticalDatum: 'WGS84_ELLIPSOID' as const,
  semiMajorM: SEMI_MAJOR_M,
  semiMinorM: SEMI_MINOR_M,
  inverseFlattening: INVERSE_FLATTENING,
});

export function geodeticToEcef(position: GeodeticPosition): Vec3Tuple {
  validateGeodetic(position);
  const longitude = radians(position.longitudeDeg);
  const latitude = radians(position.latitudeDeg);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const radius = SEMI_MAJOR_M / Math.sqrt(1 - ECCENTRICITY_SQUARED * sinLatitude ** 2);
  const x = (radius + position.ellipsoidalHeightM) * cosLatitude * Math.cos(longitude);
  const y = (radius + position.ellipsoidalHeightM) * cosLatitude * Math.sin(longitude);
  const z = (radius * (1 - ECCENTRICITY_SQUARED) + position.ellipsoidalHeightM) * sinLatitude;
  return [x, y, z];
}

/** Build a right-handed local metre frame whose columns are east, north, up. */
export function eastNorthUpFrame(position: GeodeticPosition): EastNorthUpFrame {
  const originEcefM = geodeticToEcef(position);
  const longitude = radians(position.longitudeDeg);
  const latitude = radians(position.latitudeDeg);
  const sinLongitude = Math.sin(longitude);
  const cosLongitude = Math.cos(longitude);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  return Object.freeze({
    originEcefM,
    east: Object.freeze([-sinLongitude, cosLongitude, 0]) as Vec3Tuple,
    north: Object.freeze([-sinLatitude * cosLongitude, -sinLatitude * sinLongitude, cosLatitude]) as Vec3Tuple,
    up: Object.freeze([cosLatitude * cosLongitude, cosLatitude * sinLongitude, sinLatitude]) as Vec3Tuple,
  });
}

export function localEnuToEcef(localM: Vec3Tuple, frame: EastNorthUpFrame): Vec3Tuple {
  finiteTuple(localM, 'local ENU');
  const [eastM, northM, upM] = localM;
  return [0, 1, 2].map((index) => frame.originEcefM[index]
    + frame.east[index] * eastM
    + frame.north[index] * northM
    + frame.up[index] * upM) as unknown as Vec3Tuple;
}

/** One-step Bowring inverse. Heights remain ellipsoidal; this is not a geoid. */
export function ecefToGeodetic(ecefM: Vec3Tuple): GeodeticPosition {
  finiteTuple(ecefM, 'ECEF');
  const [x, y, z] = ecefM;
  const secondary = (SEMI_MAJOR_M ** 2 - SEMI_MINOR_M ** 2) / SEMI_MINOR_M ** 2;
  const planar = Math.hypot(x, y);
  const theta = Math.atan2(z * SEMI_MAJOR_M, planar * SEMI_MINOR_M);
  const latitude = Math.atan2(
    z + secondary * SEMI_MINOR_M * Math.sin(theta) ** 3,
    planar - ECCENTRICITY_SQUARED * SEMI_MAJOR_M * Math.cos(theta) ** 3,
  );
  const radius = SEMI_MAJOR_M / Math.sqrt(1 - ECCENTRICITY_SQUARED * Math.sin(latitude) ** 2);
  const height = Math.abs(Math.cos(latitude)) < 1e-12 ? Math.abs(z) - SEMI_MINOR_M : planar / Math.cos(latitude) - radius;
  return { longitudeDeg: degrees(Math.atan2(y, x)), latitudeDeg: degrees(latitude), ellipsoidalHeightM: height };
}

export type LocalMeshContract = {
  contract: 'twin.local-mesh.v1';
  horizontalCrs: 'OGC:CRS84';
  verticalDatum: 'WGS84_ELLIPSOID';
  epoch: string;
  rights: 'declared-display' | 'retained-evidence';
  origin: GeodeticPosition;
  boundsM: { east: readonly [number, number]; north: readonly [number, number]; up: readonly [number, number] };
};

/** Keep mesh vertices as local metres. ECEF magnitudes stay in the double-precision origin. */
export function localMeshOffsets(contract: LocalMeshContract, verticesEnuM: readonly Vec3Tuple[]): { originEcefM: Vec3Tuple; offsetsM: Float32Array } {
  if (contract.contract !== 'twin.local-mesh.v1' || contract.horizontalCrs !== 'OGC:CRS84' || contract.verticalDatum !== 'WGS84_ELLIPSOID') {
    throw new Error('A local mesh requires the declared WGS84 ellipsoidal contract.');
  }
  if (contract.rights !== 'declared-display' && contract.rights !== 'retained-evidence') throw new Error('Local mesh display rights are not declared.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(contract.epoch)) throw new Error('Local mesh epoch must be a calendar date.');
  for (const axis of ['east', 'north', 'up'] as const) {
    const bounds = contract.boundsM[axis];
    if (bounds.length !== 2 || !Number.isFinite(bounds[0]) || !Number.isFinite(bounds[1]) || bounds[0] > bounds[1]) throw new Error('Local mesh bounds are not a finite interval.');
  }
  const frame = eastNorthUpFrame(contract.origin);
  const offsetsM = new Float32Array(verticesEnuM.length * 3);
  verticesEnuM.forEach((vertex, index) => {
    finiteTuple(vertex, 'mesh vertex');
    const [east, north, up] = vertex;
    if (east < contract.boundsM.east[0] || east > contract.boundsM.east[1]
      || north < contract.boundsM.north[0] || north > contract.boundsM.north[1]
      || up < contract.boundsM.up[0] || up > contract.boundsM.up[1]) throw new Error('Mesh vertex is outside the declared local bounds.');
    offsetsM[index * 3] = east;
    offsetsM[index * 3 + 1] = north;
    offsetsM[index * 3 + 2] = up;
  });
  return { originEcefM: frame.originEcefM, offsetsM };
}

function validateGeodetic(position: GeodeticPosition): void {
  if (!Number.isFinite(position.longitudeDeg) || position.longitudeDeg < -180 || position.longitudeDeg > 180) {
    throw new Error('Longitude must be a finite OGC:CRS84 value between -180 and 180 degrees.');
  }
  if (!Number.isFinite(position.latitudeDeg) || position.latitudeDeg < -90 || position.latitudeDeg > 90) {
    throw new Error('Latitude must be a finite OGC:CRS84 value between -90 and 90 degrees.');
  }
  if (!Number.isFinite(position.ellipsoidalHeightM)) throw new Error('Ellipsoidal height must be finite metres.');
}

function finiteTuple(value: Vec3Tuple, name: string): void {
  if (value.length !== 3 || value.some((entry) => !Number.isFinite(entry))) throw new Error(`${name} must contain three finite metres.`);
}

function radians(degrees: number): number { return degrees * Math.PI / 180; }
function degrees(radiansValue: number): number { return radiansValue * 180 / Math.PI; }
