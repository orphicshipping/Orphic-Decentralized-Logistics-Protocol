import type { PilotRehearsalCase } from "./rehearsal"

/** Original synthetic analytic references, with no external instrument calls. */
export function geometryInstrumentationRehearsalCases(): PilotRehearsalCase[] {
  const common = { tenantId: "pilot-huron-south", operationId: "pilot-geometry", frame: "pilot-declared-geometry", partial: false, inputObservationIds: ["obs-pilot-geometry"], sourceObservationIds: ["obs-pilot-geometry"] }
  const item = (id: string, unit: string, data: unknown): PilotRehearsalCase => ({ transformationId: id, outputKind: "artifact", payload: { ...structuredClone(common), contract: `${id}.request.v1`, unit, data } })
  return [
    item("geometry.circle-tangent", "m", { center: [0, 0], radius: 2, points: [[3, 0], [0, 3]], jointCovariance: [[1, 0, 0, 0], [0, 4, 1, 0], [0, 1, 9, 0], [0, 0, 0, 1]] }),
    item("geometry.flat-torus", "normalized_length", { tau: [0, 1], fromFractional: [0, 0], toFractional: [0.5, 0], winding: [1, 2], representationShear: 3 }),
    item("geometry.sphere-geodesic", "m", { radius: 10, fromLongitudeLatitudeDegrees: [0, 0], toLongitudeLatitudeDegrees: [90, 0] }),
    item("geometry.spd-affine-invariant", "dimensionless", { a: [[1, 0], [0, 4]], b: [[4, 0], [0, 16]], t: 0.5, basis: ["normalized-x", "normalized-y"] }),
    item("geometry.mesh-edge-path", "m", { vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], triangles: [[0, 1, 2], [0, 2, 3]], sourceVertex: 1, targetVertex: 3 }),
    item("geometry.square-tile-flow", "normalized_length", { right: [0], up: [0], start: { tile: 0, position: ["1/4", "1/3"] }, direction: ["1", "0"], duration: "2", maxEvents: 8 }),
  ]
}
