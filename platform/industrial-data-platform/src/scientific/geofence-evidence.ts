import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon"
import { lineIntersect } from "@turf/line-intersect"

import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"

export type GeofenceGeometry = { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] }
export type RetainedGeofence = {
  id: string
  geometry: GeofenceGeometry
  validFrom: string
  validUntil: string
  partial: boolean
  sourceObservationIds: string[]
  contentDigest: string
}
export type GeofenceEvidenceRequest = {
  contract: "spatial.geofence-evidence.request.v1"
  tenantId: string
  assessmentId: string
  asOf: string
  frame: "OGC:CRS84"
  inputObservationIds: string[]
  geofence: RetainedGeofence
  samples: {
    id: string
    coordinates: [number, number] | null
    observedAt: string | null
    horizontalUncertaintyM: number | null
    partial: boolean
    conflictsWith: string[]
    sourceObservationIds: string[]
  }[]
  policy: { maxObservationAgeSeconds: number }
}
export type GeofenceEvidenceReceipt = {
  contract: "spatial.geofence-evidence.receipt.v1"
  tenantId: string
  assessmentId: string
  asOf: string
  frame: "OGC:CRS84"
  inputDigest: string
  geofenceDigest: string
  kernel: { pointInPolygon: "@turf/boolean-point-in-polygon@7.4.0"; lineIntersect: "@turf/line-intersect@7.4.0" }
  membershipBasis: "declared-point-and-planar-longitude-latitude-boundary"
  status: "ASSESSED" | "HELD"
  reasons: string[]
  samples: {
    id: string
    status: "ASSESSED" | "PARTIAL" | "UNAVAILABLE"
    relation: "INSIDE" | "BOUNDARY" | "OUTSIDE" | null
    horizontalUncertaintyM: number | null
    uncertaintyComplete: false
    physicalMembershipEstablished: false
    reasons: string[]
    sourceObservationIds: string[]
  }[]
  coverage: { basis: "requested-samples-only"; assessedCount: number; unavailableCount: number; isPartial: boolean; wholeTrajectoryCoverageEstablished: false }
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^sha256:[a-f0-9]{64}$/
const MAX_POSITIONS = 128

export function geofenceGeometryDigest(value: Omit<RetainedGeofence, "contentDigest">): string {
  json(value)
  return `sha256:${hashCanonical(value)}`
}

/** Strict local lon/lat polygon analysis; it never grants geofence entry or physical execution. */
export function assessGeofenceEvidence(request: GeofenceEvidenceRequest): GeofenceEvidenceReceipt {
  validate(request)
  const fence = request.geofence
  const reasons = geometryReasons(fence.geometry)
  if (instant(request.asOf) < instant(fence.validFrom) || instant(request.asOf) >= instant(fence.validUntil)) reasons.push("geofence-outside-declared-validity")
  const held = reasons.length > 0
  const samples: GeofenceEvidenceReceipt["samples"] = request.samples.map((sample) => {
    const missing: string[] = held ? ["geofence-held"] : []
    if (sample.coordinates === null) missing.push("position-unobserved")
    if (sample.observedAt === null) missing.push("observation-time-unobserved")
    else {
      const observed = instant(sample.observedAt)
      if (observed < instant(fence.validFrom) || observed >= instant(fence.validUntil)) missing.push("geofence-not-valid-at-observation")
      if (observed > instant(request.asOf)) missing.push("observation-after-assessment")
      else if (instant(request.asOf) - observed > request.policy.maxObservationAgeSeconds * 1_000) missing.push("observation-stale")
    }
    if (sample.conflictsWith.length > 0) missing.push("conflicting-position-evidence")
    let relation: "INSIDE" | "BOUNDARY" | "OUTSIDE" | null = null
    if (missing.length === 0) {
      const includesBoundary = booleanPointInPolygon(sample.coordinates!, fence.geometry)
      const excludesBoundary = booleanPointInPolygon(sample.coordinates!, fence.geometry, { ignoreBoundary: true })
      relation = excludesBoundary ? "INSIDE" : includesBoundary ? "BOUNDARY" : "OUTSIDE"
    }
    const partial = sample.partial || fence.partial
    return {
      id: sample.id, status: missing.length ? "UNAVAILABLE" : partial ? "PARTIAL" : "ASSESSED", relation,
      horizontalUncertaintyM: sample.horizontalUncertaintyM, uncertaintyComplete: false, physicalMembershipEstablished: false,
      reasons: [...missing, ...(partial ? ["partial-source-support"] : [])],
      sourceObservationIds: union([...fence.sourceObservationIds, ...sample.sourceObservationIds, ...sample.conflictsWith]),
    }
  })
  const body: Omit<GeofenceEvidenceReceipt, "contentDigest"> = {
    contract: "spatial.geofence-evidence.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId, asOf: request.asOf,
    frame: request.frame, inputDigest: `sha256:${hashCanonical(request)}`, geofenceDigest: fence.contentDigest,
    kernel: { pointInPolygon: "@turf/boolean-point-in-polygon@7.4.0", lineIntersect: "@turf/line-intersect@7.4.0" },
    membershipBasis: "declared-point-and-planar-longitude-latitude-boundary", status: held ? "HELD" : "ASSESSED", reasons,
    samples, coverage: {
      basis: "requested-samples-only", assessedCount: samples.filter((sample) => sample.relation !== null).length,
      unavailableCount: samples.filter((sample) => sample.relation === null).length,
      isPartial: held || fence.partial || samples.some((sample) => sample.status !== "ASSESSED"), wholeTrajectoryCoverageEstablished: false,
    },
    sourceObservationIds: union(request.inputObservationIds), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Membership applies only to the supplied point and a planar longitude/latitude polygon, with straight coordinate-space edges; it is not a geodesic boundary or a physical access decision.",
      "Geometry support is deliberately local: latitude within ±75 degrees and total longitude/latitude span at most 10 degrees. Antimeridian, polar and larger boundaries must be explicitly normalized under another qualified contract.",
      "The operation preserves declared horizontal uncertainty but does not propagate it into a membership probability, clearance distance or a guaranteed inside/outside result.",
      "Invalid or touching/intersecting rings, unsupported extents, overlapping multipart regions, and boundary validity failures hold the assessment; geometry is never silently repaired or snapped.",
      "Requested sample coverage does not establish a continuous trajectory, whole facility coverage, source accuracy, legal access, booking permission or safe movement.",
      "Binary64 predicates have finite precision. No epsilon snapping, tolerance expansion, datum transformation, geoid correction or measurement validation occurred.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function geometryReasons(geometry: GeofenceGeometry): string[] {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  const rings = polygons.flat()
  const points = rings.flat()
  const lons = points.map((point) => point[0]), lats = points.map((point) => point[1])
  if (lats.some((value) => Math.abs(value) > 75) || Math.max(...lons) - Math.min(...lons) > 10 || Math.max(...lats) - Math.min(...lats) > 10) return ["unsupported-polar-antimeridian-or-large-extent"]
  for (const ring of rings) {
    if (!same(ring[0], ring.at(-1)!)) return ["ring-not-closed"]
    const origin = ring[0]
    let area = 0
    for (let i = 0; i < ring.length - 1; i++) {
      if (same(ring[i], ring[i + 1])) return ["zero-length-segment"]
      area += (ring[i][0] - origin[0]) * (ring[i + 1][1] - origin[1]) - (ring[i + 1][0] - origin[0]) * (ring[i][1] - origin[1])
    }
    if (area === 0 || !Number.isFinite(area)) return ["degenerate-ring"]
  }
  const segments = rings.flatMap((ring, ringIndex) => ring.slice(0, -1).map((a, segmentIndex) => ({ a, b: ring[segmentIndex + 1], ringIndex, segmentIndex, count: ring.length - 1 })))
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
    const left = segments[i], right = segments[j]
    const adjacent = left.ringIndex === right.ringIndex && (Math.abs(left.segmentIndex - right.segmentIndex) === 1 || Math.abs(left.segmentIndex - right.segmentIndex) === left.count - 1)
    if (adjacent) {
      const shared = same(left.a, right.a) || same(left.a, right.b) ? left.a : left.b
      const otherLeft = same(left.a, shared) ? left.b : left.a
      const otherRight = same(right.a, shared) ? right.b : right.a
      if (cross(shared, otherLeft, otherRight) === 0 && ((otherLeft[0] - shared[0]) * (otherRight[0] - shared[0]) + (otherLeft[1] - shared[1]) * (otherRight[1] - shared[1])) > 0) return ["overlapping-adjacent-segments"]
      continue
    }
    if (separated(left.a, left.b, right.a, right.b)) continue
    // Turf's robust intersection path detects non-collinear crossings/touches.
    const intersections = lineIntersect({ type: "LineString", coordinates: [left.a, left.b] }, { type: "LineString", coordinates: [right.a, right.b] })
    if (intersections.features.length > 0 || (cross(left.a, left.b, right.a) === 0 && cross(left.a, left.b, right.b) === 0)) return ["intersecting-touching-or-overlapping-rings"]
  }
  for (const polygon of polygons) {
    const shell = { type: "Polygon" as const, coordinates: [polygon[0]] }
    for (let hole = 1; hole < polygon.length; hole++) {
      if (!polygon[hole].slice(0, -1).every((point) => booleanPointInPolygon(point, shell, { ignoreBoundary: true }))) return ["hole-not-strictly-contained"]
      for (let other = 1; other < hole; other++) {
        if (booleanPointInPolygon(polygon[hole][0], { type: "Polygon", coordinates: [polygon[other]] })
          || booleanPointInPolygon(polygon[other][0], { type: "Polygon", coordinates: [polygon[hole]] })) return ["nested-or-overlapping-holes"]
      }
    }
  }
  for (let i = 0; i < polygons.length; i++) for (let j = i + 1; j < polygons.length; j++) {
    if (booleanPointInPolygon(polygons[i][0][0], { type: "Polygon", coordinates: polygons[j] })
      || booleanPointInPolygon(polygons[j][0][0], { type: "Polygon", coordinates: polygons[i] })) return ["overlapping-multipart-regions"]
  }
  return []
}

function cross(a: number[], b: number[], c: number[]): number { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) }
function same(a: number[], b: number[]): boolean { return a[0] === b[0] && a[1] === b[1] }
function separated(a: number[], b: number[], c: number[], d: number[]): boolean {
  return Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
    || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])
}

function validate(request: GeofenceEvidenceRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "assessmentId", "asOf", "frame", "inputObservationIds", "geofence", "samples", "policy"])
  if (request.contract !== "spatial.geofence-evidence.request.v1" || request.frame !== "OGC:CRS84") fail("Unsupported geofence contract or coordinate frame.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant.")
  id(request.assessmentId); instant(request.asOf); ids(request.inputObservationIds)
  exact(request.geofence, ["id", "geometry", "validFrom", "validUntil", "partial", "sourceObservationIds", "contentDigest"])
  id(request.geofence.id); bool(request.geofence.partial); ids(request.geofence.sourceObservationIds)
  if (instant(request.geofence.validFrom) >= instant(request.geofence.validUntil)) fail("Geofence validity must be an increasing interval.")
  exact(request.geofence.geometry, ["type", "coordinates"])
  if (request.geofence.geometry.type !== "Polygon" && request.geofence.geometry.type !== "MultiPolygon") fail("Only Polygon and MultiPolygon boundaries are supported.")
  const geometry = request.geofence.geometry
  dense(geometry.coordinates, 1, geometry.type === "Polygon" ? 8 : 4)
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  let total = 0, ringCount = 0
  for (const polygon of polygons) {
    dense(polygon, 1, 8)
    for (const ring of polygon) {
      dense(ring, 4, MAX_POSITIONS); ringCount++
      for (const point of ring) { coordinate(point); total++ }
    }
  }
  if (total > MAX_POSITIONS || ringCount > 8) fail("The boundary exceeds 128 positions or eight rings.")
  if (typeof request.geofence.contentDigest !== "string" || !DIGEST.test(request.geofence.contentDigest)) fail("A geofence content digest is required.")
  const { contentDigest, ...body } = request.geofence
  if (geofenceGeometryDigest(body) !== contentDigest) fail("Geofence content digest does not bind the boundary claim.")
  exact(request.policy, ["maxObservationAgeSeconds"]); number(request.policy.maxObservationAgeSeconds, 0, 31_536_000)
  dense(request.samples, 1, 64)
  const sampleIds = new Set<string>(), sourceIds = [...request.geofence.sourceObservationIds]
  for (const sample of request.samples) {
    exact(sample, ["id", "coordinates", "observedAt", "horizontalUncertaintyM", "partial", "conflictsWith", "sourceObservationIds"])
    id(sample.id); if (sampleIds.has(sample.id)) fail("Duplicate sample identity."); sampleIds.add(sample.id)
    if (sample.coordinates !== null) coordinate(sample.coordinates)
    if (sample.observedAt !== null) instant(sample.observedAt)
    if (sample.horizontalUncertaintyM !== null) number(sample.horizontalUncertaintyM, 0, 1e7)
    bool(sample.partial); ids(sample.sourceObservationIds); ids(sample.conflictsWith, true)
    sourceIds.push(...sample.sourceObservationIds, ...sample.conflictsWith)
  }
  if (canonical(union(sourceIds)) !== canonical([...request.inputObservationIds].sort())) fail("Input observation identities must equal the exact nested source union.")
}

function coordinate(value: unknown): asserts value is [number, number] { dense(value, 2, 2); const pair = value as unknown[]; number(pair[0], -180, 180); number(pair[1], -90, 90) }
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !ID.test(value)) fail("Invalid bounded identity.") }
function ids(value: unknown, empty = false): asserts value is string[] { dense(value, empty ? 0 : 1, 256); (value as unknown[]).forEach(id); if (new Set(value as string[]).size !== (value as string[]).length) fail("Duplicate source identity.") }
function bool(value: unknown): asserts value is boolean { if (typeof value !== "boolean") fail("Expected explicit boolean.") }
function number(value: unknown, min: number, max: number): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Invalid finite numeric bound.") }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Expected canonical UTC instant."); return Date.parse(value as string) }
function dense(value: unknown, min: number, max: number): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max || Object.keys(value).length !== value.length) fail("Expected bounded dense array.") }
function exact(value: unknown, keys: string[]): void { if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing fields.") }
function union(values: string[]): string[] { return [...new Set(values)].sort() }
function fail(message: string): never { throw new FoundationError("geofence-evidence-invalid", message) }
function json(value: unknown): void {
  const seen = new Set<object>(); let nodes = 0
  const visit = (entry: unknown, depth: number) => {
    if (++nodes > 8_192 || depth > 24) fail("JSON structural bound exceeded.")
    if (entry === null || typeof entry === "boolean") return
    if (typeof entry === "number") { if (!Number.isFinite(entry)) fail("Nonfinite JSON number."); return }
    if (typeof entry === "string") { if (entry.length > 1_024) fail("Oversized JSON text."); return }
    if (typeof entry !== "object" || seen.has(entry)) fail("Expected acyclic JSON data.")
    const proto = Object.getPrototypeOf(entry)
    if ((!Array.isArray(entry) && proto !== Object.prototype && proto !== null) || Object.getOwnPropertySymbols(entry).length) fail("Expected plain JSON data.")
    const descriptors = Object.getOwnPropertyDescriptors(entry)
    if (Object.values(descriptors).some((item) => !Object.hasOwn(item, "value"))) fail("JSON accessors are prohibited.")
    if (Array.isArray(entry)) {
      if (Object.keys(entry).length !== entry.length || Object.getOwnPropertyNames(entry).length !== entry.length + 1) fail("Expected dense JSON array.")
    } else if (Object.getOwnPropertyNames(entry).length !== Object.keys(entry).length) fail("Hidden JSON fields are prohibited.")
    seen.add(entry); for (const child of Object.values(entry)) visit(child, depth + 1); seen.delete(entry)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 60 * 1024) fail("Geofence request exceeds 60 KiB.")
}
