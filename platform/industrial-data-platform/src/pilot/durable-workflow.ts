import { CORRIDOR_WORKFLOW, validateCorridorDefinition, type CorridorDefinition, type CorridorIndex } from "./corridor-workflow"
import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { CalibrationAffineRequest, MeasurementInstrumentationReceipt } from "../scientific/measurement-instrumentation"
import { MEASUREMENT_TRANSFORMATIONS } from "../scientific/measurement-instrumentation"
import { ESTIMATION_TRANSFORMATIONS } from "../scientific/estimation-instrumentation"
import { createRetainedObservationEnvelope, retainedObservationReferences } from "./governed-compute"
import type { PilotPrincipal } from "./auth"

export const MASS_WORKFLOW = "calibrated-mass.v1" as const
export const WORKFLOW_STEPS = [
  { name: "calibrate", id: "measurement.calibration-affine", ...MEASUREMENT_TRANSFORMATIONS["measurement.calibration-affine"] },
  { name: "estimate", id: "estimation.linear-gaussian", ...ESTIMATION_TRANSFORMATIONS["estimation.linear-gaussian"] },
] as const
export type WorkflowReference = { observationId: string; observationDigest: string }
export type WorkflowSemantics = { quantity?: string | null; unit?: string | null; frame?: string | null; clock?: string | null; timeS?: number | null }
export type MassWorkflowDefinition = {
  contract: "pilot.durable-workflow-definition.v1"; workflow: typeof MASS_WORKFLOW; planId: string; enabled: boolean; controllerServiceId: string
  calibration: CalibrationAffineRequest | null
  measurementSemantics: WorkflowSemantics
  model: { id: string; version?: string | null; state: WorkflowSemantics; prior: { mean?: number | null; variance?: number | null; timeS?: number | null }; processVariance?: number | null; noisePolicy?: "declared-independent" | "unknown" | null }
  bounds: { maxLeaseAttempts: number; maxResumes: number; maxDurationMs: number }
  sourceEvidence: WorkflowReference[]
}
export type WorkflowLease = { runId: string; revision: number; attempt: number; leaseToken: string }
export type WorkflowDefinition = MassWorkflowDefinition | CorridorDefinition
export type WorkflowStep<I extends number = 0 | 1> = {
  index: I; generation: number; stage: "ENQUEUED" | "COMPLETED" | "FAILED"
  body: { jobId: string; request: WorkflowReference; sourceEvidence: WorkflowReference[]; payloadDigest: string; inputDigest: string; outputDigest?: string; derived?: WorkflowReference; scientificStatus?: string; handoffStatus?: string | null; errorCode?: string }
}
export type WorkflowRunState = "queued" | "leased" | "succeeded" | "held" | "failed" | "cancelled"
export type WorkflowRunView<D extends WorkflowDefinition = MassWorkflowDefinition> = {
  claimed?: boolean; reason?: string; definition: D; definitionDigest: string; declaration: WorkflowReference
  lease: WorkflowLease | null; run: { runId: string; revision: number; attempt: number; generation: number; state: WorkflowRunState; latestOccurrenceDigest: string | null; deadlineAt?: string }
  steps: WorkflowStep<D extends MassWorkflowDefinition ? 0 | 1 : CorridorIndex>[]
}
export type WorkflowHandoff = { contract: "pilot.mass-handoff.v1"; definitionDigest: string; calibrationContentDigest: string | null; status: "READY" | "HELD"; reasons: string[]; correctedValue: number | null; correctedCovariance: number[][] | null; declaredCompatibilitySatisfied: boolean; physicalCompatibilityEstablished: false; measurementSupportEstablished: false; authoritative: false }
export const workflowDigest = (value: unknown) => `sha256:${hashCanonical(value)}`
export function workflowId(value: unknown): string { if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail("identity", "Workflow identities must be bounded tokens."); return value as string }
export function workflowObject(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape", "Workflow input requires a plain JSON object."); return value as Record<string, unknown> }
export function workflowKeys(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  const v = workflowObject(value)
  if (required.some(key => !Object.hasOwn(v, key)) || Object.keys(v).some(key => ![...required, ...optional].includes(key))) fail("shape", "Unknown or missing workflow field.")
  return v
}
export function validateWorkflowDefinition(tenantId: string, value: MassWorkflowDefinition): MassWorkflowDefinition
export function validateWorkflowDefinition(tenantId: string, value: CorridorDefinition): CorridorDefinition
export function validateWorkflowDefinition(tenantId: string, value: unknown): WorkflowDefinition
export function validateWorkflowDefinition(tenantId: string, value: unknown): WorkflowDefinition {
  if(value && typeof value === "object" && (value as Record<string,unknown>).workflow === CORRIDOR_WORKFLOW) return validateCorridorDefinition(tenantId,value)
  // Retention preflight supplies the shared finite JSON/depth/descriptor/size
  // rules without creating storage or executing a numerical calculation.
  createRetainedObservationEnvelope(tenantId, { id: "workflow-definition-preflight", tenantId, definition: value })
  const v = workflowKeys(value, ["contract", "workflow", "planId", "enabled", "controllerServiceId", "calibration", "measurementSemantics", "model", "bounds", "sourceEvidence"])
  if (v.contract !== "pilot.durable-workflow-definition.v1" || v.workflow !== MASS_WORKFLOW || typeof v.enabled !== "boolean") fail("contract", "Only the installed closed workflow contracts are accepted.")
  workflowId(v.planId); workflowId(v.controllerServiceId)
  const sources = retainedObservationReferences(v.sourceEvidence)
  if (!sources.length || sources.length > 16) fail("sources", "A workflow requires one to16 exact retained sources.")
  if (v.calibration !== null) {
    const c = workflowKeys(v.calibration, ["contract", "tenantId", "operationId", "inputObservationIds", "source", "profile", "acquisitionTimeS", "sensorId", "quantity", "inputUnit", "outputUnit", "rawValue", "jointValues", "jointCovariance"])
    if (c.contract !== WORKFLOW_STEPS[0].inputSchema || c.tenantId !== tenantId) fail("calibration", "The calibration input must use the exact local contract and tenant.")
    workflowId(c.operationId)
    if (!Array.isArray(c.inputObservationIds) || !c.inputObservationIds.length || c.inputObservationIds.some(id => !sources.some(ref => ref.observationId === id)) || new Set(c.inputObservationIds).size !== c.inputObservationIds.length) fail("sources", "Calibration lineage must be inside the retained definition sources.")
    const source = workflowKeys(c.source, ["sourceObservationIds", "partial", "conflictsWith"])
    if (typeof source.partial !== "boolean" || !Array.isArray(source.sourceObservationIds) || !Array.isArray(source.conflictsWith)
      || canonical([...new Set([...source.sourceObservationIds, ...source.conflictsWith])].sort()) !== canonical([...c.inputObservationIds].sort())) fail("sources", "Calibration input lineage must exactly equal its source/conflict union.")
  }
  semantics(v.measurementSemantics)
  const model = workflowKeys(v.model, ["id", "state", "prior"], ["version", "processVariance", "noisePolicy"])
  workflowId(model.id); semantics(model.state)
  const prior = workflowKeys(model.prior, [], ["mean", "variance", "timeS"])
  for (const key of ["mean", "variance", "timeS"]) nullableNumber(prior[key])
  nullableNumber(model.processVariance)
  if (model.version !== undefined && model.version !== null && typeof model.version !== "string") fail("model", "Model version is an explicit label or unknown.")
  if (model.noisePolicy !== undefined && model.noisePolicy !== null && !["declared-independent", "unknown"].includes(String(model.noisePolicy))) fail("model", "Unknown noise policy.")
  const bounds = workflowKeys(v.bounds, ["maxLeaseAttempts", "maxResumes", "maxDurationMs"])
  integer(bounds.maxLeaseAttempts, 1, 5); integer(bounds.maxResumes, 0, 3); integer(bounds.maxDurationMs, 5000, 900000)
  if (Buffer.byteLength(canonical(v)) > 32 * 1024) fail("bounds", "The workflow definition exceeds32KiB.", 413)
  return structuredClone(v) as unknown as MassWorkflowDefinition
}
function semantics(value: unknown): void {
  const v = workflowKeys(value, [], ["quantity", "unit", "frame", "clock", "timeS"])
  for (const key of ["quantity", "unit", "frame", "clock"]) if (v[key] !== undefined && v[key] !== null) workflowId(v[key])
  nullableNumber(v.timeS)
}
function nullableNumber(value: unknown): void { if (value !== undefined && value !== null && (typeof value !== "number" || !Number.isFinite(value))) fail("shape", "Known workflow numerical declarations must be finite numbers.") }
function integer(value: unknown, min: number, max: number): void { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) fail("bounds", "Workflow operating bounds exceeded.", 413) }
export function validateWorkflowLease(value: unknown): WorkflowLease {
  const v = workflowKeys(value, ["runId", "revision", "attempt", "leaseToken"])
  workflowId(v.runId); integer(v.revision, 1, 1024); integer(v.attempt, 1, 5)
  if (typeof v.leaseToken !== "string" || !/^[a-f0-9]{64}$/.test(v.leaseToken)) fail("lease", "The exact workflow lease token is required.")
  return v as WorkflowLease
}
export function requireWorkflowController(principal: PilotPrincipal, planId: string): string {
  if (!principal.serviceId || principal.workflowPlanId !== planId) fail("scope", "The controller needs its exact signed workflow_plan scope and service identity.", 403)
  return workflowId(principal.serviceId)
}
export function assessMassHandoff(definition: MassWorkflowDefinition, calibration: MeasurementInstrumentationReceipt | null): WorkflowHandoff {
  const reasons: string[] = [], c = definition.calibration, from = definition.measurementSemantics, to = definition.model.state, model = definition.model
  if (!c || !calibration) reasons.push("calibration-input-or-result-unobserved")
  if (calibration && calibration.status !== "COMPUTED") reasons.push("calibration-result-held")
  for (const key of ["quantity", "unit", "frame", "clock", "timeS"] as const) {
    if (from[key] === undefined || from[key] === null || to[key] === undefined || to[key] === null) reasons.push(`${key}-semantics-unobserved`)
    else if (from[key] !== to[key]) reasons.push(`${key}-semantics-mismatch`)
  }
  if (from.quantity != null && from.quantity !== "mass" || to.quantity != null && to.quantity !== "mass" || c && c.quantity !== "mass") reasons.push("quantity-not-mass")
  if (from.unit != null && from.unit !== "kg" || to.unit != null && to.unit !== "kg" || c && c.outputUnit !== "kg") reasons.push("unit-not-kg")
  if (c && from.timeS != null && c.acquisitionTimeS !== from.timeS) reasons.push("calibration-nominal-time-mismatch")
  if (model.version !== "fixed-scalar-mass.v1") reasons.push("model-version-unknown-or-unsupported")
  if (model.prior.mean == null || model.prior.variance == null || model.prior.timeS == null) reasons.push("prior-mean-covariance-or-time-unobserved")
  if (model.prior.variance != null && model.prior.variance < 0) reasons.push("prior-covariance-negative")
  if (model.prior.timeS != null && to.timeS != null && model.prior.timeS >= to.timeS) reasons.push("model-clock-does-not-advance")
  if (model.processVariance !== 0) reasons.push(model.processVariance == null ? "process-covariance-unobserved" : "process-model-not-fixed-stationary")
  if (model.noisePolicy !== "declared-independent") reasons.push("prior-measurement-independence-unobserved")
  const result = calibration?.result, value = result?.correctedValue, covariance = result?.correctedCovariance
  if (typeof value !== "number" || !Number.isFinite(value)) reasons.push("corrected-value-unobserved")
  const validCovariance = Array.isArray(covariance) && covariance.length === 1 && Array.isArray(covariance[0]) && covariance[0].length === 1 && typeof covariance[0][0] === "number" && Number.isFinite(covariance[0][0])
  if (!validCovariance) reasons.push("calibrated-covariance-unobserved")
  else if ((covariance as number[][])[0][0] <= 0) reasons.push("measurement-covariance-not-supported-by-gaussian-contract")
  if (result && result.outputUnit !== "kg") reasons.push("calibration-receipt-unit-mismatch")
  const unique = [...new Set(reasons)]
  return { contract: "pilot.mass-handoff.v1", definitionDigest: workflowDigest(definition), calibrationContentDigest: calibration?.contentDigest ?? null, status: unique.length ? "HELD" : "READY", reasons: unique,
    correctedValue: typeof value === "number" && Number.isFinite(value) ? value : null,
    correctedCovariance: validCovariance ? structuredClone(covariance) as number[][] : null,
    declaredCompatibilitySatisfied: unique.length === 0, physicalCompatibilityEstablished: false, measurementSupportEstablished: false, authoritative: false }
}
export function estimationFromHandoff(tenantId: string, definition: MassWorkflowDefinition, handoff: WorkflowHandoff, sourceIds: string[]): Record<string, unknown> {
  if (handoff.definitionDigest !== workflowDigest(definition) || handoff.reasons.length !== 0 || !handoff.declaredCompatibilitySatisfied || handoff.status !== "READY" || handoff.correctedValue === null || !handoff.correctedCovariance) fail("held", "Unknown or incompatible semantics cannot produce an estimation request.")
  const model = definition.model, state = model.state
  return { contract: WORKFLOW_STEPS[1].inputSchema, tenantId, inputObservationIds: [...sourceIds].sort(), modelId: model.id,
    coordinates: { frame: state.frame, names: ["mass"], units: ["kg"] },
    prior: { mean: [model.prior.mean], covariance: [[model.prior.variance]], time: model.prior.timeS, clockFrame: state.clock },
    transition: [[1]], processCovariance: [[0]], predictionTime: state.timeS,
    measurement: { values: [handoff.correctedValue], covariance: structuredClone(handoff.correctedCovariance), time: state.timeS, clockFrame: state.clock, coordinates: { frame: state.frame, names: ["mass"], units: ["kg"] } },
    observationMatrix: [[1]], noisePolicy: "declared-independent" }
}
export function validateWorkflowChild(index: 0 | 1, tenantId: string, payload: Record<string, unknown>, raw: unknown): Record<string, unknown> {
  const value = workflowObject(raw), spec = WORKFLOW_STEPS[index], { contentDigest, ...body } = value
  if (value.contract !== spec.outputSchema || value.tenantId !== tenantId || value.inputDigest !== workflowDigest(payload) || contentDigest !== workflowDigest(body)
    || value.standing !== "UNADMITTED" || value.authoritative !== false || value.executionAuthorized !== false || value.measurementSupportEstablished !== false
    || value.sourceLinkage !== "DECLARED_REFERENCES" || canonical(value.sourceObservationIds) !== canonical([...(payload.inputObservationIds as string[])].sort())
    || (index === 0 ? value.methodVersion : value.operationVersion) !== spec.version) fail("child-contract", "The child receipt differs from its exact payload, method or authority binding.")
  const result = workflowObject(value.result)
  if (index === 0) {
    if (!Array.isArray(value.reasons) || !["COMPUTED", "HELD"].includes(String(value.status)) || canonical(result.profile) !== canonical(payload.profile)
      || canonical(result.rawValue) !== canonical(payload.rawValue) || canonical(result.jointValues) !== canonical(payload.jointValues)
      || canonical(result.jointCovariance) !== canonical(payload.jointCovariance) || result.outputUnit !== payload.outputUnit) fail("child-contract", "The calibration receipt does not preserve its raw/profile/covariance input.")
  } else {
    const mean = result.posteriorMean, covariance = result.posteriorCovariance, measurement = workflowObject(payload.measurement), prior = workflowObject(payload.prior)
    if (result.status !== "COMPUTED" || result.method !== "linear-gaussian-predict-joseph-update" || !Array.isArray(mean) || mean.length !== 1 || typeof mean[0] !== "number" || !Number.isFinite(mean[0])
      || !Array.isArray(covariance) || covariance.length !== 1 || !Array.isArray(covariance[0]) || covariance[0].length !== 1 || typeof covariance[0][0] !== "number" || !Number.isFinite(covariance[0][0]) || covariance[0][0] < 0
      || canonical(value.coordinates) !== canonical(payload.coordinates) || canonical(result.measurementCoordinates) !== canonical(measurement.coordinates) || result.time !== payload.predictionTime || result.clockFrame !== prior.clockFrame) fail("child-contract", "The estimation receipt does not establish its exact scalar result and frame/time binding.")
  }
  return value
}
export function workflowRequestIdentity(runId: string, step: 0 | 1, generation: number): { requestId: string; idempotencyKey: string } {
  workflowId(runId); integer(generation, 0, 3)
  const name = WORKFLOW_STEPS[step].name, key = hashCanonical({ runId, name, generation })
  return { requestId: `workflow-request-${key}`, idempotencyKey: `workflow-${key}` }
}
export function fail(code: string, message: string, http = 409): never { throw new FoundationError(`workflow-${code}`, message, http) }

export function workflowReferences(values:WorkflowReference[]):WorkflowReference[] {
  const byId=new Map<string,WorkflowReference>()
  for(const raw of values){const ref=retainedObservationReferences([raw])[0]!,value={observationId:ref.observationId,observationDigest:ref.observationDigest},prior=byId.get(ref.observationId);if(prior&&prior.observationDigest!==ref.observationDigest)fail("sources","A workflow source identity has conflicting digests.");byId.set(ref.observationId,value)}
  return [...byId.values()].sort((a,b)=>a.observationId<b.observationId?-1:a.observationId>b.observationId?1:0)
}
export function workflowCalibrationPayload(definition:MassWorkflowDefinition,declaration:WorkflowReference):Record<string,unknown>|null {
  if(!definition.calibration)return null
  const payload=structuredClone(definition.calibration),ids=[...new Set([...payload.inputObservationIds,declaration.observationId])].sort()
  payload.inputObservationIds=ids;payload.source.sourceObservationIds=[...new Set([...payload.source.sourceObservationIds,declaration.observationId])].sort()
  return payload as unknown as Record<string,unknown>
}
