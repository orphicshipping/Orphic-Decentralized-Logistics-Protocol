import { economicBase, economicReceipt, exact, identities, identity, integer, invalid, list, object, instant, supportHolds, unique } from "./economic-contract"

const ZERO = BigInt(0), ONE = BigInt(1), TWO = BigInt(2), THOUSAND = BigInt(1000), MINOR_LIMIT = BigInt("1000000000000")

export const OPERATIONAL_RECORD_TRANSFORMATIONS = {
  "logistics.shipment-state": { version: "logistics.shipment-state.v1", entrypoint: "src/logistics/operational-records.ts", inputSchema: "logistics.shipment-state.request.v1", outputSchema: "logistics.shipment-state.receipt.v1" },
  "logistics.financial-reconciliation": { version: "logistics.financial-reconciliation.v1", entrypoint: "src/logistics/operational-records.ts", inputSchema: "logistics.financial-reconciliation.request.v1", outputSchema: "logistics.financial-reconciliation.receipt.v1" },
} as const

/** Original immutable-claim assessment. An administrative label, final-stop
 * timestamp or later overwrite cannot establish complete shipment delivery. */
export function assessShipmentState(value: unknown) {
  const base = economicBase(value, "logistics.shipment-state.request.v1"), data = base.data
  exact(data, ["shipmentId", "stops", "events"])
  const shipmentId = identity(data.shipmentId)
  const stops = list(data.stops, 2, 32).map(v => { const s = object(v); exact(s, ["id", "kind"]); if (!["PICKUP", "DELIVERY"].includes(String(s.kind))) invalid("stop kind"); return { id: identity(s.id), kind: s.kind as "PICKUP" | "DELIVERY" } })
  unique(stops.map(s => s.id))
  if (stops[0]!.kind !== "PICKUP" || stops.at(-1)!.kind !== "DELIVERY") invalid("shipment stop endpoints")
  const events = list(data.events, 0, 256).map(v => {
    const e = object(v); exact(e, ["id", "stopId", "kind", "occurredAt", "receivedAt", "sourceObservationIds", "conflictsWith"])
    const id = identity(e.id), stopId = identity(e.stopId)
    if (!stops.some(s => s.id === stopId) || !["ARRIVED", "HANDOFF_COMPLETED", "DEPARTED"].includes(String(e.kind))) invalid("unknown event stop or kind")
    const occurredAt = e.occurredAt === null ? null : instant(e.occurredAt), receivedAt = e.receivedAt === null ? null : instant(e.receivedAt)
    if (occurredAt && receivedAt && occurredAt > receivedAt) invalid("event occurred after receipt")
    const sourceObservationIds = identities(e.sourceObservationIds, 1, 16), conflictsWith = identities(e.conflictsWith, 0, 16)
    if ([...sourceObservationIds, ...conflictsWith].some(ref => !base.inputObservationIds.includes(ref))) invalid("event source not retained in scenario")
    const included = occurredAt !== null && receivedAt !== null && occurredAt <= base.asOf && receivedAt <= base.asOf
    return { id, stopId, kind: e.kind as "ARRIVED" | "HANDOFF_COMPLETED" | "DEPARTED", occurredAt, receivedAt, sourceObservationIds, conflictsWith, included }
  })
  unique(events.map(e => e.id))
  const holds = supportHolds(base)
  if (base.support.receivedAt && events.some(e => e.included && e.receivedAt! > base.support.receivedAt!)) holds.push("EVENT_AFTER_SUPPORT_RECEIPT")
  const rows = stops.map(stop => {
    const relevant = events.filter(e => e.stopId === stop.id && e.included), reasons: string[] = []
    const time = (kind: string) => {
      const claims = [...new Set(relevant.filter(e => e.kind === kind).map(e => e.occurredAt!))].sort()
      if (claims.length > 1) reasons.push(`CONFLICTING_${kind}_CLAIMS`)
      return claims.length === 1 ? claims[0]! : null
    }
    const arrivedAt = time("ARRIVED"), handoffAt = time("HANDOFF_COMPLETED"), departedAt = time("DEPARTED")
    if (relevant.some(e => e.conflictsWith.length)) reasons.push("UNRESOLVED_EVENT_CONFLICT")
    if (arrivedAt && handoffAt && handoffAt < arrivedAt || departedAt && (!handoffAt || departedAt < handoffAt)) reasons.push("STOP_CHRONOLOGY_INVALID")
    return { ...stop, arrivedAt, handoffAt, departedAt, reportedComplete: arrivedAt !== null && handoffAt !== null && reasons.length === 0, reasons }
  })
  for (let i = 1; i < rows.length; i++) {
    const prior = rows[i - 1]!, current = rows[i]!
    if (prior.handoffAt && current.arrivedAt && current.arrivedAt < prior.handoffAt) { current.reasons.push("STOP_ORDER_CONFLICT"); current.reportedComplete = false }
  }
  if (rows.some(s => s.reasons.length)) holds.push("STOP_CLAIMS_CONFLICT")
  const complete = !holds.length && rows.every(s => s.reportedComplete)
  return economicReceipt("logistics.shipment-state.receipt.v1", base, value, {
    status: holds.length ? "HELD" : complete ? "DELIVERY_REPORTED_COMPLETE" : "IN_PROGRESS", holds, shipmentId, stops: rows,
    events: [...events].sort((a, b) => compare(a.receivedAt ?? "", b.receivedAt ?? "") || compare(a.occurredAt ?? "", b.occurredAt ?? "") || compare(a.id, b.id)),
    excludedEventIds: events.filter(e => !e.included).map(e => e.id).sort(),
    missingStopIds: rows.filter(s => !s.reportedComplete).map(s => s.id), physicalDeliveryVerified: false,
  }, base.support.partial || !complete || events.some(e => !e.included), "RETAINED_CLAIM_ASSESSMENT")
}

/** Quantity is fixed to thousandths, input/output money to one declared minor
 * unit. BigInt prevents multiplication overflow; rounding is explicit. */
export function reconcileFinancialClaims(value: unknown) {
  const base = economicBase(value, "logistics.financial-reconciliation.request.v1"), data = base.data
  exact(data, ["currency", "rounding", "lines", "claimedGrandTotalMinor"])
  if (!["CAD", "USD"].includes(String(data.currency)) || data.rounding !== "HALF_AWAY_FROM_ZERO") invalid("currency or rounding contract")
  const money = (v: unknown) => v === null ? null : integer(v, -1e12, 1e12)
  const claimedGrandTotalMinor = money(data.claimedGrandTotalMinor)
  const lines = list(data.lines, 1, 128).map(v => {
    const line = object(v); exact(line, ["id", "quantityMilli", "quantityUnit", "rateQuantityUnit", "rateMinor", "claimedTotalMinor"])
    const id = identity(line.id), quantityMilli = line.quantityMilli === null ? null : integer(line.quantityMilli, 0, 1e9)
    const quantityUnit = line.quantityUnit === null ? null : identity(line.quantityUnit), rateQuantityUnit = line.rateQuantityUnit === null ? null : identity(line.rateQuantityUnit)
    const unitsMatch = quantityUnit !== null && rateQuantityUnit !== null && quantityUnit === rateQuantityUnit
    const rateMinor = money(line.rateMinor), claimedTotalMinor = money(line.claimedTotalMinor)
    let computedTotalMinor: number | null = null
    if (quantityMilli !== null && rateMinor !== null && unitsMatch) {
      const product = BigInt(quantityMilli) * BigInt(rateMinor), denominator = THOUSAND
      let rounded = product / denominator
      const remainder = product % denominator
      if ((remainder < ZERO ? -remainder : remainder) * TWO >= denominator) rounded += product < ZERO ? -ONE : ONE
      if (rounded < -MINOR_LIMIT || rounded > MINOR_LIMIT) invalid("financial arithmetic limit")
      computedTotalMinor = Number(rounded)
    }
    const differenceMinor = computedTotalMinor === null || claimedTotalMinor === null ? null : claimedTotalMinor - computedTotalMinor
    return { id, quantityMilli, quantityUnit, rateQuantityUnit, rateMinor, claimedTotalMinor, computedTotalMinor, differenceMinor,
      status: quantityUnit !== null && rateQuantityUnit !== null && !unitsMatch ? "UNIT_MISMATCH" : differenceMinor === null ? "UNKNOWN" : differenceMinor === 0 ? "MATCH" : "MISMATCH" }
  })
  unique(lines.map(l => l.id))
  const sum = (field: "claimedTotalMinor" | "computedTotalMinor") => {
    if (lines.some(l => l[field] === null)) return null
    const total = lines.reduce((s, l) => s + BigInt(l[field]!), ZERO)
    if (total < -MINOR_LIMIT || total > MINOR_LIMIT) invalid("financial sum limit")
    return Number(total)
  }
  const sumClaimedLineTotalsMinor = sum("claimedTotalMinor"), computedGrandTotalMinor = sum("computedTotalMinor")
  const grandDifferenceMinor = claimedGrandTotalMinor === null || sumClaimedLineTotalsMinor === null ? null : claimedGrandTotalMinor - sumClaimedLineTotalsMinor
  const holds = supportHolds(base), unknown = grandDifferenceMinor === null || lines.some(l => l.status === "UNKNOWN" || l.status === "UNIT_MISMATCH")
  if (lines.some(l => l.status === "UNIT_MISMATCH")) holds.push("QUANTITY_RATE_UNITS_DIFFER")
  const mismatch = grandDifferenceMinor !== null && grandDifferenceMinor !== 0 || lines.some(l => l.status === "MISMATCH")
  return economicReceipt("logistics.financial-reconciliation.receipt.v1", base, value, {
    status: holds.length ? "HELD" : mismatch ? "MISMATCH" : unknown ? "PARTIAL" : "MATCH", holds, currency: data.currency, rounding: data.rounding,
    lines, claimedGrandTotalMinor, sumClaimedLineTotalsMinor, computedGrandTotalMinor, grandDifferenceMinor,
    originalClaimsPreserved: true, reconciliationAuthorized: false,
  }, base.support.partial || holds.length > 0 || unknown || mismatch, "RETAINED_CLAIM_ASSESSMENT")
}
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
