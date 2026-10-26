import type { TrackedSource } from "./inventory"
import { INVENTORY } from "./inventory"

/**
 * A draft policy record cannot appoint its reviewer or grant a permission.
 * Unknown terms stay unresolved.
 */

export type PolicyAction = "unresolved" | "refused"

export type SourcePolicy = {
  contract: "source.policy.v1"
  sourceId: string
  termsVersion: null
  termsDigest: null
  reviewer: null
  grantsPermission: false
  expiry: null
  actions: {
    access: PolicyAction
    retention: PolicyAction
    transformation: PolicyAction
    display: PolicyAction
    redistribution: PolicyAction
    commercialUse: "refused"
  }
}

export function sourcePolicy(source: TrackedSource): SourcePolicy {
  const redistribution: PolicyAction = source.redistribution === "NOT_GRANTED" ? "refused" : "unresolved"
  return {
    contract: "source.policy.v1",
    sourceId: source.id,
    termsVersion: null,
    termsDigest: null,
    reviewer: null,
    grantsPermission: false,
    expiry: null,
    actions: {
      access: "unresolved",
      retention: "unresolved",
      transformation: "unresolved",
      display: "unresolved",
      redistribution,
      commercialUse: "refused",
    },
  }
}

export function sourcePolicies(): SourcePolicy[] {
  return INVENTORY.map((source) => sourcePolicy(source))
}
