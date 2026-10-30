/**
 * Display glyph for a published bounded location. The axes follow the unit-sphere
 * view, not the ECEF frame, and the scale is a presentation choice.
 */

import * as THREE from 'three';
import type { PublishedLocation } from '../geo/boundedLocation';
import { latLonToVec3 } from '../geo/projection';

export const DISPLAY_METRES_PER_SCENE_UNIT = 800;

export function localFrameGlyph(longitudeDeg: number, latitudeDeg: number, location: PublishedLocation): THREE.Group {
  const origin = latLonToVec3(latitudeDeg, longitudeDeg, 1.004);
  const east = latLonToVec3(latitudeDeg, longitudeDeg + 0.02, 1).sub(latLonToVec3(latitudeDeg, longitudeDeg - 0.02, 1)).normalize();
  const up = origin.clone().normalize();
  const north = new THREE.Vector3().crossVectors(up, east).normalize();
  const positions: number[] = [];
  for (let index = 0; index < location.offsetsM.length; index += 3) {
    const point = origin.clone()
      .addScaledVector(east, location.offsetsM[index] / DISPLAY_METRES_PER_SCENE_UNIT)
      .addScaledVector(north, location.offsetsM[index + 1] / DISPLAY_METRES_PER_SCENE_UNIT)
      .addScaledVector(up, location.offsetsM[index + 2] / DISPLAY_METRES_PER_SCENE_UNIT);
    positions.push(origin.x, origin.y, origin.z, point.x, point.y, point.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const group = new THREE.Group();
  group.name = `local-frame:${location.anchorEntityId}`;
  group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x9fd7ff, transparent: true, opacity: 0.85 })));
  return group;
}
