import { FoundationError } from "../foundation/canonical"
import type { TimeScaleName } from "../platform/data-stamp"
import { recordOperationalOutcome, type DecisionCase } from "./workflow"

export type Observed<T> = {
  presence: "observed"
  value: T
  sourceIds: readonly string[]
  uncertainty: string | null
}

export type Absent = {
  presence: "absent"
  reason: "not-observed" | "pending" | "not-applicable" | "source-unavailable"
  detail: string
  sourceIds: readonly string[]
}

export type SettlementField<T> = Observed<T> | Absent

export type MoneySettlement = {
  amount: number
  currency: string
}

export type OperationalSettlement = {
  settlementId: string
  knownAt: string
  timeScale: TimeScaleName
  pickupAt: SettlementField<string>
  deliveredAt: SettlementField<string>
  originArrivedAt: SettlementField<string>
  originDepartedAt: SettlementField<string>
  destinationArrivedAt: SettlementField<string>
  destinationDepartedAt: SettlementField<string>
  carrierInvoice: SettlementField<MoneySettlement>
  accessorialCost: SettlementField<MoneySettlement>
  shipperRevenue: SettlementField<MoneySettlement>
  damageCost: SettlementField<MoneySettlement>
  rejected: SettlementField<0 | 1>
}

export type SettlementCapture = {
  contract: "decision.operational-settlement.v1"
  tenantId: string
  decision: DecisionCase
  recordedObservationIds: string[]
  absentMetrics: string[]
  standing: "UNADMITTED"
  authoritative: false
}

const INSTANT_FIELDS = ["pickupAt", "deliveredAt", "originArrivedAt", "originDepartedAt", "destinationArrivedAt", "destinationDepartedAt"] as const
const MONEY_FIELDS = ["carrierInvoice", "accessorialCost", "shipperRevenue", "damageCost"] as const
const SETTLEMENT_KEYS = new Set(["settlementId", "knownAt", "timeScale", ...INSTANT_FIELDS, ...MONEY_FIELDS, "rejected"])
const ABSENCE_REASONS = new Set<Absent["reason"]>(["not-observed", "pending", "not-applicable", "source-unavailable"])
const PRESENCE = new Set(["present", "missing", "partial", "conflict"])
const COVERAGE = new Set(["complete", "partial", "unknown"])

/**
 * Converts retained settlement fields into new operational observations.
 * Missing inputs remain missing records and arithmetic never crosses currency.
 */
export function captureOperationalSettlement(tenantId: string, decision: DecisionCase, settlement: OperationalSettlement): SettlementCapture {
  validateSettlementInputs(tenantId, decision, settlement)
  const knownAt = parseInstant(settlement.knownAt, "knownAt")
  let current = decision
  const recordedObservationIds: string[] = []
  const absentMetrics: string[] = []
  const write = (metric: string, value: number | null, unit: string | null, sources: readonly string[], uncertainty: string | null, interval: { start: string; end: string; scale: TimeScaleName } | null, absence: string | null) => {
    const id = `${settlement.settlementId}:${metric}`
    current = recordOperationalOutcome(current, {
      id,
      predicate: metric,
      value,
      presence: value == null ? "missing" : "present",
      unit,
      at: settlement.knownAt,
      scale: settlement.timeScale,
      uncertainty: uncertainty ?? absence,
      coverage: value == null
        ? { status: "unknown", observed: [], missing: [metric], note: absence }
        : { status: "complete", observed: [metric], missing: [], note: null },
      sourceIds: [...new Set(sources)],
      observationInterval: interval,
    })
    recordedObservationIds.push(id)
    if (value == null) absentMetrics.push(metric)
  }

  const pickup = instant(settlement.pickupAt, knownAt, "pickupAt")
  const delivery = instant(settlement.deliveredAt, knownAt, "deliveredAt")
  if (pickup.value != null && delivery.value != null) {
    if (delivery.value < pickup.value) throw new FoundationError("settlement-time", "Delivery cannot precede pickup.")
    write("actual-transit-hours", (delivery.value - pickup.value) / 3_600_000, "hour", [...pickup.sources, ...delivery.sources], combineUncertainty(pickup.uncertainty, delivery.uncertainty), {
      start: new Date(pickup.value).toISOString(), end: new Date(delivery.value).toISOString(), scale: settlement.timeScale,
    }, null)
  } else write("actual-transit-hours", null, "hour", [...pickup.sources, ...delivery.sources], null, null, pickup.absence ?? delivery.absence ?? "Transit endpoints were not both observed.")

  const dwellFields = [
    instant(settlement.originArrivedAt, knownAt, "originArrivedAt"),
    instant(settlement.originDepartedAt, knownAt, "originDepartedAt"),
    instant(settlement.destinationArrivedAt, knownAt, "destinationArrivedAt"),
    instant(settlement.destinationDepartedAt, knownAt, "destinationDepartedAt"),
  ]
  if (dwellFields.every((field) => field.value != null)) {
    const [originArrival, originDeparture, destinationArrival, destinationDeparture] = dwellFields.map((field) => field.value!)
    if (originDeparture < originArrival || destinationDeparture < destinationArrival) throw new FoundationError("settlement-time", "A dwell departure cannot precede its arrival.")
    write("actual-dwell-minutes", ((originDeparture - originArrival) + (destinationDeparture - destinationArrival)) / 60_000, "minute", dwellFields.flatMap((field) => field.sources), combineUncertainty(...dwellFields.map((field) => field.uncertainty)), null, null)
  } else write("actual-dwell-minutes", null, "minute", dwellFields.flatMap((field) => field.sources), null, null, dwellFields.find((field) => field.absence)?.absence ?? "All dwell endpoints were not observed.")

  const moneyFields = [settlement.shipperRevenue, settlement.carrierInvoice, settlement.accessorialCost, settlement.damageCost]
  const observedMoney = moneyFields.filter((field): field is Observed<MoneySettlement> => field.presence === "observed")
  for (const field of observedMoney) {
    if (!Number.isFinite(field.value.amount) || !field.value.currency.trim()) throw new FoundationError("settlement-money", "Settlement money needs a finite amount and explicit currency.")
  }
  const currencies = [...new Set(observedMoney.map((field) => field.value.currency))]
  if (currencies.length > 1) throw new FoundationError("settlement-currency", "Settlement arithmetic cannot cross currencies without a declared conversion.")
  if (observedMoney.length === moneyFields.length) {
    const [revenue, carrier, accessorial, damage] = moneyFields as Observed<MoneySettlement>[]
    write("realized-margin", revenue.value.amount - carrier.value.amount - accessorial.value.amount - damage.value.amount, revenue.value.currency, observedMoney.flatMap((field) => field.sourceIds), combineUncertainty(...observedMoney.map((field) => field.uncertainty)), null, null)
  } else {
    const absent = moneyFields.find((field): field is Absent => field.presence === "absent")!
    write("realized-margin", null, currencies[0] ?? null, moneyFields.flatMap((field) => field.sourceIds), null, null, `${absent.reason}: ${absent.detail}`)
  }

  if (settlement.rejected.presence === "observed") write("rejection-indicator", settlement.rejected.value, "binary", settlement.rejected.sourceIds, settlement.rejected.uncertainty, null, null)
  else write("rejection-indicator", null, "binary", settlement.rejected.sourceIds, null, null, `${settlement.rejected.reason}: ${settlement.rejected.detail}`)
  return { contract: "decision.operational-settlement.v1", tenantId, decision: current, recordedObservationIds, absentMetrics, standing: "UNADMITTED", authoritative: false }
}

function validateSettlementInputs(tenantId: string, decision: DecisionCase, settlement: OperationalSettlement): Set<string> {
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId)) {
    throw new FoundationError("settlement-tenant", "Settlement capture needs the retained decision tenant identity.")
  }
  if (!plain(decision) || !bounded(decision.id) || decision.production !== "NO-GO" || decision.admission !== "UNADMITTED" || !Array.isArray(decision.observations)) {
    throw new FoundationError("settlement-decision", "Settlement capture needs an unadmitted NO-GO decision with retained observations.")
  }
  const knownSources = new Set<string>()
  for (const observation of decision.observations) {
    if (!plain(observation) || !bounded(observation.id) || knownSources.has(observation.id) || !bounded(observation.predicate, 512)
      || !PRESENCE.has(observation.presence) || !plain(observation.coverage) || !COVERAGE.has(observation.coverage.status)
      || !Array.isArray(observation.conflictsWith)) {
      throw new FoundationError("settlement-decision", "The decision contains malformed or duplicate retained observations.")
    }
    knownSources.add(observation.id)
  }
  if (!plain(settlement) || !exactKeys(settlement, SETTLEMENT_KEYS) || !bounded(settlement.settlementId)) {
    throw new FoundationError("settlement", "A settlement needs its exact bounded v1 field set and identity.")
  }
  if (settlement.timeScale !== "UTC") throw new FoundationError("settlement-time", "The settlement adapter accepts UTC instants; other scales need an explicit conversion contract.")
  parseInstant(settlement.knownAt, "knownAt")
  for (const name of INSTANT_FIELDS) validateField(settlement[name], name, knownSources, (value) => canonicalInstant(value, name))
  for (const name of MONEY_FIELDS) validateField(settlement[name], name, knownSources, (value) => validateMoney(value, name))
  validateField(settlement.rejected, "rejected", knownSources, (value) => {
    if (value !== 0 && value !== 1) throw new FoundationError("settlement-rejected", "The rejection indicator must be exactly zero or one.")
  })
  return knownSources
}

function validateField(field: unknown, name: string, knownSources: ReadonlySet<string>, validateValue: (value: unknown) => void): void {
  if (!plain(field) || (field.presence !== "observed" && field.presence !== "absent") || !Array.isArray(field.sourceIds)
    || field.sourceIds.length < 1 || field.sourceIds.length > 1_000 || new Set(field.sourceIds).size !== field.sourceIds.length
    || field.sourceIds.some((id) => !bounded(id) || !knownSources.has(id))) {
    throw new FoundationError("settlement-lineage", `${name} must cite bounded observations already retained on the decision.`)
  }
  if (field.presence === "observed") {
    if (!exactKeys(field, new Set(["presence", "value", "sourceIds", "uncertainty"]))) throw new FoundationError("settlement-field", `${name} has an invalid observed-field shape.`)
    if (field.uncertainty !== null && !bounded(field.uncertainty, 4_096)) throw new FoundationError("settlement-field", `${name} has invalid uncertainty text.`)
    validateValue(field.value)
    return
  }
  if (!exactKeys(field, new Set(["presence", "reason", "detail", "sourceIds"])) || !ABSENCE_REASONS.has(field.reason as Absent["reason"]) || !bounded(field.detail, 4_096)) {
    throw new FoundationError("settlement-field", `${name} has an invalid absent-field shape.`)
  }
}

function validateMoney(value: unknown, name: string): void {
  if (!plain(value) || !exactKeys(value, new Set(["amount", "currency"])) || !Number.isFinite(value.amount)
    || typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) {
    throw new FoundationError("settlement-money", `${name} needs a finite amount and an uppercase ISO 4217 currency code.`)
  }
}

function instant(field: SettlementField<string>, knownAt: number, label: string): { value: number | null; sources: readonly string[]; uncertainty: string | null; absence: string | null } {
  if (field.presence === "absent") return { value: null, sources: field.sourceIds, uncertainty: null, absence: `${field.reason}: ${field.detail}` }
  const value = parseInstant(field.value, label)
  if (value > knownAt) throw new FoundationError("settlement-time", `${label} cannot be known before it occurs.`)
  return { value, sources: field.sourceIds, uncertainty: field.uncertainty, absence: null }
}

function parseInstant(value: string, label: string): number {
  if (typeof value !== "string") throw new FoundationError("settlement-time", `${label} must be a canonical UTC instant.`)
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== value) throw new FoundationError("settlement-time", `${label} must be a canonical UTC instant.`)
  return parsed
}

function canonicalInstant(value: unknown, label: string): void {
  parseInstant(value as string, label)
}

function combineUncertainty(...values: (string | null)[]): string | null {
  const retained = [...new Set(values.filter((value): value is string => Boolean(value)))]
  return retained.length ? retained.join("; ") : null
}

function bounded(value: unknown, maximum = 256): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/.test(value)
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function exactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === allowed.size && keys.every((key) => allowed.has(key))
}
