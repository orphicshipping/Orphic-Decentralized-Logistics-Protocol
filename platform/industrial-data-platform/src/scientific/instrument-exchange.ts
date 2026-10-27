import { createHash } from "node:crypto"
import { FoundationError, hashCanonical } from "../foundation/canonical"
import { parseStrictJson } from "../pilot/strict-json"
import { validateCovarianceArtifact, type CovarianceArtifact } from "./covariance-propagation"

export const EXCHANGE_TRANSFORMATIONS = {
  "exchange.inspect-artifact": { version: "exchange.inspect-artifact.v1", entrypoint: "src/scientific/instrument-exchange.ts", inputSchema: "exchange.inspect-artifact.request.v1", outputSchema: "exchange.inspect-artifact.receipt.v1" },
  "exchange.map-measurement": { version: "exchange.map-measurement.v1", entrypoint: "src/scientific/instrument-exchange.ts", inputSchema: "exchange.map-measurement.request.v1", outputSchema: "exchange.map-measurement.receipt.v1" },
} as const

type JsonRecord = Record<string, unknown>
type Common = { tenantId: string; inputObservationIds: string[]; sourceObservationIds: string[]; artifactJson: string }
export type InspectInstrumentArtifactRequest = Common & { contract: "exchange.inspect-artifact.request.v1"; inspectionId: string }
export type MapInstrumentMeasurementRequest = Common & {
  contract: "exchange.map-measurement.request.v1"; mappingId: string
  mapping: {
    profile: "ordered-measurement-covariance.v1"; sourceIdentity: string
    quantityIds: string[]; units: string[]; frame: string; basis: string
    observedAt: string; start: string; end: string; clockBasis: string
    calibrationApplicability: "CALLER_DECLARED_APPLICABLE" | "UNKNOWN" | "NOT_REQUIRED_BY_DECLARED_MAPPING"
    partial: boolean; assumptions: string[]
  }
}

const OBSERVATION = "notation.instrument.observation-batch.v1"
const RESULT = "notation.instrument.result-artifact.v1"
const VERIFICATION = "notation.instrument.verification-artifact.v1"
const MATRIX_STATUSES = ["reported", "estimated", "propagated"]
const EMPTY_STATUSES = ["unknown", "not_applicable"]
const TOLERANCE = 1e-12
const LIMITS = { maximumRequestBytes: 58 * 1024, maximumArtifactBytes: 20 * 1024, maximumComponents: 8, maximumJsonDepth: 24, maximumJsonNodes: 2048 }

/** Original read-only, bounded SET core-profile checker and explicit local mapping; no foreign code executes. */
export function executeInstrumentExchange(id: string, payload: unknown): unknown {
  if (!Object.hasOwn(EXCHANGE_TRANSFORMATIONS, id)) fail("operation", "Unsupported local exchange operation.")
  inspectData(payload, 4096)
  if (Buffer.byteLength(JSON.stringify(payload)) > LIMITS.maximumRequestBytes) fail("bounds", "Exchange request exceeds the byte envelope.")
  const request = object(payload), mapping = id === "exchange.map-measurement"
  exact(request, ["contract", "tenantId", "inputObservationIds", "sourceObservationIds", "artifactJson", ...(mapping ? ["mappingId", "mapping"] : ["inspectionId"])])
  const declaration = EXCHANGE_TRANSFORMATIONS[id as keyof typeof EXCHANGE_TRANSFORMATIONS]
  if (request.contract !== declaration.inputSchema) fail("contract", "Exchange operation requires its exact request contract.")
  identity(request.tenantId); identity(request[mapping ? "mappingId" : "inspectionId"])
  const sources = references(request.sourceObservationIds).map(identity), inputs = references(request.inputObservationIds).map(identity)
  if (JSON.stringify([...sources].sort()) !== JSON.stringify([...inputs].sort())) fail("lineage", "Input observations must exactly equal the declared exchange source union.")
  if (typeof request.artifactJson !== "string" || Buffer.byteLength(request.artifactJson) > LIMITS.maximumArtifactBytes) fail("bounds", "Foreign artifact JSON must be a bounded string.")
  // Bound nesting before the shared recursive parser, and refuse duplicate keys/nonfinite numbers through it.
  preflight(request.artifactJson)
  let parsed: unknown
  try { parsed = parseStrictJson(request.artifactJson) } catch { fail("json", "Foreign artifact is not unambiguous finite JSON.") }
  inspectData(parsed, LIMITS.maximumJsonNodes)
  const artifact = object(parsed), inspected = inspectArtifact(artifact)
  const translated = mapping ? mapMeasurement(request, inspected, sources) : null
  const body = {
    contract: declaration.outputSchema, tenantId: request.tenantId,
    [mapping ? "mappingId" : "inspectionId"]: request[mapping ? "mappingId" : "inspectionId"],
    methodVersion: declaration.version, inputDigest: digest(request), sourceObservationIds: [...sources].sort(),
    status: translated?.reasons.length ? "HELD" : "CONFORMANT_WITHIN_LOCAL_PROFILE",
    artifact: { exactJson: request.artifactJson, exactUtf8Digest: byteDigest(request.artifactJson), byteCount: Buffer.byteLength(request.artifactJson) },
    inspection: inspected, ...(mapping ? { mapping: translated } : {}),
    profile: { id: "set-core-v1-local-bounded", schemas: [OBSERVATION, RESULT, VERIFICATION], covarianceSymmetryTolerance: TOLERANCE, covariancePsdTolerance: TOLERANCE, limits: LIMITS },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "This local core-field and covariance inspection is not the donor checker, a universal exchange importer or conformance of uninterpreted producer extensions.",
      "Producer identities and source revisions remain caller-declared and unattested. Exact UTF-8 custody is separate from producer-specific content identity, execution behavior and independent verification.",
      "No source fetch, engine execution, calibration certification, physical validation, evidence admission or operational authorization occurs.",
    ],
  }
  return { ...body, contentDigest: digest(body) }
}

function inspectArtifact(a: JsonRecord) {
  const schema = text(a.schema)
  if (![OBSERVATION, RESULT, VERIFICATION].includes(schema)) fail("schema", "Unsupported instrument-exchange schema.")
  let observationRef: string | null = null, resultRef: string | null = null, executionRef: string | null = null, operationRef: string | null = null, verificationRef: string | null = null
  let verificationSubjectRef: string | null = null, verifierRef: string | null = null
  let evidenceRefs: string[] = [], modelRefs: string[] = [], calibrationRefs: string[] = [], verificationRefs: string[] | null = null
  let components: { name: string; value: number; unit: string }[] | null = null
  let covariance: ReturnType<typeof inspectCovariance> | null = null
  let observedAt: string | null = null, receivedAt: string | null = null, createdAt: string | null = null, clockBasis: string | null = null
  let verificationClaim: { declaredOutcome: string; derivedOutcome: string; declaredIndependence: boolean; externalVerifierReference: string | null; independenceEstablished: false } | null = null
  if (schema === VERIFICATION) {
    required(a, ["schema", "verification_id", "subject_ref", "verifier_ref", "created_at", "outcome", "checks", "independent", "limitations"])
    verificationRef = text(a.verification_id); const subject = text(a.subject_ref), verifier = text(a.verifier_ref)
    if (verificationRef === subject || verificationRef === verifier) fail("identities", "Verification, subject and verifier identities must remain distinct.")
    verificationSubjectRef = subject; verifierRef = verifier; createdAt = utc(a.created_at).text
    const checks = list(a.checks, 1, 64).map((raw) => { const c = object(raw); required(c, ["name", "outcome", "basis"]); text(c.name); text(c.basis); return outcome(c.outcome) })
    const derived = checks.includes("failed") ? "failed" : checks.includes("indeterminate") ? "indeterminate" : "passed"
    if (outcome(a.outcome) !== derived) fail("verification", "Verification summary contradicts its retained checks.")
    if (typeof a.independent !== "boolean") fail("verification", "Verification independence must be explicit.")
    const external = a.external_verifier_ref == null ? null : text(a.external_verifier_ref)
    if (a.independent ? external === null : external !== null) fail("verification", "External verifier reference contradicts declared independence.")
    references(a.limitations, true)
    verificationClaim = { declaredOutcome: derived, derivedOutcome: derived, declaredIndependence: a.independent, externalVerifierReference: external, independenceEstablished: false }
  } else {
    required(a, ["schema", "components", "covariance", "calibration_refs", ...(schema === RESULT ? ["result_id", "execution_ref", "input_refs", "model_refs", "applicability", "created_at"] : ["batch_id", "observed_at", "received_at", "clock_basis", "source_artifact_refs"])])
    components = list(a.components, 1, LIMITS.maximumComponents).map((raw) => { const c = object(raw); required(c, ["name", "value", "unit"]); return { name: text(c.name), value: finite(c.value), unit: text(c.unit) } })
    if (new Set(components.map((c) => c.name)).size !== components.length) fail("components", "Exchange component names must be unique and ordered.")
    calibrationRefs = references(a.calibration_refs, true)
    covariance = inspectCovariance(a.covariance, components)
    if (covariance.calibrationReferences.some((ref) => !calibrationRefs.includes(ref))) fail("calibration", "Covariance calibration references must be retained at artifact level.")
    if (schema === OBSERVATION) {
      observationRef = text(a.batch_id); evidenceRefs = references(a.source_artifact_refs)
      if (evidenceRefs.includes(observationRef)) fail("identities", "Observation identity must differ from its source references.")
      observedAt = utc(a.observed_at).text; receivedAt = utc(a.received_at).text; clockBasis = text(a.clock_basis)
      if (utc(receivedAt).ns < utc(observedAt).ns) fail("time", "Receipt cannot precede observation in the declared UTC clock.")
    } else {
      resultRef = text(a.result_id); executionRef = text(a.execution_ref); evidenceRefs = references(a.input_refs)
      modelRefs = references(a.model_refs, true); text(a.applicability); createdAt = utc(a.created_at).text
      const scientificReferences = [...evidenceRefs, ...modelRefs, ...calibrationRefs, ...covariance.sourceReferences]
      if (resultRef === executionRef || scientificReferences.includes(resultRef) || scientificReferences.includes(executionRef)) fail("identities", "Result and execution identities must differ from each other and referenced scientific evidence.")
      if (a.operation_id !== undefined) operationRef = text(a.operation_id)
      if (a.verification_refs !== undefined) verificationRefs = references(a.verification_refs, true)
      if (operationRef && [resultRef, executionRef, ...evidenceRefs, ...modelRefs, ...calibrationRefs].includes(operationRef)) fail("identities", "Operation identity must remain distinct from result, execution and referenced evidence.")
      if (verificationRefs?.some((ref) => [resultRef, executionRef, operationRef, ...evidenceRefs].includes(ref))) fail("identities", "Verification references must remain distinct from scientific identities.")
    }
  }
  const computation = a.computation === undefined ? null : object(a.computation)
  const sourceRevision = computation?.source_revision === undefined ? null : text(computation.source_revision)
  if (sourceRevision !== null && !/^[a-f0-9]{40}$/.test(sourceRevision)) fail("revision", "Supplied source revision must be a complete Git commit identity.")
  return {
    conformance: "PASSED_WITHIN_LOCAL_CORE_PROFILE", schema,
    identities: { observationReference: observationRef, sourceArtifactReferences: schema === OBSERVATION ? evidenceRefs : [], inputReferences: schema === RESULT ? evidenceRefs : [], operationReference: operationRef, executionReference: executionRef, resultReference: resultRef, verificationReference: verificationRef, verificationSubjectReference: verificationSubjectRef, verifierReference: verifierRef, verificationReferences: verificationRefs },
    producerIdentityStatus: "DECLARED_REFERENCE_NOT_RECOMPUTED", producerContentIdentityEstablished: false,
    sourceRevision, sourceRevisionStatus: sourceRevision === null ? "NOT_SUPPLIED" : "CALLER_SUPPLIED_UNATTESTED",
    components, covariance, time: { observedAt, receivedAt, createdAt, clockBasis, supportInterval: null }, modelReferences: modelRefs, calibrationReferences: calibrationRefs,
    verificationClaim, independentVerificationEstablished: false,
    extensionHandling: "RETAINED_IN_EXACT_JSON_UNINTERPRETED", foreignReferenceResolution: "NOT_PERFORMED", nativeWorkspaceImportPerformed: false,
  }
}

function inspectCovariance(raw: unknown, components: { name: string; value: number; unit: string }[]) {
  const c = object(raw); required(c, ["status", "variables", "units", "frame", "method", "source_refs", "calibration_refs"])
  const status = text(c.status), variables = references(c.variables), units = strings(c.units)
  if (![...MATRIX_STATUSES, ...EMPTY_STATUSES].includes(status)) fail("covariance", "Unsupported covariance status.")
  if (JSON.stringify(variables) !== JSON.stringify(components.map((v) => v.name)) || JSON.stringify(units) !== JSON.stringify(components.map((v) => v.unit))) fail("axes", "Covariance axes and units must match component order exactly.")
  const f = object(c.frame); required(f, ["id", "semantics"])
  const frameId = text(f.id), semantics = text(f.semantics)
  if (!["geodetic", "intrinsic_physical", "tangent", "feature_space", "arbitrary_model_space"].includes(semantics)) fail("frame", "Unsupported frame semantics.")
  const basis = f.basis == null ? null : references(f.basis)
  if (basis !== null && basis.length !== variables.length) fail("frame", "Frame basis must follow component order.")
  const evaluationPoint = f.evaluation_point == null ? null : list(f.evaluation_point, 1, 16).map(finite)
  if (semantics === "tangent" && (basis === null || evaluationPoint === null)) fail("frame", "Tangent covariance requires basis and evaluation point.")
  const sourceReferences = references(c.source_refs, true), calibrationReferences = references(c.calibration_refs, true), method = text(c.method)
  let matrix: number[][] | null = null, effectiveRank: number | null = null
  if (EMPTY_STATUSES.includes(status)) {
    if (c.matrix != null) fail("covariance", "Unknown/not-applicable covariance must have no matrix.")
  } else {
    matrix = list(c.matrix, variables.length, variables.length).map((row) => list(row, variables.length, variables.length).map(finite))
    effectiveRank = covarianceRank(matrix)
  }
  return { status, variables, units, frame: { id: frameId, semantics, basis, evaluationPoint }, matrix, effectiveRank, method, sourceReferences, calibrationReferences, numericalStatusClaim: c.numerical_status === undefined ? null : text(c.numerical_status), validation: "LOCAL_CORRELATION_SCALED_BOTH_TRIANGLES", symmetryTolerance: TOLERANCE, psdTolerance: TOLERANCE }
}

function mapMeasurement(request: JsonRecord, inspected: ReturnType<typeof inspectArtifact>, sources: string[]) {
  if (inspected.schema === VERIFICATION || !inspected.components || !inspected.covariance) fail("mapping", "Only observation and result artifacts have a supported measurement mapping.")
  const m = object(request.mapping)
  exact(m, ["profile", "sourceIdentity", "quantityIds", "units", "frame", "basis", "observedAt", "start", "end", "clockBasis", "calibrationApplicability", "partial", "assumptions"])
  if (m.profile !== "ordered-measurement-covariance.v1") fail("mapping", "Unsupported explicit exchange mapping profile.")
  const sourceIdentity = text(m.sourceIdentity), expectedIdentity = inspected.identities.observationReference ?? inspected.identities.resultReference
  if (sourceIdentity !== expectedIdentity) fail("mapping", "Mapping must bind the exact foreign scientific identity.")
  const localCovarianceId = `${identity(request.mappingId)}.covariance`
  const foreignReferences = Object.values(inspected.identities).flatMap((v) => Array.isArray(v) ? v : v === null ? [] : [v])
  if ([...foreignReferences, ...inspected.modelReferences, ...inspected.calibrationReferences, ...sources].includes(localCovarianceId)) fail("mapping", "A local covariance identity must remain distinct from foreign and source identities.")
  const quantityIds = references(m.quantityIds), units = strings(m.units), frame = text(m.frame), basis = text(m.basis), assumptions = references(m.assumptions)
  if (quantityIds.length !== inspected.components.length || JSON.stringify(units) !== JSON.stringify(inspected.components.map((v) => v.unit))) fail("mapping", "Mapping must preserve component order and exact units.")
  if (frame !== inspected.covariance.frame.id) fail("mapping", "Frame changes require a separate named transformation.")
  const sourceBasis = inspected.covariance.frame.basis
  if (basis !== (sourceBasis === null ? "UNAVAILABLE" : JSON.stringify(sourceBasis))) fail("mapping", "Mapping basis must exactly bind the serialized ordered source basis; basis changes require a separate transformation.")
  const observed = utc(m.observedAt), start = utc(m.start), end = utc(m.end), clockBasis = text(m.clockBasis)
  if (start.ns >= end.ns || observed.ns < start.ns || observed.ns >= end.ns) fail("mapping", "Observation must fall inside the declared half-open support interval.")
  if (inspected.time.observedAt !== null && (observed.ns !== utc(inspected.time.observedAt).ns || clockBasis !== inspected.time.clockBasis)) fail("mapping", "Observation mapping cannot relabel the original event time or clock basis.")
  if (typeof m.partial !== "boolean") fail("mapping", "Mapping partiality must be explicit.")
  const calibration = text(m.calibrationApplicability)
  if (!["CALLER_DECLARED_APPLICABLE", "UNKNOWN", "NOT_REQUIRED_BY_DECLARED_MAPPING"].includes(calibration)) fail("mapping", "Calibration applicability must be declared explicitly.")
  if (calibration === "NOT_REQUIRED_BY_DECLARED_MAPPING" && inspected.calibrationReferences.length) fail("mapping", "Retained calibration references cannot be silently declared unnecessary.")
  const reasons = [...(EMPTY_STATUSES.includes(inspected.covariance.status) ? ["covariance-not-available"] : []), ...(sourceBasis === null ? ["source-basis-unavailable"] : []), ...(m.partial ? ["mapping-declared-partial"] : []), ...(calibration === "UNKNOWN" ? ["calibration-applicability-unknown"] : [])]
  let covarianceArtifact: CovarianceArtifact | null = null
  if (inspected.covariance.matrix !== null && sourceBasis !== null) {
    const candidate: CovarianceArtifact = {
      contract: "governed-covariance-artifact.v1", id: localCovarianceId, quantityIds, units, frame, basis,
      referenceValues: inspected.components.map((v) => v.value), matrix: inspected.covariance.matrix.map((row) => [...row]), sourceObservationIds: [...sources].sort(),
      coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: "Only the explicitly represented ordered components are covered; other physical quantities are not inferred." },
      assumptions: [...assumptions, "Exact ordered component rename only; no unit conversion, rotation, resampling or covariance repair.", "Producer input/model/calibration references and applicability are declared context, not authenticated evidence.", ...(m.partial ? ["Source mapping is partial; no missing physical quantity or uncertainty contribution is filled."] : [])],
    }
    try { validateCovarianceArtifact(candidate); covarianceArtifact = candidate } catch (error) {
      if (!(error instanceof FoundationError)) throw error
      reasons.push("native-covariance-contract-refused")
    }
  }
  return {
    profile: m.profile, sourceIdentity, reasons, sourcePartial: m.partial,
    correspondence: inspected.components.map((v, i) => ({ sourceName: v.name, targetQuantityId: quantityIds[i], unit: v.unit, index: i })),
    measurement: { quantityIds, units, frame, basis, values: inspected.components.map((v) => v.value), observedAt: observed.text, supportInterval: { start: start.text, end: end.text, convention: "HALF_OPEN", origin: "CALLER_DECLARED" }, clockBasis, observationTimeOrigin: inspected.schema === OBSERVATION ? "FOREIGN_OBSERVATION_BOUND" : "CALLER_DECLARED_NOT_RESULT_CREATION_TIME" },
    sourceCovarianceStatus: inspected.covariance.status, covarianceArtifact, covarianceArtifactDigest: covarianceArtifact === null ? null : digest(covarianceArtifact),
    calibrationApplicability: calibration, calibrationApplicabilityEstablished: false, modelReferences: inspected.modelReferences, calibrationReferences: inspected.calibrationReferences,
    covarianceScope: "SUPPLIED_FULL_MATRIX_ONLY", sourceFrameDeclaration: inspected.covariance.frame,
    foreignIdentityBecomesLocalIdentity: false, sourceAdmissionPerformed: false,
  }
}

function covarianceRank(matrix: number[][]): number {
  const n = matrix.length, active: number[] = []
  for (let i = 0; i < n; i++) {
    if (matrix[i]![i]! < 0) fail("covariance", "Covariance variance cannot be negative.")
    if (matrix[i]![i] === 0 && matrix.some((row, j) => row[i] !== 0 || matrix[i]![j] !== 0)) fail("covariance", "Zero variance requires an exactly zero row and column.")
    if (matrix[i]![i]! > 0) active.push(i)
  }
  if (!active.length) return 0
  const normalized = active.map((i) => active.map((j) => {
    const a = Math.sqrt(matrix[i]![i]!), b = Math.sqrt(matrix[j]![j]!), value = matrix[i]![j]! / Math.max(a, b) / Math.min(a, b)
    if (!Number.isFinite(value) || Math.abs(value) > 1 + TOLERANCE) fail("covariance", "Covariance violates normalized pairwise PSD bounds.")
    return value
  }))
  for (let i = 0; i < active.length; i++) for (let j = 0; j < i; j++) if (Math.abs(normalized[i]![j]! - normalized[j]![i]!) > TOLERANCE) fail("covariance", "Covariance is not symmetric at the declared correlation tolerance.")
  const ranks = [false, true].map((upper) => {
    const work = normalized.map((row, i) => row.map((_, j) => upper ? normalized[Math.min(i, j)]![Math.max(i, j)]! : normalized[Math.max(i, j)]![Math.min(i, j)]!))
    const n = work.length
    for (let step = 0; step < 64 * n * n; step++) {
      let p = 0, q = 0, largest = 0
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.abs(work[i]![j]!) > largest) { p = i; q = j; largest = Math.abs(work[i]![j]!) }
      if (largest <= Number.EPSILON * Math.max(1, ...work.map((row, i) => Math.abs(row[i]!)))) {
        const diagonal = work.map((row, i) => row[i]!)
        if (diagonal.some((v) => !Number.isFinite(v) || v < -TOLERANCE)) fail("covariance", "Covariance is not positive semidefinite.")
        return diagonal.filter((v) => v > TOLERANCE).length
      }
      const angle = Math.atan2(2 * work[p]![q]!, work[q]![q]! - work[p]![p]!) / 2, c = Math.cos(angle), s = Math.sin(angle)
      const pp = work[p]![p]!, qq = work[q]![q]!, pq = work[p]![q]!
      for (let k = 0; k < n; k++) if (k !== p && k !== q) { const kp = work[k]![p]!, kq = work[k]![q]!; work[k]![p] = work[p]![k] = c * kp - s * kq; work[k]![q] = work[q]![k] = s * kp + c * kq }
      work[p]![p] = c * c * pp - 2 * c * s * pq + s * s * qq; work[q]![q] = s * s * pp + 2 * c * s * pq + c * c * qq; work[p]![q] = work[q]![p] = 0
    }
    return fail("covariance", "Covariance eigenspectrum did not converge within the bounded iteration envelope.")
  })
  return Math.min(...ranks)
}

function preflight(source: string): void {
  let quoted = false, escaped = false, depth = 0
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!
    if (quoted) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') quoted = false }
    else if (c === '"') quoted = true
    else if (c === "{" || c === "[") { if (++depth > LIMITS.maximumJsonDepth) fail("bounds", "Foreign artifact exceeds the JSON depth envelope.") }
    else if (c === "}" || c === "]") depth--
    else if (c === "-" || /[0-9]/.test(c)) {
      const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(source.slice(i))?.[0]
      if (!token) continue
      const value = Number(token)
      if (!Number.isFinite(value)) fail("number", "Foreign numeric literal overflows binary64.")
      const mantissa = token.split(/[eE]/)[0]!
      if (value === 0 && /[1-9]/.test(mantissa)) fail("number", "A nonzero foreign numeric literal cannot underflow to zero.")
      if (/^-?[0-9]+$/.test(token) && !Number.isSafeInteger(value)) fail("number", "Foreign integer literals outside the exact safe-integer profile are unsupported.")
      i += token.length - 1
    }
  }
}
function inspectData(value: unknown, nodeLimit: number): void {
  const active = new Set<object>(); let nodes = 0
  const visit = (item: unknown, depth: number): void => {
    if (++nodes > nodeLimit || depth > LIMITS.maximumJsonDepth) fail("bounds", "Exchange JSON exceeds structural limits.")
    if (item === null || typeof item === "string" || typeof item === "boolean") return
    if (typeof item === "number") { finite(item); return }
    if (typeof item !== "object") fail("json", "Exchange accepts finite JSON data only.")
    const array = Array.isArray(item), proto = Object.getPrototypeOf(item)
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail("json", "Exchange requires plain JSON containers.")
    if (active.has(item)) fail("json", "Exchange JSON cannot contain cycles.")
    active.add(item)
    const descriptors = Object.getOwnPropertyDescriptors(item), keys = Reflect.ownKeys(descriptors)
    if (keys.some((key) => typeof key !== "string")) fail("json", "Symbol properties are unavailable.")
    const fields = keys as string[]
    if (array && fields.length !== Number(descriptors.length!.value) + 1) fail("json", "Sparse arrays and extra array fields are unavailable.")
    const contentKeys = array ? Array.from({ length: Number(descriptors.length!.value) }, (_, i) => String(i)) : fields
    for (const key of contentKeys) {
      const d = descriptors[key]!
      if (!d || !d.enumerable || !("value" in d) || key === "toJSON") fail("json", "JSON accessors, hidden properties and hooks are unavailable.")
      visit(d.value, depth + 1)
    }
    active.delete(item)
  }
  visit(value, 0)
}
function utc(value: unknown): { text: string; ns: bigint } {
  const t = text(value), match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/.exec(t)
  if (!match) fail("time", "Exchange time requires explicit bounded UTC precision.")
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number), date = new Date(0)
  if (year! < 1) fail("time", "Exchange UTC calendar years start at 0001.")
  date.setUTCFullYear(year!, month! - 1, day!); date.setUTCHours(hour!, minute!, second!, 0)
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day || date.getUTCHours() !== hour || date.getUTCMinutes() !== minute || date.getUTCSeconds() !== second) fail("time", "Exchange UTC instant has an invalid calendar value.")
  return { text: t, ns: BigInt(date.getTime()) * BigInt(1_000_000) + BigInt((match[7] ?? "").padEnd(9, "0")) }
}
function object(v: unknown): JsonRecord { if (!v || typeof v !== "object" || Array.isArray(v)) fail("shape", "Expected an exchange object."); return v as JsonRecord }
function required(v: JsonRecord, keys: string[]): void { if (keys.some((key) => !Object.hasOwn(v, key))) fail("shape", "Required exchange core field is absent.") }
function exact(v: JsonRecord, keys: string[]): void { required(v, keys); if (Object.keys(v).length !== keys.length) fail("shape", "Unexpected exchange request fields.") }
function text(v: unknown): string { if (typeof v !== "string" || !v.trim() || v.length > 4096) fail("text", "Expected bounded nonempty exchange text."); return v }
function identity(v: unknown): string { const t = text(v); if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(t)) fail("identity", "Expected a bounded local identity."); return t }
function finite(v: unknown): number { if (typeof v !== "number" || !Number.isFinite(v)) fail("number", "Exchange components and covariance require finite numbers."); return v }
function list(v: unknown, min: number, max: number): unknown[] { if (!Array.isArray(v) || v.length < min || v.length > max) fail("shape", "Exchange array exceeds its dimension envelope."); return v }
function strings(v: unknown): string[] { return list(v, 1, 128).map(text) }
function references(v: unknown, empty = false): string[] { const refs = list(v, empty ? 0 : 1, 128).map(text); if (new Set(refs).size !== refs.length) fail("references", "Exchange reference arrays must be unique."); return refs }
function outcome(v: unknown): string { const t = text(v); if (!["passed", "failed", "indeterminate"].includes(t)) fail("verification", "Unsupported declared verification outcome."); return t }
function digest(v: unknown): string { return `sha256:${hashCanonical(v)}` }
function byteDigest(v: string): string { return `sha256:${createHash("sha256").update(v, "utf8").digest("hex")}` }
function fail(code: string, message: string): never { throw new FoundationError(`exchange-${code}`, message) }
