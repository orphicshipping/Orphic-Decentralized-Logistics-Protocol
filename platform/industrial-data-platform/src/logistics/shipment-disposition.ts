import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import type { PilotPrincipal } from "../pilot/auth"
import type { ComputeJob } from "../scaling/queue"
import { type GovernedComputeSubmission, type RetainedComputeResult, type RetainedObservationEnvelope, retainedObservationReferences } from "../pilot/governed-compute"

export const SHIPMENT_DISPOSITION_REQUEST = "pilot.shipment-exception-disposition.request.v1"
export const SHIPMENT_DISPOSITION_OBSERVATION = "pilot.shipment-exception-disposition.v1"
const decisions = ["ACCEPT_ASSESSMENT", "REJECT_ASSESSMENT", "REQUEST_MORE_EVIDENCE"] as const

export function parseShipmentDisposition(value: unknown) {
  const raw = record(value)
  exact(raw, ["contract", "jobId", "resultDigest", "decision", "reason", "priorDisposition"])
  if (raw.contract !== SHIPMENT_DISPOSITION_REQUEST || !decisions.includes(raw.decision as typeof decisions[number])) fail("Unsupported disposition contract or decision.")
  const jobId = text(raw.jobId, 256), resultDigest = text(raw.resultDigest, 64)
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(jobId) || !/^[0-9a-f]{64}$/.test(resultDigest)) fail("Exact retained job and result digest are required.")
  const priorDisposition = raw.priorDisposition === null ? null : retainedObservationReferences([raw.priorDisposition])[0]!
  return { jobId, resultDigest, decision: raw.decision as typeof decisions[number], reason: text(raw.reason, 2000), priorDisposition }
}

/** The application calls this only after loading the tenant's immutable job,
 * result and optional predecessor. It records an operator opinion, not release. */
export function prepareShipmentDisposition(value: unknown, principal: PilotPrincipal, job: ComputeJob, result: RetainedComputeResult, submission: GovernedComputeSubmission, prior: RetainedObservationEnvelope | null) {
  const request = parseShipmentDisposition(value)
  if (principal.assurance !== "oidc-verified" || !["pilot:compute-read", "pilot:observation-retain"].every(role => principal.roles.includes(role))) {
    throw new FoundationError("forbidden", "Disposition requires current compute-read and observation-retain permissions.", 403)
  }
  if (request.priorDisposition && !principal.roles.includes("pilot:observation-read")) throw new FoundationError("forbidden", "A correction requires permission to inspect its predecessor.", 403)
  if (job.tenantId !== principal.tenantId || job.id !== request.jobId || job.state !== "succeeded" || job.outputDigest !== request.resultDigest
    || job.contractId !== "logistics.shipment-exception" || result.jobId !== job.id || result.contractId !== job.contractId) fail("Disposition must bind the exact successful shipment-exception result.")
  const assessment = record(result.value)
  const { contentDigest, ...body } = assessment
  if (assessment.contract !== "logistics.shipment-exception.receipt.v1" || assessment.tenantId !== principal.tenantId
    || contentDigest !== `sha256:${hashCanonical(body)}` || assessment.authoritative !== false || assessment.standing !== "UNADMITTED"
    || assessment.executionAuthorized !== false) fail("Disposition requires the retained bounded assessment receipt.")
  const ruleDigest = text(assessment.ruleDigest, 71)
  if (!/^sha256:[0-9a-f]{64}$/.test(ruleDigest)) fail("The assessment must retain its exact rule digest.")
  const sources = submission.parameters.sourceEvidence, requestEvidence = submission.parameters.requestEvidence
  if (submission.inputDigest !== job.inputDigest || hashCanonical(submission.parameters) !== job.parameterDigest) fail("Original submission custody must match this job.")
  if (!Array.isArray(sources) || !requestEvidence) fail("Original source and request custody are required.")
  const binding = { jobId: job.id, inputDigest: job.inputDigest, resultDigest: job.outputDigest, assessmentDigest: contentDigest, ruleDigest,
    sourceEvidence: structuredClone(sources), requestEvidence: structuredClone(requestEvidence) }
  if (request.priorDisposition === null ? prior !== null : prior === null) fail("Correction predecessor must be resolved exactly.")
  if (prior) {
    const previous = prior.observation
    if (prior.tenantId !== principal.tenantId || prior.observationId !== request.priorDisposition!.observationId || prior.observationDigest !== request.priorDisposition!.observationDigest
      || previous.contract !== SHIPMENT_DISPOSITION_OBSERVATION || canonical(previous.binding) !== canonical(binding)) fail("A correction must reference a disposition of this exact assessment.")
  }
  const observation = { contract: SHIPMENT_DISPOSITION_OBSERVATION, tenantId: principal.tenantId, actor: { subject: text(principal.subject, 256), assurance: principal.assurance },
    binding, decision: request.decision, reason: request.reason,
    priorDisposition: request.priorDisposition && { observationId: request.priorDisposition.observationId, observationDigest: request.priorDisposition.observationDigest },
    recordedTimeBasis: "DATABASE_AUDIT_RETENTION_TIME", standing: "UNADMITTED", authoritative: false, executionAuthorized: false, externalActionPerformed: false,
    meaning: "OPERATOR_OPINION_ON_EXACT_ASSESSMENT_NOT_RELEASE_OR_DISPATCH" }
  return { id: `shipment-disposition-${hashCanonical(observation)}`, ...observation }
}

function record(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) fail("An object is required."); return value as Record<string, unknown> }
function exact(value: Record<string, unknown>, keys: string[]) { if (canonical(Object.keys(value).sort()) !== canonical([...keys].sort())) fail("Disposition fields must match the closed contract.") }
function text(value: unknown, limit: number): string { if (typeof value !== "string" || !value.length || value.length > limit || value.trim() !== value || /[\u0000-\u001f\u007f]/.test(value)) fail("A bounded literal string is required."); return value as string }
function fail(message: string): never { throw new FoundationError("shipment-disposition", message, 409) }
