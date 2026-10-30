/**
 * One bounded location at a time. Publishing the next location disposes the
 * previous support geometry first. A location references an existing anchor;
 * it does not create an entity, a survey, or a second world.
 */

import { localMeshOffsets, type GeodeticPosition, type LocalMeshContract, type Vec3Tuple } from './referenceFrames.ts';

export type LocationProvenance =
  | { kind: 'display-origin'; anchorEntityId: string }
  | { kind: 'retained-ellipsoid'; anchorEntityId: string; evidenceId: string };

export type PublishedLocation = {
  anchorEntityId: string;
  provenance: LocationProvenance;
  epoch: string;
  /** A display origin has no measured height. Ellipsoid surface is not a surveyed zero. */
  vertical: { status: 'unspecified'; reference: 'wgs84-ellipsoid-surface' } | { status: 'ellipsoidal'; heightM: number };
  originEcefM: Vec3Tuple;
  offsetsM: Float32Array;
};

export type BoundedLocationRequest = {
  anchorEntityId: string;
  provenance: LocationProvenance;
  contract: LocalMeshContract;
  verticesEnuM: readonly Vec3Tuple[];
};

export class BoundedLocationPublisher {
  current: PublishedLocation | null = null;

  publish(request: BoundedLocationRequest): { disposed: PublishedLocation | null; published: PublishedLocation } {
    if (!request.anchorEntityId || request.provenance.anchorEntityId !== request.anchorEntityId) {
      throw new Error('A bounded location must cite one existing anchor.');
    }
    if (request.provenance.kind === 'display-origin' && request.contract.rights !== 'declared-display') {
      throw new Error('A display origin cannot be labeled as retained evidence.');
    }
    if (request.provenance.kind === 'retained-ellipsoid' && (request.contract.rights !== 'retained-evidence' || !request.provenance.evidenceId)) {
      throw new Error('A retained ellipsoid location needs retained rights and an evidence id.');
    }
    const placed = localMeshOffsets(request.contract, request.verticesEnuM);
    const disposed = this.current;
    this.current = null;
    const published: PublishedLocation = {
      anchorEntityId: request.anchorEntityId,
      provenance: request.provenance,
      epoch: request.contract.epoch,
      vertical: request.provenance.kind === 'display-origin'
        ? { status: 'unspecified', reference: 'wgs84-ellipsoid-surface' }
        : { status: 'ellipsoidal', heightM: request.contract.origin.ellipsoidalHeightM },
      originEcefM: placed.originEcefM,
      offsetsM: placed.offsetsM,
    };
    this.current = published;
    return { disposed, published };
  }

  dispose(): PublishedLocation | null {
    const disposed = this.current;
    this.current = null;
    return disposed;
  }

  /** Reconstruct one stored vertex. The result is the anchor's local frame, not a new identity. */
  pick(vertexIndex: number): { anchorEntityId: string; eastM: number; northM: number; upM: number; originEcefM: Vec3Tuple } {
    const current = this.current;
    if (!current) throw new Error('No bounded location is published.');
    if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= current.offsetsM.length / 3) throw new Error('Vertex is outside the published location.');
    return {
      anchorEntityId: current.anchorEntityId,
      eastM: current.offsetsM[vertexIndex * 3],
      northM: current.offsetsM[vertexIndex * 3 + 1],
      upM: current.offsetsM[vertexIndex * 3 + 2],
      originEcefM: current.originEcefM,
    };
  }
}

/** The zero height is the ellipsoid surface used to place the glyph, not a measured facility height. */
export function displayOrigin(anchorEntityId: string, longitudeDeg: number, latitudeDeg: number, epoch = '2026-10-30'): BoundedLocationRequest {
  const origin: GeodeticPosition = { longitudeDeg, latitudeDeg, ellipsoidalHeightM: 0 };
  return {
    anchorEntityId,
    provenance: { kind: 'display-origin', anchorEntityId },
    verticesEnuM: [[12, 0, 0], [0, 12, 0], [0, 0, 6]],
    contract: {
      contract: 'twin.local-mesh.v1',
      horizontalCrs: 'OGC:CRS84',
      verticalDatum: 'WGS84_ELLIPSOID',
      epoch,
      rights: 'declared-display',
      origin,
      boundsM: { east: [-40, 40], north: [-40, 40], up: [-2, 20] },
    },
  };
}
