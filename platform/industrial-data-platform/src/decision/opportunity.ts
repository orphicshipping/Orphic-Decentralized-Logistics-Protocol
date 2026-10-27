import { FoundationError } from "../foundation/canonical"
import { independentCount } from "./observation"

/**
 * A rate spread is a candidate. It becomes executable only when capacity,
 * timing, terms, and every named cost are present in the same unit.
 */

export type Money = {
  amount: number | null
  unit: string | null
  presence: "present" | "missing"
  evidenceIds?: string[]
  evidenceCoverage?: "complete" | "partial" | "unknown"
}

export type CostLine = {
  name: string
  amount: number | null
  unit: string | null
  evidenceIds?: string[]
  evidenceCoverage?: "complete" | "partial" | "unknown"
}

export type OpportunityInput = {
  buy: Money
  sell: Money
  capacity: string | null
  timing: string | null
  terms: string | null
  costs: CostLine[]
  acquisitions: { acquisitionId: string; distributors: string[] }[]
}

export type Opportunity = {
  spread: number | null
  unit: string | null
  margin: number | null
  executable: boolean
  stage: "candidate" | "executable"
  reasons: string[]
  independentSources: number
  mirroredAcquisitions: string[]
  sourceObservationIds: string[]
  production: "NO-GO"
  admission: "UNADMITTED"
}

export function assessOpportunity(input: OpportunityInput): Opportunity {
  const reasons: string[] = []
  const weight = independentCount(input.acquisitions)
  const sourceObservationIds = [...new Set([
    ...(input.buy.evidenceIds ?? []),
    ...(input.sell.evidenceIds ?? []),
    ...input.costs.flatMap((cost) => cost.evidenceIds ?? []),
  ])]
  let spread: number | null = null
  let unit: string | null = null
  if (input.buy.presence !== "present" || input.sell.presence !== "present" || input.buy.amount == null || input.sell.amount == null) {
    reasons.push("rate-incomplete")
  } else if (!input.buy.unit || input.buy.unit !== input.sell.unit) {
    reasons.push("unit-mismatch")
  } else {
    spread = input.sell.amount - input.buy.amount
    unit = input.buy.unit
  }
  if (!input.capacity) reasons.push("capacity-unconfirmed")
  if (!input.timing) reasons.push("timing-unconfirmed")
  if (!input.terms) reasons.push("terms-unconfirmed")
  if (input.costs.length === 0) reasons.push("costs-unconfirmed")
  if ([input.buy.evidenceCoverage, input.sell.evidenceCoverage].some((coverage) => coverage && coverage !== "complete")) {
    reasons.push("rate-evidence-partial")
  }
  if (input.costs.some((cost) => cost.evidenceCoverage && cost.evidenceCoverage !== "complete")) {
    reasons.push("cost-evidence-partial")
  }
  if (input.costs.some((cost) => cost.amount != null && !Number.isFinite(cost.amount))) {
    throw new FoundationError("opportunity", "A cost amount must be finite when present.")
  }
  if (new Set(input.costs.map((cost) => cost.name)).size !== input.costs.length) {
    throw new FoundationError("opportunity", "Each named cost appears once in an opportunity version.")
  }
  const costGaps = input.costs.filter((cost) => cost.amount == null || !cost.unit || (unit && cost.unit !== unit))
  if (input.costs.length > 0 && costGaps.length > 0) reasons.push("costs-incomplete")
  let margin: number | null = null
  if (spread != null && input.costs.length > 0 && costGaps.length === 0) {
    margin = spread - input.costs.reduce((total, cost) => total + (cost.amount ?? 0), 0)
  }
  if (weight.mirrored.length > 0) reasons.push("mirror-not-confirmation")
  const blocking = reasons.filter((reason) => reason !== "mirror-not-confirmation")
  return {
    spread,
    unit,
    margin,
    executable: blocking.length === 0,
    stage: blocking.length === 0 ? "executable" : "candidate",
    reasons,
    independentSources: weight.count,
    mirroredAcquisitions: weight.mirrored,
    sourceObservationIds,
    production: "NO-GO",
    admission: "UNADMITTED",
  }
}

export function money(amount: number | null, unit: string | null): Money {
  if (amount == null || !unit) return { amount: null, unit, presence: "missing" }
  if (!Number.isFinite(amount)) throw new FoundationError("opportunity", "A rate must be a finite number.")
  return { amount, unit, presence: "present" }
}
