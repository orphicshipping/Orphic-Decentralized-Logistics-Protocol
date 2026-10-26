import type { Money } from "./money"

/** Required freight fields. A null amount is missing, not zero. */

export const CHARGE_NAMES = [
  "freight",
  "terminal-handling",
  "fuel",
  "security",
  "accessorial",
  "storage",
  "demurrage",
  "detention",
  "insurance",
  "cancellation",
  "claims",
  "fx",
  "financing",
  "taxes-duties",
] as const

export type ChargeName = (typeof CHARGE_NAMES)[number]
export type Responsibility = "company" | "customer" | "supplier" | "unassigned"
export type Recoverability = "company-cost" | "pass-through" | "unreviewed"
export type Mode = "land" | "air" | "sea"
export type CapacityState = "unknown" | "available" | "allocated" | "confirmed"

export type ChargeLine = {
  name: ChargeName
  money: Money
  basis: string | null
  responsibility: Responsibility
  recoverability: Recoverability
  presence: "present" | "missing" | "excluded"
  evidence: string | null
}

export type Cargo = {
  commodity: string
  pieces: number | null
  handling: string | null
  massKg: string | null
  dimensions: string | null
  volume: string | null
  packing: string | null
  equipment: string | null
  origin: string
  destination: string
  readyTime: string | null
  deliveryWindow: string | null
  responsibilityBoundary: string | null
}

export type BuyOffer = {
  supplier: string | null
  mode: Mode | null
  equipment: string | null
  charges: ChargeLine[]
  effective: string | null
  expiry: string | null
  version: number
  evidence: string | null
}

export type SellQuote = {
  customer: string | null
  price: Money
  validity: string | null
  assumptions: string[]
  version: number
  accepted: false
}

export type RoutePlan = {
  modes: Mode[]
  legs: { mode: Mode; from: string; to: string; cutoff: string | null; transit: string | null }[]
  transshipment: string | null
  disruption: string | null
  feasibleForPlanning: boolean
  scheduleConfirmed: false
}

export type Capacity = {
  state: CapacityState
  quantity: string | null
  window: string | null
  supplierConfirmation: string | null
  expires: string | null
}
