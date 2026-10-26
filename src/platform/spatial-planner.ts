import type { SpatialObservation } from "./spatial"
import { CANADA_AREA, PROJ_AVAILABLE, REGISTRY_REVISION, resolveFrame } from "./spatial-registry"

export type OperationKind =
  | "axis-normalize"
  | "unit-normalize"
  | "projection-display"
  | "frame-transform"
  | "epoch-propagation"
  | "vertical-conversion"

export type OperationStep = {
  id: string
  kind: OperationKind
  executable: boolean
  reason: string | null
}

export type OperationPlan =
  | { status: "executable"; registryRevision: typeof REGISTRY_REVISION; chain: OperationStep[]; proj: false }
  | { status: "refused"; registryRevision: typeof REGISTRY_REVISION; code: string; reason: string; chain: OperationStep[]; proj: false }

export function planConversion(observation: SpatialObservation, targetIdentifier: string): OperationPlan {
  const loose = resolveFrame(targetIdentifier)
  if ("refused" in loose && targetIdentifier !== "NAD83(CSRS)") {
    return refuse(loose.code, loose.reason, [])
  }
  if (observation.crs.identifier == null) {
    return refuse("missing-crs", "Two numbers inside longitude and latitude bounds are not WGS 84. The source CRS is missing.", [])
  }
  if (observation.classification === "schematic") {
    return refuse("schematic", "A schematic point is not planned onto an Earth frame.", [])
  }
  if (observation.classification === "local") {
    return refuse("local-unregistered", "No versioned tie is registered. Local coordinates are not mapped to Earth.", [])
  }
  const chain: OperationStep[] = []
  if (observation.crs.identifier === "EPSG:4326" && targetIdentifier === "OGC:CRS84") {
    chain.push({ id: "axis.latlon-to-lonlat.v1", kind: "axis-normalize", executable: true, reason: "Records the axis order change. This is not a datum transformation." })
    return { status: "executable", registryRevision: REGISTRY_REVISION, chain, proj: false }
  }
  if (targetIdentifier === "EPSG:3857") {
    if (observation.crs.identifier !== "OGC:CRS84" || observation.crs.datum !== "WGS 84") {
      return refuse(
        "display-requires-interchange",
        "Web Mercator display is planned only from OGC:CRS84. It is not a datum transformation.",
        chain,
      )
    }
    const latitude = observation.coordinates[1]
    if (latitude === undefined || Math.abs(latitude) >= 90) {
      return refuse("projection-limit", "Latitude is outside the Web Mercator display domain.", chain)
    }
    chain.push({ id: "display.web-mercator.v1", kind: "projection-display", executable: true, reason: null })
    return { status: "executable", registryRevision: REGISTRY_REVISION, chain, proj: false }
  }
  if (observation.crs.datum === "NAD83(CSRS)") {
    if (!observation.crs.realization) return refuse("realization-missing", "The NAD83(CSRS) realization is missing.", chain)
    if (!observation.epoch) return refuse("epoch-missing", "The coordinate epoch is missing. Acquisition time is not an epoch.", chain)
    const [lon, lat] = observation.coordinates
    if (lon !== undefined && lat !== undefined && (lon < CANADA_AREA.west || lon > CANADA_AREA.east || lat < CANADA_AREA.south || lat > CANADA_AREA.north)) {
      return refuse("out-of-area", "The position is outside the Canada area registered for this operation.", chain)
    }
    chain.push({
      id: "frame.nad83-csrs-to-crs84.v1",
      kind: "frame-transform",
      executable: false,
      reason: PROJ_AVAILABLE ? null : "PROJ is not installed. No ballpark datum shift is executed.",
    })
    chain.push({
      id: "epoch.propagation.v1",
      kind: "epoch-propagation",
      executable: false,
      reason: "Epoch propagation is not executed without a pinned velocity model.",
    })
    if (observation.height.presence === "ABSENT") {
      chain.push({
        id: "vertical.absent.v1",
        kind: "vertical-conversion",
        executable: false,
        reason: "This record has no height. Zero is not manufactured.",
      })
    } else if (observation.vertical.heightType === "CGVD2013" || observation.vertical.heightType === "CGVD28") {
      chain.push({
        id: "vertical.orthometric.v1",
        kind: "vertical-conversion",
        executable: false,
        reason: "Orthometric height needs a pinned geoid model. A horizontal change does not convert it.",
      })
    }
    return refuse("proj-not-installed", "PROJ is not installed and no transformation grid is pinned. The native observation is unchanged.", chain)
  }
  return refuse("no-operation", "No executable operation is registered for this target.", chain)
}

export function boundsAreNotWgs84(longitude: number, latitude: number): { assumed: false; reason: string } {
  const inside = longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90
  return {
    assumed: false,
    reason: inside
      ? "The numbers lie inside longitude and latitude bounds. That does not identify WGS 84."
      : "The numbers are outside longitude and latitude bounds and are not WGS 84.",
  }
}

export function antimeridian(longitudes: readonly number[]): { crosses: boolean; values: readonly number[]; rewritten: false } {
  const crosses = longitudes.some((value) => value > 0) && longitudes.some((value) => value < 0) && longitudes.some((value) => Math.abs(value) > 90)
  return { crosses, values: [...longitudes], rewritten: false }
}

function refuse(code: string, reason: string, chain: OperationStep[]): OperationPlan {
  return { status: "refused", registryRevision: REGISTRY_REVISION, code, reason, chain, proj: false }
}
