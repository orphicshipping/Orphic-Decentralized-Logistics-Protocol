import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { executeInstrumentExchange } from "./instrument-exchange"

export const ACQUISITION_BRIDGE_TRANSFORMATIONS = {
  "acquisition.intent-match": { version: "acquisition.intent-match.v1", entrypoint: "src/scientific/acquisition-bridge.ts", inputSchema: "acquisition.intent-match.request.v1", outputSchema: "acquisition.intent-match.receipt.v1" },
  "acquisition.instrument-batch": { version: "acquisition.instrument-batch.v1", entrypoint: "src/scientific/acquisition-bridge.ts", inputSchema: "acquisition.instrument-batch.request.v1", outputSchema: "acquisition.instrument-batch.receipt.v1" },
} as const

type Row = Record<string, unknown>
type Role = "OBSERVED" | "PREDICTED"
type Base = { tenantId: string; inputObservationIds: string[] }
export type AcquisitionIntentMatchRequest = Base & {
  contract: "acquisition.intent-match.request.v1"; assessmentId: string
  intent: { id: string; subjectNaturalKey: string; subjectKind: string; property: string; role: Role; targetContext: Row; partial: boolean; sourceObservationIds: string[] }
  sources: {
    id: string; enabled: boolean; properties: string[]; subjectKinds: string[]; roles: Role[]; contextKeys: string[]
    allowedParameters: string[]; requiredParameters: string[]; fixedParameters: Row; contextParameterMap: Record<string, string>
    partial: boolean; sourceObservationIds: string[]
  }[]
}
type CrossCovariance = "declared" | "declared_zero" | "unknown"
const RESERVED_PARAMETERS = new Set([
  "tenantId", "tenant_id", "standing", "admission", "authoritative", "executionAuthorized", "measurementSupportEstablished",
  "admissionGranted", "sourceAdmissionGranted", "providerExecutionApproved", "retrievalAuthorized", "mayAuthorize",
  "storageRetentionVerified", "globalCheckpointHeadVerified", "checkpointInstalled", "sourceRegistryVerified", "sourceLinkage",
  "id", "contract", "contractId", "contractVersion", "planId", "sourceId", "adapterId", "adapterVersion", "assessmentId", "operationId", "invocationId", "jobId",
  "batchId", "mappingId", "inspectionId", "checkpointId", "runId", "decisionId", "canonicalId", "backboneId", "releaseId", "verificationId", "executionId", "resultId",
  "inputObservationIds", "sourceObservationIds", "contentDigest", "inputDigest", "requestDigest", "resultDigest", "expectedDigest", "bindingDigest", "sourceDigest", "outputDigest",
  "token", "authorization", "accessToken", "apiKey", "password", "secret", "constructor", "prototype", "__proto__",
])
export type AcquisitionInstrumentBatchRequest = Base & {
  contract: "acquisition.instrument-batch.request.v1"; batchId: string
  declarationSourceObservationIds: string[]; sourceArtifactRefs: string[]; admissionRef: string; calibrationRefs: string[]
  observedAt: string; receivedAt: string; clockBasis: string; supportInterval: { start: string; end: string }
  frame: { id: string; semantics: "geodetic" | "intrinsic_physical" | "tangent" | "feature_space" | "arbitrary_model_space"; basis: string[] | null; evaluationPoint: number[] | null }
  components: { name: string; value: number | null; unit: string; absenceReason: string | null; sourceObservationIds: string[] }[]
  covariance: { status: "reported" | "estimated" | "propagated" | "unknown" | "not_applicable"; matrix: number[][] | null; method: string; sourceRefs: string[]; calibrationRefs: string[]; crosscovPolicy: CrossCovariance }
  telemetry: null | { channelId: string; sampleTimes: number[]; receivedTimes: number[]; epoch: string; clockMappingRef: string; frameMappingRef: string; crosscovPolicy: CrossCovariance }
  partial: boolean; assumptions: string[]
}

/** Original local semantic/transport boundaries. They neither acquire sources nor grant operating authority. */
export function executeAcquisitionBridge(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(ACQUISITION_BRIDGE_TRANSFORMATIONS, id)) fail("operation", "Unsupported acquisition bridge operation.")
  safeJson(payload)
  if (Buffer.byteLength(JSON.stringify(payload)) > 58 * 1024) fail("bounds", "Acquisition bridge request exceeds 58 KiB.")
  const request = row(payload), declaration = ACQUISITION_BRIDGE_TRANSFORMATIONS[id as keyof typeof ACQUISITION_BRIDGE_TRANSFORMATIONS]
  if (request.contract !== declaration.inputSchema) fail("contract", "Acquisition bridge requires the exact operation contract.")
  identifier(request.tenantId)
  const inputs = refs(request.inputObservationIds), nested = new Set<string>()
  const result = id === "acquisition.intent-match" ? matchIntent(request, nested) : instrumentBatch(request, nested)
  if (canonical([...inputs].sort()) !== canonical([...nested].sort())) fail("lineage", "Input observations must exactly equal the declared source union.")
  const body = {
    contract: declaration.outputSchema, tenantId: request.tenantId, methodVersion: declaration.version,
    inputDigest: digest(request), sourceObservationIds: [...nested].sort(), result,
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Source declarations, conditioning context, time/frame mappings, admission references and calibration applicability are caller claims; source truth, commercial rights and operating permissions are not established.",
      "No network, provider token, scheduler, source admission, evidence-class promotion, independent verification or equipment operation is performed. Existing authenticated intake and exact-action authority remain controlling.",
    ],
  }
  // Input field names can become output keys through an explicit correspondence.
  // Validate the generated receipt too; input-only inspection cannot see that seam.
  safeJson(body)
  return { ...body, contentDigest: digest(body) }
}

function matchIntent(r: Row, nested: Set<string>): Row {
  exact(r, ["contract", "tenantId", "assessmentId", "inputObservationIds", "intent", "sources"])
  identifier(r.assessmentId)
  const intent = row(r.intent)
  exact(intent, ["id", "subjectNaturalKey", "subjectKind", "property", "role", "targetContext", "partial", "sourceObservationIds"])
  const intentId = identifier(intent.id), subject = text(intent.subjectNaturalKey), subjectKind = text(intent.subjectKind), property = text(intent.property), wantedRole = role(intent.role)
  const context = row(intent.targetContext)
  Object.keys(context).forEach(parameter)
  bool(intent.partial); include(nested, intent.sourceObservationIds)
  const ids = new Set<string>()
  const sources = array(r.sources, 0, 32).map((raw) => {
    const s = row(raw)
    exact(s, ["id", "enabled", "properties", "subjectKinds", "roles", "contextKeys", "allowedParameters", "requiredParameters", "fixedParameters", "contextParameterMap", "partial", "sourceObservationIds"])
    const sourceId = identifier(s.id)
    if (ids.has(sourceId)) fail("sources", "Source identities must be unique.")
    ids.add(sourceId); bool(s.enabled); bool(s.partial); include(nested, s.sourceObservationIds)
    const properties = refs(s.properties, true), kinds = refs(s.subjectKinds, true), roles = array(s.roles, 0, 2).map(role)
    if (new Set(roles).size !== roles.length) fail("sources", "Declared roles must be unique.")
    const contextKeys = refs(s.contextKeys, true).map(parameter), allowed = refs(s.allowedParameters, true).map(parameter), required = refs(s.requiredParameters, true).map(parameter)
    if (required.some((key) => !allowed.includes(key))) fail("parameters", "Required parameters must belong to the declared allowlist.")
    const fixed = row(s.fixedParameters), mapping = row(s.contextParameterMap)
    for (const key of Object.keys(fixed)) if (!allowed.includes(parameter(key))) fail("parameters", "A fixed parameter is not declared by the source.")
    for (const key of Object.keys(mapping)) { parameter(key); parameter(mapping[key]); if (!Object.hasOwn(context, key)) fail("context", "A context mapping cannot silently name an absent intent condition.") }
    const destinations = Object.values(mapping)
    if (new Set(destinations).size !== destinations.length) fail("context", "Distinct conditioning keys require distinct request parameters in this exact mapping profile.")
    const reasons: string[] = []
    if (!s.enabled) reasons.push("source-disabled")
    if (!properties.includes(property)) reasons.push("property-not-declared")
    if (!kinds.includes(subjectKind)) reasons.push("subject-kind-not-declared")
    if (!roles.includes(wantedRole)) reasons.push("role-not-declared")
    if (s.partial) reasons.push("source-capability-declared-partial")
    if (intent.partial) reasons.push("intent-declared-partial")
    const resolved = Object.fromEntries(Object.entries(fixed)), correspondences: Row[] = []
    for (const key of Object.keys(context).sort()) {
      if (context[key] === null || typeof context[key] === "string" && !context[key].trim()) reasons.push(`context-value-unavailable:${key}`)
      if (!contextKeys.includes(key)) reasons.push(`context-not-declared:${key}`)
      const target = mapping[key]
      if (target === undefined) { reasons.push(`context-unmapped:${key}`); continue }
      const name = parameter(target)
      if (!allowed.includes(name)) { reasons.push(`parameter-not-declared:${name}`); continue }
      if (Object.hasOwn(resolved, name) && canonical(resolved[name]) !== canonical(context[key])) { reasons.push(`context-parameter-conflict:${name}`); continue }
      resolved[name] = structuredClone(context[key])
      correspondences.push({ contextKey: key, parameter: name, originalValue: structuredClone(context[key]), interpretation: "EXACT_VALUE_NO_UNIT_OR_VOCABULARY_CONVERSION" })
    }
    const missing = required.filter((key) => !Object.hasOwn(resolved, key) || resolved[key] === null || typeof resolved[key] === "string" && !(resolved[key] as string).trim())
    missing.forEach((key) => reasons.push(`required-parameter-unavailable:${key}`))
    const eligible = reasons.length === 0
    return { sourceId, status: eligible ? "POTENTIAL_CAPABILITY_MATCH" : "HELD", reasons: [...new Set(reasons)].sort(), correspondences,
      proposedRequest: eligible ? { sourceId, subjectNaturalKey: subject, parameters: resolved, origin: "CALLER_DECLARED_SOURCE_AND_CORRESPONDENCE" } : null,
      sourceAvailabilityEstablished: false, sourceRightsEstablished: false, providerExecutionApproved: false }
  }).sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
  return { assessmentId: r.assessmentId, intentId, property, subjectKind, role: wantedRole, targetContext: structuredClone(context), sources,
    status: sources.some((s) => s.proposedRequest !== null) ? "POTENTIAL_MATCHES" : "HELD", emptyReason: sources.length ? null : "NO_SOURCE_DECLARATIONS", rankingPerformed: false, automaticSelectionPerformed: false }
}

function instrumentBatch(r: Row, nested: Set<string>): Row {
  exact(r, ["contract", "tenantId", "inputObservationIds", "batchId", "declarationSourceObservationIds", "sourceArtifactRefs", "admissionRef", "calibrationRefs", "observedAt", "receivedAt", "clockBasis", "supportInterval", "frame", "components", "covariance", "telemetry", "partial", "assumptions"])
  const batchId = identifier(r.batchId), sourceArtifacts = refs(r.sourceArtifactRefs), calibrationRefs = refs(r.calibrationRefs, true), admissionRef = text(r.admissionRef), clock = text(r.clockBasis)
  include(nested, r.declarationSourceObservationIds); bool(r.partial); const assumptions = refs(r.assumptions)
  if (sourceArtifacts.includes(batchId) || admissionRef === batchId) fail("identities", "Batch, source-artifact and admission-reference identities must remain distinct.")
  const observed = utc(r.observedAt), received = utc(r.receivedAt), support = row(r.supportInterval)
  exact(support, ["start", "end"]); const start = utc(support.start), end = utc(support.end)
  if (start.ns >= end.ns || observed.ns < start.ns || observed.ns >= end.ns || received.ns < observed.ns) fail("time", "Observation must lie within half-open support and cannot follow its receipt.")
  const f = row(r.frame); exact(f, ["id", "semantics", "basis", "evaluationPoint"])
  const frameId = text(f.id), semantics = text(f.semantics)
  if (!["geodetic", "intrinsic_physical", "tangent", "feature_space", "arbitrary_model_space"].includes(semantics)) fail("frame", "Unsupported exchange frame semantics.")
  const components = array(r.components, 1, 8).map((raw) => {
    const c = row(raw); exact(c, ["name", "value", "unit", "absenceReason", "sourceObservationIds"])
    const name = text(c.name), unit = text(c.unit); include(nested, c.sourceObservationIds)
    if (c.value !== null) { finite(c.value); if (c.absenceReason !== null) fail("absence", "A present component cannot also declare value absence.") }
    else text(c.absenceReason)
    return { name, value: c.value as number | null, unit, absenceReason: c.absenceReason as string | null }
  })
  if (new Set(components.map((c) => c.name)).size !== components.length) fail("components", "Component names must be unique and ordered.")
  const basis = f.basis === null ? null : refs(f.basis), point = f.evaluationPoint === null ? null : array(f.evaluationPoint, 1, 16).map(finite)
  if (basis !== null && basis.length !== components.length) fail("frame", "Ordered basis must follow the component order.")
  if (semantics === "tangent" && (basis === null || point === null)) fail("frame", "Tangent frames require basis and evaluation point.")
  const cov = row(r.covariance); exact(cov, ["status", "matrix", "method", "sourceRefs", "calibrationRefs", "crosscovPolicy"])
  const covarianceStatus = text(cov.status), policy = crosscov(cov.crosscovPolicy), method = text(cov.method), covarianceSources = refs(cov.sourceRefs, true), covarianceCalibrations = refs(cov.calibrationRefs, true)
  if (!["reported", "estimated", "propagated", "unknown", "not_applicable"].includes(covarianceStatus)) fail("covariance", "Unsupported exchange covariance status.")
  if (covarianceCalibrations.some((ref) => !calibrationRefs.includes(ref))) fail("calibration", "Every covariance calibration reference must be retained at batch level.")
  const reasons: string[] = []
  if (r.partial) reasons.push("source-declared-partial")
  if (components.some((c) => c.value === null)) reasons.push("component-value-unobserved")
  const knownCovariance = ["reported", "estimated", "propagated"].includes(covarianceStatus)
  let matrix: number[][] | null = null
  if (knownCovariance) {
    matrix = array(cov.matrix, components.length, components.length).map((v) => array(v, components.length, components.length).map(finite))
    if (policy === "unknown") reasons.push("cross-covariance-not-declared")
    if (policy === "declared_zero" && matrix.some((v, i) => v.some((x, j) => i !== j && x !== 0))) fail("covariance", "Declared-zero cross-covariance contradicts an off-diagonal entry.")
  } else {
    if (cov.matrix !== null) fail("covariance", "Unknown/not-applicable covariance must remain absent.")
    if (covarianceStatus === "unknown") reasons.push("covariance-unknown")
    if (policy !== "unknown") fail("covariance", "An absent full covariance cannot claim declared cross-covariance.")
  }
  let telemetry: Row | null = null
  if (r.telemetry !== null) {
    const t = row(r.telemetry); exact(t, ["channelId", "sampleTimes", "receivedTimes", "epoch", "clockMappingRef", "frameMappingRef", "crosscovPolicy"])
    const sampleTimes = array(t.sampleTimes, components.length, components.length).map(finite), receivedTimes = array(t.receivedTimes, components.length, components.length).map(finite), epoch = utc(t.epoch)
    if (crosscov(t.crosscovPolicy) !== policy) fail("telemetry", "Telemetry and covariance cross-covariance declarations must agree.")
    let prior: bigint | null = null
    sampleTimes.forEach((v, i) => {
      const at = epoch.ns + secondsNs(v), arrival = epoch.ns + secondsNs(receivedTimes[i]!)
      if (prior !== null && at <= prior) fail("telemetry", "Declared sample times must strictly increase.")
      if (at < start.ns || at >= end.ns || arrival < at || arrival > received.ns) fail("telemetry", "Samples and arrivals must respect support and batch receipt bounds.")
      prior = at
    })
    telemetry = { channel_id: text(t.channelId), sample_times: sampleTimes, received_times: receivedTimes, epoch: epoch.text, clock_mapping_ref: text(t.clockMappingRef), frame_mapping_ref: text(t.frameMappingRef), crosscov_policy: policy }
  }
  let artifactJson: string | null = null, inspection: unknown = null
  if (!reasons.includes("component-value-unobserved") && !reasons.includes("cross-covariance-not-declared")) {
    const artifact = {
      schema: "notation.instrument.observation-batch.v1", batch_id: batchId, observed_at: observed.text, received_at: received.text, clock_basis: clock,
      components: components.map((c) => ({ name: c.name, value: c.value, unit: c.unit })),
      covariance: { status: covarianceStatus, variables: components.map((c) => c.name), units: components.map((c) => c.unit), matrix, frame: { id: frameId, semantics, ...(basis === null ? {} : { basis }), ...(point === null ? {} : { evaluation_point: point }) }, method, source_refs: covarianceSources, calibration_refs: covarianceCalibrations, numerical_status: "unchecked" },
      source_artifact_refs: sourceArtifacts, admission_ref: admissionRef, admission_status: "reference_only", calibration_refs: calibrationRefs,
      ...(telemetry === null ? {} : { telemetry }),
    }
    artifactJson = JSON.stringify(artifact)
    const local = executeInstrumentExchange("exchange.inspect-artifact", { contract: "exchange.inspect-artifact.request.v1", tenantId: r.tenantId, inspectionId: `batchcheck.${hashCanonical({ batchId, artifactJson })}`, inputObservationIds: [...nested], sourceObservationIds: [...nested], artifactJson }) as { inspection: unknown }
    inspection = local.inspection
  }
  return { batchId, status: reasons.length ? "HELD" : "EXPORTED_UNADMITTED", reasons, artifactJson, componentClaims: components, partial: r.partial || components.some((c) => c.value === null), completeNumericComponentVector: components.every((c) => c.value !== null), supportInterval: { start: start.text, end: end.text, convention: "HALF_OPEN" },
    sourcePartial: r.partial, assumptions, crosscovPolicy: policy, telemetryDeclaration: telemetry,
    originalAdmissionReference: admissionRef, originalAdmissionReferenceStatus: "CALLER_DECLARED_UNATTESTED", sourceArtifactReferences: sourceArtifacts,
    numericalValidation: inspection === null ? null : { scope: "LOCAL_EXCHANGE_CORE_AND_COVARIANCE_ONLY", inspection },
    physicalCalibrationEstablished: false, verifierIndependenceEstablished: false, observationCorrespondenceEstablished: false }
}

function safeJson(value: unknown): void {
  const active = new Set<object>(); let nodes = 0
  const tenant = value !== null && typeof value === "object" ? Object.getOwnPropertyDescriptor(value, "tenantId")?.value : undefined
  const visit = (v: unknown, depth: number): void => {
    if (++nodes > 4096 || depth > 32) fail("bounds", "Acquisition bridge exceeds JSON structural bounds.")
    if (v === null || typeof v === "string" || typeof v === "boolean") return
    if (typeof v === "number") { finite(v); return }
    if (typeof v !== "object") fail("json", "Acquisition bridge requires finite JSON data.")
    const isArray = Array.isArray(v), proto = Object.getPrototypeOf(v)
    if (isArray ? proto !== Array.prototype : proto !== null && proto !== Object.prototype) fail("json", "Acquisition bridge requires plain JSON containers.")
    if (active.has(v)) fail("json", "Cyclic request data is unavailable.")
    active.add(v)
    const descriptors = Object.getOwnPropertyDescriptors(v), keys = Reflect.ownKeys(descriptors)
    if (keys.some((key) => typeof key !== "string")) fail("json", "Symbol properties are unavailable.")
    const length = isArray ? Number(descriptors.length!.value) : 0
    if (isArray && keys.length !== length + 1) fail("json", "Sparse arrays and extra array fields are unavailable.")
    for (const key of isArray ? Array.from({ length }, (_, i) => String(i)) : keys as string[]) {
      const d = descriptors[key]
      if (!d || !d.enumerable || !("value" in d) || key === "toJSON") fail("json", "Accessors, hidden properties and serialization hooks are unavailable.")
      if (["__proto__", "constructor", "prototype"].includes(key)) fail("json", "Reserved structural properties are unavailable.")
      if (key === "tenantId" && d.value !== tenant) fail("tenant", "Nested tenant claims must match the request tenant.")
      if (["standing", "admission"].includes(key) && d.value !== "UNADMITTED") fail("authority", "Nested claims cannot promote source standing.")
      if (["authoritative", "executionAuthorized", "measurementSupportEstablished", "admissionGranted", "sourceAdmissionGranted", "providerExecutionApproved", "retrievalAuthorized", "mayAuthorize", "storageRetentionVerified", "globalCheckpointHeadVerified", "checkpointInstalled", "sourceRegistryVerified"].includes(key) && d.value !== false) fail("authority", "Nested source declarations cannot grant authority.")
      visit(d.value, depth + 1)
    }
    active.delete(v)
  }
  visit(value, 0)
}
function utc(v: unknown): { text: string; ns: bigint } {
  const value = text(v), m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/.exec(value)
  if (!m) fail("time", "An explicit nanosecond-bounded UTC instant is required.")
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number), date = new Date(0)
  if (year! < 1) fail("time", "Calendar year must be at least 0001.")
  date.setUTCFullYear(year!, month! - 1, day!); date.setUTCHours(hour!, minute!, second!, 0)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) fail("time", "Invalid UTC calendar value.")
  return { text: value, ns: BigInt(date.getTime()) * BigInt(1_000_000) + BigInt((m[7] ?? "").padEnd(9, "0")) }
}
function secondsNs(v: number): bigint { const ns = v * 1e9; if (!Number.isSafeInteger(ns) || Math.abs(v) > 86400) fail("telemetry", "Relative telemetry times must be nanosecond-representable within one day."); return BigInt(ns) }
function row(v: unknown): Row { if (!v || typeof v !== "object" || Array.isArray(v)) fail("shape", "Expected a declared object."); return v as Row }
function exact(v: Row, keys: string[]): void { if (Object.keys(v).length !== keys.length || keys.some((key) => !Object.hasOwn(v, key))) fail("shape", "Missing or unsupported acquisition bridge fields.") }
function array(v: unknown, min: number, max: number): unknown[] { if (!Array.isArray(v) || v.length < min || v.length > max) fail("shape", "Array exceeds the bounded cardinality."); return v }
function text(v: unknown): string { if (typeof v !== "string" || !v.trim() || v.length > 4096) fail("text", "Expected bounded nonempty text."); return v }
function identifier(v: unknown): string { const s = text(v); if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(s)) fail("identity", "Expected a bounded local identity."); return s }
function parameter(v: unknown): string { const s = identifier(v); if (RESERVED_PARAMETERS.has(s)) fail("parameters", "Reserved authority, tenant, identity, digest, credential or structural names are not source parameters."); return s }
function refs(v: unknown, empty = false): string[] { const out = array(v, empty ? 0 : 1, 128).map(text); if (new Set(out).size !== out.length) fail("references", "Declared references must be unique."); return out }
function include(set: Set<string>, values: unknown): void { refs(values).map(identifier).forEach((v) => set.add(v)) }
function finite(v: unknown): number { if (typeof v !== "number" || !Number.isFinite(v)) fail("number", "Expected a finite numeric declaration."); return v }
function bool(v: unknown): boolean { if (typeof v !== "boolean") fail("boolean", "Boolean declarations must be explicit."); return v }
function role(v: unknown): Role { if (v !== "OBSERVED" && v !== "PREDICTED") fail("role", "Role must be OBSERVED or PREDICTED."); return v }
function crosscov(v: unknown): CrossCovariance { if (v !== "declared" && v !== "declared_zero" && v !== "unknown") fail("covariance", "Cross-covariance status must be explicit."); return v }
function digest(v: unknown): string { return `sha256:${hashCanonical(v)}` }
function fail(code: string, message: string): never { throw new FoundationError(`acquisition-bridge-${code}`, message) }
