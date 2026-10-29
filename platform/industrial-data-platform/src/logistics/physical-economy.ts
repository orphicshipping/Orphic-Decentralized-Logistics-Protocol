import { economicBase, economicReceipt, exact, identities, identity, instant, integer, invalid, list, object, unique } from "./economic-contract"
import { correctionHeads, decimalClaim, decimalUnits, domainHolds, domainStamp, evidenceReasons, roundRatio, safeMoney, STAMP_KEYS } from "./domain-evidence"

export const PHYSICAL_ECONOMY_TRANSFORMATIONS = {
  "logistics.physical-economy": { version: "logistics.physical-economy.v1", entrypoint: "src/logistics/physical-economy.ts", inputSchema: "logistics.physical-economy.request.v1", outputSchema: "logistics.physical-economy.receipt.v1" },
} as const
const MODES = ["PLANNED", "ESTIMATED", "OBSERVED_CLAIM"] as const
type Mode = typeof MODES[number]
const UNITS = { MASS: "kg", COUNT: "item", DURATION: "h", DISTANCE: "km" } as const
type Dimension = keyof typeof UNITS
const mode = (v: unknown): Mode => { if (!MODES.includes(v as Mode)) invalid("explicit planned/estimated/observed basis required"); return v as Mode }
const money = (v: unknown) => v === null ? null : integer(v, -1e12, 1e12)
function quantity(v: unknown) {
  const q = object(v); exact(q, ["dimension", "unit", "value"])
  if (!Object.hasOwn(UNITS, String(q.dimension))) invalid("quantity dimension")
  const dimension = q.dimension as Dimension, unit = q.unit === null ? null : identity(q.unit), value = decimalClaim(q.value)
  if (dimension === "COUNT" && value !== null && decimalUnits(value)! % BigInt(1_000_000) !== BigInt(0)) invalid("count must be integral")
  return { dimension, unit, value, unitsMatch: unit === UNITS[dimension] }
}
function allocation(total: number, weights: { objectId: string; weightPpm: number | null }[]) {
  const negative = total < 0, amount = BigInt(Math.abs(total)), divisor = BigInt(1_000_000)
  const rows = weights.map(w => { const product = amount * BigInt(w.weightPpm!); return { objectId: w.objectId, minor: product / divisor, remainder: product % divisor } })
  let remaining = amount - rows.reduce((sum, w) => sum + w.minor, BigInt(0))
  for (const row of [...rows].sort((a, b) => a.remainder === b.remainder ? a.objectId < b.objectId ? -1 : 1 : a.remainder > b.remainder ? -1 : 1)) if (remaining > BigInt(0)) { row.minor += BigInt(1); remaining -= BigInt(1) }
  return rows.map(r => ({ objectId: r.objectId, amountMinor: safeMoney(negative ? -r.minor : r.minor) })).sort((a, b) => a.objectId < b.objectId ? -1 : 1)
}
function gcd(a: bigint, b: bigint): bigint { while (b !== BigInt(0)) { const c = a % b; a = b; b = c } return a }
function add(a: [bigint, bigint], b: [bigint, bigint]): [bigint, bigint] { const n = a[0] * b[1] + b[0] * a[1], d = a[1] * b[1], g = gcd(n, d); return [n / g, d / g] }

/** Typed accounting and uniform-flow comparisons over supplied claims. Planned,
 * estimated and observed bases remain separate; a remedy is a new projection. */
export function assessPhysicalEconomy(value: unknown) {
  const base = economicBase(value, "logistics.physical-economy.request.v1"), d = base.data
  exact(d, ["caseId", "currency", "rounding", "objects", "rows", "flows", "capacities", "remedies"])
  const caseId = identity(d.caseId)
  if (!["CAD", "USD"].includes(String(d.currency)) || d.rounding !== "HALF_AWAY_FROM_ZERO_THEN_LARGEST_REMAINDER_OBJECT_ID") invalid("currency or declared rounding rule")
  const objects = list(d.objects, 1, 64).map(v => { const o = object(v); exact(o, ["id", "kind"]); if (!["LOCATION", "LOT", "TOOL", "MACHINE", "ORDER"].includes(String(o.kind))) invalid("physical economy object kind"); return { id: identity(o.id), kind: o.kind as string } })
  unique(objects.map(o => o.id)); const ids = new Set(objects.map(o => o.id)), holds = domainHolds(base)
  const stamp = (r: Record<string, unknown>) => { if (r.caseId !== caseId) invalid("physical economy case binding"); return domainStamp(r, base) }
  const rows = list(d.rows, 1, 64).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, "caseId", "chargeId", "mode", "category", "side", "responsiblePartyId", "recoverability", "quantity", "rateUnit", "rateMinor", "claimedTotalMinor", "allocationBasisId", "allocations"])
    if (!["TRANSPORT", "TRANSLOAD", "PACKAGING", "STORAGE", "TESTING", "FINANCING", "REWORK", "CLAIM"].includes(String(r.category)) || !["COST", "REVENUE"].includes(String(r.side)) || !["RECOVERABLE", "NONRECOVERABLE", "UNKNOWN"].includes(String(r.recoverability))) invalid("accounting row classification")
    const row = { ...stamp(r), chargeId: identity(r.chargeId), mode: mode(r.mode), category: r.category as string, side: r.side as "COST" | "REVENUE", responsiblePartyId: identity(r.responsiblePartyId), recoverability: r.recoverability as string,
      quantity: quantity(r.quantity), rateUnit: r.rateUnit === null ? null : identity(r.rateUnit), rateMinor: money(r.rateMinor), claimedTotalMinor: money(r.claimedTotalMinor), allocationBasisId: r.allocationBasisId === null ? null : identity(r.allocationBasisId),
      allocations: list(r.allocations, 0, 16).map(v => { const a = object(v); exact(a, ["objectId", "weightPpm"]); const objectId = identity(a.objectId); if (!ids.has(objectId)) invalid("allocation object outside case"); return { objectId, weightPpm: a.weightPpm === null ? null : integer(a.weightPpm, 0, 1_000_000) } }) }
    unique(row.allocations.map(a => a.objectId))
    const reasons = evidenceReasons(row, base.asOf)
    if (!row.quantity.unitsMatch || row.rateUnit !== row.quantity.unit) reasons.push("QUANTITY_RATE_DIMENSION_OR_UNIT_MISMATCH")
    const computedTotalMinor = !row.quantity.unitsMatch || row.rateUnit !== row.quantity.unit || row.quantity.value === null || row.rateMinor === null ? null : safeMoney(roundRatio(decimalUnits(row.quantity.value)! * BigInt(row.rateMinor), BigInt(1_000_000)))
    const differenceMinor = computedTotalMinor === null || row.claimedTotalMinor === null ? null : safeMoney(BigInt(row.claimedTotalMinor) - BigInt(computedTotalMinor))
    if (differenceMinor === null) reasons.push("ROW_AMOUNT_UNKNOWN")
    else if (differenceMinor !== 0) reasons.push("ROW_AMOUNT_DIFFERENCE")
    const weights = row.allocations.reduce((sum, a) => sum + (a.weightPpm ?? 0), 0)
    if (weights > 1_000_000) invalid("allocation overcounts the charge")
    const allocationKnown = row.allocationBasisId !== null && row.allocations.length > 0 && row.allocations.every(a => a.weightPpm !== null) && weights === 1_000_000
    if (!allocationKnown) reasons.push("ALLOCATION_BASIS_INCOMPLETE")
    if (row.recoverability === "UNKNOWN") reasons.push("COST_RESPONSIBILITY_RECOVERY_UNKNOWN")
    return { ...row, computedTotalMinor, differenceMinor, allocatedComputedMinor: computedTotalMinor !== null && allocationKnown ? allocation(computedTotalMinor, row.allocations) : null, reasons }
  })
  const currentRows = correctionHeads(rows, r => `${r.mode}:${r.chargeId}`)
  if (!currentRows.length) holds.push("NO_ACCOUNTING_ROWS_KNOWN_AT")
  const modeViews = MODES.map(basis => {
    const selected = currentRows.filter(r => r.mode === basis), duplicateCharges = selected.filter(r => selected.filter(q => q.chargeId === r.chargeId).length > 1).map(r => r.chargeId)
    const reasons = [...new Set([...selected.flatMap(r => r.reasons), ...(duplicateCharges.length ? ["COMPETING_CURRENT_CHARGE_CLAIMS"] : [])])].sort()
    const total = (side: "COST" | "REVENUE", field: "claimedTotalMinor" | "computedTotalMinor") => {
      const sideRows = selected.filter(r => r.side === side)
      if (!sideRows.length || reasons.length || sideRows.some(r => r[field] === null)) return null
      return safeMoney(sideRows.reduce((sum, r) => sum + BigInt(r[field]!), BigInt(0)))
    }
    const suppliedCostMinor = total("COST", "claimedTotalMinor"), suppliedRevenueMinor = total("REVENUE", "claimedTotalMinor"), computedCostMinor = total("COST", "computedTotalMinor"), computedRevenueMinor = total("REVENUE", "computedTotalMinor")
    return { mode: basis, currentRowIds: selected.map(r => r.id).sort(), duplicateCharges: [...new Set(duplicateCharges)].sort(), suppliedCostMinor, suppliedRevenueMinor, computedCostMinor, computedRevenueMinor,
      suppliedMarginMinor: suppliedCostMinor === null || suppliedRevenueMinor === null ? null : safeMoney(BigInt(suppliedRevenueMinor) - BigInt(suppliedCostMinor)),
      computedMarginMinor: computedCostMinor === null || computedRevenueMinor === null ? null : safeMoney(BigInt(computedRevenueMinor) - BigInt(computedCostMinor)), reasons }
  })
  if (modeViews.some(v => v.reasons.length)) holds.push("ACCOUNTING_ROWS_HELD")
  const capacities = list(d.capacities, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, "caseId", "capacityId", "mode", "resourceId", "dimension", "rateUnit", "ratePerHour", "windowStart", "windowEnd"])
    const resourceId = identity(r.resourceId), resource = objects.find(o => o.id === resourceId)
    if (!resource || !["LOCATION", "MACHINE", "TOOL"].includes(resource.kind) || !["MASS", "COUNT"].includes(String(r.dimension))) invalid("capacity resource/dimension")
    const row = { ...stamp(r), capacityId: identity(r.capacityId), mode: mode(r.mode), resourceId, dimension: r.dimension as "MASS" | "COUNT", rateUnit: r.rateUnit === null ? null : identity(r.rateUnit), ratePerHour: decimalClaim(r.ratePerHour), windowStart: instant(r.windowStart), windowEnd: instant(r.windowEnd) }
    if (row.windowStart >= row.windowEnd || Date.parse(row.windowEnd) - Date.parse(row.windowStart) > 604800000) invalid("capacity window bound")
    const reasons = evidenceReasons(row, row.windowStart, row.windowEnd)
    if (row.rateUnit !== (row.dimension === "MASS" ? "kg-per-h" : "item-per-h")) reasons.push("CAPACITY_RATE_UNIT_MISMATCH")
    if (row.ratePerHour === null) reasons.push("CAPACITY_UNKNOWN")
    return { ...row, reasons }
  })
  const currentCapacities = correctionHeads(capacities, r => `${r.mode}:${r.capacityId}`)
  // Renaming a capacity record cannot create another copy of the same physical
  // resource. Distinct overlapping profiles are ambiguous until reconciled.
  for (const cap of currentCapacities) if (currentCapacities.some(other => other.id !== cap.id && other.mode === cap.mode && other.resourceId === cap.resourceId && other.windowStart < cap.windowEnd && cap.windowStart < other.windowEnd)) cap.reasons.push("OVERLAPPING_RESOURCE_CAPACITY_CLAIMS")
  if (currentCapacities.some(c => c.reasons.length) || currentCapacities.some(c => currentCapacities.filter(q => q.mode === c.mode && q.capacityId === c.capacityId).length > 1)) holds.push("CAPACITY_SUPPORT_HELD")
  const flows = list(d.flows, 0, 32).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, "caseId", "flowId", "mode", "resourceId", "fromId", "toId", "materialId", "grade", "specificationRevision", "quantity", "windowStart", "windowEnd", "capacityId", "distribution"])
    const fromId = identity(r.fromId), toId = identity(r.toId), resourceId = identity(r.resourceId)
    if (fromId === toId || !objects.some(o => o.id === fromId && o.kind === "LOCATION") || !objects.some(o => o.id === toId && o.kind === "LOCATION") || !ids.has(resourceId) || r.distribution !== "UNIFORM_DECLARED_FLOW") invalid("flow object or uniform-distribution binding")
    const row = { ...stamp(r), flowId: identity(r.flowId), mode: mode(r.mode), resourceId, fromId, toId, materialId: identity(r.materialId), grade: identity(r.grade), specificationRevision: identity(r.specificationRevision), quantity: quantity(r.quantity), windowStart: instant(r.windowStart), windowEnd: instant(r.windowEnd), capacityId: identity(r.capacityId), distribution: "UNIFORM_DECLARED_FLOW" }
    if (row.windowStart >= row.windowEnd || Date.parse(row.windowEnd) - Date.parse(row.windowStart) > 604800000) invalid("flow window bound")
    if (row.mode === "OBSERVED_CLAIM" && row.windowEnd > row.occurredAt) invalid("observed flow cannot finish after its observation")
    const reasons = evidenceReasons(row, row.windowStart, row.windowEnd), cap = currentCapacities.filter(c => c.capacityId === row.capacityId && c.mode === row.mode)
    if (!row.quantity.unitsMatch || !["MASS", "COUNT"].includes(row.quantity.dimension)) reasons.push("FLOW_DIMENSION_OR_UNIT_MISMATCH")
    if (row.quantity.value === null) reasons.push("FLOW_QUANTITY_UNKNOWN")
    if (cap.length !== 1) reasons.push("CAPACITY_MISSING_OR_COMPETING")
    else {
      const c = cap[0]!
      if (c.resourceId !== resourceId || c.dimension !== row.quantity.dimension) reasons.push("CAPACITY_RESOURCE_OR_DIMENSION_MISMATCH")
      if (row.windowStart < c.windowStart || row.windowEnd > c.windowEnd) reasons.push("FLOW_OUTSIDE_CAPACITY_WINDOW")
      if (c.reasons.length) reasons.push("CAPACITY_SUPPORT_HELD")
    }
    return { ...row, reasons }
  })
  const currentFlows = correctionHeads(flows, r => `${r.mode}:${r.flowId}`)
  if (flows.length && !currentFlows.length) holds.push("NO_FLOWS_KNOWN_AT")
  for (const row of currentFlows) if (currentFlows.filter(f => f.mode === row.mode && f.flowId === row.flowId).length > 1) row.reasons.push("COMPETING_CURRENT_FLOW_CLAIMS")
  const capacityAssessments = currentCapacities.map(cap => {
    const associated = currentFlows.filter(f => f.capacityId === cap.capacityId && f.mode === cap.mode)
    const boundaries = [...new Set(associated.flatMap(f => [f.windowStart, f.windowEnd]))].sort()
    const segments = boundaries.slice(0, -1).map((start, i) => {
      const end = boundaries[i + 1]!, active = associated.filter(f => f.windowStart <= start && f.windowEnd >= end)
      const unknown = cap.reasons.length > 0 || currentCapacities.filter(c => c.capacityId === cap.capacityId && c.mode === cap.mode).length !== 1 || active.some(f => f.reasons.length > 0)
      let demand: [bigint, bigint] = [BigInt(0), BigInt(1)]
      if (!unknown) for (const f of active) demand = add(demand, [decimalUnits(f.quantity.value)! * BigInt(3600000), BigInt(Date.parse(f.windowEnd) - Date.parse(f.windowStart))])
      return { start, end, flowIds: active.map(f => f.flowId).sort(), requiredMicroUnitsPerHour: unknown ? null : { numerator: String(demand[0]), denominator: String(demand[1]) },
        status: unknown ? "UNKNOWN" : demand[0] > decimalUnits(cap.ratePerHour)! * demand[1] ? "DECLARED_CAPACITY_EXCEEDED" : "WITHIN_DECLARED_CAPACITY" }
    })
    return { capacityId: cap.capacityId, evidenceId: cap.id, mode: cap.mode, resourceId: cap.resourceId, rateUnit: cap.rateUnit, ratePerHour: cap.ratePerHour, segments }
  })
  if (currentFlows.some(f => f.reasons.length) || capacityAssessments.some(c => c.segments.some(s => s.status !== "WITHIN_DECLARED_CAPACITY"))) holds.push("FLOW_OR_CAPACITY_HELD")
  const remedies = list(d.remedies, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, "caseId", "remedyId", "kind", "baselineMode", "baselineCostRowIds", "proposedCostMinor", "revenueDeltaMinor", "assumptionIds"])
    if (!["REROUTE", "EXPEDITE", "RESCHEDULE", "REWORK"].includes(String(r.kind))) invalid("remedy kind")
    const row = { ...stamp(r), remedyId: identity(r.remedyId), kind: r.kind as string, baselineMode: mode(r.baselineMode), baselineCostRowIds: identities(r.baselineCostRowIds, 1, 16), proposedCostMinor: money(r.proposedCostMinor), revenueDeltaMinor: money(r.revenueDeltaMinor), assumptionIds: identities(r.assumptionIds, 1, 16) }
    const originals = row.baselineCostRowIds.map(id => rows.find(r => r.id === id))
    if (originals.some(r => !r || r.side !== "COST" || r.mode !== row.baselineMode)) invalid("remedy must bind exact same-basis cost rows")
    const reasons = evidenceReasons(row, base.asOf)
    if (originals.some(r => !currentRows.includes(r!) || r!.reasons.length || currentRows.filter(c => c.mode === r!.mode && c.chargeId === r!.chargeId).length !== 1)) reasons.push("REMEDY_BASELINE_NOT_CURRENT_OR_SUPPORTED")
    const baselineComputedCostMinor = originals.some(r => r!.computedTotalMinor === null) ? null : safeMoney(originals.reduce((sum, r) => sum + BigInt(r!.computedTotalMinor!), BigInt(0)))
    if (baselineComputedCostMinor === null || row.proposedCostMinor === null || row.revenueDeltaMinor === null) reasons.push("REMEDY_AMOUNT_UNKNOWN")
    const projectedNetImprovementMinor = reasons.length ? null : safeMoney(BigInt(baselineComputedCostMinor!) - BigInt(row.proposedCostMinor!) + BigInt(row.revenueDeltaMinor!))
    return { ...row, baselineComputedCostMinor, projectedNetImprovementMinor, projectionBasis: "SUPPLIED_SCENARIO_NOT_REALIZED_OUTCOME", reasons }
  })
  const currentRemedies = correctionHeads(remedies, r => r.remedyId)
  if (currentRemedies.some(r => r.reasons.length) || currentRemedies.some(r => currentRemedies.filter(x => x.remedyId === r.remedyId).length !== 1)) holds.push("REMEDY_PROJECTION_HELD")
  const uniqueHolds = [...new Set(holds)].sort()
  return economicReceipt("logistics.physical-economy.receipt.v1", base, value, { caseId, currency: d.currency, rounding: d.rounding, status: uniqueHolds.length ? "HELD" : "REVIEWABLE_DECLARED_ACCOUNTING", holds: uniqueHolds,
    objects, rows, views: modeViews, flows, capacities, capacityAssessments, remedies, currentIds: { rows: currentRows.map(r => r.id), flows: currentFlows.map(r => r.id), capacities: currentCapacities.map(r => r.id), remedies: currentRemedies.map(r => r.id) },
    uniformFlowAssumption: "EXPLICIT_SCENARIO_ASSUMPTION_NOT_MEASURED_DYNAMICS", competingDemandCoverage: "UNKNOWN_OUTSIDE_SUPPLIED_FLOWS", physicalConservationEstablished: false, capacityAvailabilityVerified: false, actualCashSettlementVerified: false, realizedRemedyBenefitEstablished: false, inventoryAuthority: false, financialPostingAuthorized: false, externalActionPerformed: false }, uniqueHolds.length > 0, "RETAINED_CLAIM_ASSESSMENT")
}
