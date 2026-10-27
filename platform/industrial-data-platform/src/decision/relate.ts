import { FoundationError } from "../foundation/canonical"

/**
 * Physical flow, cause, lineage, and permission are different edges.
 * One kind cannot be read as another.
 */

export const RELATION_KINDS = ["physical-flow", "causal", "lineage", "permission"] as const
export type RelationKind = (typeof RELATION_KINDS)[number]

export type Relation = {
  id: string
  kind: RelationKind
  from: string
  to: string
  sourceIds: string[]
}

export function relate(input: Relation): Relation {
  if (!RELATION_KINDS.includes(input.kind) || !input.from || !input.to || input.sourceIds.length === 0) {
    throw new FoundationError("relationship", "A relationship needs a kind, two ends, and a source.")
  }
  return input
}

export function useAs(relation: Relation, kind: RelationKind): Relation {
  if (relation.kind !== kind) {
    throw new FoundationError("relationship", `A ${relation.kind} edge is not a ${kind} edge.`)
  }
  return relation
}
