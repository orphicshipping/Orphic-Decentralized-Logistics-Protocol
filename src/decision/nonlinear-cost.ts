import { FoundationError } from "../foundation/canonical"

export const VOLUME_COST_CONTRACT = {
  id: "cost.volume-breakpoint",
  version: "cost.volume-breakpoint.v1",
  accepts: "A non-negative volume and ordered marginal-rate tiers with source observations.",
  preserves: ["source-lineage", "source-partiality", "currency", "volume-unit"] as const,
  invalidWhen: ["volume-negative", "tier-order-invalid", "tier-rate-invalid", "tier-source-missing"] as const,
} as const

export type VolumeCostProjection = {
  contract: typeof VOLUME_COST_CONTRACT.id
  contractVersion: typeof VOLUME_COST_CONTRACT.version
  id: string
  volume: number
  volumeUnit: string
  currency: string
  amount: number
  status: "projected" | "partial"
  executableCost: boolean
  sourceObservationIds: string[]
  invalidatedBy: string[]
  assumptions: string[]
  applicability: string
  uncertaintyMethod: "coverage-propagation.v1"
  admission: "UNADMITTED"
  authoritative: false
}

type VolumeTier = {
  upTo: number | null
  rate: number
  sourceObservationId: string
  coverage: "complete" | "partial"
}

export function projectVolumeCost(input: {
  id: string
  volume: number
  volumeUnit: string
  currency: string
  tiers: VolumeTier[]
  assumptions: string[]
  applicability: string
}): VolumeCostProjection {
  if (!input.id || !input.volumeUnit || !input.currency || !input.applicability || input.assumptions.length === 0) {
    throw new FoundationError("nonlinear-cost", "The cost projection declares identity, units, assumptions, and applicability.")
  }
  if (!Number.isFinite(input.volume) || input.volume < 0) {
    throw new FoundationError("nonlinear-cost", "Volume must be non-negative and finite.")
  }
  if (input.tiers.length === 0) {
    throw new FoundationError("nonlinear-cost", "A volume curve needs at least one tier.")
  }

  let previous = 0
  for (const [index, tier] of input.tiers.entries()) {
    if (!tier.sourceObservationId || !Number.isFinite(tier.rate) || tier.rate < 0) {
      throw new FoundationError("nonlinear-cost", "Every tier needs a source observation and a non-negative finite rate.")
    }
    if (tier.upTo != null && (!Number.isFinite(tier.upTo) || tier.upTo <= previous)) {
      throw new FoundationError("nonlinear-cost", "Finite tier bounds must be strictly increasing.")
    }
    if (tier.upTo == null && index !== input.tiers.length - 1) {
      throw new FoundationError("nonlinear-cost", "Only the final volume tier may be unbounded.")
    }
    if (tier.upTo != null) previous = tier.upTo
  }

  previous = 0
  let remaining = input.volume
  let amount = 0
  const invalidatedBy: string[] = []
  const sources: string[] = []
  for (const tier of input.tiers) {
    const width = tier.upTo == null ? remaining : Math.min(remaining, tier.upTo - previous)
    if (width > 0) {
      amount += width * tier.rate
      sources.push(tier.sourceObservationId)
      if (tier.coverage === "partial") invalidatedBy.push(`partial-source:${tier.sourceObservationId}`)
    }
    remaining -= width
    if (remaining <= 0) break
    if (tier.upTo != null) previous = tier.upTo
  }

  if (remaining > 0) {
    throw new FoundationError("nonlinear-cost", "The declared tiers do not cover the requested volume.")
  }
  const uniqueInvalidations = [...new Set(invalidatedBy)]
  return {
    contract: VOLUME_COST_CONTRACT.id,
    contractVersion: VOLUME_COST_CONTRACT.version,
    id: input.id,
    volume: input.volume,
    volumeUnit: input.volumeUnit,
    currency: input.currency,
    amount,
    status: uniqueInvalidations.length ? "partial" : "projected",
    executableCost: uniqueInvalidations.length === 0,
    sourceObservationIds: [...new Set(sources)],
    invalidatedBy: uniqueInvalidations,
    assumptions: [...input.assumptions],
    applicability: input.applicability,
    uncertaintyMethod: "coverage-propagation.v1",
    admission: "UNADMITTED",
    authoritative: false,
  }
}
