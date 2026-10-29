import { economicBase, economicReceipt, exact, identities, identity, instant, invalid, list, object, supportHolds, unique, type EconomicBase } from "./economic-contract"

export const MATERIAL_GENEALOGY_TRANSFORMATIONS = {
  "logistics.material-genealogy": { version: "logistics.material-genealogy.v1", entrypoint: "src/logistics/material-genealogy.ts", inputSchema: "logistics.material-genealogy.request.v1", outputSchema: "logistics.material-genealogy.receipt.v1" },
} as const

/** Immutable batch snapshots, not an available-to-promise stock ledger. A batch
 * is consumed in full at most once; splitting creates new batch identities. */
export function assessMaterialGenealogy(value: unknown) {
  const base = economicBase(value, "logistics.material-genealogy.request.v1"), data = base.data
  exact(data, ["caseId", "massUnit", "lots", "events", "qualityEvents"])
  const caseId = identity(data.caseId)
  if (data.massUnit !== "kg") invalid("genealogy requires explicit kg; density and package conversions are unsupported")
  const lots = list(data.lots, 1, 64).map(v => {
    const l = object(v); exact(l, ["id", "materialId", "grade", "specificationRevision"])
    return { id: identity(l.id), materialId: identity(l.materialId), grade: identity(l.grade), specificationRevision: identity(l.specificationRevision) }
  })
  unique(lots.map(l => l.id)); const byLot = new Map(lots.map(l => [l.id, l]))
  const amount = (v: unknown) => {
    const a = object(v); exact(a, ["lotId", "massKg"])
    const lotId = identity(a.lotId); if (!byLot.has(lotId)) invalid("unknown batch identity")
    return { lotId, massKg: decimalMass(a.massKg) }
  }
  const events = list(data.events, 1, 64).map(v => {
    const e = object(v); exact(e, ["id", "kind", "occurredAt", "receivedAt", "inputs", "outputs", "lossKg", "withdrawnKg", "partial", "sourceObservationIds", "conflictsWith"])
    const id = identity(e.id), lineage = industrialLineage(e, base), time = industrialTime(e, base)
    if (!["RECEIPT", "SPLIT", "MERGE", "TRANSFER", "REPACK", "CONSUME"].includes(String(e.kind))) invalid("unsupported material operation")
    const kind = e.kind as "RECEIPT" | "SPLIT" | "MERGE" | "TRANSFER" | "REPACK" | "CONSUME"
    const inputs = list(e.inputs, 0, 16).map(amount), outputs = list(e.outputs, 0, 16).map(amount)
    unique([...inputs, ...outputs].map(a => a.lotId))
    const lossKg = decimalMass(e.lossKg), withdrawnKg = decimalMass(e.withdrawnKg)
    if (kind === "RECEIPT" ? inputs.length !== 0 || outputs.length !== 1 || lossKg !== "0" || withdrawnKg !== "0"
      : kind === "CONSUME" ? inputs.length !== 1 || outputs.length !== 0
        : inputs.length === 0 || outputs.length === 0 || withdrawnKg !== "0") invalid("operation batch shape or withdrawal is unsupported")
    if (kind === "SPLIT" && (inputs.length !== 1 || outputs.length < 2) || kind === "MERGE" && (inputs.length < 2 || outputs.length !== 1)
      || kind === "TRANSFER" && (inputs.length !== 1 || outputs.length !== 1)) invalid("operation cardinality")
    const materials = [...inputs, ...outputs].map(a => byLot.get(a.lotId)!)
    if (materials.some(l => l.materialId !== materials[0]!.materialId || l.grade !== materials[0]!.grade || l.specificationRevision !== materials[0]!.specificationRevision)) invalid("material, grade or specification substitution requires a separate approved process")
    return { id, kind, ...time, ...lineage, inputs, outputs, lossKg, withdrawnKg }
  })
  unique(events.map(e => e.id))
  // Validate the complete declared graph before calculating a known-at view.
  const producer = new Map<string, typeof events[number]>(), consumer = new Map<string, typeof events[number]>()
  for (const e of events) {
    for (const a of e.outputs) { if (producer.has(a.lotId)) invalid("batch produced twice"); producer.set(a.lotId, e) }
    for (const a of e.inputs) { if (consumer.has(a.lotId)) invalid("batch consumed twice; create a split first"); consumer.set(a.lotId, e) }
  }
  for (const e of events) for (const a of e.inputs) {
    const origin = producer.get(a.lotId)
    if (!origin) invalid("input batch lacks a declared origin")
    if (origin.occurredAt > e.occurredAt) invalid("batch consumed before production")
    const original = origin.outputs.find(o => o.lotId === a.lotId)!
    if (a.massKg !== original.massKg) invalid("consumption must retain the exact full batch mass claim")
  }
  const ordered: typeof events = [], visiting = new Set<string>(), done = new Set<string>()
  const visit = (e: typeof events[number]): void => {
    if (done.has(e.id)) return
    if (visiting.has(e.id)) invalid("material graph cycle")
    visiting.add(e.id)
    for (const a of e.inputs) visit(producer.get(a.lotId)!)
    visiting.delete(e.id); done.add(e.id); ordered.push(e)
  }
  for (const e of [...events].sort((a, b) => compare(a.occurredAt, b.occurredAt) || compare(a.id, b.id))) visit(e)
  const qualityEvents = list(data.qualityEvents, 0, 64).map(v => {
    const q = object(v); exact(q, ["id", "lotId", "kind", "reason", "supersedes", "occurredAt", "receivedAt", "partial", "sourceObservationIds", "conflictsWith"])
    const id = identity(q.id), lotId = identity(q.lotId), reason = identity(q.reason)
    if (!byLot.has(lotId) || !["HOLD", "RESOLUTION_CLAIM"].includes(String(q.kind))) invalid("quality event binding")
    const supersedes = q.supersedes === null ? null : identity(q.supersedes)
    if (q.kind === "RESOLUTION_CLAIM" && supersedes === null) invalid("resolution must bind an earlier quality event")
    return { id, lotId, kind: q.kind as "HOLD" | "RESOLUTION_CLAIM", reason, supersedes, ...industrialTime(q, base), ...industrialLineage(q, base) }
  })
  unique(qualityEvents.map(q => q.id)); const qualityById = new Map(qualityEvents.map(q => [q.id, q]))
  for (const q of qualityEvents) if (q.supersedes !== null) {
    const prior = qualityById.get(q.supersedes)
    if (!prior || prior.lotId !== q.lotId || prior.occurredAt >= q.occurredAt || prior.receivedAt > q.receivedAt) invalid("quality correction must bind an earlier same-lot event")
  }
  const holds = supportHolds(base); if (base.support.partial) holds.push("SOURCE_COVERAGE_PARTIAL")
  const batchHolds = new Map(lots.map(l => [l.id, new Set<string>()]))
  const visibleQuality = qualityEvents.filter(q => q.included)
  for (const root of visibleQuality.filter(q => q.supersedes === null)) {
    const heads: typeof visibleQuality = []
    const findHeads = (q: typeof visibleQuality[number]): void => {
      const next = visibleQuality.filter(c => c.supersedes === q.id)
      if (next.length === 0) heads.push(q)
      else next.forEach(findHeads)
    }
    findHeads(root)
    // Evaluate the current append-only correction heads, not an intermediate
    // partial record. Divergent terminal branches remain an unresolved conflict.
    if (heads.length !== 1) batchHolds.get(root.lotId)!.add(`QUALITY:${root.id}`)
    for (const head of heads) if (head.kind === "HOLD" || head.partial || head.conflictsWith.length) batchHolds.get(head.lotId)!.add(`QUALITY:${head.id}`)
  }
  const rows = ordered.map(e => {
    const reasons: string[] = []
    if (!e.included) return { ...e, reasons: ["AFTER_KNOWN_AT"], inputMassKg: null, outputMassKg: null, unexplainedDifferenceKg: null, balance: "NOT_ASSESSED" as const }
    if (e.partial) reasons.push("EVENT_PARTIAL")
    if (e.conflictsWith.length) reasons.push("EVENT_CONFLICT")
    if (e.inputs.some(a => !producer.get(a.lotId)!.included)) reasons.push("ORIGIN_NOT_KNOWN_AT")
    const sum = (items: typeof e.inputs) => items.some(a => a.massKg === null) ? null : items.reduce((s, a) => s + massInteger(a.massKg!), BigInt(0))
    const input = sum(e.inputs), output = sum(e.outputs)
    const difference = e.kind === "RECEIPT" || input === null || output === null || e.lossKg === null || e.withdrawnKg === null ? null
      : input - output - massInteger(e.lossKg) - massInteger(e.withdrawnKg)
    const balance = e.kind === "RECEIPT" ? "ORIGIN_CLAIM" : difference === null ? "UNKNOWN" : difference === BigInt(0) ? "BALANCED_DECLARATION" : "UNEXPLAINED_DIFFERENCE"
    if (balance === "UNKNOWN") reasons.push("MASS_SUPPORT_UNKNOWN")
    if (balance === "UNEXPLAINED_DIFFERENCE") reasons.push("MASS_DIFFERENCE")
    if (e.kind === "RECEIPT" && output === null) reasons.push("MASS_SUPPORT_UNKNOWN")
    for (const a of e.inputs) for (const reason of batchHolds.get(a.lotId)!) reasons.push(reason)
    for (const a of e.outputs) for (const reason of reasons) batchHolds.get(a.lotId)!.add(reason)
    return { ...e, reasons: [...new Set(reasons)].sort(), inputMassKg: input === null ? null : massString(input), outputMassKg: output === null ? null : massString(output), unexplainedDifferenceKg: difference === null ? null : massString(difference), balance }
  })
  const batches = [...lots].sort((a, b) => compare(a.id, b.id)).map(l => {
    const p = producer.get(l.id), c = consumer.get(l.id)
    return { ...l, producedBy: p?.id ?? null, consumedBy: c?.included ? c.id : null, knownAt: p?.included ?? false,
      massKg: p?.included ? p.outputs.find(a => a.lotId === l.id)!.massKg : null,
      holds: [...batchHolds.get(l.id)!].sort() }
  })
  if (!batches.some(b => b.knownAt)) holds.push("NO_BATCHES_KNOWN_AT")
  if (batches.some(b => b.producedBy === null)) holds.push("DECLARED_BATCH_ORIGIN_MISSING")
  const partial = holds.length > 0 || rows.some(r => r.included && r.reasons.length > 0) || batches.some(b => b.knownAt && (b.massKg === null || b.holds.length > 0))
  return economicReceipt("logistics.material-genealogy.receipt.v1", base, value, { caseId, massUnit: "kg", massResolution: "0.000001 kg exact decimal claims", status: partial ? "HELD" : "ASSESSABLE_DECLARATION", holds,
    batches, events: rows, excludedEventIds: rows.filter(e => !e.included).map(e => e.id).sort(), qualityEvents: [...qualityEvents].sort((a, b) => compare(a.receivedAt, b.receivedAt) || compare(a.id, b.id)),
    inventoryAuthority: false, qualityReleaseAuthorized: false, measuredConservationEstablished: false, externalActionPerformed: false }, partial, "RETAINED_CLAIM_ASSESSMENT")
}

export function industrialLineage(row: Record<string, unknown>, base: EconomicBase) {
  const sourceObservationIds = identities(row.sourceObservationIds, 1, 16), conflictsWith = identities(row.conflictsWith, 0, 16)
  if (typeof row.partial !== "boolean" || [...sourceObservationIds, ...conflictsWith].some(id => !base.inputObservationIds.includes(id))) invalid("industrial evidence source or partiality binding")
  return { sourceObservationIds, conflictsWith, partial: row.partial }
}
export function industrialTime(row: Record<string, unknown>, base: EconomicBase) {
  const occurredAt = instant(row.occurredAt), receivedAt = instant(row.receivedAt)
  if (occurredAt > receivedAt) invalid("industrial event follows receipt")
  return { occurredAt, receivedAt, included: receivedAt <= base.asOf && occurredAt <= base.asOf }
}
export function decimalMass(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(value)) invalid("mass requires bounded nonnegative decimal kg or explicit null")
  return massString(massInteger(value))
}
function massInteger(value: string): bigint { const [whole, fraction = ""] = value.split("."); return BigInt(whole!) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, "0")) }
function massString(value: bigint): string {
  const negative = value < BigInt(0), absolute = negative ? -value : value
  const whole = absolute / BigInt(1_000_000), fraction = String(absolute % BigInt(1_000_000)).padStart(6, "0").replace(/0+$/, "")
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`
}
export function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
