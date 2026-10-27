import { FoundationError, canonical, hashCanonical } from "../foundation/canonical"
import { validateGovernedTwinOverlay, type GovernedTwinOverlay } from "./governed-overlay"
import { validateTwinWorldSnapshot } from "./world-snapshot"

export const TWIN_PROJECTION_CONTRACT = "twin.world-projection.v1" as const
export const TWIN_PROJECTION_MAX_BYTES = 8 * 1024 * 1024
export const TWIN_PROJECTION_ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{1,127}$/i

export function isTwinProjectionId(value: unknown): value is string {
  return typeof value === "string" && TWIN_PROJECTION_ID_PATTERN.test(value)
}

export type TwinStateRecord = {
  entityId: string
  utilization: number
  congestion: number
  status: "active" | "inactive" | "planned" | "degraded" | "disrupted" | "unknown"
}

export type TwinProjectionEnvelope = {
  contract: typeof TWIN_PROJECTION_CONTRACT
  tenantId: string
  projectionId: string
  sourceDigest: string
  projectionDigest: string
  generatedAt: string
  authority: "UNADMITTED"
  stateMode: "held-constant"
  spatialReference: {
    horizontalCrs: "OGC:CRS84"
    coordinateOrder: "longitude-latitude"
    horizontalUnit: "degree"
    geometryDimensions: 2
    verticalDatum: "NOT_APPLICABLE"
  }
  snapshot: unknown
  stateRecords: TwinStateRecord[]
  governedOverlay?: GovernedTwinOverlay
}

export type TwinProjectionInput = Omit<TwinProjectionEnvelope, "contract" | "projectionDigest">

export function createTwinProjection(input: TwinProjectionInput): TwinProjectionEnvelope {
  validateInput(input)
  const base = { contract: TWIN_PROJECTION_CONTRACT, ...structuredClone(input) }
  const projection = { ...base, projectionDigest: hashCanonical(base) }
  enforceSize(projection)
  return projection
}

export function validateTwinProjection(input: unknown): TwinProjectionEnvelope {
  if (!plain(input) || input.contract !== TWIN_PROJECTION_CONTRACT || typeof input.projectionDigest !== "string") {
    throw new FoundationError("twin-projection", "The retained twin object is not a recognized projection envelope.")
  }
  const projection = input as unknown as TwinProjectionEnvelope
  const { projectionDigest, ...base } = projection
  validateInput(base)
  if (!digest(projectionDigest) || hashCanonical(base) !== projectionDigest) {
    throw new FoundationError("twin-projection-integrity", "The retained twin projection failed its digest contract.", 409)
  }
  enforceSize(projection)
  return structuredClone(projection)
}

function validateInput(input: (TwinProjectionInput | Omit<TwinProjectionEnvelope, "projectionDigest">) & { contract?: string }): void {
  if (
    input.contract !== undefined && input.contract !== TWIN_PROJECTION_CONTRACT
    || !bounded(input.tenantId, 128)
    || !isTwinProjectionId(input.projectionId)
    || !digest(input.sourceDigest)
    || !canonicalTimestamp(input.generatedAt)
    || input.authority !== "UNADMITTED"
    || input.stateMode !== "held-constant"
    || !spatialReference(input.spatialReference)
    || !plain(input.snapshot)
    || !Array.isArray(input.stateRecords)
    || input.stateRecords.length < 1
    || input.stateRecords.length > 100_000
  ) throw new FoundationError("twin-projection", "A twin projection needs bounded identity, lineage, time, authority, snapshot, and state records.")
  const snapshot = validateTwinWorldSnapshot(input.snapshot)
  if (canonical(input.spatialReference) !== canonical(snapshot.spatialReference)) {
    throw new FoundationError("twin-projection", "The projection spatial reference must match the validated world snapshot.")
  }
  const ids = new Set<string>()
  for (const state of input.stateRecords) {
    if (!plain(state) || typeof state.entityId !== "string" || !bounded(state.entityId, 256) || ids.has(state.entityId)
      || !snapshot.entityIds.has(state.entityId)
      || !fraction(state.utilization) || !fraction(state.congestion)
      || !(["active", "inactive", "planned", "degraded", "disrupted", "unknown"] as unknown[]).includes(state.status)) {
      throw new FoundationError("twin-projection", "Twin state records require unique entity IDs, bounded values, and recognized status.")
    }
    ids.add(state.entityId)
  }
  if (ids.size !== snapshot.entityIds.size || [...snapshot.entityIds].some((id) => !ids.has(id))) {
    throw new FoundationError("twin-projection", "Twin state records must cover every snapshot node, route, and flow exactly once.")
  }
  if (input.governedOverlay !== undefined) validateGovernedTwinOverlay(input.governedOverlay, input.tenantId)
}

function spatialReference(value: unknown): boolean {
  return plain(value)
    && value.horizontalCrs === "OGC:CRS84"
    && value.coordinateOrder === "longitude-latitude"
    && value.horizontalUnit === "degree"
    && value.geometryDimensions === 2
    && value.verticalDatum === "NOT_APPLICABLE"
}

function enforceSize(value: unknown): void {
  if (Buffer.byteLength(canonical(value), "utf8") > TWIN_PROJECTION_MAX_BYTES) {
    throw new FoundationError("twin-projection-size", "The twin projection exceeds the 8 MiB response boundary.", 413)
  }
}
function plain(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype }
function bounded(value: string, maximum: number): boolean { return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum }
function digest(value: string): boolean { return /^[a-f0-9]{64}$/.test(value) }
function fraction(value: unknown): boolean { return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 }
function canonicalTimestamp(value: string): boolean { const parsed = new Date(value); return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value }
