import proj4 from "proj4"

import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type CrsProjectionSample = {
  id: string
  /** Exactly two axes in the declared source CRS order; null means unobserved. */
  coordinates: (number | null)[]
  partial: boolean
  conflictsWith: string[]
  sourceObservationIds: string[]
}
export type CrsProjectionRequest = {
  contract: "spatial.crs-project.request.v1"
  tenantId: string
  projectionId: string
  sourceCrs: string
  targetCrs: string
  inputObservationIds: string[]
  samples: CrsProjectionSample[]
}
export type CrsProjectionReceipt = {
  contract: "spatial.crs-project.receipt.v1"
  tenantId: string
  projectionId: string
  inputDigest: string
  library: { name: "proj4"; version: "2.22.0" }
  definitionSetDigest: string
  source: { id: string; axisOrder: "longitude-latitude" | "easting-northing"; unit: "degree" | "m" }
  target: { id: string; axisOrder: "longitude-latitude" | "easting-northing"; unit: "degree" | "m" }
  domainPolicy: "explicit-crs84-web-square-and-nominal-six-degree-utm-strips"
  roundTripTolerance: number
  samples: {
    id: string
    status: "PROJECTED" | "UNAVAILABLE"
    coordinates: number[] | null
    roundTripMaxAbsError: number | null
    roundTripEstablished: boolean
    partial: boolean
    reasons: string[]
    coordinateCovariance: null
    uncertaintyComplete: false
    sourceObservationIds: string[]
  }[]
  partial: boolean
  sourceObservationIds: string[]
  datumTransformationApplied: false
  verticalTransformationApplied: false
  epochPropagationApplied: false
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

type Crs = {
  id: string
  definition: string
  axisOrder: "longitude-latitude" | "easting-northing"
  unit: "degree" | "m"
  kind: "geographic" | "web" | "utm"
  zone?: number
  south?: boolean
}
const VERSION = "2.22.0" as const
const LONLAT = "+proj=longlat +datum=WGS84 +axis=enu +no_defs"
// Explicit spherical web-map formula. datum=none prevents a spurious ellipsoid/geocentric datum shift.
const WEB = "+proj=merc +a=6378137 +b=6378137 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +datum=none +axis=enu +no_defs"
const WEB_MAX = Math.PI * 6_378_137
const WEB_LAT_MAX = 85.0511287798066
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DERIVED_DOMAIN_TOLERANCE_DEGREES = 1e-8

/** Calls the pinned package using private inline definitions only; no CRS registry or datum grid is modified. */
export function projectCrsCoordinates(request: CrsProjectionRequest): CrsProjectionReceipt {
  validate(request)
  if (proj4.version !== VERSION) fail(`The CRS operation requires the qualified proj4 ${VERSION} runtime.`)
  const source = resolveCrs(request.sourceCrs), target = resolveCrs(request.targetCrs)
  const converter = proj4(source.definition, target.definition)
  const geographic = proj4(source.definition, LONLAT)
  const roundTripTolerance = source.unit === "degree" ? 1e-8 : 1e-3
  const samples = request.samples.map((sample): CrsProjectionReceipt["samples"][number] => {
    const reasons: string[] = []
    if (sample.coordinates.some((value) => value === null)) reasons.push("coordinates-unobserved")
    if (sample.conflictsWith.length > 0) reasons.push("conflicting-input")
    const base = {
      id: sample.id, status: "UNAVAILABLE" as const, coordinates: null, roundTripMaxAbsError: null,
      roundTripEstablished: false, partial: true, reasons, coordinateCovariance: null, uncertaintyComplete: false as const,
      sourceObservationIds: union([...sample.sourceObservationIds, ...sample.conflictsWith]),
    }
    if (reasons.length > 0) return base
    const input = sample.coordinates as number[]
    if (!inputBoxContains(source, input)) return { ...base, reasons: ["outside-source-domain"] }
    try {
      // Preserve exact declared geographic boundaries. An unnecessary degree →
      // radian → degree identity conversion can move an exact UTM edge outside
      // its strict strip by one floating-point rounding step.
      const lonlat = source.kind === "geographic" ? [...input] : geographic.forward([...input], true)
      if (!coordinate(lonlat)) return { ...base, reasons: ["source-inverse-nonfinite"] }
      if (!geographicDomainContains(source, lonlat, source.kind !== "geographic")) return { ...base, reasons: ["outside-source-domain"] }
      if (!geographicDomainContains(target, lonlat, source.kind !== "geographic")) return { ...base, reasons: ["outside-target-domain"] }
      const output = converter.forward([...input], true)
      if (!coordinate(output) || !inputBoxContains(target, output, true)) return { ...base, reasons: ["projection-output-outside-domain"] }
      const back = converter.inverse([...output], true)
      if (!coordinate(back)) return { ...base, reasons: ["roundtrip-nonfinite"] }
      const error = Math.max(...input.map((value, axis) => Math.abs(value - back[axis])))
      if (!Number.isFinite(error)) return { ...base, reasons: ["roundtrip-nonfinite"] }
      if (error > roundTripTolerance) return { ...base, roundTripMaxAbsError: error, reasons: ["roundtrip-tolerance-exceeded"] }
      return {
        ...base, status: "PROJECTED", coordinates: output.map(cleanZero), roundTripMaxAbsError: error,
        roundTripEstablished: true, partial: sample.partial, reasons: [],
      }
    } catch {
      return { ...base, reasons: ["library-projection-failed"] }
    }
  })
  const body: Omit<CrsProjectionReceipt, "contentDigest"> = {
    contract: "spatial.crs-project.receipt.v1", tenantId: request.tenantId, projectionId: request.projectionId,
    inputDigest: `sha256:${hashCanonical(request)}`, library: { name: "proj4", version: VERSION },
    definitionSetDigest: `sha256:${hashCanonical({ source: source.definition, target: target.definition, geographic: LONLAT, domainPolicy: "explicit-crs84-web-square-and-nominal-six-degree-utm-strips", derivedDomainToleranceDegrees: DERIVED_DOMAIN_TOLERANCE_DEGREES, roundTripTolerance })}`,
    source: { id: source.id, axisOrder: source.axisOrder, unit: source.unit }, target: { id: target.id, axisOrder: target.axisOrder, unit: target.unit },
    domainPolicy: "explicit-crs84-web-square-and-nominal-six-degree-utm-strips", roundTripTolerance, samples,
    partial: samples.some((sample) => sample.partial), sourceObservationIds: union(request.inputObservationIds),
    datumTransformationApplied: false, verticalTransformationApplied: false, epochPropagationApplied: false,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Only explicit 2D OGC:CRS84 longitude/latitude, EPSG:3857 easting/northing, and WGS84 UTM EPSG:32601–32660/32701–32760 are accepted. EPSG:4326 axis ambiguity and arbitrary WKT/PROJ/registry definitions are refused.",
      "Private inline definitions perform projection mathematics on declared WGS84 coordinates. The spherical Web Mercator map formula is not a physical datum transformation; no datum realization, Helmert/grid/geoid/vertical/epoch correction occurred.",
      "Web Mercator is bounded to its standard finite square. UTM uses nominal six-degree strips and north0–84/south−80–0 latitude; Norway/Svalbard expanded-zone exceptions and polar UPS are outside this contract.",
      "Inverse-derived domain edges admit only a declared 1e-8 degree floating-point tolerance; projected domain edges admit 1mm. Coordinates are not wrapped, clamped, resampled or assigned default heights.",
      "Round-trip agreement is a numerical consistency check under the same model/library, not an independent accuracy, calibration, measurement-support or legal map-boundary certificate.",
      "Missing coordinate axes and conflicting observations remain unavailable. Partial source coordinates stay partial; covariance and datum/calibration uncertainty are not propagated or assumed zero.",
      "The installed released proj4 2.22.0 dependency is distinct from the supplied 2.22.1-alpha source snapshot. No external definition, grid, network service or receiver was accessed by this operation.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function resolveCrs(id: unknown): Crs {
  if (id === "OGC:CRS84") return { id, definition: LONLAT, axisOrder: "longitude-latitude", unit: "degree", kind: "geographic" }
  if (id === "EPSG:3857") return { id, definition: WEB, axisOrder: "easting-northing", unit: "m", kind: "web" }
  if (typeof id === "string" && /^EPSG:32[67](0[1-9]|[1-5][0-9]|60)$/.test(id)) {
    const zone = Number(id.slice(-2)), south = id.startsWith("EPSG:327")
    return { id, definition: `+proj=utm +zone=${zone}${south ? " +south" : ""} +datum=WGS84 +units=m +axis=enu +no_defs`, axisOrder: "easting-northing", unit: "m", kind: "utm", zone, south }
  }
  fail("Unsupported CRS identity; arbitrary definitions, axis aliases and datum operations are forbidden.")
}

function inputBoxContains(crs: Crs, point: number[], derived = false): boolean {
  const [x, y] = point, tolerance = crs.unit === "degree" ? (derived ? DERIVED_DOMAIN_TOLERANCE_DEGREES : 0) : 1e-3
  if (crs.kind === "geographic") return x >= -180 - tolerance && x <= 180 + tolerance && y >= -90 - tolerance && y <= 90 + tolerance
  if (crs.kind === "web") return Math.abs(x) <= WEB_MAX + tolerance && Math.abs(y) <= WEB_MAX + tolerance
  return x >= 100_000 - tolerance && x <= 900_000 + tolerance && y >= -tolerance && y <= 10_000_000 + tolerance
}
function geographicDomainContains(crs: Crs, point: number[], derived: boolean): boolean {
  const [longitude, latitude] = point, tolerance = derived ? DERIVED_DOMAIN_TOLERANCE_DEGREES : 0
  if (longitude < -180 - tolerance || longitude > 180 + tolerance || latitude < -90 - tolerance || latitude > 90 + tolerance) return false
  if (crs.kind === "geographic") return true
  if (crs.kind === "web") return Math.abs(latitude) <= WEB_LAT_MAX + tolerance
  const west = (crs.zone! - 1) * 6 - 180, east = west + 6
  return longitude >= west - tolerance && longitude <= east + tolerance
    && (crs.south ? latitude >= -80 - tolerance && latitude <= tolerance : latitude >= -tolerance && latitude <= 84 + tolerance)
}
function coordinate(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === "number" && Number.isFinite(item))
}
function cleanZero(value: number): number { return Object.is(value, -0) ? 0 : value }
function union(values: string[]): string[] { return [...new Set(values)].sort() }

function validate(request: CrsProjectionRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "projectionId", "sourceCrs", "targetCrs", "inputObservationIds", "samples"])
  if (request.contract !== "spatial.crs-project.request.v1") fail("Unsupported CRS projection request.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant identity.")
  id(request.projectionId); resolveCrs(request.sourceCrs); resolveCrs(request.targetCrs); ids(request.inputObservationIds)
  if (!Array.isArray(request.samples) || request.samples.length < 1 || request.samples.length > 128) fail("Require 1–128 projection samples.")
  const seen = new Set<string>(), sources: string[] = []
  for (const sample of request.samples) {
    exact(sample, ["id", "coordinates", "partial", "conflictsWith", "sourceObservationIds"]); id(sample.id)
    if (seen.has(sample.id)) fail("Duplicate projection sample identity.")
    seen.add(sample.id)
    if (!Array.isArray(sample.coordinates) || sample.coordinates.length !== 2 || sample.coordinates.some((value) => value !== null && (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e9))) fail("Coordinates must contain exactly two bounded finite axes or null.")
    if (typeof sample.partial !== "boolean") fail("Source partiality must be explicit.")
    ids(sample.sourceObservationIds); ids(sample.conflictsWith, true); sources.push(...sample.sourceObservationIds, ...sample.conflictsWith)
  }
  if (canonical([...request.inputObservationIds].sort()) !== canonical(union(sources))) fail("Input lineage must exactly equal the sample/conflict source union.")
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !ID.test(value)) fail("Require bounded string identities.")
}
function ids(value: unknown, empty = false): asserts value is string[] {
  if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > 256) fail("Require bounded source observation identities.")
  value.forEach(id)
  if (new Set(value).size !== value.length) fail("Source identities cannot repeat.")
}
function exact(value: unknown, keys: string[]): void {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Require plain objects.")
  const actual = Object.keys(value)
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) fail("Unexpected or missing fields.")
}
function json(value: unknown): void {
  const seen = new Set<object>(); let count = 0
  const visit = (item: unknown, depth: number): void => {
    if (++count > 8_192 || depth > 24) fail("Request structure exceeds its bound.")
    if (item === null || typeof item === "string" || typeof item === "boolean" || (typeof item === "number" && Number.isFinite(item))) return
    if (typeof item !== "object" || seen.has(item)) fail("Require finite acyclic JSON data.")
    seen.add(item)
    if (Object.getOwnPropertySymbols(item).length) fail("Symbol properties are forbidden.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Array.isArray(item)) {
      if (Object.keys(descriptors).length !== item.length + 1) fail("Require dense plain arrays.")
      for (let index = 0; index < item.length; index++) {
        const descriptor = descriptors[String(index)]
        if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail("Array accessors and sparse values are forbidden.")
        visit(descriptor.value, depth + 1)
      }
    } else {
      if (![Object.prototype, null].includes(Object.getPrototypeOf(item))) fail("Require plain JSON objects.")
      for (const descriptor of Object.values(descriptors)) {
        if (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable) fail("Object accessors and hidden values are forbidden.")
        visit(descriptor.value, depth + 1)
      }
    }
    seen.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("CRS request exceeds 60 KiB.")
}
function fail(message: string): never { throw new FoundationError("crs-projection-invalid", message) }
