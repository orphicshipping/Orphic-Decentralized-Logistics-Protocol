import { economicBase, economicReceipt, exact, identity, inspectEconomicJson, instant, integer, invalid, list, object } from "./economic-contract"
import { correctionHeads, decimalClaim, decimalUnits, domainHolds, domainStamp, evidenceReasons, sameBinding, STAMP_KEYS, type DomainStamp } from "./domain-evidence"

export const DOMAIN_FREIGHT_BROKERAGE_TRANSFORMATIONS = {
  "logistics.domain-freight-brokerage": { version: "logistics.domain-freight-brokerage.v1", entrypoint: "src/logistics/domain-freight-brokerage.ts", inputSchema: "logistics.domain-freight-brokerage.request.v1", outputSchema: "logistics.domain-freight-brokerage.receipt.v1" },
} as const

/** Declared southern-Ontario vocabulary only. This is not a PostGIS layer,
 * a survey, or a route authority. */
const DECLARED_CORRIDORS: Readonly<Record<string, readonly string[]>> = {
  "corridor.alliston-gta-windsor": ["node.alliston", "node.gta", "node.windsor"],
}
const COMMODITIES = ["RESIN", "TOOLING", "SHORT_RUN_PARTS", "LAB_SAMPLE", "RESIDUAL_MACHINERY"] as const
const HANDLING = ["DRY_VAN", "FLATBED", "LTL", "SPECIALIZED", "LABORATORY"] as const
const MILESTONES = ["TENDERED", "ACCEPTED_CLAIM", "IN_TRANSIT_CLAIM", "DELIVERED_CLAIM", "EXCEPTION_CLAIM"] as const
const DOCUMENTS = ["BOL", "POD", "COA"] as const
const REQUIRED_DOCUMENTS: Readonly<Record<typeof COMMODITIES[number], readonly typeof DOCUMENTS[number][]>> = {
  RESIN: ["BOL", "COA"], TOOLING: ["BOL"], SHORT_RUN_PARTS: ["BOL", "POD"], LAB_SAMPLE: ["BOL", "COA"], RESIDUAL_MACHINERY: ["BOL"],
}
const BINDING = ["caseId", "commodityId", "shipmentId"] as const
const NOTICE_MILESTONES = { TENDERED: "TENDERED", ACCEPTED: "ACCEPTED_CLAIM", PICKED_UP: "IN_TRANSIT_CLAIM", DELIVERED: "DELIVERED_CLAIM", EXCEPTION: "EXCEPTION_CLAIM" } as const

/** Translate one bounded carrier notice into a status claim fragment.
 * It does not fetch, admit, book, or dispatch. */
export function translateDomainFreightNotice(value: unknown) {
  inspectEconomicJson(value)
  const r = object(value)
  exact(r, ["contract", "noticeId", "carrierId", "shipmentRef", "milestone", "occurredAt", "receivedAt"])
  if (r.contract !== "logistics.domain-freight-notice.v1") invalid("wrong contract")
  if (typeof r.milestone !== "string" || !Object.hasOwn(NOTICE_MILESTONES, r.milestone)) invalid("unsupported freight notice milestone")
  const occurredAt = instant(r.occurredAt), receivedAt = instant(r.receivedAt)
  if (occurredAt > receivedAt) invalid("notice follows receipt")
  return { contract: "logistics.domain-freight-notice.translation.v1" as const, noticeId: identity(r.noticeId), carrierId: identity(r.carrierId), shipmentRef: identity(r.shipmentRef),
    milestone: NOTICE_MILESTONES[r.milestone as keyof typeof NOTICE_MILESTONES], occurredAt, receivedAt, admitted: false as const, executionAuthorized: false as const, observationBound: false as const }
}

/** Assess declared load, rate, dry-run booking, status, document custody and
 * agent binding for residual-shop freight. No payment, dispatch, or release. */
export function assessDomainFreightBrokerage(value: unknown) {
  const base = economicBase(value, "logistics.domain-freight-brokerage.request.v1"), d = base.data
  exact(d, ["provenanceClass", "caseId", "shipmentId", "commodity", "lane", "corridor", "movementStart", "movementEnd", "load", "matches", "rates", "bookings", "statuses", "documents", "agents"])
  const provenanceClass = oneOf(d.provenanceClass, ["DECLARED_OBSERVATION", "SYNTHETIC_SCENARIO"] as const, "provenance class")
  const caseId = identity(d.caseId), shipmentId = identity(d.shipmentId)
  const commodityRow = object(d.commodity); exact(commodityRow, ["class", "commodityId"])
  const commodity = { class: oneOf(commodityRow.class, COMMODITIES, "commodity class"), commodityId: identity(commodityRow.commodityId) }
  const laneRow = object(d.lane); exact(laneRow, ["originId", "destinationId", "corridorId"])
  const lane = { originId: identity(laneRow.originId), destinationId: identity(laneRow.destinationId), corridorId: identity(laneRow.corridorId) }
  if (lane.originId === lane.destinationId) invalid("distinct corridor endpoints required")
  const movementStart = instant(d.movementStart), movementEnd = instant(d.movementEnd)
  if (movementStart >= movementEnd) invalid("movement interval")
  const corridorRow = object(d.corridor); exact(corridorRow, ["id", "revision", "nodes"])
  const corridorId = identity(corridorRow.id), corridorRevision = identity(corridorRow.revision)
  if (corridorId !== lane.corridorId) invalid("corridor binding")
  const nodes = list(corridorRow.nodes, 2, 8).map(v => { const n = object(v); exact(n, ["id", "sequence"]); return { id: identity(n.id), sequence: integer(n.sequence, 0, 7) } })
  if (new Set(nodes.map(n => n.id)).size !== nodes.length || new Set(nodes.map(n => n.sequence)).size !== nodes.length || nodes.some(n => n.sequence >= nodes.length)) invalid("corridor sequence")
  const ordered = [...nodes].sort((a, b) => a.sequence - b.sequence)
  if (ordered[0]!.id !== lane.originId || ordered.at(-1)!.id !== lane.destinationId) invalid("corridor endpoints")
  const vocabulary = DECLARED_CORRIDORS[corridorId] ?? null
  if (vocabulary && ordered.some(n => !vocabulary.includes(n.id))) invalid("corridor node is outside the declared vocabulary")
  const loadRow = object(d.load); exact(loadRow, ["massKg", "handlingClass"])
  const load = { massKg: decimalClaim(loadRow.massKg), handlingClass: oneOf(loadRow.handlingClass, HANDLING, "handling class") }
  const binding = { caseId, commodityId: commodity.commodityId, shipmentId }
  const holds = domainHolds(base)
  if (movementEnd > base.asOf) holds.push("MOVEMENT_WINDOW_AFTER_AS_OF")
  if (!vocabulary) holds.push("CORRIDOR_NOT_IN_DECLARED_VOCABULARY")
  else if (ordered.some((n, i) => i > 0 && vocabulary.indexOf(n.id) <= vocabulary.indexOf(ordered[i - 1]!.id))) holds.push("CORRIDOR_NOT_FOLLOWING_DECLARED_ORDER")
  const stamped = (v: unknown, keys: readonly string[]) => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...BINDING, ...keys]); sameBinding(r, binding, "brokerage")
    return { r, stamp: domainStamp(r, base), reasons: [] as string[] }
  }
  const matches = list(d.matches, 0, 8).map(v => {
    const row = stamped(v, ["carrierId", "equipmentClass", "commodityClass", "originId", "destinationId", "corridorId", "massCapacityKg"])
    const equipmentClass = oneOf(row.r.equipmentClass, HANDLING, "equipment class")
    if (row.r.commodityClass !== commodity.class || row.r.originId !== lane.originId || row.r.destinationId !== lane.destinationId || row.r.corridorId !== lane.corridorId) invalid("match lane binding")
    const assessed = { ...row.stamp, carrierId: identity(row.r.carrierId), equipmentClass, commodityClass: commodity.class, originId: lane.originId, destinationId: lane.destinationId, corridorId: lane.corridorId, massCapacityKg: decimalClaim(row.r.massCapacityKg) }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (equipmentClass !== load.handlingClass) reasons.push("EQUIPMENT_CLASS_MISMATCH")
    return { ...assessed, reasons }
  })
  const rates = list(d.rates, 0, 8).map(v => {
    const row = stamped(v, ["currency", "amountMinor", "quoteDigest", "rateUnit"])
    if (row.r.rateUnit !== "PER_SHIPMENT") invalid("rate unit")
    const amountMinor = row.r.amountMinor === null ? null : integer(row.r.amountMinor, 0, 1e12)
    const currency = row.r.currency === null ? null : oneOf(row.r.currency, ["CAD", "USD"] as const, "rate currency")
    if (amountMinor === null ? currency !== null : currency === null) invalid("unknown money cannot carry a currency")
    const assessed = { ...row.stamp, currency, amountMinor, quoteDigest: digest(row.r.quoteDigest), rateUnit: "PER_SHIPMENT" as const }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (amountMinor === null) reasons.push("RATE_UNKNOWN")
    if (amountMinor !== null && assessed.quoteDigest === null) reasons.push("RATE_QUOTE_DIGEST_MISSING")
    return { ...assessed, reasons }
  })
  const bookings = list(d.bookings, 0, 8).map(v => {
    const row = stamped(v, ["requestStatus", "quoteDigest", "providerId"])
    if (row.r.requestStatus !== "DRY_RUN_REQUEST") invalid("booking request must stay a dry run")
    const assessed = { ...row.stamp, requestStatus: "DRY_RUN_REQUEST" as const, quoteDigest: digest(row.r.quoteDigest), providerId: identity(row.r.providerId) }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (assessed.quoteDigest === null) reasons.push("BOOKING_QUOTE_UNBOUND")
    return { ...assessed, reasons }
  })
  const statuses = list(d.statuses, 0, 16).map(v => {
    const row = stamped(v, ["milestone", "carrierId"])
    const assessed = { ...row.stamp, milestone: oneOf(row.r.milestone, MILESTONES, "status milestone"), carrierId: identity(row.r.carrierId) }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (assessed.milestone === "EXCEPTION_CLAIM") reasons.push("STATUS_EXCEPTION_DECLARED")
    return { ...assessed, reasons }
  })
  const documents = list(d.documents, 0, 16).map(v => {
    const row = stamped(v, ["kind", "documentId", "holderId", "digest"])
    const kind = oneOf(row.r.kind, DOCUMENTS, "document kind")
    const declared = digest(row.r.digest)
    if (declared === null) invalid("document custody requires a digest")
    const assessed = { ...row.stamp, kind, documentId: identity(row.r.documentId), holderId: identity(row.r.holderId), digest: declared, custody: "DECLARED_DIGEST_ONLY" as const }
    return { ...assessed, reasons: evidenceReasons(assessed, movementStart, movementEnd) }
  })
  const agents = list(d.agents, 0, 8).map(v => {
    const row = stamped(v, ["agentId", "role", "qualificationId"])
    const assessed = { ...row.stamp, agentId: identity(row.r.agentId), role: oneOf(row.r.role, ["BROKER", "OPERATOR"] as const, "agent role"), qualificationId: identity(row.r.qualificationId), qualificationUntil: row.stamp.validUntil }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (assessed.qualificationUntil === null || assessed.qualificationUntil <= base.asOf) reasons.push("AGENT_BINDING_EXPIRED")
    return { ...assessed, reasons }
  })
  const current = <T extends DomainStamp>(rows: T[], group: (row: T) => string) => correctionHeads(rows, group)
  const matchHeads = current(matches, () => shipmentId), rateHeads = current(rates, () => shipmentId), bookingHeads = current(bookings, () => shipmentId)
  const statusHeads = current(statuses, () => shipmentId), documentHeads = current(documents, r => r.kind), agentHeads = current(agents, r => r.role)
  const one = <T extends { reasons: string[] }>(rows: T[], missing: string) => {
    if (rows.length !== 1) { holds.push(missing); return null }
    holds.push(...rows[0]!.reasons); return rows[0]!
  }
  const match = one(matchHeads, "MATCH_MISSING_OR_COMPETING"), rate = one(rateHeads, "RATE_MISSING_OR_COMPETING"), booking = one(bookingHeads, "BOOKING_MISSING_OR_COMPETING")
  if (statusHeads.length === 0) holds.push("STATUS_UNDECLARED")
  else if (statusHeads.length > 1) holds.push("STATUS_COMPETING")
  else holds.push(...statusHeads[0]!.reasons)
  if (match && load.massKg !== null && match.massCapacityKg !== null && decimalUnits(load.massKg)! > decimalUnits(match.massCapacityKg)!) holds.push("MASS_EXCEEDS_DECLARED_CAPACITY")
  if (match && load.massKg === null) holds.push("MASS_UNKNOWN")
  if (match && match.massCapacityKg === null) holds.push("MASS_CAPACITY_UNKNOWN")
  if (booking && rate && booking.quoteDigest !== rate.quoteDigest) holds.push("BOOKING_QUOTE_UNBOUND")
  if (booking && !rate) holds.push("BOOKING_QUOTE_UNBOUND")
  for (const kind of DOCUMENTS) {
    const rows = documentHeads.filter(r => r.kind === kind)
    if (rows.length > 1) holds.push(`DOCUMENT_COMPETING:${kind}`)
    else if (rows.length === 1) holds.push(...rows[0]!.reasons)
    else if (REQUIRED_DOCUMENTS[commodity.class].includes(kind)) holds.push(`DOCUMENT_REQUIRED_MISSING:${kind}`)
  }
  const brokers = agentHeads.filter(r => r.role === "BROKER")
  if (brokers.length !== 1) holds.push("AGENT_BINDING_MISSING_OR_COMPETING")
  else holds.push(...brokers[0]!.reasons)
  const uniqueHolds = [...new Set(holds)].sort()
  const mode = provenanceClass === "SYNTHETIC_SCENARIO" ? "SIMULATED" as const : "RETAINED_CLAIM_ASSESSMENT" as const
  return economicReceipt("logistics.domain-freight-brokerage.receipt.v1", base, value, {
    caseId, shipmentId, provenanceClass, commodity, lane, movementStart, movementEnd, load,
    corridor: { id: corridorId, revision: corridorRevision, nodeIds: ordered.map(n => n.id), vocabulary: vocabulary ? "DECLARED_SOUTHERN_ONTARIO_POLYMER_CORRIDOR" : "UNLISTED", postgisInstalled: false as const, surveyedGeographyEstablished: false as const, spatialSqlAuthorized: false as const },
    status: uniqueHolds.length ? "HELD" : provenanceClass === "SYNTHETIC_SCENARIO" ? "SYNTHETIC_DRY_RUN" : "REVIEWABLE_DECLARATION",
    holds: uniqueHolds, matches, rates, bookings, statuses, documents, agents,
    currentIds: { matches: matchHeads.map(r => r.id), rates: rateHeads.map(r => r.id), bookings: bookingHeads.map(r => r.id), statuses: statusHeads.map(r => r.id), documents: documentHeads.map(r => r.id), agents: agentHeads.map(r => r.id) },
    bookingStatus: "dry-run" as const, executionAuthorized: false as const, paymentAuthorized: false as const, dispatchAuthorized: false as const, documentBytesAccepted: false as const,
    agentAuthorityEstablished: false as const, observedShipmentEstablished: false as const, physicalMovementEstablished: false as const, quoteAccepted: false as const,
  }, uniqueHolds.length > 0, mode)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) invalid(label)
  return value as T
}
function digest(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== "string" || !/^sha256:[0-9a-f]{64}$/.test(value)) invalid("sha256 digest required")
  return value
}
