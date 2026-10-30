import { FoundationError, hashCanonical } from "../foundation/canonical"
import { exact, identities, identity, inspectEconomicJson, instant, integer, list, object, unique } from "./economic-contract"

export const SHIPMENT_EXCEPTION_TRANSFORMATIONS = {
  "logistics.shipment-exception": { version: "logistics.shipment-exception.v1", entrypoint: "src/logistics/shipment-exception.ts", inputSchema: "logistics.shipment-exception.request.v1", outputSchema: "logistics.shipment-exception.receipt.v1" },
} as const

export type ShipmentExceptionCategory = "OBSERVED_EXCEPTION" | "POSSIBLE_EXCEPTION" | "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE" | "INSUFFICIENT_EVIDENCE"
export type ShipmentEventInterval = { earliestAt: string; latestAt: string }
type Evidence = { receivedAt: string | null; partial: boolean; sourceObservationIds: string[]; conflictsWith: string[] }
type Binding = { shipmentId: string; assetId: string; kind: "ARRIVAL" | "HANDOFF" }
export type ShipmentExceptionRequest = {
  contract: "logistics.shipment-exception.request.v1"; tenantId: string; operationId: string; asOf: string; inputObservationIds: string[]
  data: { shipmentId: string; assetId: string
    rule: Binding & Evidence & { id: string; version: string; expectedByAt: string | null; maxLatenessMs: number | null; maxEvidenceAgeMs: number | null; validFrom: string | null; validUntil: string | null }
    events: (Binding & Evidence & { id: string; eventTime: ShipmentEventInterval | null; clockBasis: "UTC" | null; clockUncertaintyMs: number | null })[]
  }
}

const YEAR_MS = 31_536_000_000
const EVIDENCE_KEYS = ["receivedAt", "partial", "sourceObservationIds", "conflictsWith"]
const BINDING_KEYS = ["shipmentId", "assetId", "kind"]
const nullableInstant = (v: unknown) => v === null ? null : instant(v)
const nullableDuration = (v: unknown) => v === null ? null : integer(v, 0, YEAR_MS)
function refuse(message: string): never { throw new FoundationError("shipment-exception-invalid", message) }

/** One expected event, one asset and one supplied timing policy. This assesses
 * retained claims; it neither monitors equipment nor issues an external action. */
export function assessShipmentException(value: unknown) {
  const base = shipmentAssessmentBase(value, "logistics.shipment-exception.request.v1")
  const data = base.data
  exact(data, ["shipmentId", "assetId", "rule", "events"])
  const shipmentId = identity(data.shipmentId), assetId = identity(data.assetId)
  const union = new Set<string>()
  const evidence = (v: Record<string, unknown>): Evidence => {
    if (typeof v.partial !== "boolean") refuse("Source partiality must be explicit.")
    const sourceObservationIds = identities(v.sourceObservationIds, 1, 16).sort(), conflictsWith = identities(v.conflictsWith, 0, 16).sort()
    for (const ref of [...sourceObservationIds, ...conflictsWith]) union.add(ref)
    return { receivedAt: nullableInstant(v.receivedAt), partial: v.partial, sourceObservationIds, conflictsWith }
  }
  const binding = (v: Record<string, unknown>): Binding => {
    if (identity(v.shipmentId) !== shipmentId || identity(v.assetId) !== assetId || !["ARRIVAL", "HANDOFF"].includes(String(v.kind))) refuse("Every rule and event must bind the exact shipment, asset and supported event kind.")
    return { shipmentId, assetId, kind: v.kind as Binding["kind"] }
  }
  const rawRule = object(data.rule)
  exact(rawRule, [...EVIDENCE_KEYS, ...BINDING_KEYS, "id", "version", "expectedByAt", "maxLatenessMs", "maxEvidenceAgeMs", "validFrom", "validUntil"])
  const rule = { ...binding(rawRule), ...evidence(rawRule), id: identity(rawRule.id), version: identity(rawRule.version), expectedByAt: nullableInstant(rawRule.expectedByAt), maxLatenessMs: nullableDuration(rawRule.maxLatenessMs), maxEvidenceAgeMs: nullableDuration(rawRule.maxEvidenceAgeMs), validFrom: nullableInstant(rawRule.validFrom), validUntil: nullableInstant(rawRule.validUntil) }
  if (rule.validFrom && rule.validUntil && rule.validFrom >= rule.validUntil) refuse("Rule validity must be a nonempty half-open interval.")
  const events = list(data.events, 0, 64).map(value => {
    const e = object(value)
    exact(e, [...EVIDENCE_KEYS, ...BINDING_KEYS, "id", "eventTime", "clockBasis", "clockUncertaintyMs"])
    const bound = binding(e)
    if (bound.kind !== rule.kind) refuse("The supplied events must describe the rule's one expected event kind.")
    if (e.clockBasis !== null && e.clockBasis !== "UTC") refuse("Only explicitly declared UTC clocks are supported.")
    let eventTime: ShipmentEventInterval | null = null
    if (e.eventTime !== null) { const t = object(e.eventTime); exact(t, ["earliestAt", "latestAt"]); eventTime = { earliestAt: instant(t.earliestAt), latestAt: instant(t.latestAt) }; if (eventTime.earliestAt > eventTime.latestAt) refuse("An event interval cannot be reversed.") }
    return { ...bound, ...evidence(e), id: identity(e.id), eventTime, clockBasis: e.clockBasis as "UTC" | null, clockUncertaintyMs: nullableDuration(e.clockUncertaintyMs) }
  }).sort((a, b) => compare(a.id, b.id))
  unique(events.map(e => e.id))
  requireExactShipmentSources(base.inputObservationIds, union)

  const now = Date.parse(base.asOf), reasons: string[] = []
  const known = (e: Evidence) => e.receivedAt !== null && e.receivedAt <= base.asOf
  const conflicted = new Set<string>()
  for (const e of [rule, ...events]) if (known(e) && e.conflictsWith.length) for (const ref of [...e.sourceObservationIds, ...e.conflictsWith]) conflicted.add(ref)
  const hasConflict = (e: Evidence) => e.sourceObservationIds.some(ref => conflicted.has(ref)) || known(e) && e.conflictsWith.length > 0
  if (rule.receivedAt === null) reasons.push("RULE_RECEIPT_UNKNOWN")
  else if (!known(rule)) reasons.push("RULE_RECEIVED_AFTER_AS_OF")
  if (rule.partial) reasons.push("RULE_PARTIAL")
  if (known(rule) && hasConflict(rule)) reasons.push("RULE_CONFLICTING_SOURCE")
  if (rule.validFrom === null || rule.validUntil === null) reasons.push("RULE_VALIDITY_UNKNOWN")
  else { if (rule.validFrom > base.asOf) reasons.push("RULE_NOT_EFFECTIVE"); if (rule.validUntil <= base.asOf) reasons.push("RULE_EXPIRED") }
  if (rule.expectedByAt === null || rule.maxLatenessMs === null || rule.maxEvidenceAgeMs === null) reasons.push("RULE_TIMING_UNKNOWN")
  const cutoff = rule.expectedByAt === null || rule.maxLatenessMs === null ? null : checkedTime(Date.parse(rule.expectedByAt) + rule.maxLatenessMs)
  const rows = events.map(e => {
    const rowReasons: string[] = []
    const excluded = e.receivedAt !== null && e.receivedAt > base.asOf
    if (excluded) rowReasons.push("RECEIVED_AFTER_AS_OF")
    if (e.receivedAt === null) rowReasons.push("RECEIPT_TIME_UNKNOWN")
    if (e.partial) rowReasons.push("PARTIAL_SOURCE")
    if (known(e) && hasConflict(e)) rowReasons.push("CONFLICTING_SOURCE")
    if (e.eventTime === null) rowReasons.push("EVENT_TIME_UNKNOWN")
    if (e.clockBasis === null || e.clockUncertaintyMs === null) rowReasons.push("CLOCK_SUPPORT_UNKNOWN")
    let interval: ShipmentEventInterval | null = null
    let sourceAgeMs: { lower: number; upper: number } | null = null
    if (e.eventTime !== null && e.clockBasis === "UTC" && e.clockUncertaintyMs !== null) {
      const lower = Date.parse(e.eventTime.earliestAt) - e.clockUncertaintyMs, upper = Date.parse(e.eventTime.latestAt) + e.clockUncertaintyMs
      interval = { earliestAt: checkedTime(lower), latestAt: checkedTime(upper) }
      sourceAgeMs = { lower: now - upper, upper: now - lower }
      if (upper > now) rowReasons.push("EVENT_AFTER_AS_OF")
      if (e.receivedAt !== null && upper > Date.parse(e.receivedAt)) rowReasons.push("EVENT_AFTER_RECEIPT")
      if (rule.maxEvidenceAgeMs !== null && sourceAgeMs.upper > rule.maxEvidenceAgeMs) rowReasons.push("EVIDENCE_STALE")
    }
    return { ...e, interval, sourceAgeMs, excluded, eligible: rowReasons.length === 0, reasons: rowReasons.sort() }
  })
  const knownRows = rows.filter(e => !e.excluded), eligible = rows.filter(e => e.eligible)
  if (!knownRows.length) reasons.push("EXPECTED_EVENT_MISSING")
  if (knownRows.some(e => !e.eligible)) reasons.push("EVENT_SUPPORT_INCOMPLETE")
  // Multiple claims about this single event can differ within overlapping
  // intervals. Disjoint supported intervals are a contradiction, never averaged.
  if (eligible.length > 1 && Math.max(...eligible.map(e => Date.parse(e.interval!.earliestAt))) > Math.min(...eligible.map(e => Date.parse(e.interval!.latestAt)))) reasons.push("CONTRADICTORY_EVENT_INTERVALS")
  const interval = eligible.length ? { earliestAt: checkedTime(Math.min(...eligible.map(e => Date.parse(e.interval!.earliestAt)))), latestAt: checkedTime(Math.max(...eligible.map(e => Date.parse(e.interval!.latestAt)))) } : null
  let category: ShipmentExceptionCategory = "INSUFFICIENT_EVIDENCE"
  if (!reasons.length && interval !== null && cutoff !== null) category = interval.earliestAt > cutoff ? "OBSERVED_EXCEPTION" : interval.latestAt <= cutoff ? "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE" : "POSSIBLE_EXCEPTION"
  const recommendation = category === "OBSERVED_EXCEPTION" ? "REVIEW_OBSERVED_EXCEPTION" : category === "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE" ? "NO_AUTOMATED_ACTION" : "REQUEST_MORE_EVIDENCE"
  const ruleDigest = `sha256:${hashCanonical(rule)}`
  const result = { category, recommendation, shipmentId, assetId, rule, cutoff, interval, reasons: reasons.sort(), events: rows, excludedEventIds: rows.filter(e => e.excluded).map(e => e.id),
    freshnessBasis: "OLDEST_CLOCK_EXPANDED_EVENT_ENDPOINT_INCLUSIVE_MAX_AGE", policyValidity: "VALID_FROM_INCLUSIVE_VALID_UNTIL_EXCLUSIVE", latenessBoundary: "LATEST_ENDPOINT_AT_CUTOFF_IS_TIMELY", continuousCoverageEstablished: false }
  const assessmentDigest = `sha256:${hashCanonical({ tenantId: base.tenantId, operationId: base.operationId, asOf: base.asOf, ruleDigest, sourceObservationIds: [...base.inputObservationIds].sort(), result })}`
  return shipmentAssessmentReceipt("logistics.shipment-exception.receipt.v1", base, value, result, category === "INSUFFICIENT_EVIDENCE" || category === "POSSIBLE_EXCEPTION", { ruleDigest, assessmentDigest })
}

export function shipmentAssessmentBase(value: unknown, contract: string) {
  inspectEconomicJson(value)
  const input = object(value); exact(input, ["contract", "tenantId", "operationId", "asOf", "inputObservationIds", "data"])
  if (input.contract !== contract) refuse("Wrong shipment assessment contract.")
  const tenantId = identity(input.tenantId)
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,62}$/.test(tenantId)) refuse("Invalid tenant identity.")
  return { tenantId, operationId: identity(input.operationId), asOf: instant(input.asOf), inputObservationIds: identities(input.inputObservationIds, 1, 256), data: object(input.data) }
}
export function requireExactShipmentSources(ids: string[], union: Set<string>): void {
  if (union.size !== ids.length || ids.some(id => !union.has(id))) refuse("Exact source union must include all policy, event, label and conflict references, including excluded records.")
}
export function shipmentAssessmentReceipt<R extends object, E extends object>(contract: string, base: ReturnType<typeof shipmentAssessmentBase>, value: unknown, result: R, partial: boolean, extra: E) {
  const body = { contract, tenantId: base.tenantId, operationId: base.operationId, asOf: base.asOf, inputDigest: `sha256:${hashCanonical(value)}`, sourceObservationIds: [...base.inputObservationIds].sort(),
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const,
    executionAuthorized: false as const, externalActionPerformed: false as const, empiricalBehaviorEstablished: false as const, partial, ...extra, result }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}
function checkedTime(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < -62_167_219_200_000 || ms > 253_402_300_799_999) refuse("Expanded timing interval cannot be represented in the supported calendar.")
  return new Date(ms).toISOString()
}
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
