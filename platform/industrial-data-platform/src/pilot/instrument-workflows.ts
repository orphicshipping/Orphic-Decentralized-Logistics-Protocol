import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { MEASUREMENT_TRANSFORMATIONS, type CalibrationAffineRequest, type ClockAffineRequest, type ReservoirLinearRequest } from "../scientific/measurement-instrumentation"
import { ESTIMATION_TRANSFORMATIONS } from "../scientific/estimation-instrumentation"
import { DOMAIN_TRANSFORMATIONS } from "../scientific/domain-instrumentation"
import { reconcileAffineState } from "../scientific/affine-reconciliation"

export const WORKFLOW_TRANSFORMATIONS = {
  "instrumentation.calibrated-process": { version: "instrumentation.calibrated-process.v1", entrypoint: "src/pilot/instrument-workflows.ts", inputSchema: "instrumentation.calibrated-process.request.v1", outputSchema: "instrumentation.calibrated-process.receipt.v1" },
  "instrumentation.identified-design": { version: "instrumentation.identified-design.v1", entrypoint: "src/pilot/instrument-workflows.ts", inputSchema: "instrumentation.identified-design.request.v1", outputSchema: "instrumentation.identified-design.receipt.v1" },
} as const

type Value = Record<string, unknown>
type Matrix = number[][]
type Declaration = { version: string; inputSchema: string; outputSchema: string }
type Executor = (id: string, payload: unknown, tenantId: string) => unknown
type Source = { sourceObservationIds: string[]; partial: boolean; conflictsWith: string[] }
type Base = { tenantId: string; workflowId: string; inputObservationIds: string[]; source: Source }
type Monitor = { nisThreshold: number; scalarChannel: number; cusum: { drift: number; threshold: number; positive: number; negative: number; sampleCount: number; resetOnAlarm: boolean } }
export type CalibratedProcessRequest = Base & {
  contract: "instrumentation.calibrated-process.request.v1"
  model: { id: string; clock: string; frame: string; quantityIds: [string, string]; units: ["kg", "kg"]; transition: Matrix; observationMatrix: Matrix; processCovariance: Matrix; timePolicy: "stationary-hold-retained-time-uncertainty"; contentDigest: string }
  channels: [{ quantityId: string; clock: ClockAffineRequest; calibration: CalibrationAffineRequest }, { quantityId: string; clock: ClockAffineRequest; calibration: CalibrationAffineRequest }]
  calibratedCovariance: Matrix | null
  calibratedCovarianceDeclaration: { policy: "caller-declared-full-post-calibration" | "unknown"; sourceObservationIds: string[]; contentDigest: string }
  snapshot: ReservoirLinearRequest
  observability: { horizon: number; stateScales: [number, number]; rankRelativeTolerance: number; conditionLimit: number }
  conservation: { totalKg: number; normalizedResidualHoldAbove: number } | null
  monitor: Monitor
}
export type IdentifiedDesignRequest = Base & {
  contract: "instrumentation.identified-design.request.v1"
  calibratedProcess: CalibratedProcessRequest
  identification: Value
  prediction: { processCovariance: Matrix | null; processNoisePolicy: "declared-independent-of-upstream" | "unknown"; nextInput: number[] }
  design: { horizon: number; stateScales: [number, number]; rankRelativeTolerance: number; conditionLimit: number; costUnit: string; observationBudget: number; candidates: { id: string; observationMatrix: Matrix; noiseCovariance: Matrix | null; priorNoisePolicy: "declared-independent" | "unknown"; cost: number; costUnit: string; partial: boolean; conflictsWith: string[]; sourceObservationIds: string[]; computation: { tokens: number; computeMillis: number } }[] }
  holdoutInnovation: { transitionIndex: number; covariance: Matrix | null; monitor: Monitor }
  computationBudget: { caps: { tokens: number; computeMillis: number }; previouslySpent: { tokens: number; computeMillis: number }; previouslyReserved: { tokens: number; computeMillis: number } }
}
export type InstrumentWorkflowReceipt = {
  contract: string; tenantId: string; workflowId: string; operationVersion: string; inputDigest: string
  status: "COMPUTED" | "HELD"; reasons: string[]; partial: boolean; result: Value; steps: Value[]
  sourceObservationIds: string[]; standing: "UNADMITTED"; authoritative: false; executionAuthorized: false; sourceLinkage: "DECLARED_REFERENCES"; measurementSupportEstablished: false; contentDigest: string; limitations: string[]
}
const CHILDREN = { ...MEASUREMENT_TRANSFORMATIONS, ...ESTIMATION_TRANSFORMATIONS, ...DOMAIN_TRANSFORMATIONS }
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/
const DIGEST = /^sha256:[0-9a-f]{64}$/
const BASE = ["contract", "tenantId", "workflowId", "inputObservationIds", "source"]
const I = [[1, 0], [0, 1]], Z = [[0, 0], [0, 0]]

/** Two fixed, bounded scientific graphs. User-selected child operations and recursive workflow graphs are absent. */
export function executeInstrumentWorkflow(id: string, payload: unknown, tenantId: string, execute: Executor, allowedDeclarations: Readonly<Record<string, Declaration>>): InstrumentWorkflowReceipt {
  inspect(payload, tenantId)
  if (!Object.hasOwn(WORKFLOW_TRANSFORMATIONS, id)) fail("Unsupported fixed instrument workflow.")
  const request = record(structuredClone(payload)), spec = WORKFLOW_TRANSFORMATIONS[id as keyof typeof WORKFLOW_TRANSFORMATIONS]
  if (request.contract !== spec.inputSchema || request.tenantId !== tenantId) fail("Exact workflow contract and tenant binding required.")
  identifier(request.workflowId); const refs = identifiers(request.inputObservationIds), source = record(request.source)
  exact(source, ["sourceObservationIds", "partial", "conflictsWith"])
  const declared = identifiers(source.sourceObservationIds), conflicts = identifiers(source.conflictsWith, true)
  bool(source.partial)
  if (!equal(refs, union(declared, conflicts))) fail("Workflow input lineage must exactly equal declared source/conflict union.")
  const reasons = [...(source.partial ? ["source-declared-partial"] : []), ...(conflicts.length ? ["source-declared-conflicts"] : [])], steps: Value[] = []
  const call = (operation: keyof typeof CHILDREN, input: unknown, name: string): Value => {
    // Only literal call sites select operations. No workflow, investigation, replay or provider is a child.
    const required = CHILDREN[operation], actual = allowedDeclarations[operation]
    if (!Object.hasOwn(allowedDeclarations, operation) || !actual || !equal(actual, required, ["version", "inputSchema", "outputSchema"])) fail("A child method declaration differs from the locally pinned method contract.")
    const prepared = record(JSON.parse(canonical(input))), sources = identifiers(prepared.inputObservationIds)
    if (prepared.tenantId !== tenantId || prepared.contract !== required.inputSchema || sources.some((ref) => !refs.includes(ref))) fail("Child source, schema or tenant binding failed.")
    const output = record(execute(operation, prepared, tenantId))
    const { contentDigest, ...body } = output
    if (output.contract !== required.outputSchema || output.tenantId !== tenantId || output.standing !== "UNADMITTED" || output.authoritative !== false || output.executionAuthorized !== false || output.measurementSupportEstablished !== false || output.sourceLinkage !== "DECLARED_REFERENCES" || !equal(identifiers(output.sourceObservationIds), sources) || output.inputDigest !== digest(prepared) || contentDigest !== digest(body)) fail("A child violated the exact numerical receipt or authority binding.")
    steps.push({ name, transformationId: operation, transformationVersion: required.version, resolvedInputDigest: digest(prepared), output: structuredClone(output) })
    return output
  }
  let result: Value
  if (id === "instrumentation.calibrated-process") {
    result = calibrated(request as unknown as CalibratedProcessRequest, refs, reasons, call)
  } else {
    exact(request, [...BASE, "calibratedProcess", "identification", "prediction", "design", "holdoutInnovation", "computationBudget"])
    const upstreamInput = record(request.calibratedProcess)
    if (upstreamInput.tenantId !== tenantId || upstreamInput.contract !== WORKFLOW_TRANSFORMATIONS["instrumentation.calibrated-process"].inputSchema) fail("The supplied upstream source must be a calibrated-process request for this tenant.")
    identifiers(upstreamInput.inputObservationIds).forEach((ref) => { if (!refs.includes(ref)) fail("Upstream sources are missing from identified workflow lineage.") })
    // Recompute source-bound upstream; never trust a caller-rehashed retained posterior.
    const upstreamReasons: string[] = [], upstream = calibrated(upstreamInput as unknown as CalibratedProcessRequest, refs, upstreamReasons, call)
    if (record(upstreamInput.source).partial) upstreamReasons.push("source-declared-partial")
    if (identifiers(record(upstreamInput.source).conflictsWith, true).length) upstreamReasons.push("source-declared-conflicts")
    if (upstreamReasons.some((reason) => reason !== "conservation-held") || upstream.unreconciledPosterior === null) {
      reasons.push(...upstreamReasons.map((reason) => `upstream:${reason}`), "upstream-calibrated-process-held")
      result = { upstream, fittedModel: null, candidateAssessments: [], design: null, holdoutInnovation: null, parameterCovariance: null }
    } else { reasons.push(...upstreamReasons.map((reason) => `upstream:${reason}`)); result = identified(request as unknown as IdentifiedDesignRequest, refs, upstream, reasons, call) }
  }
  const body = { contract: spec.outputSchema, tenantId, workflowId: request.workflowId as string, operationVersion: spec.version, inputDigest: digest(request), status: (reasons.length ? "HELD" : "COMPUTED") as "HELD" | "COMPUTED", reasons: [...new Set(reasons)], partial: reasons.length > 0, result, steps, sourceObservationIds: refs, standing: "UNADMITTED" as const, authoritative: false as const, executionAuthorized: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const,
    limitations: ["Fixed local compositions retain declared evidence and method bindings; they establish no physical provenance, calibrated truth, live acquisition, safety qualification or equipment authority.", "Nominal time alignment is restricted to a stationary two-channel hold model; retained clock uncertainty is not silently converted into dynamic measurement covariance.", "Identified predictions and sensor information are conditional on one fitted point model; parameter covariance remains unknown. Hypothetical future covariance is not a measured observation.", "The original upstream posterior is used for design. A separate conservation candidate never silently replaces it. Observation cost, advisory computation caps and physical authorization remain separate.", "A matching content digest or numerical computation is not independent verification. No nested workflow, replay, investigation, runtime plugin or network operation is dispatched."] }
  if (Buffer.byteLength(canonical(body)) > 256 * 1024) fail("Workflow receipt exceeds 256KiB.")
  return { ...body, contentDigest: digest(body) }
}

type Call = (id: keyof typeof CHILDREN, payload: unknown, name: string) => Value
function calibrated(r: CalibratedProcessRequest, refs: string[], reasons: string[], call: Call): Value {
  exact(record(r), [...BASE, "model", "channels", "calibratedCovariance", "calibratedCovarianceDeclaration", "snapshot", "observability", "conservation", "monitor"])
  identifier(r.workflowId)
  const own = identifiers(r.inputObservationIds), source = record(r.source)
  exact(source, ["sourceObservationIds", "partial", "conflictsWith"]); bool(source.partial)
  if (!equal(own, union(identifiers(source.sourceObservationIds), identifiers(source.conflictsWith, true))) || own.some((ref) => !refs.includes(ref))) fail("Upstream calibrated lineage is inconsistent.")
  if (source.partial) reasons.push("source-declared-partial")
  if (identifiers(source.conflictsWith, true).length) reasons.push("source-declared-conflicts")
  const model = record(r.model)
  exact(model, ["id", "clock", "frame", "quantityIds", "units", "transition", "observationMatrix", "processCovariance", "timePolicy", "contentDigest"])
  identifier(model.id); identifier(model.clock); identifier(model.frame)
  const quantityIds = identifiers(model.quantityIds); if (quantityIds.length !== 2 || !equal(model.units, ["kg", "kg"])) fail("Calibrated process requires two ordered distinct kg quantities.")
  if (!equal(model.transition, I) || !equal(model.observationMatrix, I) || !equal(model.processCovariance, Z) || model.timePolicy !== "stationary-hold-retained-time-uncertainty") fail("Retained time uncertainty requires the exact stationary F=H=I,Q=0 model.")
  const { contentDigest, ...declaration } = model
  if (typeof contentDigest !== "string" || !DIGEST.test(contentDigest) || contentDigest !== digest(declaration)) fail("Model content binding mismatch.")
  const channels = list(r.channels, 2, 2)
  if (r.channels[0].calibration.sensorId === r.channels[1].calibration.sensorId) fail("Two distinct sensor declarations are required.")
  const coordinates = { frame: model.frame, names: model.quantityIds, units: model.units }
  const clocks: Value[] = [], calibrations: Value[] = [], times: number[] = []
  channels.forEach((raw, index) => {
    const channel = record(raw); exact(channel, ["quantityId", "clock", "calibration"])
    if (channel.quantityId !== (model.quantityIds as string[])[index]) fail("Channel order differs from model quantity order.")
    const clockInput = record(channel.clock), calibrationInput = record(channel.calibration)
    for (const child of [clockInput, calibrationInput]) if (child.tenantId !== r.tenantId || identifiers(child.inputObservationIds).some((ref) => !own.includes(ref))) fail("A calibrated child must retain sources inside the calibrated process source boundary.")
    const clock = call("measurement.clock-affine", clockInput, `clock-${index}`); clocks.push(clock)
    if (clock.status !== "COMPUTED") reasons.push(`clock-${index}-held`)
    const clockResult = record(clock.result), time = record(clockResult.time)
    if (clockResult.referenceClock !== model.clock) fail("Channel reference clock differs from process clock.")
    if (time.deltaS === null) times.push(NaN)
    else {
      const origin = numeric(time.referenceOriginS), delta = numeric(time.deltaS), sum = numeric(time.convenienceSumS), recovered = sum - origin
      if ((origin - (sum - recovered)) + (delta - recovered) !== 0) fail("Clock origin plus delta loses binary64 alignment precision.")
      times.push(sum)
      if (calibrationInput.acquisitionTimeS !== sum) fail("Calibration acquisition time is not the source-bound reconciled channel time.")
    }
    if (calibrationInput.outputUnit !== "kg" || calibrationInput.quantity !== "mass") fail("Calibrated channels must declare mass in kg.")
    const calibration = call("measurement.calibration-affine", calibrationInput, `calibration-${index}`); calibrations.push(calibration)
    if (calibration.status !== "COMPUTED") reasons.push(`calibration-${index}-held`)
  })
  const snapshot = record(r.snapshot), snapshotSource = record(snapshot.source)
  exact(snapshotSource, ["sourceObservationIds", "partial", "conflictsWith"]); bool(snapshotSource.partial)
  const snapshotRefs = identifiers(snapshot.inputObservationIds), snapshotConflicts = identifiers(snapshotSource.conflictsWith, true)
  if (snapshot.tenantId !== r.tenantId || snapshot.contract !== MEASUREMENT_TRANSFORMATIONS["measurement.reservoir-linear"].inputSchema || !equal(snapshotRefs, union(identifiers(snapshotSource.sourceObservationIds), snapshotConflicts)) || snapshotRefs.some((ref) => !own.includes(ref))) fail("Original snapshot identity or lineage cannot be substituted by workflow bindings.")
  if (snapshotSource.partial || snapshotConflicts.length) reasons.push("snapshot-source-partial-or-conflicting")
  if (snapshot.clock !== model.clock || !equal(snapshot.reservoirIds, model.quantityIds)) fail("Snapshot clock or reservoir order differs from the process model.")
  if (times.every(Number.isFinite) && (times[0] !== times[1] || snapshot.sampleTimeS !== times[0])) fail("Stationary snapshot requires exact nominal channel/snapshot alignment.")
  const gate = record(r.observability); exact(gate, ["horizon", "stateScales", "rankRelativeTolerance", "conditionLimit"])
  const conditionLimit = positive(gate.conditionLimit); if (conditionLimit < 1 || conditionLimit > 1e8) fail("Condition limit must be 1..1e8.")
  const observability = call("estimation.observability", { contract: "estimation.observability.request.v1", tenantId: r.tenantId, inputObservationIds: own, modelId: model.id, coordinates, transition: model.transition, observationMatrix: model.observationMatrix, horizon: gate.horizon, stateScales: gate.stateScales, rankRelativeTolerance: gate.rankRelativeTolerance }, "process-observability")
  const condition = observabilityCondition(record(observability.result))
  if (record(observability.result).rank !== 2 || condition === null || condition > conditionLimit) reasons.push("process-observability-or-conditioning-held")
  const covarianceDeclaration = record(r.calibratedCovarianceDeclaration)
  exact(covarianceDeclaration, ["policy", "sourceObservationIds", "contentDigest"])
  const covarianceSources = identifiers(covarianceDeclaration.sourceObservationIds)
  if (covarianceSources.some((ref) => !own.includes(ref))) fail("Cross-channel covariance declaration references sources outside the calibrated process.")
  if (!["caller-declared-full-post-calibration", "unknown"].includes(String(covarianceDeclaration.policy))) fail("Cross-channel covariance must have an explicit declared or unknown policy.")
  if (covarianceDeclaration.contentDigest !== digest({ policy: covarianceDeclaration.policy, matrix: r.calibratedCovariance, sourceObservationIds: covarianceSources, quantityIds: model.quantityIds, units: model.units })) fail("Cross-channel covariance declaration content or coordinate binding mismatch.")
  const combined = covariance2(r.calibratedCovariance)
  if (covarianceDeclaration.policy === "unknown") reasons.push("cross-channel-covariance-support-unknown")
  if (!combined) reasons.push("combined-calibration-covariance-unknown")
  if (combined) for (let i = 0; i < 2; i++) {
    const variance = record(calibrations[i].result).correctedCovariance
    if (variance !== null && matrix(variance, 1, 1)[0][0] !== combined[i][i]) fail("Combined calibration covariance diagonal differs from propagated channel variance.")
  }
  const joint = snapshot.jointCovariance === null ? null : matrix(snapshot.jointCovariance, 4, 4)
  if (!joint) reasons.push("prior-measurement-joint-covariance-unknown")
  if (combined && joint && !equal(joint.slice(2).map((row) => row.slice(2)), combined)) fail("Snapshot measurement block differs from full declared calibrated covariance.")
  const values = calibrations.map((output) => record(output.result).correctedValue)
  if (!equal(snapshot.measurementValues, values)) fail("Snapshot measured values differ from the actual calibration outputs.")
  if (reasons.length) return { modelBinding: model.contentDigest, clocks, calibrations, observability, observabilityCondition: condition, calibratedCovariance: combined, unreconciledPosterior: null, conservation: null, innovation: null }
  const estimate = call("measurement.reservoir-linear", { ...snapshot, inputObservationIds: own, source: { sourceObservationIds: own, partial: false, conflictsWith: [] } }, "calibrated-snapshot")
  const estimated = record(estimate.result)
  if (estimate.status !== "COMPUTED" || estimated.posteriorValues === null) reasons.push("snapshot-update-held")
  const monitor = estimated.innovation !== null && estimated.innovationCovariance !== null ? monitorCall(r.monitor, estimated.innovation, estimated.innovationCovariance, r.tenantId, own, model.id as string, coordinates, call, "process-innovation") : null
  let conservation: unknown = null
  if (r.conservation !== null) {
    exact(record(r.conservation), ["totalKg", "normalizedResidualHoldAbove"])
    const total = nonnegative(r.conservation.totalKg), threshold = nonnegative(r.conservation.normalizedResidualHoldAbove)
    if (estimated.posteriorValues !== null && estimated.posteriorCovariance !== null) conservation = reconcileAffineState({ contract: "governed-affine-reconciliation.request.v1", operationId: `${r.workflowId}:conservation`, operationVersion: "governed-affine-reconciliation.v1", candidateId: digest(estimate), estimate: estimated.posteriorValues as number[], covariance: { contract: "governed-covariance-artifact.v1", id: `${r.workflowId}:posterior-covariance`, quantityIds: model.quantityIds as string[], units: ["kg", "kg"], frame: model.frame as string, basis: "estimated-state", referenceValues: estimated.posteriorValues as number[], matrix: estimated.posteriorCovariance as Matrix, sourceObservationIds: own, coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null }, assumptions: ["Declared simultaneous two-reservoir model; conservation is an additional exact caller-supplied constraint."] }, constraints: [{ id: `${r.workflowId}:total`, coefficients: [1, 1], rightHandSide: total, unit: "kg", exact: true, sourceObservationIds: own }], normalizedResidualHoldAbove: threshold, outputCovarianceId: `${r.workflowId}:conserved-covariance` })
  }
  if (conservation !== null && record(conservation).status === "HELD") reasons.push("conservation-held")
  return { modelBinding: model.contentDigest, clocks, calibrations, observability, observabilityCondition: condition, calibratedCovariance: combined, combinedCovarianceBasis: "CALLER_DECLARED_POST_CALIBRATION_CROSS_COVARIANCE", calibratedCovarianceDeclaration: covarianceDeclaration, rawJointParameterCovariancePropagated: false, unreconciledPosterior: estimate, conservation, innovation: monitor }
}

function identified(r: IdentifiedDesignRequest, refs: string[], upstream: Value, reasons: string[], call: Call): Value {
  const model = r.calibratedProcess.model, coordinates = { frame: model.frame, names: model.quantityIds, units: model.units }, prior = record(record(upstream.unreconciledPosterior).result)
  const fitInput = record(r.identification)
  const inputCoordinates = record(fitInput.inputCoordinates)
  list(inputCoordinates.names, 0, 2); list(inputCoordinates.units, 0, 2)
  if (!equal(fitInput.coordinates, coordinates) || fitInput.clockFrame !== model.clock || fitInput.holdout === null) fail("Identification must bind upstream ordered coordinates/clock and a separate holdout.")
  for (const split of [fitInput.training, fitInput.holdout]) {
    const partition = record(split)
    const states = list(partition.states, 2, 16), times = list(partition.times, states.length, states.length).map(numeric)
    if (times.some((time) => time > numeric(prior.sampleTimeS))) fail("Training or holdout samples occur after the retained prior time.")
  }
  const fit = call("estimation.linear-fit", fitInput, "identified-model"), fitResult = record(fit.result)
  if (fitResult.status !== "IDENTIFIED") { reasons.push("identified-model-not-informative"); return { upstream, fittedModel: fit, candidateAssessments: [], design: null, holdoutInnovation: null, parameterCovariance: null } }
  const a = matrix(fitResult.a, 2, 2), b = matrix(fitResult.b, 2, undefined), dt = positive(fitInput.sampleInterval), prediction = record(r.prediction)
  exact(prediction, ["processCovariance", "processNoisePolicy", "nextInput"])
  const nextInput = list(prediction.nextInput, b[0].length, b[0].length).map(numeric)
  if (nextInput.some((input) => input !== 0)) fail("This design requires an explicitly zero next input; fitted B remains retained.")
  if (prediction.processNoisePolicy !== "declared-independent-of-upstream" && prediction.processNoisePolicy !== "unknown") fail("Explicit process noise policy required.")
  const q = covariance2(prediction.processCovariance), covariance = covariance2(prior.posteriorCovariance)
  if (!q || !covariance || prediction.processNoisePolicy === "unknown") { reasons.push("prediction-covariance-or-independence-unknown"); return { upstream, fittedModel: fit, candidateAssessments: [], design: null, holdoutInnovation: null, parameterCovariance: null } }
  const priorTime = numeric(prior.sampleTimeS), targetTime = checked(priorTime + dt)
  if (targetTime - priorTime !== dt) fail("Prediction time loses the declared sample interval.")
  const predictedCovariance = [[0, 0], [0, 0]]
  for (let i = 0; i < 2; i++) for (let j = i; j < 2; j++) predictedCovariance[i][j] = predictedCovariance[j][i] = sum([q[i][j], ...a[i].flatMap((l, k) => a[j].map((rr, n) => product(product(l, covariance[k][n]), rr)))])
  covariance2(predictedCovariance)
  const priorValues = list(prior.posteriorValues, 2, 2).map(numeric), predictedMean = a.map((row) => sum(row.map((v, i) => product(v, priorValues[i]))))
  const binding = { fitReceiptDigest: fit.contentDigest, transition: a, inputMatrix: b, conditionalParameterCovariance: null, uncertaintyScope: "CONDITIONAL_ON_IDENTIFIED_POINT_MODEL" }
  const design = record(r.design); exact(design, ["horizon", "stateScales", "rankRelativeTolerance", "conditionLimit", "costUnit", "observationBudget", "candidates"])
  identifier(design.costUnit); const budget = nonnegative(design.observationBudget), limit = positive(design.conditionLimit)
  if (limit < 1 || limit > 1e8) fail("Condition limit must be 1..1e8.")
  const assessments: Value[] = [], eligible: Value[] = [], candidateIds = new Set<string>()
  for (const raw of list(design.candidates, 1, 4)) {
    const candidate = record(raw); exact(candidate, ["id", "observationMatrix", "noiseCovariance", "priorNoisePolicy", "cost", "costUnit", "partial", "conflictsWith", "sourceObservationIds", "computation"])
    const id = identifier(candidate.id); if (candidateIds.has(id)) fail("Candidate IDs must be distinct."); candidateIds.add(id)
    if (candidate.costUnit !== design.costUnit) fail("Candidate observation cost unit differs from the separate observation budget.")
    const cost = nonnegative(candidate.cost), h = matrix(candidate.observationMatrix, undefined, 2), sources = identifiers(candidate.sourceObservationIds), conflicts = identifiers(candidate.conflictsWith, true)
    if ([...sources, ...conflicts].some((ref) => !refs.includes(ref))) fail("Candidate source/conflict missing from exact retained lineage.")
    if (h.length > 2) fail("At most two measurement channels per candidate.")
    bool(candidate.partial); resources(candidate.computation)
    const noise = candidate.noiseCovariance === null ? null : matrix(candidate.noiseCovariance, h.length, h.length)
    if (noise) {
      if (noise.length === 2) covariance2(noise)
      else if (noise[0][0] < 0) fail("Candidate noise variance cannot be negative.")
    }
    const observed = call("estimation.observability", { contract: "estimation.observability.request.v1", tenantId: r.tenantId, inputObservationIds: refs, modelId: `identified:${String(fit.contentDigest).slice(7, 39)}`, coordinates, transition: a, observationMatrix: h, horizon: design.horizon, stateScales: design.stateScales, rankRelativeTolerance: design.rankRelativeTolerance }, `candidate-${id}-observability`)
    const numerical = record(observed.result), condition = observabilityCondition(numerical), excluded: string[] = []
    if (numerical.rank !== 2 || condition === null || condition > limit) excluded.push("observability-or-conditioning-held")
    if (candidate.priorNoisePolicy !== "declared-independent" && candidate.priorNoisePolicy !== "unknown") fail("Candidate prior/noise dependence policy invalid.")
    if (candidate.priorNoisePolicy === "unknown" || noise === null) excluded.push("required-candidate-noise-unknown")
    if (noise && (noise[0][0] === 0 || (noise.length === 2 && exactDifferenceSign(noise[0][0], noise[1][1], noise[0][1], noise[1][0]) === 0))) excluded.push("candidate-noise-covariance-singular")
    if (candidate.partial || conflicts.length) excluded.push("partial-or-conflicting-candidate")
    if (cost > budget) excluded.push("observation-cost-exceeds-budget")
    const row = { ...candidate, conditionNumber: condition, reasons: excluded, observability: observed, modelBinding: binding.fitReceiptDigest }
    assessments.push(row)
    if (!excluded.length) eligible.push(row)
  }
  let ranking: Value | null = null, tokenDecision: Value | null = null, selected: string | null = null
  if (!eligible.length) reasons.push("no-observable-affordable-known-noise-candidate")
  else {
    ranking = call("instrumentation.sensor-information", { contract: "instrumentation.sensor-information.request.v1", tenantId: r.tenantId, inputObservationIds: refs, modelId: `identified:${String(fit.contentDigest).slice(7, 39)}`, coordinates, priorCovariance: predictedCovariance, candidates: eligible.map((candidate) => ({ id: candidate.id, observationMatrix: candidate.observationMatrix, noiseCovariance: candidate.noiseCovariance })), noisePolicy: "declared-independent-of-prior", criterion: "logdet-information-gain" }, "identified-future-sensor-ranking")
    selected = record(ranking.result).selectedCandidateId as string
    const chosen = eligible.find((candidate) => candidate.id === selected)!
    const cap = record(r.computationBudget); exact(cap, ["caps", "previouslySpent", "previouslyReserved"]); resources(cap.caps); resources(cap.previouslySpent); resources(cap.previouslyReserved)
    tokenDecision = call("workload.yield-budget", { contract: "workload.yield-budget.request.v1", tenantId: r.tenantId, assessmentId: `${r.workflowId}:advisory-compute`, inputObservationIds: refs, budget: { ...cap, sourceObservationIds: refs }, proposals: [{ id: selected, declaredYield: numeric(record(list(record(ranking.result).scores, 1, 4)[0]).logdetInformationGain), requested: chosen.computation, actual: null, partial: false, sourceObservationIds: refs }] }, "identified-advisory-compute-budget")
  }
  if (tokenDecision && record(list(record(tokenDecision.result).proposals, 1, 1)[0]).status !== "PLANNED_WITHIN_DECLARED_CAPS") reasons.push("advisory-computation-budget-held")
  const heldout = record(r.holdoutInnovation); exact(heldout, ["transitionIndex", "covariance", "monitor"])
  const residuals = list(record(fitResult.holdout).residuals, 1, 15), index = integer(heldout.transitionIndex, 0, residuals.length - 1)
  let innovation: Value | null = null
  if (heldout.covariance === null) reasons.push("holdout-residual-covariance-unknown")
  else innovation = monitorCall(heldout.monitor, residuals[index], covariance2(heldout.covariance), r.tenantId, refs, `identified:${String(fit.contentDigest).slice(7, 39)}`, coordinates, call, "identified-heldout-innovation")
  return { upstream, fittedModel: fit, modelBinding: binding, prediction: { priorResultDigest: record(upstream.unreconciledPosterior).contentDigest, usesConservationAdjustedState: false, timeS: targetTime, clock: model.clock, mean: predictedMean, covariance: predictedCovariance, nextInput, processNoisePolicy: prediction.processNoisePolicy, futureMeasurementObserved: false }, candidateAssessments: assessments, design: ranking, selectedCandidateId: selected, advisoryComputation: tokenDecision, holdoutInnovation: innovation, parameterCovariance: null }
}

function monitorCall(config: unknown, residual: unknown, covariance: unknown, tenantId: string, refs: string[], modelId: string, coordinates: unknown, call: Call, name: string): Value {
  const c = record(config); exact(c, ["nisThreshold", "scalarChannel", "cusum"])
  const vector = list(residual, 1, 2).map(numeric), channel = integer(c.scalarChannel, 0, vector.length - 1), cusum = record(c.cusum)
  exact(cusum, ["drift", "threshold", "positive", "negative", "sampleCount", "resetOnAlarm"])
  return call("instrumentation.innovation-monitor", { contract: "instrumentation.innovation-monitor.request.v1", tenantId, inputObservationIds: refs, modelId, coordinates, residual: vector, covariance, nisThreshold: c.nisThreshold, cusum: { ...cusum, value: vector[channel] } }, name)
}
function observabilityCondition(result: Value): number | null {
  const rows = matrix(result.stackedScaledObservability, undefined, 2), scale = Math.max(...rows.flat().map(Math.abs))
  if (!scale || result.rank !== 2) return null
  const normalized = rows.map((row) => row.map((entry) => entry / scale)), a = sum(normalized.map((row) => row[0] * row[0])), b = sum(normalized.map((row) => row[0] * row[1])), c = sum(normalized.map((row) => row[1] * row[1])), max = (a + c + Math.hypot(a - c, 2 * b)) / 2, determinant = a * c - b * b
  if (!(determinant > 0) || !(max > 0)) return null
  const condition = max / Math.sqrt(determinant)
  return Number.isFinite(condition) ? condition : null
}
function covariance2(value: unknown): Matrix | null {
  if (value === null) return null
  const a = matrix(value, 2, 2)
  if (a[0][0] < 0 || a[1][1] < 0 || a[0][1] !== a[1][0] || exactDifferenceSign(a[0][0], a[1][1], a[0][1], a[1][0]) < 0) fail("Full covariance must be exactly symmetric positive semidefinite.")
  return a
}
function exactDifferenceSign(a: number, b: number, c: number, d: number): number {
  const binary = (value: number) => { const bits = new DataView(new ArrayBuffer(8)); bits.setFloat64(0, value); const raw = bits.getBigUint64(0), exponent = Number((raw >> BigInt(52)) & BigInt(2047)), mantissa = raw & ((BigInt(1) << BigInt(52)) - BigInt(1)); return { n: (raw >> BigInt(63) ? -BigInt(1) : BigInt(1)) * (exponent ? mantissa + (BigInt(1) << BigInt(52)) : mantissa), e: exponent ? exponent - 1075 : -1074 } }
  const aa = binary(a), bb = binary(b), cc = binary(c), dd = binary(d), x = aa.n * bb.n, y = cc.n * dd.n, xe = aa.e + bb.e, ye = cc.e + dd.e, base = Math.min(xe, ye), difference = (x << BigInt(xe - base)) - (y << BigInt(ye - base))
  return difference < BigInt(0) ? -1 : difference > BigInt(0) ? 1 : 0
}
function record(value: unknown): Value { if (!value || typeof value !== "object" || Array.isArray(value)) fail("Plain object required."); return value as Value }
function exact(value: Value, keys: string[]): void { if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or absent workflow field.") }
function list(value: unknown, min: number, max: number): unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max) fail("Workflow array exceeds its fixed bounds."); return value }
function numeric(value: unknown): number { if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e12 || Object.is(value, -0)) fail("Finite workflow numbers within +/-1e12 required."); return value }
function nonnegative(value: unknown): number { const n = numeric(value); if (n < 0) fail("Nonnegative value required."); return n }
function positive(value: unknown): number { const n = numeric(value); if (n <= 0) fail("Positive value required."); return n }
function integer(value: unknown, min: number, max: number): number { const n = numeric(value); if (!Number.isSafeInteger(n) || n < min || n > max) fail("Integer index outside bounded workflow."); return n }
function identifier(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("Bounded workflow identifier required."); return value }
function identifiers(value: unknown, empty = false): string[] { const ids = list(value, empty ? 0 : 1, 32).map(identifier); if (new Set(ids).size !== ids.length) fail("Duplicate observation identities."); return [...ids].sort() }
function matrix(value: unknown, rows?: number, cols?: number): Matrix { const a = list(value, rows ?? 1, rows ?? 32); const width = cols ?? list(a[0], 0, 2).length; return a.map((row) => list(row, width, width).map(numeric)) }
function resources(value: unknown): void { const r = record(value); exact(r, ["tokens", "computeMillis"]); integer(r.tokens, 0, 1e9); integer(r.computeMillis, 0, 1e9) }
function bool(value: unknown): asserts value is boolean { if (typeof value !== "boolean") fail("Explicit partiality required.") }
function equal(a: unknown, b: unknown, fields?: string[]): boolean { return fields ? fields.every((key) => record(a)[key] === record(b)[key]) : canonical(a) === canonical(b) }
function union(...ids: string[][]): string[] { return [...new Set(ids.flat())].sort() }
function digest(value: unknown): string { return `sha256:${hashCanonical(value)}` }
function checked(value: number): number { if (!Number.isFinite(value)) fail("Workflow arithmetic overflow."); return value === 0 ? 0 : value }
function product(a: number, b: number): number { const v = checked(a * b); if (v === 0 && a !== 0 && b !== 0) fail("Nonzero workflow product underflow."); return v }
function sum(values: number[]): number { let total = 0, correction = 0; for (const value of values) { const y = value - correction, next = total + y; correction = (next - total) - y; total = next } return checked(total) }
function fail(message: string): never { throw new FoundationError("instrument-workflow", message) }
function inspect(value: unknown, tenantId: string): void {
  let nodes = 0, bytes = 0
  const seen = new Set<object>()
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("Workflow exceeds retained structural bounds.")
    if (item === null || typeof item === "boolean") { bytes += 5; return }
    if (typeof item === "string") { if (item.length > 58 * 1024) fail("Workflow exceeds retained byte budget."); bytes += Buffer.byteLength(item) + 2; if (bytes > 58 * 1024) fail("Workflow exceeds retained byte budget."); return }
    if (typeof item === "number") { numeric(item); bytes += 24; return }
    if (!item || typeof item !== "object" || seen.has(item)) fail("Finite acyclic plain JSON required.")
    if (Array.isArray(item) && item.length > 4096) fail("Array exceeds retained bounds.")
    const keys = Reflect.ownKeys(item)
    if (keys.length > 4097 || keys.some((key) => typeof key !== "string")) fail("Non-JSON or excessive keys.")
    const prototype = Object.getPrototypeOf(item)
    if (prototype !== (Array.isArray(item) ? Array.prototype : Object.prototype) && prototype !== null) fail("Custom prototypes forbidden.")
    if (Array.isArray(item) && (keys.length !== item.length + 1 || Array.from({ length: item.length }, (_, i) => i).some((i) => !Object.hasOwn(item, i)))) fail("Sparse/decorated arrays forbidden.")
    seen.add(item)
    for (const key of keys) {
      if (Array.isArray(item) && key === "length") continue
      bytes += String(key).length + 3
      if (bytes > 58 * 1024) fail("Workflow exceeds retained byte budget.")
      const descriptor = Object.getOwnPropertyDescriptor(item, key)!
      if (!descriptor.enumerable || !("value" in descriptor)) fail("Accessors and hidden fields forbidden.")
      if (["__proto__", "prototype", "constructor"].includes(String(key))) fail("Unsafe object key.")
      if (key === "tenantId" && descriptor.value !== tenantId) fail("Nested tenant mismatch.")
      if (["standing", "admission"].includes(String(key)) && descriptor.value !== "UNADMITTED") fail("Authority escalation forbidden.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished"].includes(String(key)) && descriptor.value !== false) fail("Authority escalation forbidden.")
      visit(descriptor.value, depth + 1)
    }
    seen.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > 58 * 1024) fail("Workflow exceeds retained byte budget.")
}
