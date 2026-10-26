import { FoundationError } from "../foundation/canonical"

/**
 * Shared entities and typed relationships.
 * A shared name does not merge two identities.
 * A reported capability, an inferred link, and a confirmed contract stay different.
 */

export type EntityKind = "party" | "place" | "good" | "equipment"
export type PlaceGrain = "facility" | "region"

export type Entity = {
  id: string
  kind: EntityKind
  label: string
  grain: PlaceGrain | null
  identity: "unresolved"
  canonicalId: null
}

export type RelationStatus = "reported" | "inferred" | "confirmed"
export type RelationType = "produces" | "consumes" | "stores" | "supplies" | "buys" | "serves" | "connects" | "carries" | "controls" | "owns" | "has-custody"

export type SpineRelation = {
  id: string
  type: RelationType
  status: RelationStatus
  from: string
  to: string
  validFrom: string | null
  validTo: string | null
  sourceIds: string[]
}

export function entity(input: Omit<Entity, "identity" | "canonicalId">): Entity {
  return { ...input, identity: "unresolved", canonicalId: null }
}

export function linkByName(left: Entity, right: Entity): { merged: false; reason: "name-similarity" } {
  if (left.id !== right.id && left.label.toLowerCase() === right.label.toLowerCase()) {
    return { merged: false, reason: "name-similarity" }
  }
  throw new FoundationError("identity", "Name similarity is the only refusal demonstrated here. Distinct labels are not a merge.")
}

export function relate(input: SpineRelation): SpineRelation {
  if (input.sourceIds.length === 0) throw new FoundationError("relationship", "A relationship cites a source.")
  if (input.status === "confirmed" && input.type === "supplies" && input.sourceIds.every((id) => id.startsWith("inferred"))) {
    throw new FoundationError("relationship", "An inferred source does not confirm a commercial relationship.")
  }
  return input
}

export function assignFacility(origin: { grain: PlaceGrain; id: string }, facilityId: string): { assigned: boolean; reason: string } {
  if (origin.grain === "region") return { assigned: false, reason: "region-is-not-a-facility" }
  if (origin.id !== facilityId) throw new FoundationError("flow", "The facility id does not match the stated origin.")
  return { assigned: true, reason: "facility-id-matches" }
}
