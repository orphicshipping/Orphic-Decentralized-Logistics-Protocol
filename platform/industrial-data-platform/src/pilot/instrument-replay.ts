import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"
import type { GovernedComputeSubmission, RetainedComputeResult } from "./governed-compute"

export const REPLAY_TRANSFORMATIONS = {
  "instrumentation.replay-check": {
    version: "instrumentation.replay-check.v1", entrypoint: "src/pilot/instrument-replay.ts",
    inputSchema: "instrumentation.replay-check.request.v1", outputSchema: "instrumentation.replay-check.receipt.v1",
  },
} as const
export const MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES = 256 * 1024
type Declaration = { version: string; inputSchema: string; outputSchema: string }
type SoftwareBinding = { contractId: string; contractVersion: string; sourceDigest: string; imageDigest: string | null; libraries: Record<string, string> }
export type ReplayOriginalSummary = {
  resultBinding: { contractId: string; contractVersion: string; imageDigest: string | null }
  comparison: { inputDigest: string; exactOutputDigest: string; numericalContentDigest: string; numericalCount: number; resultContentDigest: string }
}
export type InstrumentReplayRequest = {
  contract: "instrumentation.replay-check.request.v1"
  tenantId: string
  invocationId: string
  inputObservationIds: string[]
  original: {
    jobId: string; resultDigest: string; requestObservationId: string; resultObservationId: string
    payload: Record<string, unknown>; summary: ReplayOriginalSummary
  }
  currentSoftwareBinding: SoftwareBinding
}
export type ComputeSubmissionCustody = {
  contract: "pilot.compute-submission-custody.v1"
  tenantId: string; jobId: string; contractId: string; contractVersion: string
  inputDigest: string; parameterDigest: string; inputObservationIds: string[]
  payload: Record<string, unknown>; parameters: GovernedComputeSubmission["parameters"]
  standing: "UNADMITTED"; authoritative: false
}
const REPLAY_ID = "instrumentation.replay-check"
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/
const HEX = /^[a-f0-9]{64}$/
const IMAGE = /^sha256:[a-f0-9]{64}$/
let activeReplay = false

/** Re-executes registered local code. Original-job custody is verified by the API, never inferred from a hash. */
export function executeInstrumentReplay(
  payload: unknown, tenantId: string, declarations: Readonly<Record<string, Declaration>>,
  execute: (id: string, payload: unknown, tenantId: string) => unknown,
) {
  if (activeReplay) fail("recursive", "A replay cannot recursively execute another replay.")
  json(payload, 58 * 1024)
  const request = object(payload)
  exact(request, ["contract", "tenantId", "invocationId", "inputObservationIds", "original", "currentSoftwareBinding"])
  if (request.contract !== "instrumentation.replay-check.request.v1" || request.tenantId !== tenantId) fail("tenant", "Replay must use the exact contract and authenticated tenant.")
  identity(request.invocationId)
  const original = object(request.original)
  exact(original, ["jobId", "resultDigest", "requestObservationId", "resultObservationId", "payload", "summary"])
  identity(original.jobId); hexadecimal(original.resultDigest)
  const originalRequestId = identity(original.requestObservationId), originalResultId = identity(original.resultObservationId)
  const priorInput = object(original.payload), summary = object(original.summary), priorResult = object(summary.resultBinding)
  exact(summary, ["resultBinding", "comparison"])
  exact(priorResult, ["contractId", "contractVersion", "imageDigest"])
  const childId = identity(priorResult.contractId)
  if (childId === REPLAY_ID || !Object.hasOwn(declarations, childId)) fail("operation", "Replay requires a currently registered non-replay local operation.")
  const declaration = declarations[childId]!
  identity(priorResult.contractVersion)
  image(priorResult.imageDigest)
  if (priorInput.tenantId !== tenantId || priorInput.contract !== declaration.inputSchema) fail("input", "The retained original request must still be accepted by the selected operation schema and tenant.")
  const originalSources = sources(priorInput.inputObservationIds)
  if (originalSources.includes(originalRequestId) || originalSources.includes(originalResultId)
    || originalRequestId === originalResultId) fail("lineage", "Original request and result custody identities must be distinct from measurement sources.")
  const expectedSources = [...originalSources, originalRequestId, originalResultId].sort()
  const allSources = sources(request.inputObservationIds)
  if (canonical(allSources) !== canonical(expectedSources)) fail("lineage", "Replay lineage must exactly retain original sources, original request and original result custody.")
  const comparison = object(summary.comparison)
  exact(comparison, ["inputDigest", "exactOutputDigest", "numericalContentDigest", "numericalCount", "resultContentDigest"])
  for (const key of ["inputDigest", "exactOutputDigest", "numericalContentDigest", "resultContentDigest"]) if (typeof comparison[key] !== "string" || !IMAGE.test(comparison[key])) fail("original", "Original comparison commitments require explicit SHA-256 identities.")
  if (!Number.isSafeInteger(comparison.numericalCount) || Number(comparison.numericalCount) < 0 || Number(comparison.numericalCount) > 65_536) fail("bounds", "Original numeric comparison count exceeds the local result profile.")
  const originalInputDigest = hashCanonical(priorInput)
  if (comparison.inputDigest !== `sha256:${originalInputDigest}`) fail("original", "The original comparison does not bind its exact retained input.")
  const binding = object(request.currentSoftwareBinding)
  exact(binding, ["contractId", "contractVersion", "sourceDigest", "imageDigest", "libraries"])
  hexadecimal(binding.sourceDigest); image(binding.imageDigest)
  const libraries = object(binding.libraries)
  if (Object.keys(libraries).length < 1 || Object.keys(libraries).length > 32
    || Object.entries(libraries).some(([name, version]) => !name || name.length > 128 || typeof version !== "string" || !version || version.length > 128)) fail("binding", "Software libraries need explicit bounded declared versions.")
  if (binding.contractId !== childId || binding.contractVersion !== declaration.version) fail("binding", "Current software binding must name the actually selected registered operation and version.")
  let replayed: Record<string, unknown>
  activeReplay = true
  try { replayed = result(execute(childId, structuredClone(priorInput), tenantId), tenantId, originalSources) }
  finally { activeReplay = false }
  if (replayed.contract !== declaration.outputSchema) fail("output", "The replayed operation emitted a different registered schema.")
  if (![originalInputDigest, `sha256:${originalInputDigest}`].includes(String(replayed.inputDigest ?? replayed.requestDigest))) fail("output", "The replayed output does not bind the unchanged retained request.")
  const freshNumbers = numericLeaves(replayed), freshView = scientificView(replayed)
  const body = {
    contract: "instrumentation.replay-check.receipt.v1", tenantId, invocationId: request.invocationId,
    inputDigest: digest(request), sourceObservationIds: allSources,
    original: { jobId: original.jobId, resultDigest: original.resultDigest, contractId: childId, contractVersion: priorResult.contractVersion,
      imageDigest: priorResult.imageDigest, originalRecordVerification: "NOT_ESTABLISHED_BY_NUMERICAL_KERNEL" },
    replayed, replayedInputDigest: digest(priorInput),
    numericalComparison: { profile: "FINITE_BINARY64_LEAVES_AT_EXACT_JSON_POINTERS_V1", originalDigest: comparison.numericalContentDigest, replayedDigest: digest(freshNumbers),
      originalCount: comparison.numericalCount, replayedCount: freshNumbers.length, match: comparison.numericalContentDigest === digest(freshNumbers) && comparison.numericalCount === freshNumbers.length },
    resultContentComparison: { profile: "RESULT_SUBTREE_OR_TOP_LEVEL_WITHOUT_CUSTODY_V1", originalDigest: comparison.resultContentDigest, replayedDigest: digest(freshView), match: comparison.resultContentDigest === digest(freshView) },
    exactOutputComparison: { originalDigest: comparison.exactOutputDigest, replayedDigest: digest(replayed), match: comparison.exactOutputDigest === digest(replayed) },
    softwareBindingComparison: {
      current: structuredClone(binding), currentBindingStatus: "DECLARED_REQUEST_SNAPSHOT_NOT_RUNTIME_ATTESTATION",
      contractVersionMatch: priorResult.contractVersion === binding.contractVersion,
      originalSourceDigest: null, sourceDigestMatch: null,
      imageDigestMatch: priorResult.imageDigest !== null && binding.imageDigest !== null ? priorResult.imageDigest === binding.imageDigest : null,
      completeBindingIdentityEstablished: false,
    },
    standing: "UNADMITTED", authoritative: false, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false,
    executionAuthorized: false, independentVerificationEstablished: false,
    limitations: [
      "Replay executes the current registered method on unchanged retained input; it never overwrites the original invocation or result.",
      "Numeric comparison covers finite binary64 leaves at exact paths. Rational strings and missing values are covered separately by the result-content comparison.",
      "The result-content view selects /result when present; otherwise it removes only enumerated top-level custody and software metadata. Agreement is not physical, semantic or independent algorithm verification.",
      "The original retained wrapper does not record a source digest. Current binding is a declared snapshot; the new outer retained compute result records the actual replay worker image separately.",
      "Original PostgreSQL/object custody and the full original output are checked by the authenticated replay API before deriving bounded comparison commitments. This pure operator alone does not establish the existence or custody of an original database job.",
    ],
  }
  if (Buffer.byteLength(canonical(body)) > 1_048_576) fail("bounds", "Replay output exceeds its bounded artifact envelope.")
  return JSON.parse(canonical({ ...body, contentDigest: digest(body) })) as typeof body & { contentDigest: string }
}

/** A stable new idempotency key creates a new invocation; retrying that key reuses that invocation. */
export function replayInvocationId(tenantId: string, jobId: string, idempotencyKey: string): string {
  identity(tenantId); identity(jobId); identity(idempotencyKey)
  return `replay-${hashCanonical({ tenantId, jobId, idempotencyKey })}`
}
export function computeSubmissionCustodyKey(jobId: string, inputDigest: string): string {
  identity(jobId); hexadecimal(inputDigest)
  return `compute/${jobId}/inputs/${inputDigest}.json`
}
export function createComputeSubmissionCustody(job: ComputeJob, submission: GovernedComputeSubmission): ComputeSubmissionCustody {
  const value = {
    contract: "pilot.compute-submission-custody.v1" as const, tenantId: job.tenantId, jobId: job.id,
    contractId: submission.contractId, contractVersion: submission.contractVersion, inputDigest: submission.inputDigest,
    parameterDigest: hashCanonical(submission.parameters), inputObservationIds: [...submission.inputObservationIds],
    payload: structuredClone(submission.payload), parameters: structuredClone(submission.parameters),
    standing: "UNADMITTED" as const, authoritative: false as const,
  }
  validateComputeSubmissionCustody(value, job)
  return value
}
export function validateComputeSubmissionCustody(value: unknown, job: ComputeJob): GovernedComputeSubmission {
  json(value, MAX_COMPUTE_SUBMISSION_CUSTODY_BYTES, 12_288, 40)
  const custody = object(value)
  exact(custody, ["contract", "tenantId", "jobId", "contractId", "contractVersion", "inputDigest", "parameterDigest", "inputObservationIds", "payload", "parameters", "standing", "authoritative"])
  const parameters = object(custody.parameters)
  exact(parameters, parameters.requestEvidence === undefined ? ["tenantBound", "sourceEvidence"] : ["tenantBound", "sourceEvidence", "requestEvidence"])
  if (parameters.tenantBound !== true || !Array.isArray(parameters.sourceEvidence)) fail("custody", "The original input custody has no exact retained evidence bindings.")
  const boundParameters: GovernedComputeSubmission["parameters"] = { tenantBound: true,
    sourceEvidence: parameters.sourceEvidence.map(custodyReference),
    ...(parameters.requestEvidence === undefined ? {} : { requestEvidence: custodyReference(parameters.requestEvidence) }) }
  const payload = object(custody.payload)
  const computedInput = hashCanonical({ payload, sourceEvidence: parameters.sourceEvidence, ...(parameters.requestEvidence ? { requestEvidence: parameters.requestEvidence } : {}) })
  if (custody.contract !== "pilot.compute-submission-custody.v1" || custody.tenantId !== job.tenantId || custody.jobId !== job.id
    || custody.contractId !== job.contractId || custody.contractVersion !== job.contractVersion || custody.standing !== "UNADMITTED" || custody.authoritative !== false
    || custody.inputDigest !== job.inputDigest || computedInput !== job.inputDigest || custody.parameterDigest !== job.parameterDigest
    || hashCanonical(parameters) !== job.parameterDigest || canonical(custody.inputObservationIds) !== canonical(job.inputObservationIds)
    || canonical(payload) !== canonical(job.payload)) fail("custody", "Original input custody is not bound to the immutable job payload, lineage and input/parameter digests.")
  return structuredClone({ contractId: job.contractId as GovernedComputeSubmission["contractId"], contractVersion: job.contractVersion, idempotencyKey: job.idempotencyKey,
    inputDigest: job.inputDigest, inputObservationIds: job.inputObservationIds, parameters: boundParameters, payload, retainedInputs: [] })
}
function custodyReference(value: unknown) {
  const ref = object(value)
  exact(ref, ["observationId", "observationDigest", "objectKey"])
  const observationId = identity(ref.observationId)
  if (typeof ref.observationDigest !== "string" || !IMAGE.test(ref.observationDigest)
    || ref.objectKey !== `observations/by-digest/${ref.observationDigest.slice(7)}.json`) fail("custody", "Retained replay evidence bindings must be exact content-addressed references.")
  return { observationId, observationDigest: ref.observationDigest, objectKey: ref.objectKey as string }
}
export function replayResultObservation(id: string, tenantId: string, jobId: string, resultDigest: string, summary: ReplayOriginalSummary) {
  identity(id); identity(tenantId); identity(jobId); hexadecimal(resultDigest)
  return { id, tenantId, contract: "pilot.replay-original-result-claim.v1", originalJobId: jobId, retainedResultDigest: resultDigest,
    summary: structuredClone(summary), originalRecordCustody: "DECLARED_REFERENCE_TO_EXISTING_RETAINED_COMPUTE_RESULT" }
}
/** Called only after the API verifies the full retained wrapper against its durable job. */
export function createReplayOriginalSummary(retainedResult: RetainedComputeResult, originalPayload: Record<string, unknown>): ReplayOriginalSummary {
  const lineage = sources(originalPayload.inputObservationIds), tenantId = identity(originalPayload.tenantId)
  const output = result(retainedResult.value, tenantId, lineage), expectedInput = hashCanonical(originalPayload)
  if (![expectedInput, `sha256:${expectedInput}`].includes(String(output.inputDigest ?? output.requestDigest))) fail("original", "The verified original output does not bind the retained original input.")
  const numbers = numericLeaves(output)
  return { resultBinding: { contractId: retainedResult.contractId, contractVersion: retainedResult.contractVersion, imageDigest: retainedResult.imageDigest },
    comparison: { inputDigest: digest(originalPayload), exactOutputDigest: digest(output), numericalContentDigest: digest(numbers), numericalCount: numbers.length, resultContentDigest: digest(scientificView(output)) } }
}
function result(value: unknown, tenantId: string, lineage: string[]): Record<string, unknown> {
  json(value, 1_048_576, 65_536, 40)
  const output = object(value), { contentDigest, ...body } = output
  const hash = hashCanonical(body)
  if (output.tenantId !== tenantId || output.standing !== "UNADMITTED" || output.authoritative !== false
    || output.sourceLinkage !== "DECLARED_REFERENCES" || output.measurementSupportEstablished !== false
    || (output.executionAuthorized !== undefined && output.executionAuthorized !== false)
    || canonical(sources(output.sourceObservationIds)) !== canonical(lineage)
    || ![hash, `sha256:${hash}`].includes(String(contentDigest))) fail("output", "Replay results must retain exact tenant, source, content integrity and non-authority boundaries.")
  return output
}
function scientificView(output: Record<string, unknown>): unknown {
  if (Object.hasOwn(output, "result")) return output.result
  const ignored = new Set(["contract", "tenantId", "inputDigest", "requestDigest", "contentDigest", "standing", "authoritative", "sourceLinkage", "measurementSupportEstablished", "executionAuthorized", "sourceObservationIds", "methodVersion", "operationVersion", "requestContract", "limitations", "numericalPolicy", "library", "runtime", "softwareBinding"])
  return Object.fromEntries(Object.entries(output).filter(([key]) => !ignored.has(key)))
}
function numericLeaves(value: unknown): { path: string; value: number }[] {
  const found: { path: string; value: number }[] = []
  const visit = (item: unknown, path: string) => {
    if (typeof item === "number") found.push({ path, value: item })
    else if (Array.isArray(item)) item.forEach((child, i) => visit(child, `${path}/${i}`))
    else if (item && typeof item === "object") for (const key of Object.keys(item).sort()) visit((item as Record<string, unknown>)[key], `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`)
  }
  visit(scientificView(object(value)), "")
  return found
}
function digest(value: unknown) { return `sha256:${hashCanonical(value)}` }
function fail(code: string, message: string): never { throw new FoundationError(`instrument-replay-${code}`, message, code === "bounds" ? 413 : 409) }
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("shape", "Replay requires plain finite JSON objects."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, fields: string[]) { if (Object.keys(value).length !== fields.length || fields.some((key) => !Object.hasOwn(value, key))) fail("shape", "Unexpected or missing replay field.") }
function identity(value: unknown): string { if (typeof value !== "string" || !ID.test(value)) fail("identity", "Replay identities must be bounded tokens."); return value as string }
function hexadecimal(value: unknown): void { if (typeof value !== "string" || !HEX.test(value)) fail("digest", "Replay requires a lowercase SHA-256 digest.") }
function image(value: unknown): void { if (value !== null && (typeof value !== "string" || !IMAGE.test(value))) fail("binding", "An image identity must be null or a SHA-256 image digest.") }
function sources(value: unknown): string[] { if (!Array.isArray(value) || value.length < 1 || value.length > 1000) fail("lineage", "Replay sources must be a bounded nonempty set."); const refs = value.map(identity); if (new Set(refs).size !== refs.length) fail("lineage", "Duplicate replay source identity."); return refs.sort() }
function json(value: unknown, maxBytes: number, maxNodes = 4096, maxDepth = 32): void {
  let nodes = 0; const ancestors = new Set<object>()
  const visit = (item: unknown, depth: number) => {
    if (++nodes > maxNodes || depth > maxDepth) fail("bounds", "Replay exceeds the retained JSON node or depth budget.")
    if (item === null || typeof item === "string" || typeof item === "boolean") return
    if (typeof item === "number") { if (!Number.isFinite(item)) fail("shape", "Nonfinite replay data is refused."); return }
    if (!item || typeof item !== "object" || ancestors.has(item)) fail("shape", "Replay requires acyclic finite JSON.")
    const descriptors = Object.getOwnPropertyDescriptors(item)
    if (Object.getOwnPropertySymbols(item).length || Object.values(descriptors).some((d) => !Object.hasOwn(d, "value"))) fail("shape", "Replay accessors and symbols are refused.")
    if (Array.isArray(item)) { if (Object.keys(item).length !== item.length || Object.keys(descriptors).length !== item.length + 1) fail("shape", "Replay requires dense arrays.") }
    else { object(item); if (Object.keys(item).length !== Object.keys(descriptors).length) fail("shape", "Replay hidden fields are refused.") }
    ancestors.add(item)
    for (const [key, child] of Object.entries(item)) { if (["__proto__", "constructor", "prototype"].includes(key)) fail("shape", "Unsafe replay key."); visit(child, depth + 1) }
    ancestors.delete(item)
  }
  visit(value, 0)
  if (Buffer.byteLength(canonical(value)) > maxBytes) fail("bounds", "Replay exceeds its bounded byte envelope.")
}
