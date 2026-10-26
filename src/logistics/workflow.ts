import type { Mode } from "./model"
import { CHARGE_NAMES, type Capacity, type Cargo, type ChargeLine, type RoutePlan, type SellQuote } from "./model"
import { marginViews, type MarginView } from "./margin"
import { money, type Money } from "./money"

/**
 * One freight enquiry from plan to reconciliation.
 * Supplier execution is not authorized in this tree, so booking stays a dry run.
 */

export const OWNERSHIP = {
  records: "existing ledger",
  execution: "existing execution service",
  acquisition: "existing intake",
  thisDesk: "operator workflow",
  secondJournal: false,
} as const

export type Enquiry = {
  commodity: string
  pieces: number | null
  massKg: string | null
  origin: string
  destination: string
  stops: string[]
  modes: Mode[]
  sellAmount: string | null
  sellCurrency: string | null
  charges: ChargeLine[]
  capacity: Capacity["state"]
  supplierConfirmation: string | null
  accountingDefinition: string | null
  reconciled: boolean
}

export type FreightWorkflow = {
  cargo: Cargo
  route: RoutePlan
  sell: SellQuote
  executable: boolean
  reasons: string[]
  margins: {
    quoted: MarginView
    expected: MarginView
    accrued: MarginView
    realized: MarginView
    cashSettlement: null
  }
  approvals: { action: "issue-quote" | "book"; approved: boolean; reason: string }[]
  booking: { status: "dry-run"; completedShipment: false; supplierConfirmation: string | null; reason: "execution-not-authorized" }
  milestones: { name: string; planned: string | null; estimated: string | null; actual: string | null }[]
  exception: { open: boolean; note: string } | null
  production: "NO-GO"
  ownership: typeof OWNERSHIP
}

export function planEnquiry(input: Enquiry): FreightWorkflow {
  const sell = money(input.sellAmount, input.sellCurrency)
  const cargo: Cargo = {
    commodity: input.commodity,
    pieces: input.pieces,
    handling: null,
    massKg: input.massKg,
    dimensions: null,
    volume: null,
    packing: null,
    equipment: null,
    origin: input.origin,
    destination: input.destination,
    readyTime: null,
    deliveryWindow: null,
    responsibilityBoundary: null,
  }
  const route = routePlan(input)
  const reasons: string[] = []
  if (!cargo.commodity || !cargo.origin || !cargo.destination) reasons.push("cargo-incomplete")
  if (cargo.massKg == null) reasons.push("mass-unknown")
  if (!route.feasibleForPlanning) reasons.push("route-incomplete")
  if (input.capacity !== "confirmed") reasons.push("capacity-unconfirmed")
  const margins = marginViews({
    sell,
    knownAtQuote: input.charges,
    forecast: input.charges,
    actual: input.charges,
    assumptions: ["forecast equals the quote basis until a later observation replaces it"],
    accountingDefinition: input.accountingDefinition,
    reconciled: input.reconciled,
  })
  if (margins.quoted.amount.presence !== "present") reasons.push("all-in-cost-incomplete")
  const quoteApproved = sell.presence === "present" && margins.quoted.amount.presence === "present" && reasons.filter((reason) => reason !== "capacity-unconfirmed").length === 0
  return {
    cargo,
    route,
    sell: {
      customer: null,
      price: sell,
      validity: null,
      assumptions: margins.quoted.assumptions,
      version: 1,
      accepted: false,
    },
    executable: reasons.length === 0,
    reasons,
    margins,
    approvals: [
      { action: "issue-quote", approved: quoteApproved, reason: quoteApproved ? "cost basis complete for this version" : "quote withheld" },
      { action: "book", approved: false, reason: "execution-not-authorized" },
    ],
    booking: {
      status: "dry-run",
      completedShipment: false,
      supplierConfirmation: input.supplierConfirmation,
      reason: "execution-not-authorized",
    },
    milestones: [
      { name: "ready", planned: cargo.readyTime, estimated: null, actual: null },
      { name: "departure", planned: null, estimated: null, actual: null },
      { name: "delivery", planned: cargo.deliveryWindow, estimated: null, actual: null },
    ],
    exception: margins.quoted.missing.length ? { open: true, note: `Missing cost lines: ${margins.quoted.missing.join(", ")}` } : null,
    production: "NO-GO",
    ownership: OWNERSHIP,
  }
}

export function blankCharges(currency: string): ChargeLine[] {
  return CHARGE_NAMES.map((name) => ({
    name,
    money: money(name === "freight" ? "1800" : null, currency),
    basis: "per shipment",
    responsibility: name === "taxes-duties" ? "unassigned" : "company",
    recoverability: name === "taxes-duties" ? "unreviewed" : "company-cost",
    presence: name === "freight" ? "present" : "missing",
    evidence: name === "freight" ? "operator-entered illustration" : null,
  }))
}

function routePlan(input: Enquiry): RoutePlan {
  const stops = input.stops.filter(Boolean)
  const feasible = stops.length === input.modes.length + 1 && input.modes.length > 0
  return {
    modes: input.modes,
    legs: feasible
      ? input.modes.map((mode, index) => ({ mode, from: stops[index], to: stops[index + 1], cutoff: null, transit: null }))
      : [],
    transshipment: input.modes.includes("sea") && input.modes.includes("land") ? "handoff unnamed" : null,
    disruption: null,
    feasibleForPlanning: feasible,
    scheduleConfirmed: false,
  }
}

export function withCharge(input: Enquiry, name: ChargeLine["name"], patch: Partial<ChargeLine>): Enquiry {
  return {
    ...input,
    charges: input.charges.map((line) => line.name === name ? { ...line, ...patch, money: patch.money ?? line.money } : line),
  }
}

export const WORKED_ENQUIRY: Enquiry = {
  commodity: "copper",
  pieces: 1,
  massKg: "1000",
  origin: "mine gate",
  destination: "plant",
  stops: ["mine gate", "load port", "discharge port", "plant"],
  modes: ["land", "sea", "land"],
  sellAmount: "2400",
  sellCurrency: "USD",
  charges: blankCharges("USD"),
  capacity: "unknown",
  supplierConfirmation: null,
  accountingDefinition: null,
  reconciled: false,
}
