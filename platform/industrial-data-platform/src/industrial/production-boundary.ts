/**
 * Production profile boundary. Fixture tokens stay on the local-development profile.
 * No production identity provider is configured, and a draft is not a reviewed policy.
 */

export const PRODUCTION_IDP = {
  provider: null,
  configured: false as const,
  assurance: "local-development" as const,
} as const

export const REAL_SOURCE_REVIEW_PACKET = {
  action: "Authorize a named reviewer to approve one real-source policy record.",
  resource: "The reviewer identity and the source terms, retention, transformation, display, redistribution, and commercial-use decisions.",
  data: "Retained terms digest, version, expiry or review trigger, and the source identifier. No new credential is minted here.",
  cost: "No spend is included in this packet.",
  approval: "A person with admission authority. The acquisition worker and this policy code cannot appoint that reviewer.",
  currentDecision: "REFUSED" as const,
  reviewedPolicyId: null,
  reviewer: null,
  draftIsReviewed: false as const,
} as const

export function authorizeProfile(input: {
  profile: "local-development" | "production"
  token: string
  assurance: string
  expiresAt: string
  now: string
  sessionWorkspaceId: string
  requestedWorkspaceId: string
  clientSuppliedRole?: string
}): { accepted: boolean; code: string; clientRoleIgnored: true } {
  if (input.expiresAt <= input.now) {
    return { accepted: false, code: "expired", clientRoleIgnored: true }
  }
  if (input.requestedWorkspaceId !== input.sessionWorkspaceId) {
    return { accepted: false, code: "tenant-mismatch", clientRoleIgnored: true }
  }
  if (input.profile === "production") {
    if (input.token.startsWith("local.") || input.assurance === "local-development") {
      return { accepted: false, code: "fixture-token-refused", clientRoleIgnored: true }
    }
    return { accepted: false, code: "idp-absent", clientRoleIgnored: true }
  }
  if (input.assurance !== "local-development") {
    return { accepted: false, code: "assurance", clientRoleIgnored: true }
  }
  return { accepted: true, code: "fixture-profile", clientRoleIgnored: true }
}

export function realSourceAdmission(input: {
  policyStatus: "draft" | "reviewed"
  reviewer: string | null
  appointedBy: "worker" | "policy-code" | "authorized-reviewer" | null
}): { decision: "REFUSED"; reviewed: false; code: string } {
  if (input.appointedBy === "worker" || input.appointedBy === "policy-code") {
    return { decision: "REFUSED", reviewed: false, code: "self-appointed-reviewer" }
  }
  if (input.policyStatus !== "reviewed" || !input.reviewer || input.appointedBy !== "authorized-reviewer") {
    return { decision: "REFUSED", reviewed: false, code: "policy-not-reviewed" }
  }
  return { decision: "REFUSED", reviewed: false, code: "no-reviewed-policy-on-record" }
}
