import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { executeGeometryInstrumentation } from "../scientific/geometry-instrumentation"

export const WIND_ROUTE_TRANSFORMATIONS = {
  "logistics.wind-route": { version: "logistics.wind-route.v1", entrypoint: "src/logistics/wind-route.ts", inputSchema: "logistics.wind-route.request.v1", outputSchema: "logistics.wind-route.receipt.v1" },
} as const

type Point = [number, number]
type Stamp = { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Wind = Stamp & { eastMps: number | null; northMps: number | null; spatialModel: "LEG_CONSTANT_AT_MIDPOINT"; support: null | { from: string; to: string; altitudeMetres: number } }
type Model = Stamp & { surface: "DECLARED_SPHERE"; radiusMetres: number; trueAirspeedMps: number; cruiseAltitudeMetres: number }
type Candidate = Stamp & { id: string; waypoints: Point[]; winds: Wind[] }
export type WindRouteRequest = {
  contract: "logistics.wind-route.request.v1"; tenantId: string; operationId: string; inputObservationIds: string[]
  data: { departureAt: string; model: Model; candidates: Candidate[] }
}
type Leg = {
  index: number; from: Point; to: Point; distanceMetres: number; centralAngleRadians: number; midpointLongitudeLatitudeDegrees: Point
  trackEastNorthUnit: Point; geometryReceiptDigest: string; wind: Wind; numericStatus: "COMPUTED" | "UNKNOWN" | "INFEASIBLE"
  reason: string | null; supportReasons: string[]; parallelWindMps: number | null; crossWindMps: number | null
  groundSpeedMps: number | null; crabAngleRadians: number | null; durationSeconds: number | null; projectedFrom: string | null; projectedTo: string | null
}

/** Native fixed-candidate projection. It cannot issue a flight plan or command an aircraft. */
export function executeWindRoute(id: string, payload: unknown) {
  if (!Object.hasOwn(WIND_ROUTE_TRANSFORMATIONS, id)) fail("Unknown wind-route operation.")
  inspect(payload)
  const request = record(payload); exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "data"])
  if (request.contract !== "logistics.wind-route.request.v1") fail("Unexpected wind-route request contract.")
  const tenantId = identity(request.tenantId), operationId = identity(request.operationId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) fail("Invalid tenant identity.")
  const inputs = identities(request.inputObservationIds, 1, 512), data = record(request.data); exact(data, ["departureAt", "model", "candidates"])
  const departureAt = timestamp(data.departureAt), model = readModel(data.model), candidates = list(data.candidates, 1, 16).map(readCandidate)
  if (new Set(candidates.map((candidate) => candidate.id)).size !== candidates.length) fail("Duplicate route candidate identity.")
  for (const candidate of candidates) if (canonical(candidate.waypoints[0]) !== canonical(candidates[0].waypoints[0]) || canonical(candidate.waypoints.at(-1)) !== canonical(candidates[0].waypoints.at(-1))) fail("Compared candidates must have identical normalized endpoints.")
  const refs = union([model, ...candidates, ...candidates.flatMap((candidate) => candidate.winds)])
  if (canonical(inputs) !== canonical(refs)) fail("Input lineage must exactly equal every model, route, wind and conflict reference.")
  const declaredConflicts = new Set([model, ...candidates, ...candidates.flatMap((candidate) => candidate.winds)].flatMap((source) => source.conflictsWith))
  const hasConflict = (source: Stamp) => source.conflictsWith.length > 0 || source.sourceObservationIds.some((ref) => declaredConflicts.has(ref))
  const assessments = candidates.map((candidate) => {
    const supportReasons = [...(model.partial ? ["MODEL_DECLARED_PARTIAL"] : []), ...(hasConflict(model) ? ["MODEL_DECLARED_CONFLICT"] : []), ...(candidate.partial ? ["ROUTE_DECLARED_PARTIAL"] : []), ...(hasConflict(candidate) ? ["ROUTE_DECLARED_CONFLICT"] : [])]
    let elapsedSeconds: number | null = 0, nextStart: number | null = Date.parse(departureAt)
    const legs = candidate.winds.map((wind, index): Leg => {
      const from = candidate.waypoints[index], to = candidate.waypoints[index + 1]
      const geometry = executeGeometryInstrumentation("geometry.sphere-geodesic", {
        contract: "geometry.sphere-geodesic.request.v1", tenantId, operationId: `wind-leg-${hashCanonical([operationId, candidate.id, index])}`,
        frame: "declared-spherical-longitude-latitude", unit: "m", partial: model.partial || candidate.partial,
        inputObservationIds: union([model, candidate]), sourceObservationIds: union([model, candidate]),
        data: { radius: model.radiusMetres, fromLongitudeLatitudeDegrees: from, toLongitudeLatitudeDegrees: to },
      }) as { contentDigest: string; result: { distance: number | null; centralAngleRadians: number; status: string } }
      if (geometry.result.status !== "SOLVED" || geometry.result.distance === null || geometry.result.distance < 1 || geometry.result.centralAngleRadians > Math.PI / 9) fail("Legs require distinct endpoints at least 1 m apart and no more than 20 degrees apart in this midpoint-wind profile.")
      const midpoint = normalized(unitPoint(from).map((value, i) => value + unitPoint(to)[i]))
      const horizontal = Math.hypot(midpoint[0], midpoint[1]); if (horizontal < 1e-10) fail("Midpoint ENU wind basis is undefined or ill-conditioned at a pole.")
      const normal = normalized(cross(unitPoint(from), unitPoint(to))), tangent = cross(normal, midpoint)
      const east = [-midpoint[1] / horizontal, midpoint[0] / horizontal, 0], north = cross(midpoint, east)
      const trackEastNorthUnit = normalized([dot(tangent, east), dot(tangent, north)]) as Point
      const legReasons = [...(wind.partial ? ["WIND_DECLARED_PARTIAL"] : []), ...(hasConflict(wind) ? ["WIND_DECLARED_CONFLICT"] : [])]
      if (wind.support === null) legReasons.push("WIND_SUPPORT_UNKNOWN")
      else if (wind.support.altitudeMetres !== model.cruiseAltitudeMetres) legReasons.push("WIND_ALTITUDE_SUPPORT_MISMATCH")
      const leg: Leg = {
        index, from, to, distanceMetres: geometry.result.distance, centralAngleRadians: geometry.result.centralAngleRadians,
        midpointLongitudeLatitudeDegrees: [Math.atan2(midpoint[1], midpoint[0]) * 180 / Math.PI, Math.atan2(midpoint[2], horizontal) * 180 / Math.PI],
        trackEastNorthUnit, geometryReceiptDigest: geometry.contentDigest, wind, numericStatus: "UNKNOWN", reason: null, supportReasons: legReasons,
        parallelWindMps: null, crossWindMps: null, groundSpeedMps: null, crabAngleRadians: null, durationSeconds: null,
        projectedFrom: nextStart === null ? null : new Date(Math.floor(nextStart)).toISOString(), projectedTo: null,
      }
      if (wind.eastMps === null || wind.northMps === null) leg.reason = "WIND_COMPONENT_UNOBSERVED"
      else {
        const [te, tn] = trackEastNorthUnit, parallel = wind.eastMps * te + wind.northMps * tn, perpendicular = -wind.eastMps * tn + wind.northMps * te
        leg.parallelWindMps = parallel; leg.crossWindMps = perpendicular
        if (Math.abs(perpendicular) > model.trueAirspeedMps) { leg.numericStatus = "INFEASIBLE"; leg.reason = "CROSSWIND_EXCEEDS_AIRSPEED" }
        else {
          // Product form avoids cancellation in v^2 - crosswind^2 near the feasibility boundary.
          const forwardAir = Math.sqrt((model.trueAirspeedMps - Math.abs(perpendicular)) * (model.trueAirspeedMps + Math.abs(perpendicular)))
          const groundSpeed = parallel + forwardAir
          if (!(groundSpeed > 0)) { leg.numericStatus = "INFEASIBLE"; leg.reason = "NO_POSITIVE_ALONG_TRACK_SPEED" }
          else {
            leg.groundSpeedMps = groundSpeed; leg.crabAngleRadians = Math.atan2(-perpendicular, forwardAir)
            const duration = leg.distanceMetres / groundSpeed
            if (!Number.isFinite(duration) || duration > 31_536_000) leg.reason = "LEG_DURATION_OUTSIDE_ONE_YEAR_PROFILE"
            else { leg.durationSeconds = duration; leg.numericStatus = "COMPUTED" }
            if (forwardAir === 0) legReasons.push("ZERO_FORWARD_AIRSPEED_COMPONENT")
          }
        }
      }
      if (nextStart === null) legReasons.push("TRAVERSAL_START_UNKNOWN")
      if (leg.durationSeconds !== null && nextStart !== null) {
        // Keep continuous binary64 time internally. Displayed bounds enclose the
        // interval; rounding must not create unmodelled waiting at waypoints.
        const end = nextStart + leg.durationSeconds * 1000
        leg.projectedTo = new Date(Math.ceil(end)).toISOString()
        if (wind.support !== null && (nextStart < Date.parse(wind.support.from) || end > Date.parse(wind.support.to))) legReasons.push("WIND_INTERVAL_DOES_NOT_COVER_TRAVERSAL")
        nextStart = end
      } else {
        if (wind.support !== null && nextStart !== null && (nextStart < Date.parse(wind.support.from) || nextStart > Date.parse(wind.support.to))) legReasons.push("WIND_INTERVAL_DOES_NOT_COVER_START")
        nextStart = null
      }
      elapsedSeconds = elapsedSeconds === null || leg.durationSeconds === null ? null : elapsedSeconds + leg.durationSeconds
      if (elapsedSeconds !== null && elapsedSeconds > 31_536_000) { supportReasons.push("CANDIDATE_DURATION_EXCEEDS_ONE_YEAR_PROFILE"); elapsedSeconds = null; nextStart = null }
      return leg
    })
    const reasons = [...new Set([...supportReasons, ...legs.flatMap((leg) => leg.supportReasons.map((reason) => `leg-${leg.index}:${reason}`))])]
    const infeasible = legs.some((leg) => leg.numericStatus === "INFEASIBLE"), unknown = legs.some((leg) => leg.numericStatus === "UNKNOWN")
    const partial = reasons.length > 0 || unknown
    return { candidateId: candidate.id, waypoints: candidate.waypoints, sourceObservationIds: union([model, candidate, ...candidate.winds]), legs,
      status: infeasible ? "INFEASIBLE" : unknown || elapsedSeconds === null ? "UNKNOWN" : partial ? "PARTIAL" : "COMPUTED", partial, reasons,
      totalDistanceMetres: legs.reduce((sum, leg) => sum + leg.distanceMetres, 0), durationSeconds: infeasible ? null : elapsedSeconds,
      projectedArrivalAt: infeasible || nextStart === null ? null : new Date(Math.ceil(nextStart)).toISOString(),
    }
  })
  const ranked = assessments.filter((candidate) => candidate.durationSeconds !== null).map((candidate) => ({ candidateId: candidate.candidateId, durationSeconds: candidate.durationSeconds!, status: candidate.status }))
    .sort((left, right) => left.durationSeconds - right.durationSeconds || compareIds(left.candidateId, right.candidateId))
  const fullyComputed = ranked.filter((candidate) => candidate.status === "COMPUTED")
  const completeComparison = assessments.every((candidate) => candidate.status === "COMPUTED" || candidate.status === "INFEASIBLE" && !candidate.partial)
  const best = completeComparison ? fullyComputed[0]?.candidateId ?? null : null
  const partial = !completeComparison
  const body = {
    contract: "logistics.wind-route.receipt.v1", tenantId, operationId, inputDigest: digest(request), sourceObservationIds: refs,
    status: partial ? "PARTIAL" : "COMPUTED", partial,
    result: { method: "fixed-spherical-waypoints-midpoint-leg-constant-wind", departureAt, model, assessments,
      comparison: { completeForDeclaredCandidateSet: completeComparison, rankedComputableCandidates: ranked, provisionalFastestCandidateId: ranked[0]?.candidateId ?? null,
        fastestFullySupportedCandidateId: fullyComputed[0]?.candidateId ?? null, fastestAcrossDeclaredCandidateSetId: best,
        exactDurationTieCandidateIds: best === null ? [] : fullyComputed.filter((candidate) => candidate.durationSeconds === fullyComputed[0].durationSeconds).map((candidate) => candidate.candidateId),
        continuousRouteOptimumEstablished: false, otherRoutesSearched: false },
      ellipsoidalEarthModelApplied: false, altitudeIncludedInRadius: false, windInterpolated: false, airspaceChecked: false, uncertaintyPropagated: false,
    },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "The supplied radius defines a sphere. Great-circle legs and their midpoint tangent use the existing geometry instrument; no WGS84 ellipsoidal geodesic, climb/descent, terrain clearance or continuous Finsler/GEORCE optimization is performed.",
      "East/north wind is treated as constant in the midpoint tangent basis throughout each leg. Spatial constancy, pressure/altitude applicability, source validity and true airspeed remain declarations, not independently verified physical support.",
      "Times solve a constant true-airspeed, fixed-track wind triangle in SI units. Continuous binary64 timing is retained internally; displayed interval starts are floored and ends ceiled to milliseconds. No fuel, reserve, energy, uncertainty bounds, avoidance or aircraft dynamics are inferred.",
      "A ranking compares only the supplied common-endpoint candidates under declared inputs. Unknown/partial/conflicting evidence remains visible and can prevent a complete comparison. Nothing is an executable flight plan, admission, calibration certificate or equipment command.",
    ],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function readModel(value: unknown): Model {
  const model = record(value); exact(model, ["surface", "radiusMetres", "trueAirspeedMps", "cruiseAltitudeMetres", "sourceObservationIds", "partial", "conflictsWith"])
  if (model.surface !== "DECLARED_SPHERE") fail("The local profile requires an explicit declared sphere.")
  return { surface: "DECLARED_SPHERE", radiusMetres: bounded(model.radiusMetres, 6_000_000, 7_000_000), trueAirspeedMps: bounded(model.trueAirspeedMps, 1, 1000), cruiseAltitudeMetres: bounded(model.cruiseAltitudeMetres, 0, 30_000), ...stamp(model) }
}
function readCandidate(value: unknown): Candidate {
  const candidate = record(value); exact(candidate, ["id", "waypoints", "winds", "sourceObservationIds", "partial", "conflictsWith"])
  const waypoints = list(candidate.waypoints, 2, 32).map((value): Point => {
    const point = list(value, 2, 2), longitude = bounded(point[0], -180, 180), latitude = bounded(point[1], -90, 90)
    return [longitude === 180 ? -180 : longitude === 0 ? 0 : longitude, latitude === 0 ? 0 : latitude]
  })
  const winds = list(candidate.winds, waypoints.length - 1, waypoints.length - 1).map((value): Wind => {
    const wind = record(value); exact(wind, ["eastMps", "northMps", "spatialModel", "support", "sourceObservationIds", "partial", "conflictsWith"])
    if (wind.spatialModel !== "LEG_CONSTANT_AT_MIDPOINT") fail("Wind spatial support must explicitly declare the leg-constant midpoint approximation.")
    let support: Wind["support"] = null
    if (wind.support !== null) {
      const supplied = record(wind.support); exact(supplied, ["from", "to", "altitudeMetres"])
      support = { from: timestamp(supplied.from), to: timestamp(supplied.to), altitudeMetres: bounded(supplied.altitudeMetres, 0, 30_000) }
      if (support.from > support.to) fail("Wind interval endpoints must be ordered.")
    }
    return { eastMps: wind.eastMps === null ? null : bounded(wind.eastMps, -1000, 1000), northMps: wind.northMps === null ? null : bounded(wind.northMps, -1000, 1000), spatialModel: "LEG_CONSTANT_AT_MIDPOINT", support, ...stamp(wind) }
  })
  return { id: identity(candidate.id), waypoints, winds, ...stamp(candidate) }
}
function stamp(value: Record<string, unknown>): Stamp {
  if (typeof value.partial !== "boolean") fail("Source partiality must be explicit.")
  return { sourceObservationIds: identities(value.sourceObservationIds, 1, 16), partial: value.partial, conflictsWith: identities(value.conflictsWith, 0, 16) }
}
function union(values: Stamp[]): string[] { return [...new Set(values.flatMap((value) => [...value.sourceObservationIds, ...value.conflictsWith]))].sort() }
function unitPoint([longitude, latitude]: Point): number[] { const l = longitude * Math.PI / 180, f = latitude * Math.PI / 180; return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)] }
function cross(a: number[], b: number[]): number[] { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
function dot(a: number[], b: number[]): number { return a.reduce((sum, value, i) => sum + value * b[i], 0) }
function normalized(value: number[]): number[] { const norm = Math.hypot(...value); if (!(norm > 1e-15)) fail("Geometric tangent is nonunique or ill-conditioned."); return value.map((x) => x / norm) }
function compareIds(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected a declared object."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing wind-route field.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Array size is outside the wind-route profile."); return value }
function bounded(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Number is outside the finite wind-route domain."); return value }
function identity(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded wind-route identity."); return value }
function identities(value: unknown, min: number, max: number): string[] { const ids = list(value, min, max).map(identity); if (new Set(ids).size !== ids.length) fail("Duplicate source reference."); return ids.sort() }
function timestamp(value: unknown): string { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value || value < "2000-01-01T00:00:00.000Z" || value > "2100-12-31T23:59:59.999Z") fail("Use a valid canonical UTC millisecond timestamp within 2000–2100."); return value }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function fail(message: string): never { throw new FoundationError("wind-route-invalid", message) }
function inspect(value: unknown): void {
  let nodes = 0; const seen = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++nodes > 30_000 || depth > 20) fail("Wind-route JSON exceeds node/depth bounds.")
    if (item === null || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("Nonfinite JSON number."); return }
    if (typeof item === "string") { if (item.length > 2048) fail("Oversized wind-route text."); return }
    if (!item || typeof item !== "object" || seen.has(item)) fail("Only finite acyclic JSON accepted.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(descriptors).some((descriptor) => !Object.hasOwn(descriptor, "value"))) fail("Accessor/symbol input is not JSON.")
    if (Array.isArray(item)) { if (Object.getPrototypeOf(item) !== Array.prototype || Object.keys(item).length !== item.length || Object.getOwnPropertyNames(item).length !== item.length + 1) fail("Dense standard JSON arrays required.") }
    else if (![Object.prototype, null].includes(Object.getPrototypeOf(item)) || Object.keys(item).length !== Object.getOwnPropertyNames(item).length) fail("Plain enumerable JSON objects required.")
    if (Object.keys(descriptors).some((key) => ["__proto__", "constructor", "prototype"].includes(key))) fail("Unsafe JSON key.")
    seen.add(item); for (const child of Object.values(item)) visit(child, depth + 1); seen.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 256 * 1024) fail("Wind-route JSON exceeds 256 KiB.")
}
