import { economicBase, economicReceipt, exact, identity, inspectEconomicJson, instant, integer, invalid, list, object, unique } from "./economic-contract"
import { correctionHeads, decimalClaim, decimalText, decimalUnits, domainHolds, domainStamp, evidenceReasons, nullableIdentity, nullableInstant, sameBinding, STAMP_KEYS, type DomainStamp } from "./domain-evidence"

export const DOMAIN_FREIGHT_BROKERAGE_TRANSFORMATIONS = {
  "logistics.domain-freight-brokerage": { version: "logistics.domain-freight-brokerage.v1", entrypoint: "src/logistics/domain-freight-brokerage.ts", inputSchema: "logistics.domain-freight-brokerage.request.v1", outputSchema: "logistics.domain-freight-brokerage.receipt.v1" },
} as const

/** Declared gateways only. This is not PostGIS, AIS, ADS-B, a survey, or a filed route. */
const DECLARED_CORRIDORS: Readonly<Record<string, readonly string[]>> = {
  "corridor.alliston-gta-windsor": ["node.alliston", "node.gta", "node.windsor"],
  "corridor.alliston-yyz": ["node.alliston", "node.yyz"],
  "corridor.montreal-gta-alliston": ["node.port-montreal", "node.gta", "node.alliston"],
  "corridor.yyz-yhm": ["node.yyz", "node.yhm"],
  "corridor.halifax-montreal": ["node.port-halifax", "node.port-montreal"],
}
const MODES = ["land", "air", "sea"] as const
const COMMODITIES = ["RESIN", "TOOLING", "SHORT_RUN_PARTS", "LAB_SAMPLE", "RESIDUAL_MACHINERY"] as const
const HANDLING = {
  land: ["DRY_VAN", "FLATBED", "LTL", "SPECIALIZED", "LABORATORY"],
  air: ["LOOSE", "ULD", "LABORATORY"],
  sea: ["FCL", "LCL", "BREAKBULK", "RORO", "DRY_BULK"],
} as const
const MILESTONES = ["TENDERED", "ACCEPTED_CLAIM", "IN_TRANSIT_CLAIM", "DELIVERED_CLAIM", "EXCEPTION_CLAIM"] as const
const DOCUMENTS = ["BOL", "POD", "COA", "MAWB", "HAWB", "MBL", "HBL", "CONTAINER_SEAL"] as const
const RATE_UNITS = ["PER_SHIPMENT", "PER_CHARGEABLE_KG", "PER_M3"] as const
const BINDING = ["caseId", "commodityId", "shipmentId"] as const
const NOTICE_MILESTONES = { TENDERED: "TENDERED", ACCEPTED: "ACCEPTED_CLAIM", PICKED_UP: "IN_TRANSIT_CLAIM", DELIVERED: "DELIVERED_CLAIM", EXCEPTION: "EXCEPTION_CLAIM" } as const

/** Translate one declared waybill or bill notice into an unbound custody fragment.
 * It does not fetch bytes, admit the document, book, or dispatch. */
export function translateDomainFreightDocumentNotice(value: unknown) {
  inspectEconomicJson(value)
  const r = object(value)
  exact(r, ["contract", "noticeId", "holderId", "shipmentRef", "kind", "documentId", "digest", "occurredAt", "receivedAt"])
  if (r.contract !== "logistics.domain-freight-document-notice.v1") invalid("wrong contract")
  const kind = oneOf(r.kind, DOCUMENTS, "document kind")
  const declared = digest(r.digest)
  if (declared === null) invalid("document custody requires a digest")
  const occurredAt = instant(r.occurredAt), receivedAt = instant(r.receivedAt)
  if (occurredAt > receivedAt) invalid("notice follows receipt")
  return { contract: "logistics.domain-freight-document-notice.translation.v1" as const, noticeId: identity(r.noticeId), holderId: identity(r.holderId), shipmentRef: identity(r.shipmentRef),
    kind, documentId: identity(r.documentId), digest: declared, custody: "DECLARED_DIGEST_ONLY" as const, occurredAt, receivedAt,
    admitted: false as const, executionAuthorized: false as const, observationBound: false as const, documentBytesAccepted: false as const }
}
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

/** Assess declared land, air, and sea brokerage claims for residual-shop freight.
 * A complete clock projects a UTC day count only. No invoice, payment, dispatch, flight plan, stowage, customs filing, or release. */
export function assessDomainFreightBrokerage(value: unknown) {
  const base = economicBase(value, "logistics.domain-freight-brokerage.request.v1"), d = base.data
  exact(d, ["provenanceClass", "caseId", "shipmentId", "commodity", "lane", "corridor", "movementStart", "movementEnd", "load", "legs", "matches", "rates", "bookings", "statuses", "documents", "agents", "dangerousGoods", "filings", "schedules", "clocks"])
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
  const caseVocabulary = DECLARED_CORRIDORS[corridorId] ?? null
  if (caseVocabulary && ordered.some(n => !caseVocabulary.includes(n.id))) invalid("corridor node is outside the declared vocabulary")
  const legs = list(d.legs, 1, 4).map(v => {
    const r = object(v); exact(r, ["id", "sequence", "mode", "originId", "destinationId", "handlingClass", "corridorId"])
    const mode = oneOf(r.mode, MODES, "leg mode")
    const originId = identity(r.originId), destinationId = identity(r.destinationId)
    if (originId === destinationId) invalid("distinct leg endpoints required")
    return { id: identity(r.id), sequence: integer(r.sequence, 0, 3), mode, originId, destinationId, handlingClass: oneOf(r.handlingClass, HANDLING[mode], "handling class"), corridorId: identity(r.corridorId) }
  }).sort((a, b) => a.sequence - b.sequence)
  unique(legs.map(l => l.id))
  if (legs.some((l, i) => l.sequence !== i) || legs[0]!.originId !== lane.originId || legs.at(-1)!.destinationId !== lane.destinationId) invalid("leg chain")
  if (legs.some((l, i) => i > 0 && legs[i - 1]!.destinationId !== l.originId)) invalid("leg chain")
  for (const leg of legs) {
    const from = ordered.findIndex(n => n.id === leg.originId), to = ordered.findIndex(n => n.id === leg.destinationId)
    if (from < 0 || to < 0 || from >= to) invalid("leg leaves the declared corridor")
    const vocabulary = DECLARED_CORRIDORS[leg.corridorId]
    if (vocabulary && (!vocabulary.includes(leg.originId) || !vocabulary.includes(leg.destinationId))) invalid("corridor node is outside the declared vocabulary")
  }
  const loadRow = object(d.load); exact(loadRow, ["massKg", "pieces", "volumeM3", "lengthCm", "widthCm", "heightCm", "volumetricDivisorCm3PerKg"])
  const dimensions = [nullableInt(loadRow.lengthCm, 1, 10_000), nullableInt(loadRow.widthCm, 1, 10_000), nullableInt(loadRow.heightCm, 1, 10_000)]
  if (dimensions.some(v => v === null) && dimensions.some(v => v !== null)) invalid("dimension triple")
  const load = { massKg: decimalClaim(loadRow.massKg), pieces: loadRow.pieces === null ? null : integer(loadRow.pieces, 1, 100_000), volumeM3: decimalClaim(loadRow.volumeM3),
    lengthCm: dimensions[0], widthCm: dimensions[1], heightCm: dimensions[2], volumetricDivisorCm3PerKg: nullableInt(loadRow.volumetricDivisorCm3PerKg, 1, 1_000_000) }
  const binding = { caseId, commodityId: commodity.commodityId, shipmentId }
  const holds = domainHolds(base)
  if (movementEnd > base.asOf) holds.push("MOVEMENT_WINDOW_AFTER_AS_OF")
  if (caseVocabulary && ordered.some((n, i) => i > 0 && caseVocabulary.indexOf(n.id) <= caseVocabulary.indexOf(ordered[i - 1]!.id))) holds.push("CORRIDOR_NOT_FOLLOWING_DECLARED_ORDER")
  for (const leg of legs) {
    const vocabulary = DECLARED_CORRIDORS[leg.corridorId] ?? null
    if (!vocabulary) holds.push(leg.mode === "land" ? "CORRIDOR_NOT_IN_DECLARED_VOCABULARY" : "GATEWAY_NOT_IN_DECLARED_VOCABULARY")
    else if (vocabulary.indexOf(leg.destinationId) <= vocabulary.indexOf(leg.originId)) holds.push("CORRIDOR_NOT_FOLLOWING_DECLARED_ORDER")
  }
  if (legs.some(l => l.mode === "air") && commodity.class === "RESIDUAL_MACHINERY") holds.push("MODE_COMMODITY_UNSUPPORTED")
  const stamped = (v: unknown, keys: readonly string[]) => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...BINDING, ...keys]); sameBinding(r, binding, "brokerage")
    return { r, stamp: domainStamp(r, base) }
  }
  const knownLeg = (id: string) => { if (!legs.some(l => l.id === id)) invalid("unknown leg"); return id }
  const matches = list(d.matches, 0, 8).map(v => {
    const row = stamped(v, ["legId", "carrierId", "equipmentClass", "commodityClass", "originId", "destinationId", "corridorId", "massCapacityKg"])
    const leg = legs.find(l => l.id === row.r.legId)
    if (!leg || row.r.commodityClass !== commodity.class || row.r.originId !== leg.originId || row.r.destinationId !== leg.destinationId || row.r.corridorId !== leg.corridorId) invalid("match lane binding")
    const equipmentClass = oneOf(row.r.equipmentClass, HANDLING[leg.mode], "equipment class")
    const assessed = { ...row.stamp, legId: leg.id, carrierId: identity(row.r.carrierId), equipmentClass, commodityClass: commodity.class, originId: leg.originId, destinationId: leg.destinationId, corridorId: leg.corridorId, massCapacityKg: decimalClaim(row.r.massCapacityKg) }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (equipmentClass !== leg.handlingClass) reasons.push("EQUIPMENT_CLASS_MISMATCH")
    return { ...assessed, reasons }
  })
  const rates = list(d.rates, 0, 8).map(v => {
    const row = stamped(v, ["currency", "amountMinor", "quoteDigest", "rateUnit", "unitRateMinor", "basisQuantity"])
    const rateUnit = oneOf(row.r.rateUnit, RATE_UNITS, "rate unit")
    const amountMinor = row.r.amountMinor === null ? null : integer(row.r.amountMinor, 0, 1e12)
    const currency = row.r.currency === null ? null : oneOf(row.r.currency, ["CAD", "USD"] as const, "rate currency")
    const unitRateMinor = row.r.unitRateMinor === null ? null : integer(row.r.unitRateMinor, 0, 1e12)
    if (amountMinor === null ? currency !== null : currency === null) invalid("unknown money cannot carry a currency")
    const assessed = { ...row.stamp, currency, amountMinor, quoteDigest: digest(row.r.quoteDigest), rateUnit, unitRateMinor, basisQuantity: decimalClaim(row.r.basisQuantity) }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (amountMinor === null) reasons.push("RATE_UNKNOWN")
    if (amountMinor !== null && assessed.quoteDigest === null) reasons.push("RATE_QUOTE_DIGEST_MISSING")
    if (rateUnit !== "PER_SHIPMENT") {
      if (unitRateMinor === null || assessed.basisQuantity === null || amountMinor === null) reasons.push("RATE_EXTENSION_UNKNOWN")
      else if (exactMinor(assessed.basisQuantity, unitRateMinor) !== amountMinor) reasons.push("RATE_EXTENSION_DIFFERENCE")
    }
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
  const dangerousGoods = list(d.dangerousGoods, 0, 4).map(v => {
    const row = stamped(v, ["status", "classId"])
    const status = oneOf(row.r.status, ["NOT_RESTRICTED", "DECLARED_CLASS"] as const, "dangerous goods status")
    const classId = nullableIdentity(row.r.classId)
    if (status === "DECLARED_CLASS" ? classId === null : classId !== null) invalid("dangerous goods class binding")
    const assessed = { ...row.stamp, status, classId }
    return { ...assessed, reasons: evidenceReasons(assessed, movementStart, movementEnd) }
  })
  const filings = list(d.filings, 0, 4).map(v => {
    const row = stamped(v, ["regime", "status"])
    const assessed = { ...row.stamp, regime: oneOf(row.r.regime, ["ACI", "AMS", "CUSTOMS"] as const, "filing regime"), status: oneOf(row.r.status, ["DECLARED_FILED", "NOT_FILED", "UNKNOWN", "NOT_REQUIRED"] as const, "filing status") }
    const reasons = evidenceReasons(assessed, movementStart, movementEnd)
    if (assessed.status === "UNKNOWN") reasons.push("FILING_STATUS_UNKNOWN")
    if (assessed.status === "NOT_FILED") reasons.push("FILING_NOT_DECLARED")
    return { ...assessed, reasons }
  })
  const schedules = list(d.schedules, 0, 4).map(v => {
    const row = stamped(v, ["legId", "cutoffAt", "eventAt"])
    const assessed = { ...row.stamp, legId: knownLeg(identity(row.r.legId)), cutoffAt: nullableInstant(row.r.cutoffAt), eventAt: nullableInstant(row.r.eventAt) }
    return { ...assessed, reasons: evidenceReasons(assessed, movementStart, movementEnd) }
  })
  const clocks = list(d.clocks, 0, 4).map(v => {
    const row = stamped(v, ["legId", "kind", "startedAt", "freeDays", "tariffMinorPerDay"])
    const kind = oneOf(row.r.kind, ["DEMURRAGE", "DETENTION"] as const, "clock kind")
    const startedAt = nullableInstant(row.r.startedAt)
    const freeDays = row.r.freeDays === null ? null : integer(row.r.freeDays, 0, 3660)
    const tariffMinorPerDay = row.r.tariffMinorPerDay === null ? null : integer(row.r.tariffMinorPerDay, 0, 1_000_000_000_000)
    const prefix = kind === "DEMURRAGE" ? "DEMURRAGE" : "DETENTION"
    const reasons = evidenceReasons(row.stamp, movementStart, movementEnd)
    let elapsedDays: number | null = null, billableDays: number | null = null, accruedMinor: number | null = null
    let dayCount: "UNDECLARED" | "INCOMPLETE" | "AFTER_AS_OF" | "COMPLETE_DECLARED_UTC_DAYS" = "UNDECLARED"
    if (startedAt !== null && startedAt > base.asOf) {
      dayCount = "AFTER_AS_OF"
      reasons.push(`${prefix}_CLOCK_AFTER_AS_OF`)
      if ((freeDays === null) !== (tariffMinorPerDay === null)) reasons.push(`${prefix}_ACCRUAL_INCOMPLETE`)
    } else if (freeDays === null && tariffMinorPerDay === null) dayCount = "UNDECLARED"
    else if (startedAt === null || freeDays === null || tariffMinorPerDay === null) {
      dayCount = "INCOMPLETE"
      reasons.push(`${prefix}_ACCRUAL_INCOMPLETE`)
    } else {
      const projected = projectDeclaredDays(startedAt, base.asOf, freeDays, tariffMinorPerDay)
      elapsedDays = projected.elapsedDays; billableDays = projected.billableDays; accruedMinor = projected.accruedMinor
      dayCount = "COMPLETE_DECLARED_UTC_DAYS"
    }
    return { ...row.stamp, legId: knownLeg(identity(row.r.legId)), kind, startedAt, freeDays, tariffMinorPerDay, elapsedDays, billableDays, accruedMinor, dayCount, reasons }
  })
  const current = <T extends DomainStamp>(rows: T[], group: (row: T) => string) => correctionHeads(rows, group)
  const matchHeads = current(matches, r => r.legId), rateHeads = current(rates, () => shipmentId), bookingHeads = current(bookings, () => shipmentId)
  const statusHeads = current(statuses, () => shipmentId), documentHeads = current(documents, r => r.kind), agentHeads = current(agents, r => r.role)
  const goodsHeads = current(dangerousGoods, () => shipmentId), filingHeads = current(filings, r => r.regime)
  const scheduleHeads = current(schedules, r => r.legId), clockHeads = current(clocks, r => `${r.legId}:${r.kind}`)
  const one = <T extends { reasons: string[] }>(rows: T[], missing: string) => {
    if (rows.length !== 1) { holds.push(missing); return null }
    holds.push(...rows[0]!.reasons); return rows[0]!
  }
  const air = legs.some(l => l.mode === "air"), sea = legs.some(l => l.mode === "sea")
  let volumetricMassKg: string | null = null, chargeableMassKg: string | null = null
  if (air) {
    const ready = load.massKg !== null && load.lengthCm !== null && load.widthCm !== null && load.heightCm !== null && load.volumetricDivisorCm3PerKg !== null
    const volumetric = ready ? volumetricMicro(load.lengthCm!, load.widthCm!, load.heightCm!, load.volumetricDivisorCm3PerKg!) : null
    if (!ready) holds.push("CHARGEABLE_MASS_UNKNOWN")
    else if (volumetric === null) holds.push("CHARGEABLE_MASS_NOT_EXACT")
    else {
      const actual = decimalUnits(load.massKg)!
      volumetricMassKg = decimalText(volumetric); chargeableMassKg = decimalText(actual > volumetric ? actual : volumetric)
    }
    if (load.pieces === null) holds.push("PIECES_UNKNOWN")
  }
  if (load.massKg === null) holds.push("MASS_UNKNOWN")
  if (sea && legs.some(l => l.mode === "sea" && (l.handlingClass === "LCL" || l.handlingClass === "BREAKBULK") && load.volumeM3 === null)) holds.push("VOLUME_UNKNOWN")
  const chargeable = decimalUnits(chargeableMassKg)
  for (const leg of legs) {
    const rows = matchHeads.filter(r => r.legId === leg.id)
    if (rows.length !== 1) holds.push("MATCH_MISSING_OR_COMPETING")
    else {
      holds.push(...rows[0]!.reasons)
      if (rows[0]!.massCapacityKg === null) holds.push("MASS_CAPACITY_UNKNOWN")
      else if (load.massKg !== null && decimalUnits(load.massKg)! > decimalUnits(rows[0]!.massCapacityKg)!) holds.push("MASS_EXCEEDS_DECLARED_CAPACITY")
      else if (leg.mode === "air" && chargeable !== null && chargeable > decimalUnits(rows[0]!.massCapacityKg)!) holds.push("CHARGEABLE_MASS_EXCEEDS_DECLARED_CAPACITY")
    }
  }
  const rate = one(rateHeads, "RATE_MISSING_OR_COMPETING"), booking = one(bookingHeads, "BOOKING_MISSING_OR_COMPETING")
  if (rate && rate.rateUnit === "PER_CHARGEABLE_KG" && chargeableMassKg !== null && rate.basisQuantity !== null && rate.basisQuantity !== chargeableMassKg) holds.push("RATE_BASIS_MISMATCH")
  if (rate && rate.rateUnit === "PER_M3" && load.volumeM3 !== null && rate.basisQuantity !== null && rate.basisQuantity !== load.volumeM3) holds.push("RATE_BASIS_MISMATCH")
  if (statusHeads.length === 0) holds.push("STATUS_UNDECLARED")
  else if (statusHeads.length > 1) holds.push("STATUS_COMPETING")
  else holds.push(...statusHeads[0]!.reasons)
  if (booking && rate && booking.quoteDigest !== rate.quoteDigest) holds.push("BOOKING_QUOTE_UNBOUND")
  if (booking && !rate) holds.push("BOOKING_QUOTE_UNBOUND")
  const required = new Set<typeof DOCUMENTS[number]>()
  if (legs.some(l => l.mode === "land")) required.add("BOL")
  if (commodity.class === "SHORT_RUN_PARTS") required.add("POD")
  if (commodity.class === "RESIN" || commodity.class === "LAB_SAMPLE") required.add("COA")
  if (legs.some(l => l.mode === "sea" && l.handlingClass === "FCL")) required.add("CONTAINER_SEAL")
  for (const kind of DOCUMENTS) {
    const rows = documentHeads.filter(r => r.kind === kind)
    if (rows.length > 1) holds.push(`DOCUMENT_COMPETING:${kind}`)
    else if (rows.length === 1) holds.push(...rows[0]!.reasons)
    else if (required.has(kind)) holds.push(`DOCUMENT_REQUIRED_MISSING:${kind}`)
  }
  if (air && !documentHeads.some(r => r.kind === "MAWB" || r.kind === "HAWB")) holds.push("DOCUMENT_REQUIRED_MISSING:MAWB_OR_HAWB")
  if (sea && !documentHeads.some(r => r.kind === "MBL" || r.kind === "HBL")) holds.push("DOCUMENT_REQUIRED_MISSING:MBL_OR_HBL")
  const brokers = agentHeads.filter(r => r.role === "BROKER")
  if (brokers.length !== 1) holds.push("AGENT_BINDING_MISSING_OR_COMPETING")
  else holds.push(...brokers[0]!.reasons)
  if (air && (commodity.class === "RESIN" || commodity.class === "LAB_SAMPLE")) {
    if (goodsHeads.length !== 1) holds.push("DG_DECLARATION_MISSING")
    else holds.push(...goodsHeads[0]!.reasons)
  }
  if (air || sea) {
    if (filingHeads.length === 0) holds.push("FILING_STATUS_UNKNOWN")
    else for (const row of filingHeads) holds.push(...row.reasons)
  }
  for (const leg of legs) {
    if (leg.mode === "land") continue
    const rows = scheduleHeads.filter(r => r.legId === leg.id)
    if (rows.length !== 1) holds.push("CUTOFF_UNKNOWN")
    else {
      holds.push(...rows[0]!.reasons)
      if (rows[0]!.cutoffAt === null || rows[0]!.eventAt === null) holds.push("CUTOFF_UNKNOWN")
      else if (leg.mode === "air" && rows[0]!.cutoffAt > rows[0]!.eventAt) holds.push("CUTOFF_AFTER_DEPARTURE")
      else if (leg.mode === "sea" && rows[0]!.eventAt > rows[0]!.cutoffAt) holds.push("GATE_IN_AFTER_CUTOFF")
    }
    if (leg.mode !== "sea") continue
    const clock = clockHeads.filter(r => r.legId === leg.id && r.kind === "DEMURRAGE")
    if (clock.length !== 1 || clock[0]!.startedAt === null) holds.push("DEMURRAGE_CLOCK_UNKNOWN")
  }
  for (const row of clockHeads) holds.push(...row.reasons)
  const uniqueHolds = [...new Set(holds)].sort()
  const listed = legs.every(l => DECLARED_CORRIDORS[l.corridorId])
  const vocabulary = !listed ? "UNLISTED" : legs.every(l => l.mode === "land") && corridorId === "corridor.alliston-gta-windsor" ? "DECLARED_SOUTHERN_ONTARIO_POLYMER_CORRIDOR" : "DECLARED_AIR_SEA_GATEWAY_VOCABULARY"
  const evidenceMode = provenanceClass === "SYNTHETIC_SCENARIO" ? "SIMULATED" as const : "RETAINED_CLAIM_ASSESSMENT" as const
  return economicReceipt("logistics.domain-freight-brokerage.receipt.v1", base, value, {
    caseId, shipmentId, provenanceClass, commodity, lane, movementStart, movementEnd, load, legs, modes: legs.map(l => l.mode),
    volumetricMassKg, chargeableMassKg,
    corridor: { id: corridorId, revision: corridorRevision, nodeIds: ordered.map(n => n.id), vocabulary, postgisInstalled: false as const, surveyedGeographyEstablished: false as const, spatialSqlAuthorized: false as const },
    status: uniqueHolds.length ? "HELD" : provenanceClass === "SYNTHETIC_SCENARIO" ? "SYNTHETIC_DRY_RUN" : "REVIEWABLE_DECLARATION",
    holds: uniqueHolds, matches, rates, bookings, statuses, documents, agents, dangerousGoods, filings, schedules, clocks,
    currentIds: { matches: matchHeads.map(r => r.id), rates: rateHeads.map(r => r.id), bookings: bookingHeads.map(r => r.id), statuses: statusHeads.map(r => r.id), documents: documentHeads.map(r => r.id), agents: agentHeads.map(r => r.id), dangerousGoods: goodsHeads.map(r => r.id), filings: filingHeads.map(r => r.id), schedules: scheduleHeads.map(r => r.id), clocks: clockHeads.map(r => r.id) },
    bookingStatus: "dry-run" as const, executionAuthorized: false as const, paymentAuthorized: false as const, dispatchAuthorized: false as const, documentBytesAccepted: false as const,
    agentAuthorityEstablished: false as const, observedShipmentEstablished: false as const, physicalMovementEstablished: false as const, quoteAccepted: false as const,
    airspaceChecked: false as const, flightPlanAuthorized: false as const, vesselStabilityEstablished: false as const, stowageAuthorized: false as const,
    customsFilingEstablished: false as const, demurrageAccrualEstablished: false as const, invoiceEstablished: false as const,
  }, uniqueHolds.length > 0, evidenceMode)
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
function nullableInt(value: unknown, lo: number, hi: number): number | null { return value === null ? null : integer(value, lo, hi) }
function exactMinor(quantity: string, unitRateMinor: number): number | null {
  const micro = decimalUnits(quantity)
  if (micro === null) return null
  const product = micro * BigInt(unitRateMinor)
  if (product % BigInt(1_000_000) !== BigInt(0)) return null
  const minor = product / BigInt(1_000_000)
  if (minor < BigInt(0) || minor > BigInt(1_000_000_000_000)) invalid("money arithmetic bound")
  return Number(minor)
}
function projectDeclaredDays(startedAt: string, asOf: string, freeDays: number, tariffMinorPerDay: number) {
  const elapsed = Math.floor((Date.parse(asOf) - Date.parse(startedAt)) / 86_400_000)
  if (!Number.isSafeInteger(elapsed) || elapsed < 0 || elapsed > 20_000) invalid("clock day bound")
  const billable = Math.max(0, elapsed - freeDays)
  const accrued = BigInt(billable) * BigInt(tariffMinorPerDay)
  if (accrued > BigInt(1_000_000_000_000)) invalid("money arithmetic bound")
  return { elapsedDays: elapsed, billableDays: billable, accruedMinor: Number(accrued) }
}
function volumetricMicro(lengthCm: number, widthCm: number, heightCm: number, divisor: number): bigint | null {
  const volume = BigInt(lengthCm) * BigInt(widthCm) * BigInt(heightCm) * BigInt(1_000_000)
  if (volume % BigInt(divisor) !== BigInt(0)) return null
  return volume / BigInt(divisor)
}
