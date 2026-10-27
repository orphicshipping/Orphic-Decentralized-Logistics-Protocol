import { FoundationError } from "../foundation/canonical"
import type { Mode } from "../logistics/model"

export const ROUTING_CONTRACT = {
  id: "route.composition",
  version: "route.composition.v1",
  accepts: "An ordered, contiguous list of mode-specific legs with evidence lineage.",
  preserves: ["leg-order", "named-endpoints", "mode", "source-lineage"] as const,
  invalidWhen: ["disconnected-legs", "source-lineage-missing", "capacity-unconfirmed", "timing-unconfirmed"] as const,
} as const

export type RouteLeg = {
  id: string
  from: string
  to: string
  mode: Mode
  capacity: "confirmed" | "unknown"
  timing: string | null
  sourceIds: string[]
}

export type RouteProjection = {
  contract: typeof ROUTING_CONTRACT.id
  contractVersion: typeof ROUTING_CONTRACT.version
  id: string
  legs: RouteLeg[]
  feasible: boolean
  invalidatedBy: string[]
  sourceObservationIds: string[]
  assumptions: string[]
  applicability: string
  authoritative: false
  admission: "UNADMITTED"
}

export function composeRoute(input: {
  id: string
  legs: RouteLeg[]
  assumptions: string[]
  applicability: string
}): RouteProjection {
  if (!input.id || input.legs.length === 0 || input.assumptions.length === 0 || !input.applicability) {
    throw new FoundationError("routing-contract", "A route declares identity, legs, assumptions, and applicability.")
  }
  const ids = new Set<string>()
  const invalidatedBy: string[] = []
  for (const [index, leg] of input.legs.entries()) {
    if (!leg.id || ids.has(leg.id) || !leg.from || !leg.to || leg.sourceIds.length === 0) {
      throw new FoundationError("routing-contract", "Every route leg needs unique identity, endpoints, and source lineage.")
    }
    ids.add(leg.id)
    const previous = input.legs[index - 1]
    if (previous && previous.to !== leg.from) {
      throw new FoundationError("routing-contract", `Route leg ${leg.id} does not continue from ${previous.id}.`)
    }
    if (leg.capacity !== "confirmed") invalidatedBy.push(`${leg.id}:capacity-unconfirmed`)
    if (!leg.timing) invalidatedBy.push(`${leg.id}:timing-unconfirmed`)
  }
  return {
    contract: ROUTING_CONTRACT.id,
    contractVersion: ROUTING_CONTRACT.version,
    id: input.id,
    legs: input.legs.map((leg) => ({ ...leg, sourceIds: [...new Set(leg.sourceIds)] })),
    feasible: invalidatedBy.length === 0,
    invalidatedBy,
    sourceObservationIds: [...new Set(input.legs.flatMap((leg) => leg.sourceIds))],
    assumptions: [...input.assumptions],
    applicability: input.applicability,
    authoritative: false,
    admission: "UNADMITTED",
  }
}
