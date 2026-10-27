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
