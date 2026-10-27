import { hashCanonical } from "../foundation/canonical"

/**
 * Admission contract from the 23 October 2026 design baseline.
 * The state fabric owns the contract. The ledger is the only writer.
 * Projection, NCP, clients, maps and search are not writers.
 * Admission accepts a candidate into the record. It does not make it universally true,
 * and it does not make it eligible for release.
 */
export const ADMISSION_OWNER = {
  contractFabric: "state",
  writer: "ledger",
  notWriters: ["projection", "ncp", "client", "map", "search"],
} as const

export const SYNTHETIC_ADMISSION_POLICY = "policy.synthetic-demonstration"

export type AdmissionRequest = {
  candidateId: string
  candidateDigest: string
  artifactDigest: string
  verifiedArtifactDigest: string | null
  expectedHead: string
  currentHead: string
  idempotencyKey: string
  payloadDigest: string
  prior: { idempotencyKey: string; payloadDigest: string } | null
  actorId: string
  policyId: string
  policyAllowsAdmission: boolean
  audience: "INTERNAL" | "CUSTOMER"
  sourceId: string
  identityStatus: "UNRESOLVED" | "ISSUED"
  entityId: string | null
  validTime: string | null
  observedTime: string | null
  acquiredTime: string | null
  synthetic: boolean
  sourceTruthClaimed: boolean
}

export type AdmissionDecision = {
  disposition: "ADMITTED" | "REFUSED"
  code: string
  reasons: string[]
  sourceTruthClaimed: false
  verificationLevel: "PROVENANCE"
  releaseEligible: false
  standing: "DEMONSTRATION" | null
  canonicalId: string | null
  notation: string | null
  notationReplacesReference: false
  entityId: string | null
  outboxType: "admission.outbox" | null
}

export function admissionPayloadDigest(input: {
  candidateId: string
  candidateDigest: string
  artifactDigest: string
  actorId: string
  policyId: string
  sourceId: string
  identityStatus: "UNRESOLVED" | "ISSUED"
  entityId: string | null
  validTime: string | null
  observedTime: string | null
  acquiredTime: string | null
  synthetic: boolean
  sourceTruthClaimed: boolean
}): string {
  return hashCanonical(input)
}

export function decideAdmission(request: AdmissionRequest): AdmissionDecision {
  const refused = (code: string, reasons: string[]): AdmissionDecision => ({
    disposition: "REFUSED",
    code,
    reasons,
    sourceTruthClaimed: false,
    verificationLevel: "PROVENANCE",
    releaseEligible: false,
    standing: null,
    canonicalId: null,
    notation: null,
    notationReplacesReference: false,
    entityId: null,
    outboxType: "admission.outbox",
  })

  if (request.sourceTruthClaimed) {
    return refused("TRUTH_CLAIM", ["Admission does not make a source claim true."])
  }
  if (request.audience === "CUSTOMER") {
    return refused("CUSTOMER_AUDIENCE", ["No customer delivery contract exists."])
  }
  if (!request.verifiedArtifactDigest) {
    return refused("BYTE_UNVERIFIED", ["Retained bytes must be verified before a ledger reference is admitted."])
  }
  if (request.verifiedArtifactDigest !== request.artifactDigest) {
    return refused("DIGEST_MISMATCH", ["The verified bytes do not match the artifact digest on the request."])
  }
  if (request.expectedHead !== request.currentHead) {
    return refused("STALE_REVISION", ["The expected ledger head does not match the current head."])
  }
  if (request.prior && request.prior.idempotencyKey === request.idempotencyKey && request.prior.payloadDigest !== request.payloadDigest) {
    return refused("IDEMPOTENCY_CONFLICT", ["That idempotency key was already used for a different payload."])
  }
  if (
    request.policyId !== SYNTHETIC_ADMISSION_POLICY ||
    !request.policyAllowsAdmission ||
    !request.synthetic
  ) {
    return refused("POLICY", [
      "Only the named synthetic demonstration policy can pass this gate.",
      "Internal qualification of a real source is not an admission policy.",
    ])
  }
  if (request.identityStatus !== "ISSUED" || !request.entityId) {
    return refused("IDENTITY_UNRESOLVED", ["A name or a content hash is not an issued entity identity."])
  }
  if (request.entityId === request.artifactDigest || request.entityId === request.candidateDigest) {
    return refused("IDENTITY_NOT_OPAQUE", ["The entity id must not be the content digest."])
  }
  if (!request.validTime || !request.observedTime || !request.acquiredTime) {
    return refused("CLOCKS_INCOMPLETE", ["Valid time, observed time and acquired time stay separate and are all required."])
  }
  if (!request.actorId || !request.candidateId) {
    return refused("ACTOR_OR_CANDIDATE_MISSING", ["The receipt names who decided and which candidate was decided."])
  }
  return {
    disposition: "ADMITTED",
    code: "ADMITTED_INTO_RECORD",
    reasons: [
      "Accepted into the record under the synthetic demonstration policy.",
      "Not universally true.",
      "Not eligible for release.",
    ],
    sourceTruthClaimed: false,
    verificationLevel: "PROVENANCE",
    releaseEligible: false,
    standing: "DEMONSTRATION",
    canonicalId: request.entityId,
    notation: `notation://record/${request.entityId}`,
    notationReplacesReference: false,
    entityId: request.entityId,
    outboxType: "admission.outbox",
  }
}

export function notationIdentity(input: { admitted: boolean; recordId: string }): string {
  if (!input.admitted) {
    throw new Error("notation:// identity is issued only on an admission receipt.")
  }
  return `notation://record/${input.recordId}`
}
