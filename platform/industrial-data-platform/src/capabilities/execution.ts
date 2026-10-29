import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { RegisteredTransformation } from "../scaling/contracts"
import type { ComputeJob } from "../scaling/queue"
import { validateCovarianceArtifact, type CovarianceArtifact } from "../scientific/covariance-propagation"
import { CAPABILITY_JOB_CONTRACT, capabilityDefinition, capabilityImplementation, COVARIANCE_CAPABILITY, registeredCapabilitySpec } from "./catalog"
import { capabilityProfile, nativeTransformationForCapability, parseCapabilitySemantics, validateNativeCapabilitySemantics, type CapabilitySemantics } from "./profiles"
import { computeRequestProfile } from "../pilot/catalog-request-profile"
import { validateDocumentedSemantics } from "./documented-profiles"
import { validateLegacyCapabilitySemantics } from "./legacy-profiles"
import { prepareCapabilitySettlement } from "./legacy-settlement"

export const CAPABILITY_MARKER = "_capability"
export const MAX_CAPABILITY_REQUEST_BYTES = 16 * 1024
export const MAX_CAPABILITY_METADATA_BYTES = 4 * 1024

export type CapabilityJobRequest = {
  contract: typeof CAPABILITY_JOB_CONTRACT
  tenantId: string
  capability: { id: string; version: string; definitionDigest: string }
  implementation: { id: string; version: string; bindingDigest: string; runtime: string; specDigest: string }
  requestEvidence: { observationId: string; observationDigest: string; objectKey: string }
  sourceEvidence: { observationId: string; observationDigest: string; objectKey: string }[]
  semantics: CapabilitySemantics
  budget: { cpuMillis: number; memoryMiB: number; timeoutMs: number; gpuCount: 0 }
  deadline: string
  idempotencyKey: string
  metadata: Record<string, unknown>
  metadataDigest: string
}
export type CapabilityJobBinding = { contract: "capability.job-binding.v1"; request: CapabilityJobRequest; requestDigest: string }

/** Parses only identifiers, content addresses and bounded metadata. No code, command, URL, path, image or inline arrays enter this interface. */
export function parseCapabilityJobRequest(value: unknown, tenantId: string): CapabilityJobRequest {
  boundedJson(value, MAX_CAPABILITY_REQUEST_BYTES)
  const request = object(value)
  exact(request, ["contract", "tenantId", "capability", "implementation", "requestEvidence", "sourceEvidence", "semantics", "budget", "deadline", "idempotencyKey", "metadata", "metadataDigest"])
  if (request.contract !== CAPABILITY_JOB_CONTRACT || request.tenantId !== tenantId) fail("tenant", "A capability request must match the authenticated tenant.", 403)
  identity(request.tenantId); identity(request.idempotencyKey)
  const capability = object(request.capability), implementation = object(request.implementation)
  exact(capability, ["id", "version", "definitionDigest"])
  exact(implementation, ["id", "version", "bindingDigest", "runtime", "specDigest"])
  identity(capability.id); identity(capability.version); digest(capability.definitionDigest)
  identity(implementation.id); identity(implementation.version); digest(implementation.bindingDigest); digest(implementation.specDigest)
  if (!["node", "python", "rust", "julia"].includes(String(implementation.runtime))) fail("implementation", "The runtime must be an existing approved runtime kind.")
  reference(request.requestEvidence)
  const settlement = capability.id === "decision.settlement-capture"
  if (!Array.isArray(request.sourceEvidence) || (settlement ? request.sourceEvidence.length !== 0 : request.sourceEvidence.length < 1 || request.sourceEvidence.length > 64)) fail("references", "Capability sources require a bounded nonempty set, except settlement whose sources are exclusively retained inside its decision envelope.")
  const sources = request.sourceEvidence.map(reference)
  if (new Set(sources.map(s => s.observationId)).size !== sources.length || sources.some(s => s.observationId === object(request.requestEvidence).observationId)) fail("references", "Request and source custody must use distinct nonrepeating identities.")
  parseCapabilitySemantics(request.semantics)
  const budget = object(request.budget)
  exact(budget, ["cpuMillis", "memoryMiB", "timeoutMs", "gpuCount"])
  for (const key of ["cpuMillis", "memoryMiB", "timeoutMs"]) if (!Number.isSafeInteger(budget[key]) || Number(budget[key]) < 1) fail("budget", "Resource budgets must be positive safe integers.")
  if (budget.gpuCount !== 0) fail("budget", "This capability profile has no GPU authorization.")
  if (typeof request.deadline !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(request.deadline)
    || !Number.isFinite(Date.parse(request.deadline)) || new Date(request.deadline).toISOString() !== request.deadline) fail("deadline", "Deadline must be an exact UTC instant.")
  boundedJson(request.metadata, MAX_CAPABILITY_METADATA_BYTES)
  object(request.metadata); digest(request.metadataDigest)
  if (hashCanonical(request.metadata) !== request.metadataDigest) fail("metadata", "Metadata digest must match the exact bounded JSON metadata.")
  return structuredClone(request) as unknown as CapabilityJobRequest
}

export function validateCapabilitySelection(request: CapabilityJobRequest, spec: RegisteredTransformation): void {
  const registered = registeredCapabilitySpec(spec)
  if (registered.specDigest !== spec.specDigest) fail("binding", "The registered runtime specification has an invalid digest.")
  const definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec)
  if (request.capability.id !== definition.id || request.capability.version !== definition.version || request.capability.definitionDigest !== definition.definitionDigest) fail("binding", "Capability definition is unknown or stale.")
  if (request.implementation.id !== implementation.id || request.implementation.version !== implementation.version
    || request.implementation.bindingDigest !== implementation.bindingDigest || request.implementation.specDigest !== spec.specDigest
    || request.implementation.runtime !== spec.runtime) fail("binding", "Implementation/runtime binding is unknown or stale.")
  if (!capabilityProfile(spec.id) || definition.capabilitySubmission === "REJECT_UNRESOLVED_PROFILE") fail("qualification", "This capability has no qualified submission adapter; unknown semantics remain unresolved.")
  const budget = request.budget, required = spec.resources
  if (budget.cpuMillis < required.cpuMillis || budget.memoryMiB < required.memoryMiB || budget.timeoutMs < required.timeoutMs || required.gpuCount !== 0) fail("budget", "The pinned implementation exceeds the requested resource budget.")
}

export function validateCapabilitySemantics(request: CapabilityJobRequest, payload: Record<string, unknown>): void {
  if (validateDocumentedSemantics(request.capability.id, request.semantics, payload, request.tenantId)) return
  if (validateLegacyCapabilitySemantics(request.capability.id, request.semantics, payload, request.tenantId)) return
  if (request.capability.id === "logistics.shipment-state" || request.capability.id === "logistics.financial-reconciliation") {
    const s = request.semantics, shipment = request.capability.id === "logistics.shipment-state", data = object(payload.data)
    if (s.scope !== (shipment ? "DECLARED_SHIPMENT_EVENTS" : "DECLARED_FINANCIAL_CLAIMS") || payload.contract !== `${request.capability.id}.request.v1` || payload.tenantId !== request.tenantId) fail("semantics", "Operational claim scope, schema and tenant must match the retained request.")
    if (s.scope !== "DECLARED_SHIPMENT_EVENTS" && s.scope !== "DECLARED_FINANCIAL_CLAIMS") fail("semantics", "Operational claim profile required.")
    if (s.unit !== (shipment ? "UTC-ISO8601-ms" : `${String(data.currency)}-cent`)) fail("semantics", "Retained operational units must match the selected profile.")
    return
  }
  if (["simulation.finite-game", "simulation.policy-replay", "logistics.economic-scenario"].includes(request.capability.id)) {
    const s = request.semantics, replay = request.capability.id === "simulation.policy-replay", linked = request.capability.id === "logistics.economic-scenario"
    const expectedScope = linked ? "LINKED_MOLDING_GAME" : replay ? "DECLARED_POLICY_REPLAY" : "DECLARED_FINITE_GAME"
    if (s.scope !== expectedScope || payload.contract !== `${request.capability.id}.request.v1` || payload.tenantId !== request.tenantId) fail("semantics", "Economic capability scope, schema and tenant must match the retained request.")
    // The operational boundary independently validates complete bounded data.
    const outer = object(payload.data), data = linked ? object(object(outer.game).data) : outer, game = replay ? object(data.game) : data
    if (s.scope !== "DECLARED_FINITE_GAME" && s.scope !== "DECLARED_POLICY_REPLAY" && s.scope !== "LINKED_MOLDING_GAME") fail("semantics", "Economic profile required.")
    if (!Array.isArray(data.actors) || canonical(data.actors.map(a => object(a).id)) !== canonical(s.actorOrder) || game.costUnit !== s.costUnit) fail("semantics", "Retained economic actor axes and minimized cost units must match the selected profile.")
    return
  }
  const nativeTransformation = nativeTransformationForCapability(request.capability.id)
  if (nativeTransformation) {
    validateNativeCapabilitySemantics(nativeTransformation, request.semantics, payload, request.tenantId)
    return
  }
  if (request.capability.id !== COVARIANCE_CAPABILITY || request.semantics.scope !== "ABSTRACT_LINEAR_ALGEBRA") fail("semantics", "Selected capability and explicit semantic profile must match.")
  const input = object(payload.input), output = object(payload.output), semantics = request.semantics
  validateCovarianceArtifact(input as unknown as CovarianceArtifact)
  if (payload.contract !== "governed-covariance-propagation.request.v1" || payload.tenantId !== request.tenantId
    || canonical(input.units) !== canonical(semantics.inputUnits) || canonical(output.units) !== canonical(semantics.outputUnits)
    || input.frame !== semantics.inputFrame || input.basis !== semantics.inputBasis || output.frame !== semantics.outputFrame || output.basis !== semantics.outputBasis) {
    fail("semantics", "Retained input must match the exact schema, tenant, ordered units, frame and basis; labels do not imply physical semantics.")
  }
}

/** Checked before every leased attempt, including cache/retry handlers. Legacy jobs pass through unchanged. */
export function capabilityAttemptTimeout(job: ComputeJob, spec: RegisteredTransformation, now = new Date()): number {
  const binding = capabilityJobBinding(job)
  if (!binding) return spec.resources.timeoutMs
  const request = parseCapabilityJobRequest(binding.request, job.tenantId)
  validateCapabilitySelection(request, spec)
  if (job.contractId !== spec.id || job.contractVersion !== spec.version || job.idempotencyKey !== request.idempotencyKey
    || binding.requestDigest !== hashCanonical(request)) fail("binding", "Leased capability identity or immutable request digest changed.")
  const { [CAPABILITY_MARKER]: ignored, ...payload } = object(job.payload)
  void ignored
  const retainedObservationDigest = `sha256:${hashCanonical({ id: request.requestEvidence.observationId, contract: "pilot.capability-request.v1", tenantId: job.tenantId, request: payload })}`
  const sourceEvidence = [...request.sourceEvidence].sort((a, b) => a.observationId.localeCompare(b.observationId))
  const inputObservationIds = spec.id === "decision.settlement-capture"
    ? prepareCapabilitySettlement(payload, job.tenantId, request.idempotencyKey).inputObservationIds
    : sourceEvidence.map(source => source.observationId)
  const requestEvidence = computeRequestProfile(spec.id, spec.inputSchema).requiresRequestEvidence ? { requestEvidence: request.requestEvidence } : {}
  if (request.requestEvidence.observationDigest !== retainedObservationDigest
    || hashCanonical({ payload: job.payload, sourceEvidence, ...requestEvidence }) !== job.inputDigest
    || hashCanonical({ tenantBound: true, sourceEvidence, ...requestEvidence }) !== job.parameterDigest
    || canonical([...job.inputObservationIds].sort()) !== canonical([...inputObservationIds].sort())) {
    fail("binding", "Leased input, metadata, source custody or parameter digest changed from the immutable capability request.")
  }
  validateCapabilitySemantics(request, payload)
  const remaining = Date.parse(request.deadline) - now.getTime()
  if (remaining < 1 || remaining > 86_400_000) fail("deadline", "Capability deadline is expired or outside the bounded one-day execution horizon.")
  return Math.min(remaining, spec.resources.timeoutMs)
}

export function capabilityJobBinding(job: Pick<ComputeJob, "payload">): CapabilityJobBinding | null {
  if (!job.payload || typeof job.payload !== "object" || Array.isArray(job.payload) || !Object.hasOwn(job.payload, CAPABILITY_MARKER)) return null
  const binding = object(object(job.payload)[CAPABILITY_MARKER])
  exact(binding, ["contract", "request", "requestDigest"])
  if (binding.contract !== "capability.job-binding.v1") fail("binding", "Capability job binding has an unknown contract.")
  digest(binding.requestDigest)
  return binding as unknown as CapabilityJobBinding
}

/** Runtime kernels keep their existing input schemas. The durable leased payload retains the full binding. */
export function projectCapabilityKernelJob(job: ComputeJob, spec: RegisteredTransformation): ComputeJob {
  if (!capabilityJobBinding(job)) return job
  capabilityAttemptTimeout(job, spec)
  const payload = { ...object(job.payload) }
  delete payload[CAPABILITY_MARKER]
  return { ...job, payload }
}

/** Additive tenant-protected read projection. Current job state is not a durable history of attempt outcomes. */
export function capabilityJobView(job: ComputeJob) {
  const binding = capabilityJobBinding(job)
  if (!binding) return null
  const request = parseCapabilityJobRequest(binding.request, job.tenantId)
  if (binding.requestDigest !== hashCanonical(request)) fail("binding", "The retained capability request digest is stale.")
  return {
    contract: "capability.job-view.v1", capability: request.capability, implementation: request.implementation,
    requestDigest: binding.requestDigest, metadataDigest: request.metadataDigest, deadline: request.deadline,
    scope: request.semantics.scope, semantics: request.semantics, sourceRights: "UNRESOLVED", domainQualification: "UNRESOLVED", fieldQualification: "UNRESOLVED",
    independentValidation: "NOT_ESTABLISHED", measurementSupportEstablished: false, admission: "UNADMITTED", physicalActionAuthorized: false,
    currentExecutionState: job.state,
  } as const
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape", "Capability values must be plain JSON records.")
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) fail("shape", "Capability envelopes accept only their exact versioned fields.")
}
function identity(value: unknown): void { if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(value)) fail("identity", "Expected a bounded registered identity.") }
function digest(value: unknown): void { if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("digest", "Expected an exact SHA-256 identity.") }
function reference(value: unknown) {
  const ref = object(value)
  exact(ref, ["observationId", "observationDigest", "objectKey"])
  identity(ref.observationId)
  if (typeof ref.observationDigest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(ref.observationDigest)
    || ref.objectKey !== `observations/by-digest/${ref.observationDigest.slice(7)}.json`) fail("references", "Inputs must use retained content-addressed observation references, never a URL or filesystem path.")
  return ref as { observationId: string; observationDigest: string; objectKey: string }
}
function boundedJson(value: unknown, maxBytes: number): void {
  let nodes = 0
  function visit(current: unknown, depth: number): void {
    if (++nodes > 4096 || depth > 24) fail("bounds", "Capability metadata exceeds its structural bound.", 413)
    if (current === null || typeof current === "boolean" || typeof current === "string") return
    if (typeof current === "number" && Number.isFinite(current)) return
    if (Array.isArray(current)) { current.forEach(item => visit(item, depth + 1)); return }
    const row = object(current)
    for (const [key, item] of Object.entries(row)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) fail("shape", "Reserved JSON keys are rejected.")
      visit(item, depth + 1)
    }
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value), "utf8") > maxBytes) fail("bounds", "Capability envelope exceeds its byte bound; retain large arrays as artifacts.", 413)
}
function fail(code: string, message: string, status = 409): never { throw new FoundationError(`capability-${code}`, message, status) }
