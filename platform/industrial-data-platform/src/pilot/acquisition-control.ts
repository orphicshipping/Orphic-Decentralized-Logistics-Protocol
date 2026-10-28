import { canonical, FoundationError, hashCanonical, sha256 } from "../foundation/canonical"
import { acquisitionPlanBindingDigest, type AcquisitionPlan } from "./acquisition-plans"
import { prepareAcquisitionCapture } from "./acquisition-capture"
import { retainedObservationReferences, type RetainedObservationReference } from "./governed-compute"
import type { PilotPrincipal } from "./auth"

export const ACQUISITION_ADAPTER = "synthetic.usgs-pages.v1"
export const ACQUISITION_CONTROL_CONTRACT = "pilot.acquisition-plan-control.v1"
export type AcquisitionBounds = { maxPages: number; maxItems: number; maxBytes: number; maxDurationMs: number; maxAttempts: number }
export type AcquisitionPlanControl = {
  contract: typeof ACQUISITION_CONTROL_CONTRACT; plan: AcquisitionPlan; controllerServiceId: string
  bounds: AcquisitionBounds; sourceEvidence: { observationId: string; observationDigest: string }[]
}
export type AcquisitionLease = { runId: string; attempt: number; leaseToken: string; revision: number }
export type AcquisitionPageInput = {
  index: number; requestToken: string | null; nextPageToken: string | null; listingId: string
  documentJson: string; itemCount: number; nextPosition: string | null; positionRelation: "ADVANCE" | "UNCHANGED"
}
export type AcquisitionPageManifest = Omit<AcquisitionPageInput, "documentJson"> & {
  bytes: number; rawUtf8Digest: string; manifestDigest: string; capture: {
    sourceId: string; requestId: string; idempotencyKey: string; sourceReference: string
  }
}
export const acquisitionDigest = (value: unknown) => `sha256:${hashCanonical(value)}`
export const acquisitionId = (value: unknown): string => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identity", "Acquisition requires a bounded identity.")
  return value as string
}
export function acquisitionExact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape", "Acquisition requires a plain JSON object.")
  const v = value as Record<string, unknown>
  if (Object.keys(v).length !== keys.length || keys.some(key => !Object.hasOwn(v, key))) fail("shape", "Unexpected or missing acquisition field.")
  return v
}
export function validateAcquisitionControl(value: unknown): AcquisitionPlanControl {
  const v = acquisitionExact(value, ["contract", "plan", "controllerServiceId", "bounds", "sourceEvidence"])
  if (v.contract !== ACQUISITION_CONTROL_CONTRACT) fail("contract", "An exact versioned acquisition control is required.")
  // The existing pure contract remains the validator and stream binding. Its
  // candidate remains an unverified declaration; it is never mutated here.
  acquisitionPlanBindingDigest(v.plan)
  const plan = v.plan as AcquisitionPlan
  acquisitionId(plan.planId); acquisitionId(v.controllerServiceId)
  if (plan.source.adapterId !== ACQUISITION_ADAPTER || plan.source.adapterVersion !== "1") fail("adapter", "This local controller supports only the registered synthetic USGS page adapter.")
  const parameters = acquisitionExact(plan.source.parameters, ["portfolio"])
  if (parameters.portfolio !== "synthetic-huron-usgs") fail("adapter", "Only the installed synthetic-huron-usgs portfolio is available.")
  if (plan.mode === "incremental" && plan.cursorPolicy.parameterName !== "cursor") fail("cursor", "The synthetic adapter requires its fixed cursor parameter name.")
  if (plan.cursorPolicy.kind === "source-revision-time") fail("cursor", "The synthetic adapter supports declared opaque or snapshot positions only.")
  const bounds = acquisitionExact(v.bounds, ["maxPages", "maxItems", "maxBytes", "maxDurationMs", "maxAttempts"])
  integer(bounds.maxPages, 1, 16); integer(bounds.maxItems, 1, 128); integer(bounds.maxBytes, 1, 512 * 1024)
  integer(bounds.maxDurationMs, 1000, 300_000); integer(bounds.maxAttempts, 1, 5)
  const refs = retainedObservationReferences(v.sourceEvidence)
  if (refs.length < 1 || refs.length > 16 || canonical(refs.map(ref => ref.observationId).sort()) !== canonical([...plan.sourceObservationIds].sort())) fail("lineage", "The retained declaration references must exactly match the plan source observations.")
  if (Buffer.byteLength(canonical(v)) > 32 * 1024) fail("bounds", "The acquisition control exceeds32KiB.", 413)
  return structuredClone(v) as unknown as AcquisitionPlanControl
}
export function acquisitionControlDigest(control: AcquisitionPlanControl): string {
  validateAcquisitionControl(control)
  // Includes enablement and interval even though stream binding excludes them.
  return acquisitionDigest(control)
}
export function validateAcquisitionLease(value: unknown): AcquisitionLease {
  const v = acquisitionExact(value, ["runId", "attempt", "leaseToken", "revision"])
  acquisitionId(v.runId); integer(v.attempt, 1, 5); integer(v.revision, 1, 1_000_000)
  if (typeof v.leaseToken !== "string" || !/^[a-f0-9]{64}$/.test(v.leaseToken)) fail("lease", "An exact acquisition lease token is required.")
  return v as AcquisitionLease
}
export function requireAcquisitionController(principal: PilotPrincipal, planId: string): string {
  const service = principal.serviceId
  if (!service || principal.acquisitionPlanId !== planId) fail("scope", "A controller identity needs its exact signed acquisition_plan scope.", 403)
  acquisitionId(service)
  return service
}
export function prepareAcquisitionPage(tenantId: string, control: AcquisitionPlanControl, raw: unknown) {
  const v = acquisitionExact(raw, ["index", "requestToken", "nextPageToken", "listingId", "documentJson", "itemCount", "nextPosition", "positionRelation"])
  integer(v.index, 0, control.bounds.maxPages - 1); integer(v.itemCount, 0, control.bounds.maxItems); acquisitionId(v.listingId)
  for (const key of ["requestToken", "nextPageToken", "nextPosition"]) cursor(v[key])
  if (v.positionRelation !== "ADVANCE" && v.positionRelation !== "UNCHANGED") fail("cursor", "The adapter must explicitly declare advance or unchanged.")
  if (control.plan.mode === "snapshot" && (v.nextPosition !== null || v.positionRelation !== "UNCHANGED")) fail("cursor", "A snapshot cannot advance a committed cursor.")
  if (v.nextPageToken !== null && v.nextPageToken === v.requestToken) fail("pagination", "A page cannot point to its own token.")
  if (typeof v.documentJson !== "string") fail("document", "The page requires exact UTF-8 text.")
  let doc: unknown
  try { doc = JSON.parse(v.documentJson as string) } catch { fail("document", "The bounded USGS page must parse as JSON.") }
  if (!doc || typeof doc !== "object" || Array.isArray(doc) || (doc as { type?: unknown }).type !== "FeatureCollection" || !Array.isArray((doc as { features?: unknown }).features)
    || (doc as { features: unknown[] }).features.length !== v.itemCount) fail("document", "Declared items must exactly match this USGS page's feature array.")
  const rawUtf8Digest = `sha256:${sha256(Buffer.from(v.documentJson as string, "utf8"))}`
  const binding = acquisitionPlanBindingDigest(control.plan)
  const identity = hashCanonical({ binding, listingId: v.listingId, index: v.index, requestToken: v.requestToken, nextPageToken: v.nextPageToken, rawUtf8Digest, nextPosition: v.nextPosition, positionRelation: v.positionRelation })
  const capture = { sourceId: `acq-source-${identity}`, requestId: `acq-request-${identity}`, idempotencyKey: `acq-${identity}`, sourceReference: `synthetic-acquisition:${control.plan.source.sourceId}:${identity}` }
  const prepared = prepareAcquisitionCapture(tenantId, { format: "USGS_GEOJSON", ...capture, documentJson: v.documentJson })
  const body = { index: v.index, requestToken: v.requestToken, nextPageToken: v.nextPageToken, listingId: v.listingId,
    itemCount: v.itemCount, nextPosition: v.nextPosition, positionRelation: v.positionRelation,
    bytes: Buffer.byteLength(v.documentJson as string, "utf8"), rawUtf8Digest, capture }
  const manifest = { ...body, manifestDigest: acquisitionDigest(body) } as AcquisitionPageManifest
  return { prepared, manifest }
}
export function acquisitionReference(value: unknown): RetainedObservationReference { return retainedObservationReferences([value])[0]! }
export function acquisitionRetryDelay(attempt: number, retryAfterSeconds: number | null = null): number {
  integer(attempt, 1, 5)
  if (retryAfterSeconds !== null && (!Number.isFinite(retryAfterSeconds) || retryAfterSeconds < 0)) fail("retry", "Retry-After must be a nonnegative bounded number.")
  return Math.max(Math.min(30_000, 1000 * 2 ** (attempt - 1)), Math.min(30_000, (retryAfterSeconds ?? 0) * 1000))
}
function integer(value: unknown, min: number, max: number): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("bounds", "Acquisition exceeds a declared finite count or duration.", 413); return value as number }
function cursor(value: unknown): void { if (value !== null && (typeof value !== "string" || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value))) fail("cursor", "A page position must be null or a bounded opaque token.") }
export function fail(code: string, message: string, http = 409): never { throw new FoundationError(`acquisition-${code}`, message, http) }
