import { FoundationError } from "../foundation/canonical"
import type { Observation } from "./observation"
import type { Money } from "./opportunity"

export const DERIVED_RATE_CONTRACT_VERSION = "rate.derived.v1" as const

export type DerivedRate = {
  contract: "rate.derived"
  contractVersion: typeof DERIVED_RATE_CONTRACT_VERSION
  id: string
  amount: number
  unit: string
  sourceObservationIds: string[]
  sourceCoverage: Observation["coverage"]["status"]
  transformation: {
    id: string
    version: string
    factor: number
    assumptions: string[]
    applicability: string
    preserves: readonly ["source-lineage", "source-partiality"]
    invalidWhen: readonly ["source-value-missing", "source-unit-missing", "factor-not-positive-finite"]
  }
  admission: "UNADMITTED"
  production: "NO-GO"
}

export function deriveRate(
  source: Observation,
  input: {
    id: string
    contractId: string
    contractVersion: string
    factor: number
    targetUnit: string
    assumptions: string[]
    applicability: string
  },
): DerivedRate {
  if (!input.id || !input.contractId || !input.contractVersion || !input.targetUnit || !input.applicability) {
    throw new FoundationError("derived-rate", "A derived rate declares identity, contract version, unit, and applicability.")
  }
  if (input.assumptions.length === 0) {
    throw new FoundationError("derived-rate", "A derived rate names its assumptions.")
  }
  if ((source.presence !== "present" && source.presence !== "partial") || typeof source.value !== "number" || !source.unit) {
    throw new FoundationError("derived-rate", "A derived rate needs a numeric source rate with an explicit unit.")
  }
  if (!Number.isFinite(input.factor) || input.factor <= 0) {
    throw new FoundationError("derived-rate", "A normalization factor must be positive and finite.")
  }
  const amount = source.value * input.factor
  if (!Number.isFinite(amount)) {
    throw new FoundationError("derived-rate", "The derived rate exceeds the finite numeric domain.")
  }
  return {
    contract: "rate.derived",
    contractVersion: DERIVED_RATE_CONTRACT_VERSION,
    id: input.id,
    amount,
    unit: input.targetUnit,
    sourceObservationIds: [source.id],
    sourceCoverage: source.coverage.status,
    transformation: {
      id: input.contractId,
      version: input.contractVersion,
      factor: input.factor,
      assumptions: [...input.assumptions],
      applicability: input.applicability,
      preserves: ["source-lineage", "source-partiality"],
      invalidWhen: ["source-value-missing", "source-unit-missing", "factor-not-positive-finite"],
    },
    admission: "UNADMITTED",
    production: "NO-GO",
  }
}

export function moneyFromRate(rate: DerivedRate): Money {
  return {
    amount: rate.amount,
    unit: rate.unit,
    presence: "present",
    evidenceIds: [...rate.sourceObservationIds],
    evidenceCoverage: rate.sourceCoverage,
  }
}
