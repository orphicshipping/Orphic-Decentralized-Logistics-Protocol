import { ORDER } from "./baseline"

/**
 * Order 06 design. Fixture sessions remain the only identities in this tree.
 * Production authentication is not implemented.
 */

export const AUTHORITY_DESIGN = {
  contract: "industrial.authority-design.v1" as const,
  order: ORDER,
  stage: "06" as const,
  status: "designed" as const,
  implemented: false as const,
  fixtureIdentity: true as const,
  productionAuthentication: false as const,
  assurance: "local-development" as const,
  roles: {
    propose: "acquisition-worker",
    validate: "domain-reviewer",
    admit: "admission-authority",
    correct: "admission-authority",
    revoke: "admission-authority",
  },
  workerMayAdmit: false as const,
  syntheticRemainsSynthetic: true as const,
  crossTenant: "fail-closed" as const,
  revokedRightsSurviveRestore: false as const,
  reviewAndAuthoritativeQueriesStayDistinct: true as const,
  credentialChangesRequireSeparateApproval: true as const,
} as const

export function assertAuthorityDesign() {
  if (AUTHORITY_DESIGN.implemented || AUTHORITY_DESIGN.productionAuthentication) {
    throw new Error("Production authentication is designed and not implemented.")
  }
  if (AUTHORITY_DESIGN.workerMayAdmit || AUTHORITY_DESIGN.assurance !== "local-development") {
    throw new Error("A worker cannot admit, and the live assurance is still local-development.")
  }
  distinctRoles(AUTHORITY_DESIGN.roles.admit, AUTHORITY_DESIGN.roles.propose)
}

function distinctRoles(left: string, right: string) {
  if (left === right) throw new Error("The proposer and the admission authority are different roles.")
}
