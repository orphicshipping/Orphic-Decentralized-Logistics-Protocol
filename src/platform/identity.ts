import { hashCanonical } from "../foundation/canonical"
import { CONTRACT_VERSION, type IdentityCandidate, type IdentityResolution } from "./contracts"

/**
 * A similar name is not a merge.
 * An issuer-assigned key can issue a local-development entity id.
 * That id does not admit the observations and it is not production identity.
 */

const ISSUER_KEY = /^(usdot|series|market|product):[A-Za-z0-9._:-]+$/

export function observationLabel(native: IdentityLabelSource): { label: string | null; labelPresence: "PRESENT" | "UNAVAILABLE" } {
  const field = native.legal_name ?? native.series ?? native.market ?? native.product ?? null
  const raw = field && typeof field === "object" && "raw" in field ? field.raw : null
  if (typeof raw === "string" && raw.length) return { label: raw, labelPresence: "PRESENT" }
  return { label: null, labelPresence: "UNAVAILABLE" }
}

type IdentityLabelSource = Record<string, { raw?: string | null } | undefined>

export function decideIdentity(input: {
  basis: IdentityResolution["basis"]
  workspaceId: string
  sourceId: string
  left: Pick<IdentityCandidate, "id" | "observationId" | "contentDigest" | "recordKey" | "label">
  right: Pick<IdentityCandidate, "id" | "observationId" | "contentDigest" | "recordKey" | "label">
}): IdentityResolution {
  const observations = [input.left.observationId, input.right.observationId].sort()
  const digests = [input.left.contentDigest, input.right.contentDigest].sort()
  const sameBytes = input.left.contentDigest === input.right.contentDigest
  const sameKey = input.left.recordKey === input.right.recordKey
  const key = input.left.recordKey
  const labelIsTheKey = [input.left.label, input.right.label].some(
    (label) => label != null && label.toLowerCase() === key.toLowerCase(),
  )
  if (input.basis === "issuer-assigned-key" && sameKey && ISSUER_KEY.test(key) && !labelIsTheKey) {
    const canonicalId = `entity.local.${hashCanonical({
      assurance: "local-development",
      workspaceId: input.workspaceId,
      sourceId: input.sourceId,
      issuerKey: key,
    }).slice(0, 24)}`
    return {
      contract: "identity.resolution",
      contractVersion: CONTRACT_VERSION,
      id: `resolution-issuer-${observations.join(":")}`,
      workspaceId: input.workspaceId,
      sourceId: input.sourceId,
      decision: "ISSUED",
      policy: "policy.identity.issuer-key.local-development",
      scope: input.workspaceId,
      conditions:
        "The shared evidence is an issuer-assigned key, not a name. A local-development entity id was issued. The observations stay unadmitted.",
      supportingObservations: observations,
      contentDigests: digests,
      canonicalId,
      assurance: "local-development",
      admission: "UNADMITTED",
      productionIdentity: false,
      scientificAuthority: false,
      basis: input.basis,
    }
  }
  const conditions = input.basis === "name" || labelIsTheKey
    ? "The only likeness is a name or label. Names are not identity. Both observations remain."
    : input.basis === "issuer-assigned-key"
      ? "The issuer-assigned key is missing, differs, or is only a label. No entity id is issued."
      : sameBytes && sameKey
        ? "The retained bytes and the source key already match. That is one observation, not an issued entity."
        : "The source key matches and the retained bytes differ, or the attributes only resemble each other. Both observations remain. Nothing is merged."
  return {
    contract: "identity.resolution",
    contractVersion: CONTRACT_VERSION,
    id: `resolution-${input.basis}-${observations.join(":")}`,
    workspaceId: input.workspaceId,
    sourceId: input.sourceId,
    decision: "REFUSED",
    policy: "policy.identity.no-name-merge",
    scope: input.workspaceId,
    conditions,
    supportingObservations: observations,
    contentDigests: digests,
    canonicalId: null,
    assurance: null,
    admission: "UNADMITTED",
    productionIdentity: false,
    scientificAuthority: false,
    basis: input.basis,
  }
}

export function reviseIdentity(prior: IdentityResolution, action: "split" | "merge-request"): IdentityResolution & {
  priorResolutionId: string
  rewritten: false
} {
  if (action === "merge-request" || prior.decision !== "ISSUED" || prior.canonicalId == null) {
    const refused = decideIdentity({
      basis: "name",
      workspaceId: prior.workspaceId,
      sourceId: prior.sourceId,
      left: { id: prior.id, observationId: prior.supportingObservations[0] ?? prior.id, contentDigest: prior.contentDigests[0] ?? `sha256:${"0".repeat(64)}`, recordKey: "name:left", label: "similar" },
      right: { id: `${prior.id}-b`, observationId: prior.supportingObservations[1] ?? `${prior.id}-b`, contentDigest: prior.contentDigests[1] ?? `sha256:${"1".repeat(64)}`, recordKey: "name:right", label: "similar" },
    })
    return { ...refused, priorResolutionId: prior.id, rewritten: false }
  }
  const canonicalId = `entity.local.${hashCanonical({ prior: prior.canonicalId, action }).slice(0, 24)}`
  return {
    ...prior,
    id: `${prior.id}-split`,
    priorResolutionId: prior.id,
    canonicalId,
    conditions: "The prior local entity stays in history. The split issues a new local id and does not rewrite the earlier resolution.",
    rewritten: false,
  }
}
