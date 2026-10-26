import { FoundationError } from "../foundation/canonical"
import { REGISTRY_REVISION } from "./spatial-registry"
import { planConversion } from "./spatial-planner"

/**
 * WGS 84 is an interchange reference, not the platform datum.
 * Native coordinates stay on the ledger. Analytical and display coordinates are separate records.
 */

export const SPATIAL_CONTRACT = "spatial.frame.v1" as const

export type SpatialClass = "geographic" | "projected" | "geocentric" | "local" | "schematic"
export type HeightType = "ellipsoidal" | "CGVD2013" | "CGVD28" | "unknown"
export type Admission = "UNADMITTED" | "ADMITTED" | "REFUSED"

export type SpatialObservation = {
  contract: typeof SPATIAL_CONTRACT
  id: string
  classification: SpatialClass
  coordinates: readonly number[]
  crs: {
    identifier: string | null
    datum: string | null
    ensemble: string | null
    realization: string | null
  }
  epoch: string | null
  axisOrder: readonly string[]
  axisDirections: readonly string[]
  units: readonly string[]
  dimensionality: number
  vertical: { reference: string | null; heightType: HeightType }
  height: { presence: "ABSENT" | "PRESENT"; value: number | null }
  uncertainty: { statement: string | null; basis: string | null; presence: "PRESENT" | "UNKNOWN" }
  sourceRef: { documentId: string | null; contentDigest: string | null }
  acquiredAt: string | null
  eventTime: string | null
  wellFormed: boolean
  admission: Admission
  tieVerified: boolean
  workspaceId: string
  registryRevision: typeof REGISTRY_REVISION
}

export type SpatialConversion = {
  contract: "spatial.conversion.v1"
  id: string
  inputId: string
  target: { identifier: string; classification: SpatialClass }
  operation: string | null
  software: { name: string; version: string } | null
  gridHashes: readonly string[]
  modelHashes: readonly string[]
  area: string | null
  inputEpoch: string | null
  outputEpoch: string | null
  errorAssumption: string
  status: "derived" | "unavailable" | "degraded"
  reason: string | null
  output: readonly number[] | null
  verticalConverted: false
  accuracyImproved: false
  roundTripVerified: false
  groundDistance: false
  workspaceId: string
}

type NativeInput = {
  id: string
  workspaceId: string
  classification: SpatialClass
  coordinates: readonly number[]
  identifier: string | null
  datum: string | null
  ensemble?: string | null
  realization?: string | null
  epoch?: string | null
  axisOrder: readonly string[]
  axisDirections?: readonly string[]
  units: readonly string[]
  verticalReference?: string | null
  heightType?: HeightType
  uncertainty?: string | null
  uncertaintyBasis?: string | null
  documentId?: string | null
  contentDigest?: string | null
  acquiredAt?: string | null
  eventTime?: string | null
  tieVerified?: boolean
  wellFormed?: boolean
}

export function preserveNative(input: NativeInput): SpatialObservation {
  if (input.datum === "NAD83(CSRS)" && (input.identifier === "WGS 84" || input.identifier === "EPSG:4326" || input.identifier === "NAD83")) {
    throw new FoundationError(
      "datum-relabel",
      "NAD83(CSRS) is not WGS 84 and is not generic NAD83. The realization stays on the native record.",
    )
  }
  if ((input.identifier === "ITRF2020" || input.datum === "ITRF2020") && (input.datum === "WGS 84" || input.identifier === "OGC:CRS84")) {
    throw new FoundationError("datum-relabel", "An ITRF realization is not the WGS 84 ensemble.")
  }
  if (input.epoch != null && input.acquiredAt != null && input.epoch === input.acquiredAt && input.classification === "geographic" && input.datum === "NAD83(CSRS)") {
    throw new FoundationError("epoch", "Acquisition time is not a coordinate epoch.")
  }
  if ((input.identifier === "NAD83" || input.datum === "NAD83") && input.realization == null && input.classification === "geographic") {
    throw new FoundationError(
      "datum-unspecified",
      "A Canadian geographic position needs the NAD83(CSRS) realization and epoch. It is not stored as bare NAD83.",
    )
  }
  const heightType = input.heightType ?? "unknown"
  if (input.classification === "local" && input.tieVerified) {
    throw new FoundationError("tie-unverified", "A local frame cannot assert its own tie. The tie is a separate record.")
  }
  return {
    contract: SPATIAL_CONTRACT,
    id: input.id,
    classification: input.classification,
    coordinates: [...input.coordinates],
    crs: {
      identifier: input.identifier,
      datum: input.datum,
      ensemble: input.ensemble ?? null,
      realization: input.realization ?? null,
    },
    epoch: input.epoch ?? null,
    axisOrder: [...input.axisOrder],
    axisDirections: [...(input.axisDirections ?? [])],
    units: [...input.units],
    dimensionality: input.coordinates.length,
    vertical: { reference: input.verticalReference ?? null, heightType },
    height: heightOf(input.coordinates, heightType),
    registryRevision: REGISTRY_REVISION,
    uncertainty: input.uncertainty
      ? { statement: input.uncertainty, basis: input.uncertaintyBasis ?? null, presence: "PRESENT" }
      : { statement: null, basis: null, presence: "UNKNOWN" },
    sourceRef: { documentId: input.documentId ?? null, contentDigest: input.contentDigest ?? null },
    acquiredAt: input.acquiredAt ?? null,
    eventTime: input.eventTime ?? null,
    wellFormed: input.wellFormed ?? finite(input.coordinates),
    admission: "UNADMITTED",
    tieVerified: false,
    workspaceId: input.workspaceId,
  }
}

export function geoJsonPosition(input: {
  id: string
  workspaceId: string
  longitude: number
  latitude: number
  ellipsoidalHeightMetres?: number | null
  heightType?: HeightType
  uncertainty?: string | null
  documentId?: string | null
  contentDigest?: string | null
  acquiredAt?: string | null
  eventTime?: string | null
}): SpatialObservation {
  if (input.heightType === "CGVD2013" || input.heightType === "CGVD28") {
    throw new FoundationError(
      "height-not-ellipsoidal",
      "A GeoJSON third coordinate is ellipsoidal height in metres. Orthometric elevation is not that ordinate.",
    )
  }
  const coordinates = [input.longitude, input.latitude]
  if (input.ellipsoidalHeightMetres != null) coordinates.push(input.ellipsoidalHeightMetres)
  if (!finite(coordinates) || input.longitude < -180 || input.longitude > 180 || input.latitude < -90 || input.latitude > 90) {
    throw new FoundationError("geometry", "A WGS 84 interchange position is outside the longitude and latitude domain.")
  }
  return preserveNative({
    id: input.id,
    workspaceId: input.workspaceId,
    classification: "geographic",
    coordinates,
    identifier: "OGC:CRS84",
    datum: "WGS 84",
    realization: null,
    epoch: null,
    axisOrder: coordinates.length === 3 ? ["longitude", "latitude", "ellipsoidal height"] : ["longitude", "latitude"],
    axisDirections: ["east", "north"],
    units: coordinates.length === 3 ? ["degree", "degree", "metre"] : ["degree", "degree"],
    verticalReference: coordinates.length === 3 ? "WGS 84 ellipsoid" : null,
    heightType: coordinates.length === 3 ? "ellipsoidal" : "unknown",
    uncertainty: input.uncertainty,
    documentId: input.documentId,
    contentDigest: input.contentDigest,
    acquiredAt: input.acquiredAt,
    eventTime: input.eventTime,
    wellFormed: true,
  })
}

export type ConversionRequest = {
  id: string
  targetIdentifier: string
  targetClass: SpatialClass
  operation: string | null
  software?: { name: string; version: string } | null
  gridHashes?: readonly string[]
  modelHashes?: readonly string[]
  area?: string | null
  outputEpoch?: string | null
  accuracyRequirementMetres?: number | null
  heightOperation?: string | null
}

export function deriveAnalytical(observation: SpatialObservation, request: ConversionRequest): SpatialConversion {
  const base = shell(observation, request)
  const plan = planConversion(observation, request.targetIdentifier)
  if (plan.status === "refused") {
    return unavailable(base, `${plan.code}: ${plan.reason}`)
  }
  if (plan.chain.some((step) => step.kind === "frame-transform" || step.kind === "vertical-conversion" || step.kind === "epoch-propagation")) {
    return unavailable(base, "PROJ is not installed. Datum, epoch, and vertical operations are not executed.")
  }
  return unavailable(base, "No datum transformation is executed from this planner. The native coordinates stay unchanged.")
}

export function displayWebMercator(observation: SpatialObservation): SpatialConversion {
  const request: ConversionRequest = {
    id: `display-${observation.id}`,
    targetIdentifier: "EPSG:3857",
    targetClass: "projected",
    operation: "display-web-mercator",
    area: "display",
  }
  const base = shell(observation, request)
  const interchange = observation.crs.datum === "WGS 84" && observation.crs.identifier === "OGC:CRS84" && observation.classification === "geographic"
  if (!interchange) {
    return unavailable(base, "Web Mercator display is derived from a WGS 84 longitude/latitude position. It is not a datum transformation.")
  }
  const [lon, lat] = observation.coordinates
  if (lon === undefined || lat === undefined || Math.abs(lat) >= 90) {
    return unavailable(base, "The display projection domain does not include this latitude.")
  }
  const radius = 6_378_137
  const x = radius * (lon * Math.PI / 180)
  const y = radius * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  return {
    ...base,
    status: "derived",
    reason: "Display coordinates only. Map distance is not ground distance.",
    output: [x, y],
    errorAssumption: "No ground-distance claim.",
  }
}

export function compareSites(left: SpatialObservation, right: SpatialObservation): { status: "unavailable"; reason: string; distance: null } {
  const sameFrame = left.crs.identifier === right.crs.identifier && left.crs.datum === right.crs.datum && left.crs.realization === right.crs.realization && left.epoch === right.epoch && left.classification === right.classification
  if (!sameFrame || left.classification === "local" || left.classification === "schematic") {
    return {
      status: "unavailable",
      reason: "The positions do not share a frame, realization, and epoch. Raw tuples are not compared.",
      distance: null,
    }
  }
  return {
    status: "unavailable",
    reason: "No task tolerance or independent reference points were supplied. Round-trip agreement is not a clearance.",
    distance: null,
  }
}

function shell(observation: SpatialObservation, request: ConversionRequest): SpatialConversion {
  return {
    contract: "spatial.conversion.v1",
    id: request.id,
    inputId: observation.id,
    target: { identifier: request.targetIdentifier, classification: request.targetClass },
    operation: request.operation,
    software: request.software ?? null,
    gridHashes: [...(request.gridHashes ?? [])],
    modelHashes: [...(request.modelHashes ?? [])],
    area: request.area ?? null,
    inputEpoch: observation.epoch,
    outputEpoch: request.outputEpoch ?? null,
    errorAssumption: "Unset.",
    status: "unavailable",
    reason: null,
    output: null,
    verticalConverted: false,
    accuracyImproved: false,
    roundTripVerified: false,
    groundDistance: false,
    workspaceId: observation.workspaceId,
  }
}

function unavailable(base: SpatialConversion, reason: string): SpatialConversion {
  return { ...base, status: "unavailable", reason, output: null }
}

function degraded(base: SpatialConversion, output: readonly number[], reason: string): SpatialConversion {
  return { ...base, status: "degraded", reason, output: [...output] }
}

function heightOf(coordinates: readonly number[], heightType: HeightType): SpatialObservation["height"] {
  if (coordinates.length < 3 || heightType === "unknown") return { presence: "ABSENT", value: null }
  return { presence: "PRESENT", value: coordinates[2] ?? null }
}

export function localDisplacement(
  left: SpatialObservation,
  right: SpatialObservation,
): { georeferenced: false; dx: number; dy: number; unit: string } | { georeferenced: false; status: "unavailable"; reason: string } {
  if (left.classification !== "local" || right.classification !== "local" || left.crs.identifier !== right.crs.identifier) {
    return { georeferenced: false, status: "unavailable", reason: "Local analysis stays inside one unregistered frame." }
  }
  const [x1, y1] = left.coordinates
  const [x2, y2] = right.coordinates
  if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) {
    return { georeferenced: false, status: "unavailable", reason: "A local ordinate is missing." }
  }
  return { georeferenced: false, dx: x2 - x1, dy: y2 - y1, unit: left.units[0] ?? "local" }
}

export function applyAxisNormalize(observation: SpatialObservation): SpatialObservation {
  const plan = planConversion(observation, "OGC:CRS84")
  if (plan.status !== "executable" || !plan.chain.some((step) => step.kind === "axis-normalize")) {
    throw new FoundationError("axis-order", "Axis normalization is only the recorded EPSG:4326 latitude/longitude reorder.")
  }
  const [lat, lon, height] = observation.coordinates
  if (lat === undefined || lon === undefined) {
    throw new FoundationError("axis-order", "Two ordinates are required.")
  }
  const coordinates = height === undefined ? [lon, lat] : [lon, lat, height]
  return {
    ...observation,
    id: `${observation.id}-lonlat`,
    coordinates,
    axisOrder: height === undefined ? ["longitude", "latitude"] : ["longitude", "latitude", "ellipsoidal height"],
    crs: { ...observation.crs, identifier: "OGC:CRS84" },
    admission: "UNADMITTED",
  }
}

function finite(values: readonly number[]): boolean {
  return values.length > 0 && values.every((value) => Number.isFinite(value))
}
