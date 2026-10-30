import { canonical } from "../foundation/canonical"
import { decimalMass, industrialLineage, industrialTime } from "./material-genealogy"
import { identities, identity, instant, invalid, object, supportHolds, unique, type EconomicBase } from "./economic-contract"

export const STAMP_KEYS = ["id", "occurrenceId", "occurredAt", "receivedAt", "validFrom", "validUntil", "supersedesIds", "partial", "sourceObservationIds", "conflictsWith"] as const
export function domainHolds(base: EconomicBase): string[] { return [...supportHolds(base), ...(base.support.partial ? ["SOURCE_COVERAGE_PARTIAL"] : [])] }
export function nullableIdentity(v: unknown): string | null { return v === null ? null : identity(v) }
export function nullableInstant(v: unknown): string | null { return v === null ? null : instant(v) }
export function domainStamp(row: Record<string, unknown>, base: EconomicBase) {
  const id = identity(row.id), occurrenceId = identity(row.occurrenceId), time = industrialTime(row, base), lineage = industrialLineage(row, base)
  const validFrom = nullableInstant(row.validFrom), validUntil = nullableInstant(row.validUntil), supersedesIds = identities(row.supersedesIds, 0, 16)
  if (validFrom !== null && validUntil !== null && validFrom >= validUntil) invalid("evidence validity interval")
  return { id, occurrenceId, ...time, validFrom, validUntil, supersedesIds, ...lineage }
}
export type DomainStamp = ReturnType<typeof domainStamp>
export function evidenceReasons(row: DomainStamp, start: string, end = start): string[] {
  const reasons: string[] = []
  if (!row.included) reasons.push("AFTER_KNOWN_AT")
  if (row.partial) reasons.push("EVIDENCE_PARTIAL")
  if (row.conflictsWith.length) reasons.push("EVIDENCE_CONFLICT")
  if (row.validFrom === null || row.validUntil === null) reasons.push("VALIDITY_UNKNOWN")
  else if (row.validFrom > start || row.validUntil <= end) reasons.push("REQUIRED_INTERVAL_NOT_COVERED")
  return reasons
}
/** Validate the entire correction graph, including future rows. Only known-at
 * heads determine a current assessment; refused/expired heads do not revive
 * an old favorable claim. Supersession is evidence, never deletion. */
export function correctionHeads<T extends DomainStamp>(rows: T[], group: (row: T) => string): T[] {
  unique(rows.map(r => r.id)); unique(rows.map(r => r.occurrenceId))
  const byId = new Map(rows.map(r => [r.id, r]))
  for (const row of rows) for (const id of row.supersedesIds) {
    const prior = byId.get(id)
    if (!prior || group(prior) !== group(row) || prior.receivedAt >= row.receivedAt) invalid("correction must bind earlier same-scope receipt")
  }
  const known = rows.filter(r => r.included), superseded = new Set(known.flatMap(r => r.supersedesIds))
  return known.filter(r => !superseded.has(r.id))
}
export function sameBinding(row: Record<string, unknown>, expected: Record<string, unknown>, label: string): void {
  for (const [key, value] of Object.entries(expected)) if (canonical(row[key]) !== canonical(value)) invalid(`${label} ${key} binding`)
}
export function decimalUnits(value: unknown): bigint | null {
  const normalized = decimalMass(value)
  if (normalized === null) return null
  const [whole, fraction = ""] = normalized.split(".")
  return BigInt(whole!) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, "0"))
}
export function decimalText(value: bigint | null): string | null {
  if (value === null) return null
  const absolute = value < BigInt(0) ? -value : value, fraction = String(absolute % BigInt(1_000_000)).padStart(6, "0").replace(/0+$/, "")
  return `${value < BigInt(0) ? "-" : ""}${absolute / BigInt(1_000_000)}${fraction ? `.${fraction}` : ""}`
}
export function decimalClaim(value: unknown): string | null { return decimalText(decimalUnits(value)) }
export function interval(value: unknown, unit: string) {
  const r = object(value)
  if (Object.keys(r).sort().join() !== ["value", "uncertaintyAbs", "unit"].sort().join() || r.unit !== unit) invalid("explicit measurement unit and interval required")
  const center = decimalUnits(r.value), uncertainty = decimalUnits(r.uncertaintyAbs)
  return { value: decimalText(center), uncertaintyAbs: decimalText(uncertainty), unit,
    lower: center === null || uncertainty === null ? null : decimalText(center - uncertainty),
    upper: center === null || uncertainty === null ? null : decimalText(center + uncertainty) }
}
export function roundRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= BigInt(0)) invalid("positive arithmetic denominator")
  let rounded = numerator / denominator
  const remainder = numerator % denominator
  if ((remainder < BigInt(0) ? -remainder : remainder) * BigInt(2) >= denominator) rounded += numerator < BigInt(0) ? BigInt(-1) : BigInt(1)
  return rounded
}
export function safeMoney(value: bigint): number {
  if (value < BigInt(-1_000_000_000_000) || value > BigInt(1_000_000_000_000)) invalid("money arithmetic bound")
  return Number(value)
}
