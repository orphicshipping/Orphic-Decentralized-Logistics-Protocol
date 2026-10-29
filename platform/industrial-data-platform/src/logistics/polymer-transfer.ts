import { economicBase, economicReceipt, exact, identity, integer, invalid, list, object, instant, unique } from "./economic-contract"
import { correctionHeads, decimalClaim, decimalText, decimalUnits, domainHolds, domainStamp, evidenceReasons, interval, nullableIdentity, nullableInstant, sameBinding, STAMP_KEYS } from "./domain-evidence"

export const POLYMER_TRANSFER_TRANSFORMATIONS = {
  "logistics.polymer-transfer": { version: "logistics.polymer-transfer.v1", entrypoint: "src/logistics/polymer-transfer.ts", inputSchema: "logistics.polymer-transfer.request.v1", outputSchema: "logistics.polymer-transfer.receipt.v1" },
} as const

/** One declared source-container transfer, with explicit remainder/loss/sample
 * claims. This assesses evidence; it neither adjusts WMS stock nor releases resin. */
export function assessPolymerTransfer(value: unknown) {
  const base = economicBase(value, "logistics.polymer-transfer.request.v1"), d = base.data
  const bindingKeys = ["caseId", "producerId", "materialId", "grade", "specificationRevision", "lotId", "facilityId", "transferId"] as const
  exact(d, [...bindingKeys, "transferStart", "transferEnd", "sourceContainerId", "destinationContainerId", "equipmentIds", "procedureRevision", "qualityProfile", "measurements", "moisture", "cleaning", "splits", "wms"])
  const binding = Object.fromEntries(bindingKeys.map(k => [k, identity(d[k])]))
  const transferStart = instant(d.transferStart), transferEnd = instant(d.transferEnd)
  if (transferStart >= transferEnd || transferEnd > base.asOf) invalid("completed transfer interval must be known at assessment")
  const sourceContainerId = identity(d.sourceContainerId), destinationContainerId = identity(d.destinationContainerId), procedureRevision = identity(d.procedureRevision)
  if (sourceContainerId === destinationContainerId) invalid("distinct transfer containers required")
  const equipmentIds = list(d.equipmentIds, 1, 16).map(identity); unique(equipmentIds)
  const p = object(d.qualityProfile)
  exact(p, ["id", "revision", "moistureMaxPpm", "moistureBasis", "moistureMethodId", "maxTareAgeSeconds", "maxSampleAgeSeconds", "maxCleaningAgeSeconds", "maxCarryoverKg", "quantityToleranceKg"])
  const profile = { id: identity(p.id), revision: identity(p.revision), moistureMaxPpm: decimalClaim(p.moistureMaxPpm), moistureBasis: nullableIdentity(p.moistureBasis), moistureMethodId: nullableIdentity(p.moistureMethodId),
    maxTareAgeSeconds: p.maxTareAgeSeconds === null ? null : integer(p.maxTareAgeSeconds, 0, 604800), maxSampleAgeSeconds: p.maxSampleAgeSeconds === null ? null : integer(p.maxSampleAgeSeconds, 0, 604800),
    maxCleaningAgeSeconds: p.maxCleaningAgeSeconds === null ? null : integer(p.maxCleaningAgeSeconds, 0, 604800), maxCarryoverKg: decimalClaim(p.maxCarryoverKg), quantityToleranceKg: decimalClaim(p.quantityToleranceKg) }
  if (profile.moistureBasis !== null && !["WET_MASS", "DRY_MASS"].includes(profile.moistureBasis)) invalid("moisture basis")
  if (profile.moistureBasis === "WET_MASS" && profile.moistureMaxPpm !== null && decimalUnits(profile.moistureMaxPpm)! > BigInt(1_000_000) * BigInt(1_000_000)) invalid("wet-basis moisture fraction bound")
  const holds = domainHolds(base), stamp = (r: Record<string, unknown>) => { sameBinding(r, binding, "polymer"); return domainStamp(r, base) }
  const ageReasons = (time: string | null, max: number | null, before: string, label: string) => {
    if (time === null || max === null) return [`${label}_TIME_BASIS_UNKNOWN`]
    return Date.parse(time) > Date.parse(before) || Date.parse(before) - Date.parse(time) > max * 1000 ? [`${label}_OUTSIDE_DECLARED_WINDOW`] : []
  }
  const measurements = list(d.measurements, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...bindingKeys, "kind", "containerId", "scaleId", "calibrationId", "calibrationValidUntil", "measuredAt", "quantity"])
    if (!["GROSS", "TARE"].includes(String(r.kind)) || r.containerId !== destinationContainerId) invalid("scale/container binding")
    const row = { ...stamp(r), kind: r.kind as "GROSS" | "TARE", containerId: destinationContainerId, scaleId: identity(r.scaleId), calibrationId: nullableIdentity(r.calibrationId), calibrationValidUntil: nullableInstant(r.calibrationValidUntil), measuredAt: nullableInstant(r.measuredAt), quantity: interval(r.quantity, "kg") }
    const reasons = evidenceReasons(row, transferStart, transferEnd)
    if (row.measuredAt === null || row.measuredAt > row.occurredAt || row.kind === "GROSS" && (row.measuredAt < transferStart || row.measuredAt > transferEnd)) reasons.push("WEIGHING_TIME_UNSUPPORTED")
    if (row.calibrationId === null || row.calibrationValidUntil === null || row.measuredAt === null || row.calibrationValidUntil <= row.measuredAt) reasons.push("SCALE_CALIBRATION_SUPPORT_UNKNOWN_OR_EXPIRED")
    if (row.quantity.value === null || row.quantity.uncertaintyAbs === null) reasons.push("WEIGHING_INTERVAL_UNKNOWN")
    else if (decimalUnits(row.quantity.value)! < decimalUnits(row.quantity.uncertaintyAbs)!) reasons.push("WEIGHING_INTERVAL_INCLUDES_NEGATIVE")
    if (row.kind === "TARE") reasons.push(...ageReasons(row.measuredAt, profile.maxTareAgeSeconds, transferStart, "TARE"))
    return { ...row, reasons }
  })
  const weights = correctionHeads(measurements, r => r.kind), oneWeight = (kind: "GROSS" | "TARE") => {
    const rows = weights.filter(r => r.kind === kind)
    if (rows.length !== 1) { holds.push(`${kind}_MISSING_OR_COMPETING`); return null }
    holds.push(...rows[0]!.reasons); return rows[0]!
  }
  const gross = oneWeight("GROSS"), tare = oneWeight("TARE")
  let measuredNetKg: string | null = null, netUncertaintyKg: string | null = null, netLowerKg: string | null = null, netUpperKg: string | null = null
  if (gross && tare) {
    if (gross.scaleId !== tare.scaleId || gross.calibrationId !== tare.calibrationId) holds.push("SCALE_OR_CALIBRATION_BASIS_MISMATCH")
    else if (!gross.reasons.length && !tare.reasons.length) {
      const net = decimalUnits(gross.quantity.value)! - decimalUnits(tare.quantity.value)!, uncertainty = decimalUnits(gross.quantity.uncertaintyAbs)! + decimalUnits(tare.quantity.uncertaintyAbs)!
      measuredNetKg = decimalText(net); netUncertaintyKg = decimalText(uncertainty); netLowerKg = decimalText(net - uncertainty); netUpperKg = decimalText(net + uncertainty)
      if (net < BigInt(0) || net - uncertainty < BigInt(0)) holds.push("NET_MASS_INTERVAL_INCLUDES_NEGATIVE")
    }
  }
  const moisture = list(d.moisture, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...bindingKeys, "sampleId", "sampledAt", "sampleLocationId", "methodId", "basis", "instrumentId", "calibrationId", "calibrationValidUntil", "measurement"])
    if (!["WET_MASS", "DRY_MASS"].includes(String(r.basis))) invalid("sample moisture basis")
    const row = { ...stamp(r), sampleId: identity(r.sampleId), sampledAt: nullableInstant(r.sampledAt), sampleLocationId: identity(r.sampleLocationId), methodId: identity(r.methodId), basis: r.basis as string, instrumentId: identity(r.instrumentId), calibrationId: nullableIdentity(r.calibrationId), calibrationValidUntil: nullableInstant(r.calibrationValidUntil), measurement: interval(r.measurement, "mass-ppm") }
    const reasons = evidenceReasons(row, transferStart, transferEnd)
    if (row.sampleLocationId !== sourceContainerId) reasons.push("SAMPLE_SOURCE_CONTAINER_MISMATCH")
    reasons.push(...ageReasons(row.sampledAt, profile.maxSampleAgeSeconds, transferStart, "SAMPLE"))
    if (row.sampledAt !== null && row.sampledAt > row.occurredAt) invalid("sample follows declared observation")
    if (row.basis !== profile.moistureBasis || row.methodId !== profile.moistureMethodId) reasons.push("MOISTURE_TEST_BASIS_MISMATCH")
    if (row.calibrationId === null || row.calibrationValidUntil === null || row.sampledAt === null || row.calibrationValidUntil <= row.sampledAt) reasons.push("MOISTURE_CALIBRATION_SUPPORT_UNKNOWN_OR_EXPIRED")
    const center = decimalUnits(row.measurement.value), uncertainty = decimalUnits(row.measurement.uncertaintyAbs), limit = decimalUnits(profile.moistureMaxPpm)
    const comparison = center === null || uncertainty === null || limit === null ? "UNKNOWN" : center - uncertainty > limit ? "ABOVE_LIMIT" : center + uncertainty > limit ? "OVERLAPS_LIMIT" : "WITHIN_SUPPLIED_LIMIT"
    if (comparison !== "WITHIN_SUPPLIED_LIMIT") reasons.push(`MOISTURE_${comparison}`)
    if (center !== null && (row.basis === "WET_MASS" && center > BigInt(1_000_000) * BigInt(1_000_000) || uncertainty !== null && (center - uncertainty < BigInt(0) || row.basis === "WET_MASS" && center + uncertainty > BigInt(1_000_000) * BigInt(1_000_000)))) reasons.push("MOISTURE_INTERVAL_OUTSIDE_PHYSICAL_BASIS")
    return { ...row, comparison, reasons }
  })
  const currentMoisture = correctionHeads(moisture, () => binding.lotId!)
  if (currentMoisture.length !== 1) holds.push("MOISTURE_MISSING_OR_COMPETING")
  else holds.push(...currentMoisture[0]!.reasons)
  const cleaning = list(d.cleaning, 0, 32).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...bindingKeys, "equipmentId", "procedureRevision", "cleanedAt", "status", "previousMaterialId", "previousGrade", "residual"])
    const equipmentId = identity(r.equipmentId)
    if (!equipmentIds.includes(equipmentId) || r.procedureRevision !== procedureRevision || !["COMPLETED_CLAIM", "NOT_COMPLETED"].includes(String(r.status))) invalid("cleaning equipment/procedure/status binding")
    const row = { ...stamp(r), equipmentId, procedureRevision, cleanedAt: nullableInstant(r.cleanedAt), status: r.status as string, previousMaterialId: nullableIdentity(r.previousMaterialId), previousGrade: nullableIdentity(r.previousGrade), residual: interval(r.residual, "kg") }
    const reasons = evidenceReasons(row, transferStart, transferEnd)
    reasons.push(...ageReasons(row.cleanedAt, profile.maxCleaningAgeSeconds, transferStart, "CLEANING"))
    if (row.cleanedAt !== null && row.cleanedAt > row.occurredAt) invalid("cleaning follows declared observation")
    if (row.status !== "COMPLETED_CLAIM") reasons.push("CLEANING_NOT_COMPLETED")
    if (row.previousMaterialId === null || row.previousGrade === null) reasons.push("PRIOR_CONTENTS_UNKNOWN")
    const residue = decimalUnits(row.residual.value), uncertainty = decimalUnits(row.residual.uncertaintyAbs), limit = decimalUnits(profile.maxCarryoverKg)
    if (residue === null || uncertainty === null || limit === null) reasons.push("CARRYOVER_UNKNOWN")
    else {
      if (residue + uncertainty > limit) reasons.push("CARRYOVER_EXCEEDS_SUPPLIED_LIMIT")
      if (residue - uncertainty < BigInt(0)) reasons.push("CARRYOVER_INTERVAL_INCLUDES_NEGATIVE")
    }
    return { ...row, reasons }
  })
  const currentCleaning = correctionHeads(cleaning, r => r.equipmentId)
  for (const equipmentId of equipmentIds) {
    const rows = currentCleaning.filter(r => r.equipmentId === equipmentId)
    if (rows.length !== 1) holds.push(`CLEANING_MISSING_OR_COMPETING:${equipmentId}`)
    else holds.push(...rows[0]!.reasons)
  }
  const massFields = ["sourceMassKg", "transferredMassKg", "remainderMassKg", "lossKg", "sampleMassKg", "residueMassKg"] as const
  const splits = list(d.splits, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...bindingKeys, "sourceBatchId", "destinationBatchId", "remainderBatchId", ...massFields])
    const row = { ...stamp(r), sourceBatchId: identity(r.sourceBatchId), destinationBatchId: identity(r.destinationBatchId), remainderBatchId: identity(r.remainderBatchId), ...Object.fromEntries(massFields.map(k => [k, decimalClaim(r[k])])) as Record<typeof massFields[number], string | null> }
    unique([row.sourceBatchId, row.destinationBatchId, row.remainderBatchId])
    const reasons = evidenceReasons(row, transferStart, transferEnd), known = massFields.every(k => row[k] !== null)
    if (row.occurredAt < transferEnd) reasons.push("SPLIT_PRECEDES_COMPLETED_TRANSFER")
    const difference = known ? decimalUnits(row.sourceMassKg)! - massFields.slice(1).reduce((sum, k) => sum + decimalUnits(row[k])!, BigInt(0)) : null
    if (!known) reasons.push("SPLIT_MASS_SUPPORT_UNKNOWN")
    else if (difference !== BigInt(0)) reasons.push("SPLIT_MASS_DIFFERENCE")
    let declaredVsMeasuredKg: string | null = null
    if (measuredNetKg === null || row.transferredMassKg === null || netUncertaintyKg === null || profile.quantityToleranceKg === null || holds.includes("NET_MASS_INTERVAL_INCLUDES_NEGATIVE")) reasons.push("TRANSFER_WEIGHING_COMPARISON_UNKNOWN")
    else {
      // Net is nonnegative whenever the weighing support can be used here.
      const difference = decimalUnits(row.transferredMassKg)! - decimalUnits(measuredNetKg)!
      declaredVsMeasuredKg = decimalText(difference)
      if ((difference < BigInt(0) ? -difference : difference) > decimalUnits(netUncertaintyKg)! + decimalUnits(profile.quantityToleranceKg)!) reasons.push("TRANSFER_WEIGHT_DISAGREEMENT")
    }
    return { ...row, unexplainedDifferenceKg: decimalText(difference), declaredVsMeasuredKg, reasons }
  })
  const currentSplits = correctionHeads(splits, () => binding.transferId!)
  if (currentSplits.length !== 1) holds.push("SPLIT_MISSING_OR_COMPETING")
  else holds.push(...currentSplits[0]!.reasons)
  const wmsFields = ["openingKg", "receiptsKg", "dispatchKg", "samplesKg", "lossKg", "residueKg", "closingKg", "heldKg"] as const
  const wms = list(d.wms, 0, 16).map(v => {
    const r = object(v); exact(r, [...STAMP_KEYS, ...bindingKeys, "sourceSystemId", "stockRevision", "scope", "containerId", "windowStart", "windowEnd", "unit", ...wmsFields])
    if (r.scope !== "SOURCE_CONTAINER" || r.containerId !== sourceContainerId || r.unit !== "kg" || r.windowStart !== transferStart || r.windowEnd !== transferEnd) invalid("WMS scope, time, container or unit binding")
    const row = { ...stamp(r), sourceSystemId: identity(r.sourceSystemId), stockRevision: identity(r.stockRevision), scope: "SOURCE_CONTAINER", containerId: sourceContainerId,
      windowStart: transferStart, windowEnd: transferEnd, ...Object.fromEntries(wmsFields.map(k => [k, decimalClaim(r[k])])) as Record<typeof wmsFields[number], string | null> }
    const reasons = evidenceReasons(row, transferStart, transferEnd), known = wmsFields.every(k => row[k] !== null)
    if (row.occurredAt < transferEnd) reasons.push("WMS_RECORD_PRECEDES_WINDOW_END")
    const difference = !known ? null : decimalUnits(row.openingKg)! + decimalUnits(row.receiptsKg)! - decimalUnits(row.dispatchKg)! - decimalUnits(row.samplesKg)! - decimalUnits(row.lossKg)! - decimalUnits(row.residueKg)! - decimalUnits(row.closingKg)!
    if (difference === null) reasons.push("WMS_QUANTITY_UNKNOWN")
    else if (difference !== BigInt(0)) reasons.push("WMS_BALANCE_DIFFERENCE")
    if (row.heldKg !== null && row.closingKg !== null && decimalUnits(row.heldKg)! > decimalUnits(row.closingKg)!) reasons.push("HELD_STOCK_EXCEEDS_PHYSICAL_CLOSING")
    const split = currentSplits.length === 1 ? currentSplits[0]! : null
    if (!split) reasons.push("WMS_TRANSFER_COMPARISON_UNKNOWN")
    else for (const [left, right] of [["openingKg", "sourceMassKg"], ["dispatchKg", "transferredMassKg"], ["closingKg", "remainderMassKg"], ["samplesKg", "sampleMassKg"], ["lossKg", "lossKg"], ["residueKg", "residueMassKg"]] as const) {
      if (row[left] === null || split[right] === null) reasons.push("WMS_TRANSFER_COMPARISON_UNKNOWN")
      else if (row[left] !== split[right]) reasons.push("WMS_TRANSFER_DISAGREEMENT")
    }
    return { ...row, unexplainedDifferenceKg: decimalText(difference), reasons }
  })
  unique(wms.map(r => `${r.sourceSystemId}:${r.stockRevision}`))
  const currentWms = correctionHeads(wms, r => `${r.sourceSystemId}:${binding.facilityId}:${sourceContainerId}`)
  if (currentWms.length !== 1) holds.push("WMS_REVISION_MISSING_OR_COMPETING")
  else holds.push(...currentWms[0]!.reasons)
  const uniqueHolds = [...new Set(holds)].sort()
  return economicReceipt("logistics.polymer-transfer.receipt.v1", base, value, { ...binding, sourceContainerId, destinationContainerId, transferStart, transferEnd, procedureRevision, equipmentIds, qualityProfile: profile,
    status: uniqueHolds.length ? "HELD" : "REVIEWABLE_DECLARATION", holds: uniqueHolds,
    weighing: { measuredNetKg, netUncertaintyKg, netLowerKg, netUpperKg, uncertaintyMethod: "CONSERVATIVE_ABSOLUTE_BOUND_NO_INDEPENDENCE_ASSUMPTION", measurements },
    moisture, cleaning, splits, wms, currentIds: { measurements: weights.map(r => r.id), moisture: currentMoisture.map(r => r.id), cleaning: currentCleaning.map(r => r.id), splits: currentSplits.map(r => r.id), wms: currentWms.map(r => r.id) },
    fieldCalibrationVerified: false, contaminationFreeEstablished: false, inventoryAuthority: false, availableToPromiseEstablished: false, qualityReleaseAuthorized: false, equipmentActionAuthorized: false, externalActionPerformed: false }, uniqueHolds.length > 0, "RETAINED_CLAIM_ASSESSMENT")
}
