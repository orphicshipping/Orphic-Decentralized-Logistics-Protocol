import { LIMITS } from "../foundation/canonical"
import { INVENTORY } from "../platform/inventory"
import { ORDER } from "./baseline"

/**
 * Order 02. Full program scope is declared here.
 * Numeric acceptance values stay unresolved until workload evidence exists.
 * An unresolved value is not zero, and a fixture is not a substitute source.
 */

export const OPERATING_CONTRACT = "industrial.operating.v1"

export const REQUIRED_SCOPE = {
  materialClasses: ["resin", "metal", "concentrate", "fuel", "other"],
  operations: ["extraction", "processing", "production", "inventory", "consumption"],
  modes: ["land", "air", "sea"],
  decisionTypes: [
    "production-interruption",
    "demand-readiness",
    "usable-capacity",
    "congestion",
    "connection-failure",
    "stock-imbalance",
    "route-suitability",
    "recovery-choice",
    "cost-to-serve",
  ],
  qualified: false as const,
}

export const ENGINEERING_CAPS = {
  listingBound: LIMITS.listingBound,
  exactScanMaxBytes: LIMITS.exactScanMaxBytes,
  projectionBatchRecords: LIMITS.projectionBatchRecords,
  projectionBatchMaxBytes: LIMITS.projectionBatchMaxBytes,
  intakeMaxBytes: LIMITS.intakeMaxBytes,
  note: "These are existing engineering caps. They are not workload acceptance thresholds.",
} as const

export const ACCEPTANCE_CRITERIA = [
  "availability",
  "tail-latency",
  "freshness-lag",
  "positional-uncertainty",
  "time-uncertainty",
  "quantity-uncertainty",
  "reconciliation-error",
  "recovery-point-objective",
  "recovery-time-objective",
  "retention",
  "operating-cost",
  "support-coverage",
  "event-rate",
  "concurrent-jobs",
  "historical-volume",
] as const

export type Criterion = {
  id: (typeof ACCEPTANCE_CRITERIA)[number]
  value: null
  presence: "unavailable"
  ownerRole: "product/domain lead" | "operations/storage owner" | "engineering lead"
  evidence: "A local sample is not an approved threshold. This value stays unresolved."
}

const OWNER: Record<(typeof ACCEPTANCE_CRITERIA)[number], Criterion["ownerRole"]> = {
  availability: "operations/storage owner",
  "tail-latency": "engineering lead",
  "freshness-lag": "engineering lead",
  "positional-uncertainty": "product/domain lead",
  "time-uncertainty": "product/domain lead",
  "quantity-uncertainty": "product/domain lead",
  "reconciliation-error": "product/domain lead",
  "recovery-point-objective": "operations/storage owner",
  "recovery-time-objective": "operations/storage owner",
  retention: "operations/storage owner",
  "operating-cost": "product/domain lead",
  "support-coverage": "operations/storage owner",
  "event-rate": "engineering lead",
  "concurrent-jobs": "engineering lead",
  "historical-volume": "operations/storage owner",
}

export function acceptanceCriteria(): Criterion[] {
  return ACCEPTANCE_CRITERIA.map((id) => ({
    id,
    value: null,
    presence: "unavailable",
    ownerRole: OWNER[id],
    evidence: "A local sample is not an approved threshold. This value stays unresolved.",
  }))
}

export const RELEASE_PROFILE = {
  id: "none",
  production: "NO-GO" as const,
  replacesFullProgram: false as const,
}

export const FAILURE_DOMAINS = ["evidence", "identity", "materials", "transport", "spatial", "commerce", "storage", "authority"] as const
export const FAILURE_MODES = ["conflict", "late-arrival", "loss", "unauthorized-access", "crash", "policy-change"] as const

export function failureMatrix() {
  return FAILURE_DOMAINS.flatMap((domain) =>
    FAILURE_MODES.map((mode) => ({
      domain,
      mode,
      required: true as const,
      evidenced: false as const,
      industrialGrade: false as const,
    })),
  )
}

export const CROSS_CUTTING = [
  { id: "security", status: "required-unresolved" as const },
  { id: "observability", status: "required-unresolved" as const },
  { id: "recovery", status: "required-unresolved" as const },
] as const

export const VULNERABILITY_FINDINGS = [
  { package: "next", severity: "moderate", status: "unresolved" as const, direct: true },
  { package: "postcss", severity: "high", status: "unresolved" as const, direct: false },
  { package: "xlsx", severity: "high", status: "unresolved" as const, direct: true },
] as const

export function blockedSourceOwners() {
  return INVENTORY.filter((source) => source.status === "blocked").map((source) => ({
    sourceId: source.id,
    blocker: source.blocker,
    ownerRole: "acquisition" as const,
    clearanceRole: "policy-owner" as const,
    fixtureSubstitute: false as const,
    standing: "blocked" as const,
  }))
}

export function operatingContract() {
  const criteria = acceptanceCriteria()
  return {
    contract: OPERATING_CONTRACT,
    order: ORDER,
    scope: REQUIRED_SCOPE,
    engineeringCaps: ENGINEERING_CAPS,
    criteria,
    releaseProfile: RELEASE_PROFILE,
    failures: failureMatrix(),
    crossCutting: CROSS_CUTTING,
    vulnerabilities: VULNERABILITY_FINDINGS,
    blockedSources: blockedSourceOwners(),
    industrialGrade: false as const,
    reason: "Local samples do not supply approved thresholds. The full program stays unqualified.",
  }
}

export function assertOperatingContract(value: ReturnType<typeof operatingContract>) {
  if (value.industrialGrade !== false || value.releaseProfile.production !== "NO-GO") {
    throw new Error("Industrial grade is refused while acceptance criteria are unresolved.")
  }
  if (value.criteria.some((item) => item.value !== null || item.presence !== "unavailable")) {
    throw new Error("An acceptance number without workload evidence is not admitted.")
  }
  if (value.failures.some((item) => item.evidenced || item.industrialGrade)) {
    throw new Error("An unevidenced failure mode is not industrial grade.")
  }
  if (value.blockedSources.some((item) => item.fixtureSubstitute || item.standing !== "blocked")) {
    throw new Error("A fixture does not clear a blocked source.")
  }
  if (value.scope.qualified !== false || value.releaseProfile.replacesFullProgram !== false) {
    throw new Error("A release profile does not replace the full program.")
  }
  if (value.vulnerabilities.some((item) => item.status !== "unresolved")) {
    throw new Error("An audit finding stays unresolved until a reviewed upgrade replaces it.")
  }
}
