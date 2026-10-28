import { projectWorkflowKernelJob } from "./workflow-compute-binding"
import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { acceptJuliaCorridorDelay, acceptRustSpatialView, acceptStacAdapterResult } from "../decision/native-bridge"
import { projectVolumeCost } from "../decision/nonlinear-cost"
import { buildSpatialIndex, type Bounds, type SpatialIndexItem } from "../decision/spatial-index"
import { captureOperationalSettlement, type OperationalSettlement } from "../decision/settlement"
import { registerCorrelatedRigid } from "../scientific/correlated-registration"
import { reconcileAffineState } from "../scientific/affine-reconciliation"
import { covarianceArtifactDigest, propagateCovariance, validateCovarianceArtifact } from "../scientific/covariance-propagation"
import { replayRecordedMultimodal } from "../scientific/recorded-replay"
import { assessKernelEligibility, retrieveSystemSubgraph, validateSystemGraph, type GraphRetrievalQuery, type KernelBinding, type SystemGraph } from "../scientific/system-graph"
import type { DecisionCase } from "../decision/workflow"
import type { ComputeJob } from "../scaling/queue"
import type { RegisteredTransformation, RuntimeKind } from "../scaling/contracts"
import { validateRetainedDecisionEnvelope } from "./governed-compute"
import { runTerminableJsonProcess } from "./node-kernel-process"
import { executeOperationsTransformation, isOperationsTransformation, OPERATIONS_TRANSFORMATIONS, validateOperationsOutput } from "./operations-compute"
import { parseStrictJson } from "./strict-json"
import { projectCatalogKernelJob } from "./catalog-request-profile"
import { projectCapabilityKernelJob } from "../capabilities/execution"
import { executeJuliaCovariance, JULIA_COVARIANCE_ID, JULIA_COVARIANCE_VERSION, validateJuliaCovarianceEvidence, validateJuliaCovarianceReceipt } from "./julia-covariance"
import type { TransformationOutput } from "./node-kernel-process"

export async function executeTransformation(job: ComputeJob, spec: RegisteredTransformation, signal: AbortSignal): Promise<TransformationOutput> {
  const kernelJob = projectCatalogKernelJob(projectCapabilityKernelJob(projectWorkflowKernelJob(job, spec), spec))
  if (spec.id === JULIA_COVARIANCE_ID) {
    const executed = await executeJuliaCovariance(kernelJob, spec, signal)
    const value = validateTransformationOutput(job, spec, executed.value)
    return { value, ...outputIdentifiers(spec, value), implementationEvidence: executed.implementationEvidence }
  }
  const emitted = spec.runtime === "node"
    ? executeNodeTransformation(kernelJob, spec)
    : await runProcess(command(spec.runtime), kernelJob.payload, signal, spec.runtime === "julia" ? "canonical.v1" : undefined)
  const value = validateTransformationOutput(job, spec, emitted)
  if (Buffer.byteLength(canonical(value), "utf8") > 8 * 1024 * 1024) {
    throw new FoundationError("worker-output-limit", "The transformation exceeded the 8 MiB output boundary.")
  }
  return { value, ...outputIdentifiers(spec, value) }
}

/** Revalidates an executor response inside the credential-bearing supervisor. */
export function validateTransformationResult(
  job: ComputeJob,
  spec: RegisteredTransformation,
  result: TransformationOutput,
): TransformationOutput {
  const value = validateTransformationOutput(job, spec, result.value)
  const expected = outputIdentifiers(spec, value)
  if (canonical(expected.observationIds) !== canonical(result.observationIds)
    || canonical(expected.artifactIds) !== canonical(result.artifactIds)) {
    throw new FoundationError("worker-output-contract", "The executor's output identities differ from the validated transformation contract.")
  }
  const implementationEvidence = spec.id === JULIA_COVARIANCE_ID
    ? validateJuliaCovarianceEvidence(projectCapabilityKernelJob(projectWorkflowKernelJob(job, spec), spec), spec, value, result.implementationEvidence) : undefined
  if (spec.id !== JULIA_COVARIANCE_ID && result.implementationEvidence !== undefined) throw new FoundationError("worker-output-contract", "This implementation cannot supply optional Julia covariance evidence.")
  return { value, observationIds: [...expected.observationIds], artifactIds: [...expected.artifactIds], ...(implementationEvidence ? { implementationEvidence } : {}) }
}

type OutputDeclaration = {
  version: string
  runtime: RuntimeKind
  schema: string
}

const OUTPUT_DECLARATIONS: Readonly<Record<string, OutputDeclaration>> = {
  ...Object.fromEntries(Object.entries(OPERATIONS_TRANSFORMATIONS).map(([id, item]) => [id, { version: item.version, runtime: "node", schema: item.outputSchema }])),
  "adapter.stac.pydantic": { version: "1.0.0", runtime: "python", schema: "decision.observation.v2" },
  "spatial.rtree": { version: "spatial.rtree.v1", runtime: "rust", schema: "spatial.rtree.v1" },
  "projection.corridor-delay.julia": { version: "projection.corridor-delay.julia.v1", runtime: "julia", schema: "decision.observation.v2" },
  "cost.volume-breakpoint": { version: "cost.volume-breakpoint.v1", runtime: "node", schema: "cost.volume-breakpoint.v1" },
  "registration.rigid-correlated": { version: "registration.rigid-correlated.v1", runtime: "node", schema: "registration.rigid-correlated.v1" },
  "replay.recorded-multimodal": { version: "replay.recorded-multimodal.v1", runtime: "node", schema: "replay.recorded-multimodal.v1" },
  "uncertainty.covariance-propagate": { version: "uncertainty.covariance-propagate.v1", runtime: "node", schema: "governed-covariance-propagation.receipt.v1" },
  [JULIA_COVARIANCE_ID]: { version: JULIA_COVARIANCE_VERSION, runtime: "julia", schema: "governed-covariance-propagation.receipt.v1" },
  "reconciliation.affine-exact": { version: "reconciliation.affine-exact.v1", runtime: "node", schema: "governed-affine-reconciliation.receipt.v1" },
  "graph.retrieve-bounded": { version: "graph.retrieve-bounded.v1", runtime: "node", schema: "governed-system-graph.retrieval.v1" },
  "graph.kernel-eligibility": { version: "graph.kernel-eligibility.v1", runtime: "node", schema: "governed-kernel-eligibility.v1" },
  "decision.settlement-capture": { version: "decision.settlement-capture.v1", runtime: "node", schema: "decision.operational-settlement.v1" },
}

/**
 * Applies the catalogued output boundary before an identifier can be classified
 * or any bytes can be retained. Native processes are untrusted JSON producers;
 * Node handlers pass through the same explicit contract boundary.
 */
export function validateTransformationOutput(job: ComputeJob, spec: RegisteredTransformation, emitted: unknown): unknown {
  job = projectCatalogKernelJob(projectCapabilityKernelJob(projectWorkflowKernelJob(job, spec), spec))
  const declaration = OUTPUT_DECLARATIONS[spec.id]
  if (!declaration
    || declaration.version !== spec.version
    || declaration.runtime !== spec.runtime
    || declaration.schema !== spec.outputSchema
    || spec.outputAdmission !== "UNADMITTED") {
    throw new FoundationError("worker-output-contract", `Transformation ${spec.id}@${spec.version} has no matching runtime output validator.`)
  }
  if (Buffer.byteLength(canonical(emitted), "utf8") > 8 * 1024 * 1024) {
    throw new FoundationError("worker-output-limit", "The transformation exceeded the 8 MiB output boundary.")
  }
  if (spec.id === JULIA_COVARIANCE_ID) return validateJuliaCovarianceReceipt(job, emitted)
  if (spec.runtime === "python") {
    const accepted = acceptStacAdapterResult(emitted)
    bindPythonOutput(job, spec, accepted as unknown as Record<string, unknown>)
    return accepted
  }
  if (spec.runtime === "rust") {
    const accepted = acceptRustSpatialView(emitted)
    bindRustOutput(job, spec, accepted as unknown as Record<string, unknown>)
    return accepted
  }
  if (spec.runtime === "julia") {
    const accepted = acceptJuliaCorridorDelay(emitted)
    bindJuliaOutput(job, spec, accepted as unknown as Record<string, unknown>)
    return accepted
  }
  return validateNodeOutput(job, spec, emitted)
}

function executeNodeTransformation(job: ComputeJob, spec: RegisteredTransformation): unknown {
  if (isOperationsTransformation(spec.id)) return executeOperationsTransformation(spec.id, job.payload, job.tenantId)
  if (spec.id === "cost.volume-breakpoint") return projectVolumeCost(job.payload as Parameters<typeof projectVolumeCost>[0])
  if (spec.id === "registration.rigid-correlated") return registerCorrelatedRigid(job.payload as Parameters<typeof registerCorrelatedRigid>[0])
  if (spec.id === "replay.recorded-multimodal") return replayRecordedMultimodal(job.payload as Parameters<typeof replayRecordedMultimodal>[0])
  if (spec.id === "uncertainty.covariance-propagate") return propagateCovariance(job.payload as Parameters<typeof propagateCovariance>[0])
  if (spec.id === "reconciliation.affine-exact") return reconcileAffineState(job.payload as Parameters<typeof reconcileAffineState>[0])
  if (spec.id === "graph.retrieve-bounded") {
    const payload = governedPayload(job)
    return retrieveSystemSubgraph(payload.graph as SystemGraph, payload.query as GraphRetrievalQuery)
  }
  if (spec.id === "graph.kernel-eligibility") {
    const payload = governedPayload(job)
    return assessKernelEligibility(payload.graph as SystemGraph, payload.binding as KernelBinding)
  }
  if (spec.id === "decision.settlement-capture") {
    const payload = governedPayload(job)
    const envelope = validateRetainedDecisionEnvelope(payload.decisionEnvelope, job.tenantId)
    return captureOperationalSettlement(envelope.tenantId, envelope.decision as DecisionCase, payload.settlement as OperationalSettlement)
  }
  throw new FoundationError("worker-handler-missing", `No Node transformation handler is registered for ${spec.id}@${spec.version}.`)
}

function governedPayload(job: ComputeJob): Record<string, unknown> {
  if (!job.payload || typeof job.payload !== "object" || Array.isArray(job.payload) || Object.getPrototypeOf(job.payload) !== Object.prototype) {
    throw new FoundationError("worker-payload", "The governed transformation payload must be a plain object.")
  }
  const payload = job.payload as Record<string, unknown>
  if (payload.tenantId !== job.tenantId) throw new FoundationError("worker-tenant", "The governed transformation payload does not match its leased tenant.", 403)
  return payload
}

function command(runtime: Exclude<RuntimeKind, "node">): { file: string; args: string[] } {
  if (runtime === "python") return { file: process.env.PILOT_PYTHON_BIN || "python3", args: ["python/stac_observation.py"] }
  if (runtime === "rust") return { file: process.env.PILOT_RUST_BIN || "rust/spatial-index/target/release/evidence-spatial-index", args: [] }
  return { file: process.env.PILOT_JULIA_BIN || "julia", args: ["--startup-file=no", "--project=julia", "julia/corridor_delay.jl"] }
}

async function runProcess(command: { file: string; args: string[] }, input: unknown, signal: AbortSignal, inputEncoding?: "canonical.v1"): Promise<unknown> {
  return runTerminableJsonProcess({ ...command, input, signal, inputEncoding, cwd: process.cwd() })
}

function bindPythonOutput(job: ComputeJob, spec: RegisteredTransformation, accepted: Record<string, unknown>): void {
  const input = outputRecord(job.payload)
  const feature = outputRecord(input.feature)
  const adapter = outputRecord(accepted.adapter)
  const observation = outputRecord(accepted.observation)
  const featureId = boundedId(feature.id) ? feature.id : null
  if (!featureId || adapter.version !== spec.version || adapter.libraryVersion !== spec.libraries.pydantic
    || observation.contractVersion !== spec.outputSchema || observation.id !== `obs-stac-${featureId}`
    || observation.acquisitionId !== input.acquisitionId || observation.receiptTime !== input.receivedAt
    || typeof input.sourceDigest !== "string" || observation.digest !== input.sourceDigest.toLowerCase()
    || !Array.isArray(observation.distributors) || observation.distributors.length !== 1 || observation.distributors[0] !== input.sourceUrl) {
    refuseOutput(spec, "is not bound to its STAC request or locked adapter version")
  }
  const bbox = feature.bbox
  const spatial = accepted.spatialIndexItem
  if (bbox == null) {
    if (spatial !== null) refuseOutput(spec, "invented a spatial item without a source bounding box")
  } else if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((item) => typeof item === "number" && Number.isFinite(item))) {
    refuseOutput(spec, "is bound to an invalid source bounding box")
  } else {
    const item = outputRecord(spatial)
    if (item.id !== `spatial-obs-stac-${featureId}` || canonical(item.bounds) !== canonical({ minX: bbox[0], minY: bbox[1], maxX: bbox[2], maxY: bbox[3] })) {
      refuseOutput(spec, "changed its source spatial bounds")
    }
  }
  const properties = outputRecord(feature.properties), assets = feature.assets === undefined ? {} : outputRecord(feature.assets)
  if (feature.type !== "Feature" || typeof feature.stac_version !== "string" || !(feature.collection == null || typeof feature.collection === "string")) refuseOutput(spec, "is bound to unsupported STAC source semantics")
  if (feature.geometry != null) outputRecord(feature.geometry)
  const point = nativeStringOrNull(properties.datetime), start = nativeStringOrNull(properties.start_datetime), end = nativeStringOrNull(properties.end_datetime)
  const interval = start && end ? { start, end, scale: "UTC" } : null
  const observed: string[] = [], missing: string[] = []
  ;(bbox == null ? missing : observed).push("bbox")
  ;(feature.geometry == null ? missing : observed).push("geometry")
  if (interval) observed.push("observation-interval")
  else (point ? observed : missing).push("observation-time")
  ;(Object.keys(assets).length ? observed : missing).push("assets")
  const quality = Object.fromEntries(Object.entries(properties).filter(([key, value]) => ["eo:", "sar:", "sat:", "proj:"].some(prefix => key.startsWith(prefix)) && value !== null))
  if (Object.keys(quality).length) observed.push("quality-flags")
  const conflicts = input.conflictsWith ?? []
  if (!Array.isArray(conflicts) || !conflicts.every(value => typeof value === "string")) refuseOutput(spec, "is bound to malformed STAC conflict references")
  const producer = { tool: spec.id, version: spec.version, library: "pydantic", libraryVersion: spec.libraries.pydantic }
  const expected = {
    adapter: { id: spec.id, version: spec.version, library: "pydantic", libraryVersion: spec.libraries.pydantic,
      preserves: ["source-digest", "partial-coverage", "quality-flags", "time-interval", "lineage"],
      invalidWhen: ["invalid-stac-feature", "invalid-source-digest", "invalid-bbox"] },
    observation: {
      contract: "decision.observation", contractVersion: spec.outputSchema, id: `obs-stac-${featureId}`, subject: `stac-item:${featureId}`, predicate: "catalogued-scene",
      value: feature.collection || featureId, presence: missing.length ? "partial" : "present", unit: null,
      acquisitionId: input.acquisitionId, distributors: [input.sourceUrl], digest: (input.sourceDigest as string).toLowerCase(),
      observationTime: point, observationScale: point ? "UTC" : null, observationInterval: interval, receiptTime: input.receivedAt,
      frame: bbox != null || feature.geometry != null ? "OGC:CRS84" : null, uncertainty: Object.keys(quality).length ? quality : null,
      coverage: { status: missing.length ? "partial" : "complete", observed, missing, note: "STAC fields are retained without filling missing geometry, time, or assets." },
      conflictsWith: [...new Set(conflicts)], sourceKind: "stac-item", sourceIds: [], producer, review: "unreviewed", kind: "observation", derivedFrom: null,
      assumptions: [`STAC ${feature.stac_version} metadata from ${input.sourceUrl}`, "The catalog record is evidence about an asset; it is not the asset bytes."],
    },
    spatialIndexItem: Array.isArray(bbox) ? { id: `spatial-obs-stac-${featureId}`, frame: "OGC:CRS84", bounds: { minX: bbox[0], minY: bbox[1], maxX: bbox[2], maxY: bbox[3] }, sourceIds: [`obs-stac-${featureId}`] } : null,
  }
  // Python escapes Unicode/float exponents differently inside the JSON metadata
  // string. Compare its parsed meaning, retaining the provider's original bytes.
  const normalized = { ...accepted, observation: { ...observation, uncertainty: observation.uncertainty === null ? null : nativeMetadataJson(observation.uncertainty, spec) } }
  if (canonical(normalized) !== canonical(expected)) refuseOutput(spec, "differs from the independently reconstructed STAC source semantics")
}

function nativeStringOrNull(value: unknown): string | null { return typeof value === "string" && value.length ? value : null }
function nativeMetadataJson(value: unknown, spec: RegisteredTransformation): unknown {
  if (typeof value !== "string") refuseOutput(spec, "has invalid native JSON metadata")
  try { return parseStrictJson(value) } catch { refuseOutput(spec, "has ambiguous native JSON metadata") }
}

function bindRustOutput(job: ComputeJob, spec: RegisteredTransformation, accepted: Record<string, unknown>): void {
  const input = outputRecord(job.payload)
  const query = outputRecord(input.query)
  const kernel = outputRecord(accepted.kernel)
  if (accepted.contractVersion !== spec.outputSchema || accepted.frame !== input.frame || query.frame !== input.frame
    || canonical(accepted.query) !== canonical(query.bounds) || kernel.version !== spec.libraries.rstar
    || !Array.isArray(input.items) || !Array.isArray(accepted.items) || !Array.isArray(accepted.sourceIds)) {
    refuseOutput(spec, "is not bound to its spatial request or locked kernel version")
  }
  const requested = new Map<string, unknown>()
  for (const raw of input.items) {
    const item = outputRecord(raw)
    if (!boundedId(item.id) || requested.has(item.id)) refuseOutput(spec, "was given duplicate or invalid spatial item identities")
    requested.set(item.id, item)
  }
  for (const raw of accepted.items as unknown[]) {
    const item = outputRecord(raw)
    const source = boundedId(item.id) ? requested.get(item.id) : undefined
    if (!source || canonical(item) !== canonical(source)) refuseOutput(spec, "emitted a spatial item absent from its request")
  }
  const expectedSources = [...new Set((accepted.items as Array<{ sourceIds: string[] }>).flatMap((item) => item.sourceIds))].sort()
  if (canonical(expectedSources) !== canonical([...(accepted.sourceIds as string[])].sort())) refuseOutput(spec, "has an inconsistent spatial source union")
  // Checking only returned members lets an executor omit genuine intersections
  // or insert non-intersecting input items. Recompute membership independently.
  const selected = buildSpatialIndex(input.items as SpatialIndexItem[]).search(query.bounds as Bounds, query.frame as string)
  const utf8Order = (left: string, right: string) => Buffer.compare(Buffer.from(left), Buffer.from(right))
  // The native contract preserves each input item's declared source list, then
  // sorts result IDs and the deduplicated union by Rust's UTF-8 string order.
  const expectedItems = selected.items.map(item => outputRecord(requested.get(item.id))).sort((left, right) => utf8Order(left.id as string, right.id as string))
  const expected = { ...selected, items: expectedItems,
    sourceIds: [...new Set(expectedItems.flatMap(item => item.sourceIds as string[]))].sort(utf8Order),
    kernel: { name: "rstar", version: spec.libraries.rstar } }
  if (canonical(accepted) !== canonical(expected)) refuseOutput(spec, "differs from the independently recomputed spatial intersections")
}

function bindJuliaOutput(job: ComputeJob, spec: RegisteredTransformation, accepted: Record<string, unknown>): void {
  const input = outputRecord(job.payload)
  const model = outputRecord(accepted.model)
  const summary = outputRecord(accepted.summaryObservation)
  if (!Array.isArray(input.sourceIds) || !input.sourceIds.every(boundedId)
    || accepted.contractVersion !== spec.version || summary.contractVersion !== spec.outputSchema
    || accepted.id !== input.id || accepted.corridor !== input.corridor || accepted.frame !== input.frame
    || summary.id !== `obs-${String(input.id)}` || model.libraryVersion !== spec.libraries.Interpolations
    || model.languageVersion !== spec.libraries.Julia
    || canonical([...new Set(accepted.sourceIds as string[])].sort()) !== canonical([...new Set(input.sourceIds as string[])].sort())) {
    refuseOutput(spec, "is not bound to its corridor request or locked Julia environment")
  }
  exactNativeOutputKeys(accepted, spec, ["contract", "contractVersion", "id", "corridor", "frame", "authoritative", "admission", "sourceIds", "missingSourceIds", "results", "coverage", "model", "parameters", "preserves", "invalidWhen", "summaryObservation"])
  exactNativeOutputKeys(model, spec, ["language", "languageVersion", "library", "libraryVersion", "method", "randomSeed", "ensembleSize"])
  const parameters = outputRecord(input.parameters), projectedParameters = outputRecord(accepted.parameters), coverage = outputRecord(accepted.coverage)
  exactNativeOutputKeys(projectedParameters, spec, ["threshold", "feedback", "exponent", "baseDelayHours"])
  exactNativeOutputKeys(coverage, spec, ["status", "observedTargets", "missingTargets", "note"])
  const threshold = parameters.threshold, feedback = parameters.feedback, exponent = parameters.exponent, baseDelay = parameters.baseDelayHours
  if (!finiteNumber(threshold) || threshold <= 0 || !finiteNonnegative(feedback) || !finiteNumber(exponent) || exponent < 1 || !finiteNonnegative(baseDelay)
    || !Number.isSafeInteger(parameters.randomSeed) || Number(parameters.randomSeed) < 0 || !Number.isSafeInteger(parameters.ensembleSize) || Number(parameters.ensembleSize) < 10 || Number(parameters.ensembleSize) > 100_000
    || model.randomSeed !== parameters.randomSeed || model.ensembleSize !== parameters.ensembleSize
    || canonical(projectedParameters) !== canonical({ threshold, feedback, exponent, baseDelayHours: baseDelay })) refuseOutput(spec, "changed or exceeded its declared corridor parameters")
  if (!Array.isArray(input.targets) || input.targets.length === 0 || !input.targets.every(finiteNumber) || new Set(input.targets).size !== input.targets.length
    || !Array.isArray(input.observations) || input.observations.length < 2 || new Set(input.sourceIds).size !== input.sourceIds.length
    || canonical(accepted.sourceIds) !== canonical(input.sourceIds)) refuseOutput(spec, "is not bound to exact ordered corridor support")
  const sourceIds = input.sourceIds as string[]
  const observations = input.observations.map(raw => {
    const row = outputRecord(raw), utilization = row.utilization ?? null, uncertainty = row.uncertainty ?? null
    if (!boundedId(row.sourceId) || !sourceIds.includes(row.sourceId) || !finiteNumber(row.position)
      || utilization !== null && !finiteNonnegative(utilization) || uncertainty !== null && !finiteNonnegative(uncertainty)
      || utilization !== null && uncertainty === null) refuseOutput(spec, "invented usable corridor support from missing or invalid observations")
    return { sourceId: row.sourceId, position: row.position, utilization, uncertainty }
  })
  if (canonical([...new Set(observations.map(row => row.sourceId))].sort()) !== canonical([...input.sourceIds].sort())) refuseOutput(spec, "lost represented corridor sources")
  const present = observations.filter(row => row.utilization !== null).map(row => ({ position: row.position, utilization: row.utilization as number, uncertainty: row.uncertainty as number })).sort((left, right) => left.position - right.position)
  if (present.length < 2 || new Set(present.map(row => row.position)).size !== present.length) refuseOutput(spec, "is bound to insufficient or duplicate corridor support")
  const targets = input.targets as number[], lower = present[0]!.position, upper = present.at(-1)!.position
  const observedTargets = targets.filter(target => target >= lower && target <= upper), missingTargets = targets.filter(target => target < lower || target > upper)
  const missingSources = observations.filter(row => row.utilization === null).map(row => row.sourceId)
  const partial = missingSources.length > 0 || missingTargets.length > 0
  if (!observedTargets.length || !Array.isArray(accepted.results) || accepted.results.length !== targets.length
    || canonical(accepted.missingSourceIds) !== canonical(missingSources)
    || canonical(coverage) !== canonical({ status: partial ? "partial" : "complete", observedTargets, missingTargets, note: "Targets outside observed support remain missing; missing source values are not imputed." })
    || canonical(accepted.preserves) !== canonical(["source-lineage", "partiality", "linear-reference-frame", "uncertainty-ensemble"])
    || canonical(accepted.invalidWhen) !== canonical(["insufficient-observed-support", "duplicate-position", "frame-missing", "lineage-missing"])) refuseOutput(spec, "omitted, reordered or invented corridor coverage")
  const p90Values: number[] = []
  for (const [index, raw] of accepted.results.entries()) {
    const row = outputRecord(raw), target = targets[index]!
    exactNativeOutputKeys(row, spec, ["position", "status", "reason", "meanUtilization", "delayMeanHours", "delayP10Hours", "delayP90Hours"])
    if (row.position !== target) refuseOutput(spec, "changed the exact corridor target order")
    if (target < lower || target > upper) {
      if (canonical(row) !== canonical({ position: target, status: "missing", reason: "outside-observed-support", meanUtilization: null, delayMeanHours: null, delayP10Hours: null, delayP90Hours: null })) refuseOutput(spec, "invented a projected value outside observed support")
      continue
    }
    const mean = interpolateCorridorField(present, target, "utilization", spec), uncertainty = Math.max(0, interpolateCorridorField(present, target, "uncertainty", spec))
    const maximumDelay = baseDelay * (1 + feedback * Math.max(2 / threshold - 1, 0) ** exponent)
    if (row.status !== "projected" || row.reason !== null || !nativeRoundedEqual(row.meanUtilization, mean)) refuseOutput(spec, "changed its declared linear corridor projection")
    for (const key of ["delayMeanHours", "delayP10Hours", "delayP90Hours"] as const) {
      const delay = row[key]
      if (!finiteNumber(delay) || delay < baseDelay - nativeRoundingTolerance(baseDelay) || Number.isFinite(maximumDelay) && delay > maximumDelay + nativeRoundingTolerance(maximumDelay)) refuseOutput(spec, "exceeded its analytic corridor delay bounds")
      // With zero noise (or a constant delay curve), the result is deterministic.
      // For nonzero noise these checks do not establish Monte Carlo equivalence.
      if (uncertainty === 0 || feedback === 0 || threshold >= 2) {
        const deterministic = uncertainty === 0 ? baseDelay * (1 + feedback * Math.max(Math.min(2, Math.max(0, mean)) / threshold - 1, 0) ** exponent) : baseDelay
        if (!nativeRoundedEqual(delay, deterministic)) refuseOutput(spec, "changed a deterministic zero-noise corridor value")
      }
    }
    p90Values.push(row.delayP90Hours as number)
  }
  const summaryCoverage = outputRecord(summary.coverage)
  const { value: summaryValue, uncertainty: summaryUncertainty, coverage: ignoredCoverage, ...summaryIdentity } = summary
  void ignoredCoverage
  const expectedSummaryIdentity = {
    contract: "decision.observation", contractVersion: spec.outputSchema, id: `obs-${String(input.id)}`, subject: input.corridor,
    predicate: "projected-corridor-delay-p90-maximum", presence: partial ? "partial" : "present", unit: "h", acquisitionId: `projection:${String(input.id)}`,
    distributors: ["internal:julia-contract"], digest: hashCanonical(input), observationTime: null, observationScale: null, observationInterval: null, receiptTime: null,
    frame: input.frame, conflictsWith: [], sourceKind: "julia-nonlinear-projection", sourceIds: input.sourceIds,
    producer: { tool: spec.id, version: spec.version, library: "Interpolations", libraryVersion: spec.libraries.Interpolations },
    review: "unreviewed", kind: "estimate", derivedFrom: null,
    assumptions: ["Utilization and uncertainty vary linearly between observed corridor positions.", "Delay grows nonlinearly only above the declared congestion threshold.", "The seeded Gaussian ensemble is a projection, not an admitted observation."],
  }
  if (canonical(summaryIdentity) !== canonical(expectedSummaryIdentity) || summaryValue !== Math.max(...p90Values)
    || canonical(nativeMetadataJson(summaryUncertainty, spec)) !== canonical({ method: "monte-carlo", p: [0.1, 0.9], ensembleSize: parameters.ensembleSize })
    || summaryCoverage.status !== (partial ? "partial" : "complete") || summaryCoverage.note !== "The estimate summarizes the maximum projected p90 delay over covered targets."
    || !corridorTargetLabels(summaryCoverage.observed, observedTargets)
    || !Array.isArray(summaryCoverage.missing) || canonical(summaryCoverage.missing.slice(0, missingSources.length)) !== canonical(missingSources.map(id => `source:${id}`))
    || !corridorTargetLabels(summaryCoverage.missing.slice(missingSources.length), missingTargets)) refuseOutput(spec, "changed its corridor summary, source identity or uncertainty metadata")
}

function exactNativeOutputKeys(value: Record<string, unknown>, spec: RegisteredTransformation, keys: readonly string[]): void {
  if (canonical(Object.keys(value).sort()) !== canonical([...keys].sort())) refuseOutput(spec, "emitted uncontracted native output fields")
}
function finiteNumber(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) }
function nativeRoundingTolerance(value: number): number { return 5.1e-7 + 64 * Number.EPSILON * Math.max(1, Math.abs(value)) }
function nativeRoundedEqual(value: unknown, expected: number): boolean { return finiteNumber(value) && Number.isFinite(expected) && Math.abs(value - expected) <= nativeRoundingTolerance(expected) }
function interpolateCorridorField(rows: { position: number; utilization: number; uncertainty: number }[], target: number, key: "utilization" | "uncertainty", spec: RegisteredTransformation): number {
  let left = 0, right = rows.length - 1
  while (right - left > 1) { const middle = Math.floor((left + right) / 2); if (rows[middle]!.position <= target) left = middle; else right = middle }
  const a = rows[left]!, b = rows[right]!
  const value = target === a.position ? a[key] : target === b.position ? b[key] : a[key] * (1 - (target - a.position) / (b.position - a.position)) + b[key] * ((target - a.position) / (b.position - a.position))
  if (!Number.isFinite(value)) refuseOutput(spec, "has numerically unbounded corridor interpolation")
  return value
}
function corridorTargetLabels(value: unknown, targets: readonly number[]): boolean {
  return Array.isArray(value) && value.length === targets.length && value.every((label, index) => typeof label === "string" && /^target:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/.test(label) && Number(label.slice(7)) === targets[index])
}

function validateNodeOutput(job: ComputeJob, spec: RegisteredTransformation, value: unknown): unknown {
  if (isOperationsTransformation(spec.id)) {
    const accepted = validateOperationsOutput(spec.id, job.payload, job.tenantId, value) as { sourceObservationIds: string[] }
    if (canonical([...accepted.sourceObservationIds].sort()) !== canonical([...job.inputObservationIds].sort())) {
      refuseOutput(spec, "does not preserve its leased observation lineage")
    }
    return accepted
  }
  const output = outputRecord(value)
  if (output.authoritative !== false) refuseOutput(spec, "must remain non-authoritative")

  if (spec.id === "cost.volume-breakpoint") {
    requireOutputHeader(output, spec, "cost.volume-breakpoint", "admission")
    const exactZeroInput = output.volume === 0 && output.amount === 0 && outputRecord(job.payload).volume === 0
    const sources = exactZeroInput && Array.isArray(output.sourceObservationIds) && output.sourceObservationIds.length === 0
      ? [] : outputIds(output.sourceObservationIds, spec)
    if (!boundedId(output.id) || !finiteNonnegative(output.volume) || !finiteNonnegative(output.amount)
      || !boundedId(output.volumeUnit) || !boundedId(output.currency)
      || (sources.length < 1 && !exactZeroInput)
      || (output.status !== "projected" && output.status !== "partial") || typeof output.executableCost !== "boolean"
      || (output.status === "partial") !== (output.executableCost === false)) refuseOutput(spec, "has an invalid cost projection shape")
  } else if (spec.id === "registration.rigid-correlated") {
    requireOutputHeader(output, spec, "registration.rigid-correlated", "admission")
    requireSelfDigest(output, spec)
    outputIds(output.sourceObservationIds, spec)
    if (!boundedId(output.id) || !(["ITERATION_LIMIT", "UNOBSERVABLE_OR_ILL_CONDITIONED", "LOCAL_STATIONARY", "NO_DESCENT"] as unknown[]).includes(output.status)
      || output.fieldAccuracyEstablished !== false) refuseOutput(spec, "has an invalid registration result shape")
  } else if (spec.id === "replay.recorded-multimodal") {
    requireOutputHeader(output, spec, "replay.recorded-multimodal", "admission")
    requireSelfDigest(output, spec)
    outputIds(output.sourceObservationIds, spec)
    if (!boundedId(output.id) || output.fieldAccuracyEstablished !== false || output.physicalActionAuthorized !== false
      || !Array.isArray(output.readings) || !Array.isArray(output.comparisons)) refuseOutput(spec, "has an invalid recorded-replay result shape")
  } else if (spec.id === "uncertainty.covariance-propagate") {
    requireOutputHeader(output, spec, spec.outputSchema, "standing")
    const artifact = validateCovarianceArtifact(output.output as Parameters<typeof validateCovarianceArtifact>[0])
    if (!digest(output.inputDigest) || !digest(output.modelContentDigest) || !digest(output.jacobianDigest)
      || output.outputDigest !== covarianceArtifactDigest(artifact) || !boundedId(output.operationId)
      || !boundedId(output.operationVersion) || !boundedId(output.modelNodeId)) refuseOutput(spec, "has an invalid covariance receipt binding")
  } else if (spec.id === "reconciliation.affine-exact") {
    requireOutputHeader(output, spec, spec.outputSchema, "standing")
    outputIds(output.sourceObservationIds, spec)
    if (!digest(output.requestDigest) || !boundedId(output.operationId) || !boundedId(output.operationVersion)
      || !boundedId(output.candidateId) || !finiteNonnegative(output.normalizedResidual) || !finiteNonnegative(output.threshold)
      || (output.status !== "ACCEPTED" && output.status !== "HELD")) refuseOutput(spec, "has an invalid affine receipt shape")
    if (output.status === "HELD") {
      if (output.postResidual !== null || output.correction !== null || output.reconciled !== null) refuseOutput(spec, "cannot attach a reconciled state to a held receipt")
    } else {
      const reconciled = outputRecord(output.reconciled)
      const covariance = validateCovarianceArtifact(reconciled.covariance as Parameters<typeof validateCovarianceArtifact>[0])
      if (!finiteArray(reconciled.estimate) || reconciled.covarianceDigest !== covarianceArtifactDigest(covariance)
        || !finiteArray(output.postResidual) || !finiteArray(output.correction)) refuseOutput(spec, "has an invalid accepted affine result")
    }
  } else if (spec.id === "graph.retrieve-bounded") {
    requireOutputHeader(output, spec, spec.outputSchema, "standing")
    if (!digest(output.graphDigest) || !Array.isArray(output.nodes) || !Array.isArray(output.edges) || typeof output.truncated !== "boolean") {
      refuseOutput(spec, "has an invalid graph retrieval shape")
    }
    validateSystemGraph({ contract: "governed-system-graph.v1", tenantId: job.tenantId, nodes: output.nodes, edges: output.edges } as SystemGraph)
    const depth = outputRecord(output.depthByNode)
    const nodeIds = new Set((output.nodes as Array<{ id: string }>).map((node) => node.id))
    if (Object.keys(depth).length !== nodeIds.size || Object.entries(depth).some(([id, level]) => !nodeIds.has(id) || !Number.isInteger(level) || (level as number) < 0 || (level as number) > 8)) {
      refuseOutput(spec, "has an invalid graph depth receipt")
    }
  } else if (spec.id === "graph.kernel-eligibility") {
    requireOutputHeader(output, spec, spec.outputSchema, "standing")
    outputIds(output.sourceObservationIds, spec)
    if ((output.status !== "ELIGIBLE" && output.status !== "NOT_ELIGIBLE") || !digest(output.graphDigest) || !digest(output.bindingDigest)
      || !(output.declarationDigest === null || digest(output.declarationDigest)) || !(output.runtimeDigest === null || digest(output.runtimeDigest))
      || output.executionAuthorized !== false || output.admissionGranted !== false || !stringArray(output.reasons)) {
      refuseOutput(spec, "has an invalid kernel eligibility receipt")
    }
  } else if (spec.id === "decision.settlement-capture") {
    requireOutputHeader(output, spec, spec.outputSchema, "standing")
    const recorded = outputIds(output.recordedObservationIds, spec)
    const decision = outputRecord(output.decision)
    if (output.tenantId !== job.tenantId || decision.production !== "NO-GO" || decision.admission !== "UNADMITTED" || !Array.isArray(decision.observations)
      || !stringArray(output.absentMetrics)) refuseOutput(spec, "has an invalid settlement authority boundary")
    const retained = new Set((decision.observations as unknown[]).map((item) => outputRecord(item).id).filter(boundedId))
    if (recorded.some((id) => !retained.has(id))) refuseOutput(spec, "declares settlement observations absent from the retained decision")
  } else refuseOutput(spec, "has no Node output validator")

  // The legacy shape/digest checks above cannot establish that an executor
  // actually computed this leased request. Recompute from the retained payload
  // through the fixed local kernels; no emitted field supplies the expectation.
  const expected = executeNodeTransformation({ ...job, payload: structuredClone(job.payload) }, spec)
  const encoded = canonical(expected)
  if (encoded !== canonical(value)) refuseOutput(spec, "differs from the independently recomputed leased request")
  // Match the same JSON numeric normal form as the isolated process boundary.
  return JSON.parse(encoded) as unknown
}

function requireOutputHeader(output: Record<string, unknown>, spec: RegisteredTransformation, contract: string, standingField: "admission" | "standing"): void {
  if (output.contract !== contract || output[standingField] !== "UNADMITTED") refuseOutput(spec, `does not match ${contract}`)
  if (contract === spec.id && output.contractVersion !== spec.version) refuseOutput(spec, "has the wrong contract version")
}

function requireSelfDigest(output: Record<string, unknown>, spec: RegisteredTransformation): void {
  const declared = output.digest
  const payload = { ...output }
  delete payload.digest
  if (typeof declared !== "string" || !/^[a-f0-9]{64}$/.test(declared) || declared !== hashCanonical(payload)) {
    refuseOutput(spec, "failed its self-digest binding")
  }
}

function outputRecord(value: unknown): Record<string, unknown> {
  const prototype = value !== null && typeof value === "object" ? Object.getPrototypeOf(value) : undefined
  if (value === null || typeof value !== "object" || Array.isArray(value) || (prototype !== Object.prototype && prototype !== null)) {
    throw new FoundationError("worker-output-contract", "A transformation emitted a non-object result.")
  }
  return value as Record<string, unknown>
}

function outputIds(value: unknown, spec: RegisteredTransformation): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1_000 || !value.every(boundedId) || new Set(value).size !== value.length) {
    refuseOutput(spec, "has invalid or duplicate output lineage")
  }
  return value as string[]
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 1_000 && value.every((item) => typeof item === "string" && item.length <= 4_096)
}

function finiteArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 256 && value.every((item) => typeof item === "number" && Number.isFinite(item))
}

function finiteNonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value)
}

function refuseOutput(spec: RegisteredTransformation, reason: string): never {
  throw new FoundationError("worker-output-contract", `${spec.id}@${spec.version} ${reason}.`)
}

function outputIdentifiers(spec: RegisteredTransformation, value: unknown): { observationIds: string[]; artifactIds: string[] } {
  const output = value as {
    id?: unknown
    candidateId?: unknown
    observation?: { id?: unknown }
    summaryObservation?: { id?: unknown }
    output?: { id?: unknown }
    reconciled?: { covariance?: { id?: unknown } } | null
    recordedObservationIds?: unknown
  }
  if (spec.runtime === "python" && boundedId(output.observation?.id)) return { observationIds: [output.observation.id], artifactIds: [] }
  if (spec.runtime === "julia" && boundedId(output.summaryObservation?.id)) return { observationIds: [output.summaryObservation.id], artifactIds: [] }
  if (spec.id === "decision.settlement-capture" && Array.isArray(output.recordedObservationIds)
    && output.recordedObservationIds.length > 0 && output.recordedObservationIds.every(boundedId)) {
    return { observationIds: [...new Set(output.recordedObservationIds)], artifactIds: [] }
  }
  const semanticId = (spec.id === "uncertainty.covariance-propagate" || spec.id === JULIA_COVARIANCE_ID) && boundedId(output.output?.id) ? output.output.id
    : spec.id !== "reconciliation.affine-exact" && boundedId(output.id) ? output.id
      : `artifact:${spec.id}:${hashCanonical(value)}`
  return { observationIds: [], artifactIds: [semanticId] }
}

function boundedId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 && value.trim() === value
}
