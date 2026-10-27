import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type GeodeticSample = {
  id: string
  latitudeDegrees: number | null
  longitudeDegrees: number | null
  ellipsoidalHeightM: number | null
  partial: boolean
  conflictsWith: readonly string[]
  sourceObservationIds: readonly string[]
}

export type GeodeticCoordinatesRequest = {
  contract: "spatial.geodetic-coordinates.request.v1"
  tenantId: string
  projectionId: string
  inputObservationIds: readonly string[]
  datum: {
    ellipsoid: "WGS84"
    heightReference: "ellipsoidal"
    realization: string | null
    coordinateEpoch: string | null
  }
  origin: GeodeticSample | null
  samples: readonly GeodeticSample[]
}

export type GeodeticCoordinatesReceipt = {
  contract: "spatial.geodetic-coordinates.receipt.v1"
  tenantId: string
  projectionId: string
  inputDigest: string
  method: "wgs84-ellipsoidal-lla-to-ecef-and-local-enu"
  datum: GeodeticCoordinatesRequest["datum"]
  ellipsoid: { semiMajorAxisM: number; inverseFlattening: number }
  ecefFrame: "WGS84-ELLIPSOID-ECEF"
  enuFrame: string | null
  coordinateUnit: "m"
  origin: { id: string; ecefM: number[] | null; partial: boolean; reasons: string[]; sourceObservationIds: string[] } | null
  samples: {
    id: string
    status: "PROJECTED" | "UNAVAILABLE"
    ecefM: number[] | null
    enuM: number[] | null
    partial: boolean
    reasons: string[]
    sourceObservationIds: string[]
    coordinateCovarianceM2: null
    uncertaintyComplete: false
  }[]
  partial: boolean
  sourceObservationIds: string[]
  datumRealizationEstablished: false
  epochPropagationApplied: false
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const A = 6_378_137
const INVERSE_FLATTENING = 298.257223563
const F = 1 / INVERSE_FLATTENING
const E2 = F * (2 - F)
const SAMPLE_FIELDS = ["id", "latitudeDegrees", "longitudeDegrees", "ellipsoidalHeightM", "partial", "conflictsWith", "sourceObservationIds"]

/** Geometry on the declared WGS84 ellipsoid. This does not perform a physical datum/epoch transformation. */
export function projectGeodeticCoordinates(request: GeodeticCoordinatesRequest): GeodeticCoordinatesReceipt {
  validate(request)
  const originReasons = request.origin ? unavailableReasons(request.origin) : []
  const originEcef = request.origin && originReasons.length === 0 ? ecef(request.origin) : null
  const origin = request.origin ? {
    id: request.origin.id, ecefM: originEcef, partial: request.origin.partial || originReasons.length > 0,
    reasons: originReasons, sourceObservationIds: sampleSources(request.origin),
  } : null
  const samples: GeodeticCoordinatesReceipt["samples"] = request.samples.map((sample) => {
    const reasons = unavailableReasons(sample)
    const ecefM = reasons.length > 0 ? null : ecef(sample)
    const enuM = ecefM && request.origin && originEcef ? enu(ecefM, originEcef, request.origin) : null
    if (request.origin && !originEcef) reasons.push("origin-unavailable")
    const sourceObservationIds = union([...sampleSources(sample), ...(request.origin ? sampleSources(request.origin) : [])])
    return {
      id: sample.id, status: ecefM ? "PROJECTED" as const : "UNAVAILABLE" as const, ecefM, enuM,
      partial: sample.partial || !ecefM || (origin?.partial ?? false), reasons, sourceObservationIds,
      coordinateCovarianceM2: null, uncertaintyComplete: false,
    }
  })
  const body: Omit<GeodeticCoordinatesReceipt, "contentDigest"> = {
    contract: "spatial.geodetic-coordinates.receipt.v1", tenantId: request.tenantId, projectionId: request.projectionId,
    inputDigest: `sha256:${hashCanonical(request)}`, method: "wgs84-ellipsoidal-lla-to-ecef-and-local-enu",
    datum: { ...request.datum }, ellipsoid: { semiMajorAxisM: A, inverseFlattening: INVERSE_FLATTENING },
    ecefFrame: "WGS84-ELLIPSOID-ECEF", enuFrame: request.origin ? `WGS84-ELLIPSOID-ENU:${request.origin.id}` : null,
    coordinateUnit: "m", origin, samples, partial: samples.some((sample) => sample.partial),
    sourceObservationIds: union([...(request.origin ? sampleSources(request.origin) : []), ...request.samples.flatMap(sampleSources)]),
    datumRealizationEstablished: false, epochPropagationApplied: false, standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Input angles are geodetic latitude/longitude in degrees and height is relative to the WGS84 ellipsoid, not sea level or a geoid.",
      "The coordinate operation uses fixed WGS84 ellipsoid parameters. A declared realization and epoch are metadata, not independently established physical frame or epoch correction.",
      "ECEF and local ENU are modeled Cartesian coordinates in metres; ENU is a tangent frame, not a map projection or a surface/geodesic distance.",
      "No missing latitude, longitude or height is filled with zero. Conflicting samples remain unavailable and complete coordinates from partial sources remain flagged partial.",
      "At an origin pole, east/north orientation uses the explicitly supplied longitude convention. Pole longitude is not inferred from coordinates.",
      "No UTM, geoid, datum shift, inverse ECEF, terrain, covariance propagation, measured accuracy or physical execution is established by this receipt.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function ecef(sample: GeodeticSample): number[] {
  const [sinLat, cosLat] = sincosDegrees(sample.latitudeDegrees!)
  const [sinLon, cosLon] = sincosDegrees(sample.longitudeDegrees!)
  const height = sample.ellipsoidalHeightM!
  const normalRadius = A / Math.sqrt(1 - E2 * sinLat * sinLat)
  const result = [(normalRadius + height) * cosLat * cosLon, (normalRadius + height) * cosLat * sinLon, (normalRadius * (1 - E2) + height) * sinLat]
  if (!result.every(Number.isFinite)) fail("Nonfinite ECEF result.")
  return result.map((value) => Object.is(value, -0) ? 0 : value)
}

function enu(position: number[], origin: number[], sample: GeodeticSample): number[] {
  const [sphi, cphi] = sincosDegrees(sample.latitudeDegrees!)
  const [slam, clam] = sincosDegrees(sample.longitudeDegrees!)
  const [dx, dy, dz] = position.map((value, axis) => value - origin[axis])
  const result = [-slam * dx + clam * dy, -sphi * clam * dx - sphi * slam * dy + cphi * dz, cphi * clam * dx + cphi * slam * dy + sphi * dz]
  if (!result.every(Number.isFinite)) fail("Nonfinite ENU result.")
  return result.map((value) => Object.is(value, -0) ? 0 : value)
}

/** Exact quadrantal values keep declared pole/antimeridian conventions stable. */
function sincosDegrees(value: number): [number, number] {
  if (value === 0) return [0, 1]
  if (value === 90) return [1, 0]
  if (value === -90) return [-1, 0]
  if (value === 180 || value === -180) return [0, -1]
  const radians = value * (Math.PI / 180)
  return [Math.sin(radians), Math.cos(radians)]
}

function unavailableReasons(sample: GeodeticSample): string[] {
  const reasons: string[] = []
  if (sample.latitudeDegrees === null) reasons.push("latitude-unobserved")
  if (sample.longitudeDegrees === null) reasons.push("longitude-unobserved")
  if (sample.ellipsoidalHeightM === null) reasons.push("ellipsoidal-height-unobserved")
  if (sample.conflictsWith.length > 0) reasons.push("conflicting-input")
  return reasons
}

function sampleSources(sample: GeodeticSample): string[] { return union([...sample.sourceObservationIds, ...sample.conflictsWith]) }
function union(values: readonly string[]): string[] { return [...new Set(values)].sort() }

function validate(value: GeodeticCoordinatesRequest): void {
  json(value)
  exact(value, ["contract", "tenantId", "projectionId", "inputObservationIds", "datum", "origin", "samples"])
  if (value.contract !== "spatial.geodetic-coordinates.request.v1") fail("Unsupported geodetic request contract.")
  if (typeof value.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(value.tenantId)) fail("Invalid tenant identity.")
  id(value.projectionId)
  ids(value.inputObservationIds, false)
  exact(value.datum, ["ellipsoid", "heightReference", "realization", "coordinateEpoch"])
  if (value.datum.ellipsoid !== "WGS84" || value.datum.heightReference !== "ellipsoidal") fail("Only explicit WGS84 ellipsoidal height is supported; geoid/orthometric heights need a separate transformation.")
  if (value.datum.realization !== null) id(value.datum.realization)
  if (value.datum.coordinateEpoch !== null) instant(value.datum.coordinateEpoch)
  if (!Array.isArray(value.samples) || value.samples.length < 1 || value.samples.length > 128) fail("Require 1–128 geodetic samples.")
  const samples = [...value.samples, ...(value.origin === null ? [] : [value.origin])]
  const sampleIds = new Set<string>()
  for (const sample of samples) {
    exact(sample, SAMPLE_FIELDS); id(sample.id)
    if (sampleIds.has(sample.id)) fail("Origin/sample identities must be unique.")
    sampleIds.add(sample.id)
    scalar(sample.latitudeDegrees, -90, 90, "latitude")
    scalar(sample.longitudeDegrees, -180, 180, "longitude")
    scalar(sample.ellipsoidalHeightM, -12_000, 100_000_000, "ellipsoidal height")
    if (typeof sample.partial !== "boolean") fail("Sample partiality must be explicit.")
    ids(sample.sourceObservationIds, false); ids(sample.conflictsWith, true)
  }
  const expected = union(samples.flatMap(sampleSources))
  if (canonical([...value.inputObservationIds].sort()) !== canonical(expected)) fail("Input lineage must exactly equal the origin/sample/conflict source union.")
}

function exact(value: unknown, keys: readonly string[]): void {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Require a plain object.")
  const actual = Object.keys(value)
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) fail("Unexpected or missing fields.")
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Require a bounded string identity.")
}
function ids(value: unknown, empty: boolean): asserts value is string[] {
  if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > 256) fail("Invalid bounded source identities.")
  for (const item of value) id(item)
  if (new Set(value).size !== value.length) fail("Repeated source identities.")
}
function scalar(value: unknown, min: number, max: number, label: string): void {
  if (value === null) return
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail(`Invalid ${label}; expected a finite declared unit or null.`)
}
function instant(value: unknown): void {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Coordinate epoch must be an exact ISO UTC instant or null.")
}
function json(value: unknown): void {
  const stack: { value: unknown; depth: number; leave?: boolean }[] = [{ value, depth: 0 }]
  const seen = new Set<object>()
  let nodes = 0
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current.leave) { seen.delete(current.value as object); continue }
    if (++nodes > 8_192 || current.depth > 20) fail("Request exceeds structural bounds.")
    if (current.value === null || ["string", "boolean"].includes(typeof current.value)) continue
    if (typeof current.value === "number") { if (!Number.isFinite(current.value)) fail("Nonfinite JSON number."); continue }
    if (typeof current.value !== "object") fail("Require JSON values.")
    const object = current.value as object
    if (seen.has(object)) fail("Cyclic object identity is not a JSON request tree.")
    seen.add(object)
    stack.push({ value: object, depth: current.depth, leave: true })
    if (Object.getOwnPropertySymbols(object).length > 0) fail("JSON cannot contain symbols.")
    const descriptors = Object.getOwnPropertyDescriptors(object)
    if (Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("JSON cannot contain accessors.")
    if (Array.isArray(object)) {
      if (Object.keys(object).length !== object.length || Object.keys(object).some((key, index) => key !== String(index))) fail("Require dense unextended arrays.")
      for (const item of object) stack.push({ value: item, depth: current.depth + 1 })
    } else {
      if (![Object.prototype, null].includes(Object.getPrototypeOf(object))) fail("Require plain JSON objects.")
      if (Object.keys(object).length !== Object.getOwnPropertyNames(object).length) fail("Require enumerable JSON properties.")
      for (const descriptor of Object.values(descriptors)) stack.push({ value: descriptor.value, depth: current.depth + 1 })
    }
  }
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Geodetic request exceeds 60 KiB.")
}
function fail(message: string): never { throw new FoundationError("geodetic-coordinates-invalid", message) }
