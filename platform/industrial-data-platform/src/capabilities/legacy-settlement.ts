import { canonical, FoundationError } from "../foundation/canonical"
import { prepareGovernedComputeSubmission, retainedEnvelopeDigest, validateRetainedDecisionEnvelope } from "../pilot/governed-compute"

/** Settlement sources already live inside the immutable decision. Preserve that
 * custody boundary instead of permitting replacement observation references. */
export function prepareCapabilitySettlement(payload: Record<string, unknown>, tenantId: string, idempotencyKey: string) {
  const keys = ["tenantId", "decisionEnvelope", "retainedInputDigest", "settlement"]
  if (Object.keys(payload).length !== keys.length || keys.some(key => !Object.hasOwn(payload, key)) || payload.tenantId !== tenantId) fail()
  const envelope = validateRetainedDecisionEnvelope(payload.decisionEnvelope, tenantId)
  if (payload.retainedInputDigest !== retainedEnvelopeDigest(envelope)) fail()
  const prepared = prepareGovernedComputeSubmission({ tenantId, contractId: "decision.settlement-capture",
    contractVersion: "decision.settlement-capture.v1", idempotencyKey,
    payload: { decision: envelope.decision, settlement: payload.settlement }, sourceEvidence: [] })
  if (canonical(prepared.payload) !== canonical(payload)) fail()
  return prepared
}
function fail(): never { throw new FoundationError("capability-settlement-custody", "Settlement requires the exact tenant-bound normalized retained decision envelope and digest.", 409) }
