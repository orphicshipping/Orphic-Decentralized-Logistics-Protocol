import { INVENTORY } from "./inventory"

/**
 * Pinned reference definitions. A later registry revision does not rewrite observations
 * that cite this revision. A local PROJ 9.9.0 prefix is not a general datum engine.
 */

export const REGISTRY_REVISION = "registry.spatial.v1" as const

export const PROJ_AVAILABLE = false

export type FrameDefinition = {
  id: string
  revision: typeof REGISTRY_REVISION
  classification: "geographic" | "projected" | "geocentric" | "local" | "schematic"
  datum: string | null
  ensemble: string | null
  realization: string | null
  axisOrder: readonly string[]
  axisDirections: readonly string[]
  units: readonly string[]
  vertical: string | null
  note: string
}

export const FRAMES: readonly FrameDefinition[] = [
  {
    id: "OGC:CRS84",
    revision: REGISTRY_REVISION,
    classification: "geographic",
    datum: "WGS 84",
    ensemble: "WGS 84",
    realization: null,
    axisOrder: ["longitude", "latitude"],
    axisDirections: ["east", "north"],
    units: ["degree", "degree"],
    vertical: null,
    note: "GeoJSON interchange, RFC 7946. Longitude then latitude in degrees. Not the EPSG:4326 axis order.",
  },
  {
    id: "EPSG:4326",
    revision: REGISTRY_REVISION,
    classification: "geographic",
    datum: "WGS 84",
    ensemble: "WGS 84",
    realization: null,
    axisOrder: ["latitude", "longitude"],
    axisDirections: ["north", "east"],
    units: ["degree", "degree"],
    vertical: null,
    note: "Formal EPSG axis order is latitude, longitude. It is not a synonym for OGC:CRS84.",
  },
  {
    id: "EPSG:4979",
    revision: REGISTRY_REVISION,
    classification: "geographic",
    datum: "WGS 84",
    ensemble: "WGS 84",
    realization: null,
    axisOrder: ["latitude", "longitude", "ellipsoidal height"],
    axisDirections: ["north", "east", "up"],
    units: ["degree", "degree", "metre"],
    vertical: "WGS 84 ellipsoid",
    note: "Ellipsoidal height in metres. Not CGVD2013 or CGVD28.",
  },
  {
    id: "EPSG:3857",
    revision: REGISTRY_REVISION,
    classification: "projected",
    datum: "WGS 84",
    ensemble: "WGS 84",
    realization: null,
    axisOrder: ["easting", "northing"],
    axisDirections: ["east", "north"],
    units: ["metre", "metre"],
    vertical: null,
    note: "Display projection. Distances are not ground distances.",
  },
]

export const LOOSE_NAMES = ["UTM", "NAD83", "WGS84", "latlong", "lat/long"] as const

export const CSRS_REQUIREMENTS = ["realization", "coordinate epoch"] as const

export const CANADA_AREA = {
  id: "area.canada.v1",
  west: -141,
  east: -52,
  south: 41,
  north: 84,
} as const

export type SpatialApplicability = "not-applicable" | "blocked-no-capture"

const SPATIAL_SOURCES = new Set(["maritime-ais", "samsara-vehicle-gps"])

export function spatialApplicability(sourceId: string): SpatialApplicability {
  if (SPATIAL_SOURCES.has(sourceId)) return "blocked-no-capture"
  return "not-applicable"
}

export function spatialCoverage() {
  return INVENTORY.map((source) => ({
    sourceId: source.id,
    spatial: spatialApplicability(source.id),
    blocker: source.blocker,
  }))
}

export function resolveFrame(identifier: string): FrameDefinition | { refused: true; code: "loose-name" | "incomplete" | "unknown"; reason: string } {
  if ((LOOSE_NAMES as readonly string[]).includes(identifier)) {
    return {
      refused: true,
      code: "loose-name",
      reason: `${identifier} is not a complete CRS definition. Name the realization, axis order, and epoch where they apply.`,
    }
  }
  if (identifier === "NAD83(CSRS)") {
    return {
      refused: true,
      code: "incomplete",
      reason: "NAD83(CSRS) needs a realization and a coordinate epoch. The bare name is not registered as a position frame.",
    }
  }
  const frame = FRAMES.find((item) => item.id === identifier)
  if (!frame) return { refused: true, code: "unknown", reason: `${identifier} is not in ${REGISTRY_REVISION}.` }
  return frame
}
