import { FoundationError, hashCanonical } from "../foundation/canonical"
import type { RegisteredTransformation } from "../scaling/contracts"
import { assertRetainedDecisionMatch, prepareGovernedComputeSubmission, validateRetainedObservationEnvelope, type GovernedComputeSubmission } from "../pilot/governed-compute"
import { CAPABILITY_MARKER, object, parseCapabilityJobRequest, validateCapabilitySelection, validateCapabilitySemantics } from "./execution"
import { computeRequestProfile } from "../pilot/catalog-request-profile"
import { prepareCapabilitySettlement } from "./legacy-settlement"

/** Resolves only existing immutable object custody and produces the existing governed submission. */
export async function prepareCapabilitySubmission(input: {
  tenantId: string
  raw: unknown
  resolveImplementation: (capabilityId: string, version: string, implementationId: string, implementationVersion: string) => RegisteredTransformation
  load: (key: string) => Promise<unknown>
  now?: Date
}): Promise<GovernedComputeSubmission> {
  const request = parseCapabilityJobRequest(input.raw, input.tenantId)
  const spec = input.resolveImplementation(request.capability.id, request.capability.version, request.implementation.id, request.implementation.version)
  validateCapabilitySelection(request, spec)
  const remaining = Date.parse(request.deadline) - (input.now ?? new Date()).getTime()
  if (remaining < spec.resources.timeoutMs || remaining > 86_400_000) throw new FoundationError("capability-deadline", "The bounded UTC deadline must allow one full implementation attempt within one day.", 409)
  const retained = validateRetainedObservationEnvelope(await input.load(request.requestEvidence.objectKey), input.tenantId, request.requestEvidence)
  const observation = retained.observation
  if (observation.contract !== "pilot.capability-request.v1" || observation.tenantId !== input.tenantId
    || Object.keys(observation).some(key => !["id", "contract", "tenantId", "request"].includes(key))) {
    throw new FoundationError("capability-request-custody", "Capability input requires an exact tenant-bound retained request observation.", 409)
  }
  const payload = structuredClone(object(observation.request))
  if (Object.hasOwn(payload, CAPABILITY_MARKER) || payload.tenantId !== input.tenantId) throw new FoundationError("capability-tenant", "Retained capability input has an invalid tenant or reserved binding.", 403)
  validateCapabilitySemantics(request, payload)
  const requiresRequestEvidence = computeRequestProfile(spec.id, spec.inputSchema).requiresRequestEvidence
  const settlement = spec.id === "decision.settlement-capture"
  const submission = settlement ? prepareCapabilitySettlement(payload, input.tenantId, request.idempotencyKey) : prepareGovernedComputeSubmission({
    tenantId: input.tenantId,
    contractId: spec.id, contractVersion: spec.version, idempotencyKey: request.idempotencyKey,
    sourceEvidence: request.sourceEvidence.map(({ observationId, observationDigest }) => ({ observationId, observationDigest })),
    ...(requiresRequestEvidence ? { requestEvidence: { observationId: request.requestEvidence.observationId, observationDigest: request.requestEvidence.observationDigest } } : {}),
    payload,
  })
  if (settlement) {
    const envelope = object(payload.decisionEnvelope)
    assertRetainedDecisionMatch(envelope, await input.load(String(envelope.objectKey)), input.tenantId)
  }
  submission.payload = { ...submission.payload, [CAPABILITY_MARKER]: { contract: "capability.job-binding.v1", request, requestDigest: hashCanonical(request) } }
  submission.inputDigest = hashCanonical({ payload: submission.payload, sourceEvidence: submission.parameters.sourceEvidence,
    ...(submission.parameters.requestEvidence ? { requestEvidence: submission.parameters.requestEvidence } : {}) })
  return submission
}
