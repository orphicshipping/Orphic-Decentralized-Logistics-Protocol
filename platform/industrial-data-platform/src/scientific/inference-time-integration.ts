import { FoundationError, hashCanonical } from "../foundation/canonical"
import { executeEstimationInstrumentation } from "./estimation-instrumentation"
import { executeGeometryInstrumentation } from "./geometry-instrumentation"
import { executeMeasurementInstrumentation, type ClockAffineRequest } from "./measurement-instrumentation"

export const INFERENCE_TIME_TRANSFORMATIONS = {
  "inference.clock-heading": { version: "inference.clock-heading.v1", entrypoint: "src/scientific/inference-time-integration.ts", inputSchema: "inference.clock-heading.request.v1", outputSchema: "inference.clock-heading.receipt.v1" },
  "inference.trajectory-prefix": { version: "inference.trajectory-prefix.v1", entrypoint: "src/scientific/inference-time-integration.ts", inputSchema: "geometry.square-tile-flow.request.v1", outputSchema: "inference.trajectory-prefix.receipt.v1" },
} as const

type RecordValue = Record<string, unknown>
type Source = { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
export type ClockHeadingRequest = {
  contract: "inference.clock-heading.request.v1"
  tenantId: string
  operationId: string
  inputObservationIds: string[]
  source: Source
  clock: ClockAffineRequest
  heading: {
    frame: string; modelId: string; priorTimeS: number
    priorAngleRad: number | null; priorVarianceRad2: number | null
    measuredAngleRad: number | null; measurementVarianceRad2: number | null
    processVarianceRad2: number | null
    applicability: "declared-local-concentrated"
    noisePolicy: "declared-independent"
  }
  arrivalTimeS: number
  decisionTimeS: number
}

function fail(message: string): never { throw new FoundationError("inference-time-invalid", message) }
function object(value: unknown): RecordValue { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Expected plain record."); return value as RecordValue }
function exact(value: RecordValue, keys: string[]): void { if (Object.keys(value).length !== keys.length || Object.keys(value).some((key) => !keys.includes(key))) fail("Keys differ from the versioned contract.") }
function finite(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e100 || Object.is(value, -0)) fail("Expected bounded finite binary64 value."); return value }
function id(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid identity."); return value }
function ids(value: unknown): string[] { if (!Array.isArray(value) || !value.length || value.length > 64) fail("Require 1..64 distinct source IDs."); const result = value.map(id); if (new Set(result).size !== result.length) fail("Duplicate source ID."); return result }
function angle(value: unknown): number | null { if (value === null) return null; const n = finite(value); if (n < -Math.PI || n >= Math.PI) fail("Angles must be canonical radians in [-pi,pi)."); return n }
function variance(value: unknown, positive = false): number | null { if (value === null) return null; const n = finite(value); if (n < 0 || positive && n === 0 || n > (Math.PI / 4) ** 2) fail("Local angular variances must be nonnegative (measurement strictly positive) and at most (pi/4)^2."); return n }
// Inputs are already bounded to two canonical angles. Avoid adding pi before
// reduction, which would erase legitimate tiny nonzero angles.
function wrap(value: number): number { const n = value < -Math.PI ? value + 2 * Math.PI : value >= Math.PI ? value - 2 * Math.PI : value; return Object.is(n, -0) ? 0 : n }

/** One local SO(2) specimen, composed from the existing clock and Joseph kernels.
 * No temporal covariance is silently converted into state confidence. */
export function executeClockAlignedHeading(payload: unknown): RecordValue {
  inspect(payload)
  const request = object(structuredClone(payload))
  exact(request, ["contract", "tenantId", "operationId", "inputObservationIds", "source", "clock", "heading", "arrivalTimeS", "decisionTimeS"])
  if (request.contract !== "inference.clock-heading.request.v1") fail("Unknown heading contract.")
  const tenantId = id(request.tenantId), operationId = id(request.operationId), inputs = ids(request.inputObservationIds)
  const source = object(request.source); exact(source, ["sourceObservationIds", "partial", "conflictsWith"])
  const refs = ids(source.sourceObservationIds)
  if (!Array.isArray(source.conflictsWith) || source.conflictsWith.length > 64) fail("Invalid conflicts.")
  const conflicts = source.conflictsWith.map(id)
  if (new Set(conflicts).size !== conflicts.length || typeof source.partial !== "boolean") fail("Invalid source stamp.")
  const union = [...new Set([...refs, ...conflicts])].sort()
  if (JSON.stringify([...inputs].sort()) !== JSON.stringify(union)) fail("Inputs must exactly match the source/conflict union.")
  const clockRequest = object(request.clock)
  if (clockRequest.contract !== "measurement.clock-affine.request.v1" || clockRequest.tenantId !== tenantId) fail("Clock contract or tenant mismatch.")
  const clock = executeMeasurementInstrumentation(clockRequest)
  if (clock.sourceObservationIds.some((ref) => !union.includes(ref))) fail("Clock source is outside the declared source union.")
  const heading = object(request.heading)
  exact(heading, ["frame", "modelId", "priorTimeS", "priorAngleRad", "priorVarianceRad2", "measuredAngleRad", "measurementVarianceRad2", "processVarianceRad2", "applicability", "noisePolicy"])
  const frame = id(heading.frame), modelId = id(heading.modelId), priorTime = finite(heading.priorTimeS)
  if (heading.applicability !== "declared-local-concentrated") fail("Explicit local concentrated-angle applicability required.")
  if (heading.noisePolicy !== "declared-independent") fail("Noise independence must be explicitly declared.")
  const prior = angle(heading.priorAngleRad), measured = angle(heading.measuredAngleRad)
  const p = variance(heading.priorVarianceRad2), r = variance(heading.measurementVarianceRad2, true), q = variance(heading.processVarianceRad2)
  if (p !== null && q !== null && p + q > (Math.PI / 4) ** 2) fail("Predicted local variance exceeds this specimen's envelope.")
  const arrival = finite(request.arrivalTimeS), decision = finite(request.decisionTimeS)
  if (arrival > decision) fail("Arrival must precede the decision cutoff.")
  const time = object(clock.result.time), eventTime = time.convenienceSumS as number | null
  const reasons = [...clock.reasons]
  if (source.partial) reasons.push("source-declared-partial")
  if (conflicts.length) reasons.push("source-declared-conflicts")
  if (eventTime !== null && (eventTime > arrival || eventTime <= priorTime)) reasons.push("event-not-causal-or-not-after-prior")
  if (eventTime !== null && eventTime - (time.referenceOriginS as number) !== time.deltaS) reasons.push("split-clock-coordinate-rounded-in-scalar-time")
  const joint = clock.result.jointCovariance as number[][] | null
  // Zero *first-order output variance* does not establish deterministic time:
  // uncertain skew/time may cancel to first order yet retain higher moments.
  if (joint === null || joint.some((row) => row.some((value) => value !== 0))) reasons.push("timing-uncertainty-not-propagated-into-heading")
  if (prior === null || measured === null) reasons.push("heading-value-unobserved")
  if (p === null || r === null || q === null) reasons.push("heading-covariance-unobserved")
  const innovation = prior === null || measured === null ? null : wrap(measured - prior)
  if (innovation !== null && Math.abs(innovation) === Math.PI) reasons.push("antipodal-heading-innovation-nonunique")
  let estimate: unknown = null, posteriorAngleRad: number | null = null
  // The same-time numerical calculation remains conditional when sources are
  // partial or timing variance is known; the outer receipt stays HELD.
  const unusableTime = eventTime === null || reasons.some((reason) => reason === "event-not-causal-or-not-after-prior" || reason === "split-clock-coordinate-rounded-in-scalar-time" || reason === "device-time-outside-model-validity")
  if (!unusableTime && prior !== null && innovation !== null && Math.abs(innovation) !== Math.PI && p !== null && r !== null && q !== null) {
    const coordinates = { frame, names: ["heading-tangent"], units: ["rad"] }
    estimate = executeEstimationInstrumentation("estimation.linear-gaussian", {
      contract: "estimation.linear-gaussian.request.v1", tenantId, modelId, inputObservationIds: union, coordinates,
      prior: { mean: [prior], covariance: [[p]], time: priorTime, clockFrame: clock.result.referenceClock },
      transition: [[1]], processCovariance: [[q]], predictionTime: eventTime,
      measurement: { values: [prior + innovation], covariance: [[r]], time: eventTime, clockFrame: clock.result.referenceClock, coordinates },
      observationMatrix: [[1]], noisePolicy: "declared-independent",
    })
    const result = object(object(estimate).result)
    posteriorAngleRad = wrap((result.posteriorMean as number[])[0])
  }
  const body = {
    contract: "inference.clock-heading.receipt.v1", tenantId, operationId,
    requestSnapshot: request, inputDigest: digest(request), sourceObservationIds: union,
    status: reasons.length ? "HELD" : "COMPUTED", partial: reasons.length > 0,
    reasons: [...new Set(reasons)], clock, estimate, posteriorAngleRad,
    innovationRad: innovation, arrivalTimeS: arrival, decisionTimeS: decision,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["One scalar local SO(2) identity-transition specimen; no SE(3), broad/multimodal heading distribution or autonomous control.", "Noise independence and local concentration are declared, not established by a small covariance.", "Arrival and decision use the declared reference clock. Timing variance is not a deterministic error bound and is not propagated into heading; uncertain timing holds the receipt.", "No evidence authenticity, clock fit, leap-second conversion, state admission or physical sensor qualification is established."],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

/** Explicit completion semantics around the existing exact-rational flow kernel.
 * Reaching duration at a corner/budget stop is still an incomplete trajectory. */
export function executeTrajectoryPrefix(payload: unknown): RecordValue {
  inspect(payload)
  const request = object(structuredClone(payload))
  const kernel = object(executeGeometryInstrumentation("geometry.square-tile-flow", request))
  const result = object(kernel.result)
  const complete = result.status === "COMPLETED" && result.requestedDurationReached === true
  const reasons = [...(request.partial ? ["source-declared-partial"] : []), ...(!complete ? [`trajectory-${String(result.status).toLowerCase()}`] : [])]
  const body = {
    contract: "inference.trajectory-prefix.receipt.v1", tenantId: request.tenantId, operationId: request.operationId,
    requestSnapshot: request, inputDigest: digest(request), sourceObservationIds: kernel.sourceObservationIds,
    kernel, status: reasons.length ? "HELD" : "COMPUTED", partial: reasons.length > 0,
    requestedDurationReached: result.requestedDurationReached, continuationComplete: complete, reasons,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: ["Dimensionless exact square-tile flow only; not geographic routing, collision avoidance, physical time or vehicle control.", "No automatic corner continuation, prefix resumption, missing duration completion or evidence admission."],
  }
  inspect(body)
  return { ...body, contentDigest: digest(body) }
}

function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function inspect(value: unknown): void {
  let nodes = 0
  function walk(v: unknown, depth: number): void {
    if (++nodes > 20_000 || depth > 24) fail("JSON shape budget exhausted.")
    if (v === null || typeof v === "boolean") return
    if (typeof v === "number") { finite(v); return }
    if (typeof v === "string") { if (v.length > 4096) fail("String too long."); return }
    if (!v || typeof v !== "object") fail("Finite plain JSON required.")
    const descriptors = Object.getOwnPropertyDescriptors(v)
    if (Array.isArray(v)) {
      if (v.length > 1024 || Object.getPrototypeOf(v) !== Array.prototype || Reflect.ownKeys(descriptors).length !== v.length + 1) fail("Dense bounded arrays required.")
      for (let i = 0; i < v.length; i++) { const descriptor = descriptors[String(i)]; if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) fail("Array accessors/holes refused."); walk(descriptor.value, depth + 1) }
      return
    }
    if (Object.getPrototypeOf(v) !== Object.prototype || Reflect.ownKeys(descriptors).some((key) => typeof key !== "string")) fail("Plain records required.")
    for (const descriptor of Object.values(descriptors)) { if (!descriptor.enumerable || !("value" in descriptor)) fail("Hidden/accessor properties refused."); walk(descriptor.value, depth + 1) }
  }
  walk(value, 0)
  if (Buffer.byteLength(JSON.stringify(value)) > 128 * 1024) fail("JSON byte budget exhausted.")
}
