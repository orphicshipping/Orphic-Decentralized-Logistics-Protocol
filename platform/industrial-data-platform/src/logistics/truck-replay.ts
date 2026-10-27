import { FoundationError, hashCanonical } from "../foundation/canonical"

export type TruckInterval = { lower: number; upper: number }
export type TruckReplayRequest = {
  contract: "simulation.truck-replay.request.v1"
  tenantId: string
  replayId: string
  evidenceMode: "recorded" | "simulated"
  /** A metric ego-longitudinal frame; gap is bumper-to-bumper, not object-center distance. */
  frame: string
  inputObservationIds: string[]
  model: {
    reactionTimeSeconds: TruckInterval | null
    brakingDecelerationMps2: TruckInterval | null
    clearanceM: TruckInterval | null
    sourceObservationIds: string[]
  }
  samples: {
    id: string
    interval: { start: string; end: string }
    egoSpeedMps: TruckInterval | null
    leadingSpeedMps: TruckInterval | null
    bumperGapM: TruckInterval | null
    partial: boolean
    conflictsWith: string[]
    sourceObservationIds: string[]
  }[]
  policy: { maxUnsupportedGapSeconds: number }
}

export type TruckReplayReceipt = {
  contract: "simulation.truck-replay.receipt.v1"
  tenantId: string
  replayId: string
  evidenceMode: TruckReplayRequest["evidenceMode"]
  frame: string
  inputDigest: string
  sourceObservationIds: string[]
  model: TruckReplayRequest["model"]
  samples: {
    id: string
    interval: { start: string; end: string }
    status: "MODEL_BREACH" | "WATCH" | "WITHIN_DECLARED_MODEL" | "UNKNOWN"
    requiredGapM: TruckInterval | null
    gapMarginM: TruckInterval | null
    constantVelocityTtcSeconds: { lower: number; upper: number | null } | null
    missing: string[]
    partial: boolean
    conflictsWith: string[]
    sourceObservationIds: string[]
  }[]
  unsupportedGaps: { afterSampleId: string; beforeSampleId: string; seconds: number }[]
  temporalGaps: { afterSampleId: string; beforeSampleId: string; seconds: number; exceedsPolicy: boolean }[]
  coverage: { partial: boolean; sampleCount: number; continuousSafetyEstablished: false }
  assumptions: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  fieldSafetyEstablished: false
  contentDigest: string
}

/** Replay-only analytical diagnostics. It never generates a steering, braking or fleet command. */
export function assessTruckReplay(request: TruckReplayRequest): TruckReplayReceipt {
  validate(request)
  const unsupportedGaps: TruckReplayReceipt["unsupportedGaps"] = []
  const temporalGaps: TruckReplayReceipt["temporalGaps"] = []
  for (let index = 1; index < request.samples.length; index += 1) {
    const previous = request.samples[index - 1]!
    const sample = request.samples[index]!
    const seconds = (Date.parse(sample.interval.start) - Date.parse(previous.interval.end)) / 1_000
    if (seconds > 0) {
      const gap = { afterSampleId: previous.id, beforeSampleId: sample.id, seconds }
      const exceedsPolicy = seconds > request.policy.maxUnsupportedGapSeconds
      temporalGaps.push({ ...gap, exceedsPolicy })
      if (exceedsPolicy) unsupportedGaps.push(gap)
    }
  }
  const { reactionTimeSeconds: reaction, brakingDecelerationMps2: braking, clearanceM: clearance } = request.model
  const samples = request.samples.map((sample): TruckReplayReceipt["samples"][number] => {
    const missing: string[] = []
    if (!sample.egoSpeedMps) missing.push("egoSpeedMps")
    if (!sample.leadingSpeedMps) missing.push("leadingSpeedMps")
    if (!sample.bumperGapM) missing.push("bumperGapM")
    if (!reaction) missing.push("model.reactionTimeSeconds")
    if (!braking) missing.push("model.brakingDecelerationMps2")
    if (!clearance) missing.push("model.clearanceM")
    const partial = sample.partial || missing.length > 0 || sample.conflictsWith.length > 0
    const result: TruckReplayReceipt["samples"][number] = {
      id: sample.id, interval: { ...sample.interval }, status: "UNKNOWN", requiredGapM: null,
      gapMarginM: null, constantVelocityTtcSeconds: null, missing, partial,
      conflictsWith: [...sample.conflictsWith],
      sourceObservationIds: [...new Set([...request.model.sourceObservationIds, ...sample.sourceObservationIds, ...sample.conflictsWith])].sort(),
    }
    // Conflicting observations remain retained but cannot be used as an agreed longitudinal state.
    if (sample.conflictsWith.length > 0) return result
    const speed = sample.egoSpeedMps
    const gap = sample.bumperGapM
    if (speed && reaction && braking && clearance) {
      const required = {
        lower: speed.lower * reaction.lower + speed.lower ** 2 / (2 * braking.upper) + clearance.lower,
        upper: speed.upper * reaction.upper + speed.upper ** 2 / (2 * braking.lower) + clearance.upper,
      }
      finiteInterval(required, "required stopping gap")
      result.requiredGapM = required
      if (gap) {
        result.gapMarginM = { lower: gap.lower - required.upper, upper: gap.upper - required.lower }
        if (sample.partial) result.status = "WATCH"
        else if (gap.upper < required.lower) result.status = "MODEL_BREACH"
        else if (gap.lower < required.upper) result.status = "WATCH"
        else result.status = "WITHIN_DECLARED_MODEL"
      }
    }
    if (speed && gap && sample.leadingSpeedMps) {
      const closingLower = speed.lower - sample.leadingSpeedMps.upper
      const closingUpper = speed.upper - sample.leadingSpeedMps.lower
      if (closingUpper > 0) {
        const lower = gap.lower / closingUpper
        const upper = closingLower > 0 ? gap.upper / closingLower : null
        if (!Number.isFinite(lower) || (upper !== null && !Number.isFinite(upper))) fail("TTC calculation exceeded finite arithmetic.")
        result.constantVelocityTtcSeconds = { lower, upper }
      }
    }
    return result
  })
  const body: Omit<TruckReplayReceipt, "contentDigest"> = {
    contract: "simulation.truck-replay.receipt.v1", tenantId: request.tenantId, replayId: request.replayId,
    evidenceMode: request.evidenceMode, frame: request.frame, inputDigest: `sha256:${hashCanonical(request)}`,
    sourceObservationIds: [...request.inputObservationIds].sort(), model: structuredClone(request.model), samples,
    unsupportedGaps, temporalGaps,
    coverage: { partial: samples.some((sample) => sample.partial) || temporalGaps.length > 0, sampleCount: samples.length, continuousSafetyEstablished: false },
    assumptions: [
      "Gap is explicitly supplied bumper-to-bumper separation along one common metric longitudinal frame; object-center coordinates are not substituted.",
      "Required gap uses reaction distance plus v^2/(2a) plus clearance for a stationary obstacle on a level road with constant declared braking deceleration.",
      "Reaction, braking, friction, actuator delay and clearance assumptions are caller-declared evidence claims, not verified vehicle performance or road conditions.",
      "TTC uses independent interval bounds and constant velocities. A null upper TTC bound means nonpositive closing speed is possible, not zero uncertainty.",
      "Recorded and simulated input modes stay distinct. No missing state or unsupported time interval is interpolated or asserted collision-free.",
      "WITHIN_DECLARED_MODEL applies only to the stated longitudinal stopping calculation at supplied samples; it establishes no road legality, collision avoidance, lateral control, trailer dynamics or field safety.",
      "IEEE-754 calculations are analytical approximations, not formally outward-rounded interval proofs; threshold classifications must not authorize physical control.",
    ],
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    executionAuthorized: false, fieldSafetyEstablished: false,
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validate(request: TruckReplayRequest): void {
  exact(request, ["contract", "tenantId", "replayId", "evidenceMode", "frame", "inputObservationIds", "model", "samples", "policy"])
  if (request.contract !== "simulation.truck-replay.request.v1") fail("Unsupported replay contract.")
  if (typeof request.tenantId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(request.tenantId)) fail("Invalid tenant ID.")
  id(request.replayId)
  id(request.frame)
  if (request.evidenceMode !== "recorded" && request.evidenceMode !== "simulated") fail("Replay must distinguish recorded from simulated inputs.")
  ids(request.inputObservationIds)
  exact(request.model, ["reactionTimeSeconds", "brakingDecelerationMps2", "clearanceM", "sourceObservationIds"])
  interval(request.model.reactionTimeSeconds, 0, 30, "reaction seconds")
  interval(request.model.brakingDecelerationMps2, 0.1, 20, "braking m/s^2")
  interval(request.model.clearanceM, 0, 1_000, "clearance metres")
  ids(request.model.sourceObservationIds)
  exact(request.policy, ["maxUnsupportedGapSeconds"])
  number(request.policy.maxUnsupportedGapSeconds, 0, 3_600)
  array(request.samples, 1, 256)
  const sources = new Set(request.model.sourceObservationIds)
  const sampleIds = new Set<string>()
  let previousEnd = -Infinity
  for (const sample of request.samples) {
    exact(sample, ["id", "interval", "egoSpeedMps", "leadingSpeedMps", "bumperGapM", "partial", "conflictsWith", "sourceObservationIds"])
    id(sample.id)
    if (sampleIds.has(sample.id)) fail("Duplicate sample identity.")
    sampleIds.add(sample.id)
    exact(sample.interval, ["start", "end"])
    const start = time(sample.interval.start), end = time(sample.interval.end)
    if (start > end || start <= previousEnd) fail("Sample intervals must be ordered, disjoint and noninverted.")
    previousEnd = end
    interval(sample.egoSpeedMps, 0, 100, "ego speed m/s")
    interval(sample.leadingSpeedMps, 0, 100, "lead speed m/s")
    interval(sample.bumperGapM, 0, 100_000, "bumper gap metres")
    if (typeof sample.partial !== "boolean") fail("partial must be explicit.")
    ids(sample.sourceObservationIds)
    ids(sample.conflictsWith, true)
    for (const source of [...sample.sourceObservationIds, ...sample.conflictsWith]) sources.add(source)
  }
  if (sources.size !== request.inputObservationIds.length || request.inputObservationIds.some((source) => !sources.has(source))) fail("Input lineage must exactly exhaust all model, sample and conflict references.")
}

function interval(value: TruckInterval | null, min: number, max: number, label: string): void {
  if (value === null) return
  exact(value, ["lower", "upper"])
  number(value.lower, min, max); number(value.upper, min, max)
  if (value.lower > value.upper) fail(`Inverted ${label} interval.`)
}
function finiteInterval(value: TruckInterval, label: string): void {
  if (!Number.isFinite(value.lower) || !Number.isFinite(value.upper) || value.lower > value.upper) fail(`Invalid ${label}.`)
}
function number(value: unknown, min: number, max: number): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) fail("Nonfinite or out-of-range numeric input.")
}
function id(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("Invalid bounded identity/frame.")
}
function time(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail("An explicit UTC millisecond timestamp is required.")
  const instant = Date.parse(value)
  if (!Number.isFinite(instant) || new Date(instant).toISOString() !== value) fail("Invalid timestamp.")
  return instant
}
function ids(value: unknown, empty = false): asserts value is string[] {
  array(value, empty ? 0 : 1, 256)
  value.forEach(id)
  if (new Set(value).size !== value.length) fail("Duplicate source identity.")
}
function array(value: unknown, min: number, max: number): asserts value is unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max || Object.getOwnPropertySymbols(value).length > 0) fail("Invalid bounded array.")
  const own = Object.getOwnPropertyDescriptors(value)
  if (Object.keys(own).length !== value.length + 1 || Object.keys(own).some((key) => key !== "length" && (!/^(0|[1-9][0-9]*)$/.test(key) || !Object.hasOwn(own[key]!, "value")))) fail("Sparse, extended or accessor arrays are not accepted.")
}
function exact(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("A plain object is required.")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.getOwnPropertySymbols(value).length > 0 || Object.keys(descriptors).length !== keys.length || keys.some((key) => !Object.hasOwn(descriptors, key) || !Object.hasOwn(descriptors[key]!, "value") || !descriptors[key]!.enumerable)) fail("Unexpected, missing or accessor fields.")
}
function fail(message: string): never { throw new FoundationError("truck-replay-invalid", message) }
