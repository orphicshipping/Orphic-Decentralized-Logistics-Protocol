import { FoundationError } from "../foundation/canonical"
import type { PlaceGrain } from "./spine"

/**
 * A flow hypothesis says what may need to move.
 * Inferred demand is not a confirmed shipment requirement.
 */

export type FlowStatus = "observed" | "reported" | "inferred" | "committed"

export type FlowHypothesis = {
  id: string
  material: string
  origin: { id: string; grain: PlaceGrain }
  destinations: { id: string; grain: PlaceGrain }[]
  quantityLow: string | null
  quantityHigh: string | null
  unit: string | null
  windowFrom: string | null
  windowTo: string | null
  equipment: string | null
  status: FlowStatus
  support: string[]
  assumptions: string[]
  uncertainty: string
  shipmentRequirement: boolean
}

export function hypothesize(input: Omit<FlowHypothesis, "shipmentRequirement">): FlowHypothesis {
  if (input.support.length === 0 || input.assumptions.length === 0) {
    throw new FoundationError("flow", "A flow cites support and names its assumptions.")
  }
  const shipmentRequirement = input.status === "committed"
  if (input.status === "inferred" && shipmentRequirement) {
    throw new FoundationError("flow", "An inferred flow is not a shipment requirement.")
  }
  return { ...input, shipmentRequirement }
}

export type LaneWindow = {
  id: string
  originGrain: PlaceGrain
  destinationGrain: PlaceGrain
  mode: "land" | "air" | "sea"
  equipment: string | null
  cargoConstraint: string | null
  windowFrom: string
  windowTo: string
  offerUnit: string | null
  capacity: "unknown" | "available" | "allocated" | "confirmed"
  offerExpires: string | null
}

export function comparable(left: LaneWindow, right: LaneWindow): { comparable: boolean; reason: string } {
  if (left.offerUnit !== right.offerUnit) return { comparable: false, reason: "unit" }
  if (left.mode !== right.mode || left.equipment !== right.equipment) return { comparable: false, reason: "service" }
  if (left.windowFrom !== right.windowFrom || left.windowTo !== right.windowTo) return { comparable: false, reason: "window" }
  if (left.cargoConstraint !== right.cargoConstraint) return { comparable: false, reason: "cargo" }
  if (left.originGrain !== right.originGrain || left.destinationGrain !== right.destinationGrain) return { comparable: false, reason: "grain" }
  return { comparable: true, reason: "same-grain" }
}
