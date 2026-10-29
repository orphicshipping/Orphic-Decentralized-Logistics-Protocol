import type { Mode } from "./model"
import { CHARGE_NAMES, type Capacity, type Cargo, type ChargeLine, type RoutePlan, type SellQuote } from "./model"
import { companyCost, marginViews, type MarginView } from "./margin"
import { money, subtractMoney, type Money } from "./money"
import { FoundationError } from "../foundation/canonical"
import type { SettlementField } from "../decision/settlement"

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
  /** Legacy planning hint only. Actual reconciliation requires its own observation. */
  reconciled: boolean
  actuals?: EnquiryActuals | null
}

/** The existing settlement observed/absent vocabulary, with decimal money.
 * These are supplied claims; retention and source authentication remain with intake. */
export type EnquiryActuals = {
  revenue: SettlementField<Money>
  charges: SettlementField<ChargeLine[]>
  reconciliation: SettlementField<"reconciled" | "open">
}

export type FreightWorkflow = {
  cargo: Cargo
  route: RoutePlan
  sell: SellQuote
  actuals: EnquiryActuals | null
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
  const planningMargins = marginViews({
    sell,
    knownAtQuote: input.charges,
    forecast: input.charges,
    actual: [],
    assumptions: ["forecast uses the quote basis; actual revenue, charges and reconciliation require separate observations"],
    accountingDefinition: null,
    reconciled: false,
  })
  const actuals = input.actuals == null ? null : parseActuals(input.actuals)
  const margins = { ...planningMargins, ...actualMarginViews(actuals, input.accountingDefinition) }
  if (margins.quoted.amount.presence !== "present") reasons.push("all-in-cost-incomplete")
  const quoteApproved = sell.presence === "present" && margins.quoted.amount.presence === "present" && reasons.filter((reason) => reason !== "capacity-unconfirmed").length === 0
  return {
    cargo,
    route,
    actuals,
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

function actualMarginViews(actuals: EnquiryActuals | null, accountingDefinition: string | null): Pick<FreightWorkflow["margins"], "accrued" | "realized"> {
  const revenue = actuals?.revenue.presence === "observed" ? actuals.revenue.value : money(null, null)
  const charges = actuals?.charges.presence === "observed" ? actuals.charges.value : []
  const missing = CHARGE_NAMES.filter(name => !charges.some(line => line.name === name)) as string[]
  if (!actuals) missing.push("actuals-not-observed")
  if (revenue.presence !== "present") missing.push("actual-revenue-not-observed")
  if (actuals?.charges.presence !== "observed") missing.push("actual-charges-not-observed")
  const currency = revenue.currency ?? charges.find(line => line.money.currency !== null)?.money.currency ?? null
  const costs = currency === null
    ? { total: money(null, null), missing: ["actual-currency-unknown"], included: [], passThrough: [] }
    : companyCost(charges, currency)
  const commonMissing = [...new Set([...missing, ...costs.missing])]
  const reconciled = actuals?.reconciliation.presence === "observed" && actuals.reconciliation.value === "reconciled"
  const view = (name: "accrued" | "realized", additionalMissing: string[], assumptions: string[]): MarginView => {
    const absent = [...new Set([...commonMissing, ...additionalMissing])]
    return { name, amount: absent.length ? money(null, revenue.currency) : subtractMoney(revenue, costs.total), missing: absent,
      included: costs.included, excludedPassThrough: costs.passThrough,
      assumptions: [...assumptions, "Separate actual observations are supplied claims; this planning view does not authenticate their retention or authorize settlement."] }
  }
  return {
    accrued: view("accrued", accountingDefinition ? [] : ["accounting-definition"], accountingDefinition ? [`accounting:${accountingDefinition}`] : []),
    realized: view("realized", reconciled ? [] : ["reconciliation-open"], reconciled ? ["declared reconciled actuals"] : []),
  }
}

function parseActuals(value: unknown): EnquiryActuals {
  const basis = record(value, ["revenue", "charges", "reconciliation"])
  field(basis.revenue, validateMoney)
  field(basis.charges, value => {
    const lines = dense(value, CHARGE_NAMES.length), names = new Set<string>()
    for (const value of lines) {
      const line = record(value, ["name", "money", "basis", "responsibility", "recoverability", "presence", "evidence"])
      if (!CHARGE_NAMES.includes(line.name as ChargeLine["name"]) || names.has(String(line.name))) invalidActuals("Actual charge names must be known and unique.")
      names.add(String(line.name))
      if (!["company", "customer", "supplier", "unassigned"].includes(String(line.responsibility)) || !["company-cost", "pass-through", "unreviewed"].includes(String(line.recoverability))
        || !["present", "missing", "excluded"].includes(String(line.presence))) invalidActuals("Actual charge responsibility, recoverability and presence must be explicit.")
      for (const key of ["basis", "evidence"]) if (line[key] !== null) boundedText(line[key], 4096)
      validateMoney(line.money)
    }
  })
  field(basis.reconciliation, value => { if (value !== "reconciled" && value !== "open") invalidActuals("Reconciliation observation must explicitly declare reconciled or open.") })
  return structuredClone(value) as EnquiryActuals
}

function field(value: unknown, validate: (value: unknown) => void): void {
  const base = record(value)
  const observed = base.presence === "observed"
  if (!observed && base.presence !== "absent") invalidActuals("Actual fields require observed or absent presence.")
  record(value, observed ? ["presence", "value", "sourceIds", "uncertainty"] : ["presence", "reason", "detail", "sourceIds"])
  const sources = dense(base.sourceIds, 32)
  if (!sources.length || new Set(sources).size !== sources.length) invalidActuals("Actual fields need unique, nonempty source observation references.")
  for (const source of sources) boundedText(source, 256)
  if (observed) { if (base.uncertainty !== null) boundedText(base.uncertainty, 4096); validate(base.value) }
  else {
    if (!["not-observed", "pending", "not-applicable", "source-unavailable"].includes(String(base.reason))) invalidActuals("Actual absence reason is unsupported.")
    boundedText(base.detail, 4096)
  }
}

function validateMoney(value: unknown): void {
  const amount = record(value, ["amount", "currency", "precision", "fx", "presence"])
  if (amount.precision !== 4 || !["present", "missing"].includes(String(amount.presence))) invalidActuals("Actual money must use the existing decimal-money schema.")
  if (amount.currency !== null && (typeof amount.currency !== "string" || !/^[A-Z]{3}$/.test(amount.currency))) invalidActuals("Actual currency must be explicit uppercase ISO4217 or unknown.")
  if (amount.amount !== null) boundedText(amount.amount, 256)
  if (amount.fx !== null) {
    const fx = record(amount.fx, ["rate", "asOf", "source"])
    for (const key of ["rate", "asOf", "source"]) boundedText(fx[key], 256)
  }
  if (amount.presence === "missing" && amount.amount !== null || amount.presence === "present" && (amount.amount === null || amount.currency === null)) invalidActuals("Actual amount presence contradicts its value or currency.")
  money(amount.amount as string | null, amount.currency as string | null)
}

function record(value: unknown, keys?: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalidActuals("Actual evidence must contain plain objects.")
  const own = Reflect.ownKeys(value), descriptors = Object.getOwnPropertyDescriptors(value)
  if (own.length > 16 || own.some(key => typeof key !== "string" || ["__proto__", "prototype", "constructor"].includes(key) || !("value" in descriptors[key]) || !descriptors[key].enumerable)) invalidActuals("Actual evidence cannot contain accessors, hidden fields or unsafe properties.")
  if (keys && (own.length !== keys.length || keys.some(key => !Object.hasOwn(value, key)))) invalidActuals("Actual evidence differs from the closed field schema.")
  return value as Record<string, unknown>
}
function dense(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > maximum || Reflect.ownKeys(value).length !== value.length + 1) invalidActuals("Actual charge/source arrays must be dense and bounded.")
  const descriptors = Object.getOwnPropertyDescriptors(value)
  for (let i = 0; i < value.length; i++) if (!descriptors[String(i)] || !("value" in descriptors[String(i)]) || !descriptors[String(i)].enumerable) invalidActuals("Actual arrays cannot contain holes or accessors.")
  return value
}
function boundedText(value: unknown, maximum: number): void { if (typeof value !== "string" || !value.length || value.trim() !== value || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) invalidActuals("Actual source or field text must be bounded and nonempty.") }
function invalidActuals(message: string): never { throw new FoundationError("freight-actuals", message) }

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
