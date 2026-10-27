import { FoundationError, hashCanonical } from "../foundation/canonical"

export type SpatialObservation = {
  id: string
  positionM: [number, number] | null
  value: number | null
  /** Declared independent observation-noise variance in squared value units. Null is unknown. */
  noiseVariance: number | null
  partial: boolean
  conflictsWith: string[]
  sourceObservationIds: string[]
}

export type SpatialEstimationRequest = {
  contract: "spatial.ordinary-kriging.request.v1"
  tenantId: string
  estimationId: string
  snapshotAt: string
  frame: string
  coordinateSystem: "local-cartesian-2d"
  coordinateUnit: "m"
  valueUnit: string
  inputObservationIds: string[]
  model: {
    id: string
    covariance: "exponential"
    processVariance: number
    correlationLengthM: number
    sourceObservationIds: string[]
  }
  observations: SpatialObservation[]
  targets: { id: string; positionM: [number, number] | null; sourceObservationIds: string[] }[]
  neighborhood: { radiusM: number; minNeighbors: number; maxNeighbors: number }
}

export type SpatialEstimationReceipt = {
  contract: "spatial.ordinary-kriging.receipt.v1"
  tenantId: string
  estimationId: string
  snapshotAt: string
  inputDigest: string
  modelDigest: string
  frame: string
  coordinateSystem: "local-cartesian-2d"
  coordinateUnit: "m"
  valueUnit: string
  method: "local-ordinary-kriging-fixed-exponential-covariance"
  model: SpatialEstimationRequest["model"]
  neighborhood: SpatialEstimationRequest["neighborhood"]
  excludedObservations: { observationId: string; reasons: string[]; sourceObservationIds: string[] }[]
  targets: {
    id: string
    positionM: [number, number] | null
    status: "ESTIMATED" | "UNSUPPORTED" | "HELD"
    reasons: string[]
    estimate: number | null
    conditionalModelVariance: number | null
    varianceBasis: "latent-field-conditional-on-fixed-covariance-and-independent-declared-noise" | null
    neighbors: { observationId: string; distanceM: number; weight: number; sourceObservationIds: string[] }[]
    neighborhoodTruncated: boolean
    partial: boolean
    numericalVarianceAdjustment: number
    varianceRoundoffTolerance: number
    sourceObservationIds: string[]
  }[]
  numericalPolicy: { minimumRelativeCholeskyPivot: number; constraintResidualTolerance: number; varianceRoundoffMultiplier: number; diagonalJitterApplied: false }
  coverage: { basis: "requested-points-only"; requestedTargetCount: number; estimatedTargetCount: number; isPartial: true; wholeDomainCoverageEstablished: false }
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const MIN_RELATIVE_PIVOT = 1e-12
const CONSTRAINT_TOLERANCE = 1e-8
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

/** Fixed-model point estimation. It neither fits a covariance nor admits a measurement or probability. */
export function estimateSpatialField(request: SpatialEstimationRequest): SpatialEstimationReceipt {
  validate(request)
  const excludedObservations: SpatialEstimationReceipt["excludedObservations"] = []
  const usable = request.observations.filter((observation) => {
    const reasons: string[] = []
    if (observation.positionM === null) reasons.push("position-unobserved")
    if (observation.value === null) reasons.push("value-unobserved")
    if (observation.noiseVariance === null) reasons.push("noise-variance-unobserved")
    if (observation.conflictsWith.length) reasons.push("unresolved-conflict")
    if (reasons.length) excludedObservations.push({ observationId: observation.id, reasons, sourceObservationIds: union([...observation.sourceObservationIds, ...observation.conflictsWith]) })
    return reasons.length === 0
  })
  const targets = request.targets.map((target): SpatialEstimationReceipt["targets"][number] => {
    const candidates = target.positionM === null ? [] : usable.map((observation) => ({
      observation,
      distanceM: distance(observation.positionM!, target.positionM!),
    })).filter((item) => item.distanceM <= request.neighborhood.radiusM)
      .sort((left, right) => left.distanceM - right.distanceM || compare(left.observation.id, right.observation.id))
    const chosen = candidates.slice(0, request.neighborhood.maxNeighbors)
    const sources = union([...request.model.sourceObservationIds, ...target.sourceObservationIds, ...chosen.flatMap((item) => item.observation.sourceObservationIds)])
    const base: SpatialEstimationReceipt["targets"][number] = {
      id: target.id, positionM: target.positionM === null ? null : [...target.positionM], status: "UNSUPPORTED",
      reasons: [], estimate: null, conditionalModelVariance: null, varianceBasis: null, neighbors: [],
      neighborhoodTruncated: candidates.length > chosen.length,
      partial: excludedObservations.length > 0 || chosen.some((item) => item.observation.partial),
      numericalVarianceAdjustment: 0, varianceRoundoffTolerance: 0, sourceObservationIds: sources,
    }
    if (target.positionM === null) return { ...base, partial: true, reasons: ["target-position-unobserved"] }
    if (chosen.length < request.neighborhood.minNeighbors) return { ...base, partial: true, reasons: ["insufficient-supported-neighbors"] }
    const covariance = chosen.map(({ observation: row }, i) => chosen.map(({ observation: column }, j) => (
      kernel(distance(row.positionM!, column.positionM!), request.model) + (i === j ? row.noiseVariance! : 0)
    )))
    const targetCovariance = chosen.map(({ distanceM }) => kernel(distanceM, request.model))
    const factor = cholesky(covariance)
    if (!factor) return { ...base, status: "HELD", partial: true, reasons: ["neighborhood-numerically-ill-conditioned"] }
    const inverseTarget = solve(factor, targetCovariance)
    const inverseOnes = solve(factor, chosen.map(() => 1))
    const sumInverseOnes = sum(inverseOnes)
    const missingWeight = 1 - sum(inverseTarget)
    if (!Number.isFinite(sumInverseOnes) || sumInverseOnes <= 0) return { ...base, status: "HELD", partial: true, reasons: ["ordinary-mean-constraint-ill-conditioned"] }
    const correction = missingWeight / sumInverseOnes
    const weights = inverseTarget.map((value, index) => value + correction * inverseOnes[index])
    const weightSum = sum(weights)
    if (weights.some((value) => !Number.isFinite(value)) || !Number.isFinite(weightSum) || Math.abs(weightSum - 1) > CONSTRAINT_TOLERANCE) {
      return { ...base, status: "HELD", partial: true, reasons: ["ordinary-mean-constraint-residual"] }
    }
    const residualScale = Math.max(1e-300, ...targetCovariance.map(Math.abs), Math.abs(correction), ...covariance.flat().map(Math.abs))
    if (covariance.some((row, i) => Math.abs(sum(row.map((value, j) => value * weights[j])) - targetCovariance[i] - correction) > 1e-8 * residualScale)) {
      return { ...base, status: "HELD", partial: true, reasons: ["covariance-system-residual"] }
    }
    // Centre on one observed value, reducing cancellation and reproducing a constant field exactly.
    const reference = chosen[0].observation.value!
    const estimate = reference + sum(weights.map((weight, index) => weight * (chosen[index].observation.value! - reference)))
    const quadratic = sum(targetCovariance.map((value, index) => value * inverseTarget[index]))
    const meanPenalty = missingWeight * missingWeight / sumInverseOnes
    const rawVariance = sum([request.model.processVariance, -quadratic, meanPenalty])
    const varianceTolerance = 256 * Number.EPSILON * chosen.length * Math.max(request.model.processVariance, Math.abs(quadratic), meanPenalty)
    if (!Number.isFinite(estimate) || !Number.isFinite(rawVariance) || rawVariance < -varianceTolerance) {
      return { ...base, status: "HELD", partial: true, reasons: ["nonfinite-or-negative-model-variance"] }
    }
    return {
      ...base, status: "ESTIMATED", estimate, conditionalModelVariance: Math.max(0, rawVariance),
      varianceBasis: "latent-field-conditional-on-fixed-covariance-and-independent-declared-noise",
      numericalVarianceAdjustment: rawVariance < 0 ? -rawVariance : 0,
      varianceRoundoffTolerance: varianceTolerance,
      reasons: candidates.length > chosen.length ? ["neighborhood-truncated-to-declared-maximum"] : [],
      neighbors: chosen.map((item, index) => ({ observationId: item.observation.id, distanceM: item.distanceM, weight: weights[index], sourceObservationIds: [...item.observation.sourceObservationIds] })),
    }
  })
  const body: Omit<SpatialEstimationReceipt, "contentDigest"> = {
    contract: "spatial.ordinary-kriging.receipt.v1", tenantId: request.tenantId, estimationId: request.estimationId,
    snapshotAt: request.snapshotAt, inputDigest: `sha256:${hashCanonical(request)}`, modelDigest: `sha256:${hashCanonical(request.model)}`,
    frame: request.frame, coordinateSystem: request.coordinateSystem, coordinateUnit: request.coordinateUnit,
    valueUnit: request.valueUnit, method: "local-ordinary-kriging-fixed-exponential-covariance",
    model: structuredClone(request.model), neighborhood: { ...request.neighborhood }, excludedObservations, targets,
    numericalPolicy: { minimumRelativeCholeskyPivot: MIN_RELATIVE_PIVOT, constraintResidualTolerance: CONSTRAINT_TOLERANCE, varianceRoundoffMultiplier: 256, diagonalJitterApplied: false },
    coverage: { basis: "requested-points-only", requestedTargetCount: targets.length, estimatedTargetCount: targets.filter((target) => target.status === "ESTIMATED").length, isPartial: true, wholeDomainCoverageEstablished: false },
    sourceObservationIds: [...request.inputObservationIds].sort(compare), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Original bounded ordinary-kriging calculation on a declared local Cartesian point-support scalar field; no native Julia or GeoStatsModels solver was executed.",
      "The exponential covariance, process variance, correlation length and independent observation noise are declared fixed assumptions; no variogram fitting or probability calibration occurred.",
      "Conditional model variance is for the latent field under those assumptions. It is not empirical error, calibrated confidence, a prediction interval or future observation variance.",
      "The declared snapshot treats observations as contemporaneous; it neither verifies observation times nor models temporal drift, anisotropy, block support, trends, multivariate dependence or calibration uncertainty.",
      "Only explicit target points with enough usable neighbors inside the declared radius are estimated. Local neighborhood truncation can create artifacts; no whole-domain, corridor or convex-hull coverage is certified.",
      "Missing coordinates, values or noise variances and unresolved conflicts are excluded explicitly, not imputed. Remaining partial observations keep the target marked partial.",
      "No hidden diagonal jitter or weight normalization repairs an ill-conditioned model. Small negative variance from floating-point roundoff may be clamped only within the reported numerical tolerance policy.",
      "Source references establish declared lineage and retained request custody, not independent measurement support, field accuracy, admission or permission to act.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

function validate(request: SpatialEstimationRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "estimationId", "snapshotAt", "frame", "coordinateSystem", "coordinateUnit", "valueUnit", "inputObservationIds", "model", "observations", "targets", "neighborhood"])
  if (request.contract !== "spatial.ordinary-kriging.request.v1" || !identifier(request.tenantId) || !identifier(request.estimationId)) fail("A tenant-bound spatial-estimation identity is required.")
  if (typeof request.snapshotAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(request.snapshotAt) || !Number.isFinite(Date.parse(request.snapshotAt)) || new Date(request.snapshotAt).toISOString() !== request.snapshotAt) fail("snapshotAt must be an exact UTC instant.")
  if (!identifier(request.frame) || request.coordinateSystem !== "local-cartesian-2d" || request.coordinateUnit !== "m" || typeof request.valueUnit !== "string" || request.valueUnit.length < 1 || request.valueUnit.length > 64 || /[\u0000-\u001f\u007f]/.test(request.valueUnit)) fail("Declare one local Cartesian metric frame and bounded scalar value unit.")
  sources(request.inputObservationIds)
  exact(request.model, ["id", "covariance", "processVariance", "correlationLengthM", "sourceObservationIds"])
  if (!identifier(request.model.id) || request.model.covariance !== "exponential") fail("Only an explicitly identified exponential covariance is supported.")
  positive(request.model.processVariance, 1e-12, 1e12); positive(request.model.correlationLengthM, 1e-6, 1e9); sources(request.model.sourceObservationIds)
  exact(request.neighborhood, ["radiusM", "minNeighbors", "maxNeighbors"])
  positive(request.neighborhood.radiusM, 1e-6, 1e9)
  if (!Number.isInteger(request.neighborhood.minNeighbors) || !Number.isInteger(request.neighborhood.maxNeighbors) || request.neighborhood.minNeighbors < 1 || request.neighborhood.maxNeighbors > 32 || request.neighborhood.minNeighbors > request.neighborhood.maxNeighbors) fail("A neighborhood requires 1 <= minNeighbors <= maxNeighbors <= 32.")
  if (!Array.isArray(request.observations) || request.observations.length > 128 || request.observations.length < 1 || !Array.isArray(request.targets) || request.targets.length < 1 || request.targets.length > 32) fail("Supply 1–128 observations and 1–32 targets.")
  const observationIds = new Set<string>(), positions = new Set<string>(), targetIds = new Set<string>()
  const used = new Set(request.model.sourceObservationIds)
  for (const observation of request.observations) {
    exact(observation, ["id", "positionM", "value", "noiseVariance", "partial", "conflictsWith", "sourceObservationIds"])
    if (!identifier(observation.id) || observationIds.has(observation.id) || typeof observation.partial !== "boolean") fail("Observation identities must be unique and partiality explicit.")
    observationIds.add(observation.id); point(observation.positionM)
    if (observation.positionM !== null) {
      const key = observation.positionM.map((value) => value === 0 ? 0 : value).join(",")
      if (positions.has(key)) fail("Duplicate observation positions require explicit upstream reconciliation, not silent averaging.")
      positions.add(key)
    }
    if (observation.value !== null) finite(observation.value, 1e12)
    if (observation.noiseVariance !== null) { finite(observation.noiseVariance, 1e12); if (observation.noiseVariance < 0) fail("Observation noise variance must be nonnegative.") }
    sources(observation.sourceObservationIds); sources(observation.conflictsWith, true)
    for (const source of [...observation.sourceObservationIds, ...observation.conflictsWith]) used.add(source)
  }
  for (const target of request.targets) {
    exact(target, ["id", "positionM", "sourceObservationIds"])
    if (!identifier(target.id) || targetIds.has(target.id)) fail("Target identities must be unique.")
    targetIds.add(target.id); point(target.positionM); sources(target.sourceObservationIds)
    for (const source of target.sourceObservationIds) used.add(source)
  }
  if (JSON.stringify([...used].sort(compare)) !== JSON.stringify([...request.inputObservationIds].sort(compare))) fail("Input lineage must exactly equal every model, observation, conflict and target source reference.")
}

function cholesky(matrix: number[][]): number[][] | null {
  const scale = Math.max(...matrix.map((row, index) => row[index]))
  const factor = matrix.map((row) => row.map(() => 0))
  for (let row = 0; row < matrix.length; row++) for (let column = 0; column <= row; column++) {
    const residual = matrix[row][column] - sum(factor[row].slice(0, column).map((value, index) => value * factor[column][index]))
    if (row === column) {
      if (!Number.isFinite(residual) || residual <= MIN_RELATIVE_PIVOT * scale) return null
      factor[row][column] = Math.sqrt(residual)
    } else factor[row][column] = residual / factor[column][column]
  }
  return factor
}
function solve(factor: number[][], rhs: number[]): number[] {
  const result = [...rhs]
  for (let i = 0; i < result.length; i++) result[i] = (result[i] - sum(factor[i].slice(0, i).map((value, j) => value * result[j]))) / factor[i][i]
  for (let i = result.length - 1; i >= 0; i--) result[i] = (result[i] - sum(result.slice(i + 1).map((value, j) => value * factor[i + 1 + j][i]))) / factor[i][i]
  return result
}
function sum(values: number[]): number {
  let total = 0, compensation = 0
  for (const value of values) { const corrected = value - compensation; const next = total + corrected; compensation = (next - total) - corrected; total = next }
  return total
}
function kernel(distanceM: number, model: SpatialEstimationRequest["model"]): number { return model.processVariance * Math.exp(-distanceM / model.correlationLengthM) }
function distance(a: [number, number], b: [number, number]): number { return Math.hypot(a[0] - b[0], a[1] - b[1]) }
function point(value: [number, number] | null): void { if (value === null) return; if (!Array.isArray(value) || value.length !== 2) fail("Point support requires two metric coordinates or explicit null."); value.forEach((item) => finite(item, 1e9)) }
function identifier(value: unknown): value is string { return typeof value === "string" && ID.test(value) }
function sources(value: unknown, empty = false): asserts value is string[] { if (!Array.isArray(value) || value.length < (empty ? 0 : 1) || value.length > 256 || value.some((id) => !identifier(id)) || new Set(value).size !== value.length) fail("Source observation identities must be bounded and unique.") }
function finite(value: unknown, maximum: number): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > maximum) fail("A finite bounded numerical value is required.") }
function positive(value: unknown, minimum: number, maximum: number): void { finite(value, maximum); if (value < minimum) fail("A positive bounded model or neighborhood parameter is required.") }
function exact(value: unknown, fields: string[]): void { if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== fields.length || fields.some((field) => !Object.hasOwn(value, field))) fail("Unexpected or missing request fields.") }
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function union(values: string[]): string[] { return [...new Set(values)].sort(compare) }
function fail(message: string): never { throw new FoundationError("spatial-estimation-invalid", message) }
function json(value: unknown): void {
  const active = new Set<object>()
  let nodes = 0
  const visit = (item: unknown, depth: number) => {
    if (++nodes > 8_192 || depth > 16) fail("Request structural bounds exceeded.")
    if (item === null || typeof item === "string" || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("JSON numbers must be finite."); return }
    if (!item || typeof item !== "object" || active.has(item)) fail("Only acyclic JSON-shaped inputs are supported.")
    if (Object.getOwnPropertySymbols(item).length || (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item)))) fail("Only plain JSON-shaped inputs are supported.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.entries(descriptors).some(([key, descriptor]) => key !== "length" && (!Object.hasOwn(descriptor, "value") || !descriptor.enumerable))) fail("Accessors and hidden properties are not accepted.")
    if (Array.isArray(item) && (Object.keys(item).length !== item.length || Object.keys(item).some((key, index) => key !== String(index)))) fail("Arrays must be dense with no extra properties.")
    active.add(item)
    for (const [key, descriptor] of Object.entries(descriptors)) if (!(Array.isArray(item) && key === "length")) visit(descriptor.value, depth + 1)
    active.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 48 * 1024) fail("Spatial estimation requests cannot exceed 48 KiB.")
}
