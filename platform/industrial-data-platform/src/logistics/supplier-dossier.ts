import { economicBase, economicReceipt, exact, identities, identity, instant, integer, invalid, list, object, supportHolds, unique } from "./economic-contract"
import { compare, industrialLineage } from "./material-genealogy"

export const SUPPLIER_DOSSIER_TRANSFORMATIONS = {
  "logistics.supplier-dossier": { version: "logistics.supplier-dossier.v1", entrypoint: "src/logistics/supplier-dossier.ts", inputSchema: "logistics.supplier-dossier.request.v1", outputSchema: "logistics.supplier-dossier.receipt.v1" },
} as const
const KINDS = ["MATERIAL_CERTIFICATE", "SPECIFICATION", "PROCESS_RECORD", "QUALITY_RESULT"] as const

/** A bounded supplier-case evidence index. Readiness is for engineering review;
 * neither a declared certificate nor a computed result releases product. */
export function assessSupplierDossier(value: unknown) {
  const base = economicBase(value, "logistics.supplier-dossier.request.v1"), data = base.data
  exact(data, ["caseId", "supplierId", "customerOrderId", "materialId", "grade", "specificationRevision", "lotIds", "machineId", "toolId", "parts", "evidence"])
  const caseId = identity(data.caseId), supplierId = identity(data.supplierId), customerOrderId = identity(data.customerOrderId), materialId = identity(data.materialId), grade = identity(data.grade)
  const specificationRevision = identity(data.specificationRevision), machineId = identity(data.machineId), toolId = identity(data.toolId), lotIds = identities(data.lotIds, 1, 16)
  const parts = list(data.parts, 1, 16).map(v => {
    const p = object(v); exact(p, ["serialId", "partRevision", "lotId", "cycleId", "cavity", "cycleStart", "cycleEnd"])
    const serialId = identity(p.serialId), partRevision = identity(p.partRevision), lotId = identity(p.lotId), cycleId = identity(p.cycleId), cavity = integer(p.cavity, 1, 256)
    const cycleStart = instant(p.cycleStart), cycleEnd = instant(p.cycleEnd)
    if (!lotIds.includes(lotId) || cycleStart >= cycleEnd) invalid("part lot or cycle binding")
    return { serialId, partRevision, lotId, cycleId, cavity, cycleStart, cycleEnd }
  })
  unique(parts.map(p => p.serialId)); unique(parts.map(p => `${p.cycleId}:${p.cavity}`))
  // One cycle identity has one interval even when several cavities were sampled.
  for (const p of parts) if (parts.some(other => other.cycleId === p.cycleId && (other.cycleStart !== p.cycleStart || other.cycleEnd !== p.cycleEnd))) invalid("cycle identity reused with another interval")
  const evidence = list(data.evidence, 0, 64).map(v => {
    const e = object(v); exact(e, ["id", "kind", "mode", "occurrenceId", "caseId", "supplierId", "serialId", "partRevision", "lotId", "customerOrderId", "materialId", "grade", "specificationRevision", "machineId", "toolId", "cycleId", "cavity", "occurredAt", "receivedAt", "validUntil", "partial", "sourceObservationIds", "conflictsWith"])
    const id = identity(e.id), occurrenceId = identity(e.occurrenceId), serialId = identity(e.serialId), lotId = identity(e.lotId), part = parts.find(p => p.serialId === serialId)
    if (!part || e.caseId !== caseId || e.supplierId !== supplierId || e.partRevision !== part.partRevision || lotId !== part.lotId || e.customerOrderId !== customerOrderId || e.materialId !== materialId || e.grade !== grade || e.specificationRevision !== specificationRevision
      || e.machineId !== machineId || e.toolId !== toolId || e.cycleId !== part.cycleId || e.cavity !== part.cavity) invalid("supplier evidence case/part/cycle/material/equipment binding")
    if (!KINDS.includes(e.kind as typeof KINDS[number]) || !["SYNTHETIC", "OBSERVED_CLAIM"].includes(String(e.mode))) invalid("supplier evidence kind or mode")
    const occurredAt = instant(e.occurredAt), receivedAt = instant(e.receivedAt), validUntil = e.validUntil === null ? null : instant(e.validUntil)
    if (occurredAt > receivedAt) invalid("supplier evidence follows receipt")
    const lineage = industrialLineage(e, base), reasons: string[] = [], included = receivedAt <= base.asOf && occurredAt <= base.asOf
    if (!included) reasons.push("EVIDENCE_AFTER_AS_OF")
    if (validUntil === null) reasons.push("VALIDITY_UNKNOWN")
    else if (validUntil <= base.asOf) reasons.push("EVIDENCE_EXPIRED")
    if (lineage.partial) reasons.push("EVIDENCE_PARTIAL")
    if (lineage.conflictsWith.length) reasons.push("EVIDENCE_CONFLICT")
    if (e.kind === "PROCESS_RECORD" && (occurredAt < part.cycleStart || occurredAt > part.cycleEnd)) reasons.push("PROCESS_RECORD_OUTSIDE_BOUND_CYCLE")
    if (e.kind === "QUALITY_RESULT" && occurredAt < part.cycleEnd) reasons.push("QUALITY_RESULT_PRECEDES_CYCLE_END")
    return { id, kind: e.kind as typeof KINDS[number], mode: e.mode as "SYNTHETIC" | "OBSERVED_CLAIM", occurrenceId, serialId, partRevision: part.partRevision, lotId,
      caseId, supplierId, customerOrderId, materialId, grade, specificationRevision, machineId, toolId, cycleId: part.cycleId, cavity: part.cavity,
      occurredAt, receivedAt, validUntil, ...lineage, included, reasons, eligible: reasons.length === 0 }
  }).sort((a, b) => compare(a.id, b.id))
  unique(evidence.map(e => e.id)); unique(evidence.map(e => e.occurrenceId))
  // An original occurrence may support one row, not be counted again after renaming.
  const sourceOwners = new Map<string, string>()
  for (const e of evidence) for (const ref of e.sourceObservationIds) {
    const existing = sourceOwners.get(ref)
    if (existing !== undefined && existing !== e.occurrenceId) invalid("supplier source occurrence reused as independent evidence")
    sourceOwners.set(ref, e.occurrenceId)
  }
  const modes = new Set(evidence.map(e => e.mode))
  if (modes.size > 1) invalid("synthetic and observed supplier evidence cannot be mixed")
  const holds = supportHolds(base); if (base.support.partial) holds.push("SOURCE_COVERAGE_PARTIAL")
  const assessments = parts.map(part => {
    const rows = evidence.filter(e => e.serialId === part.serialId), knownRows = rows.filter(e => e.included)
    const missingKinds = KINDS.filter(kind => !knownRows.some(e => e.kind === kind && e.eligible))
    const duplicatedKinds = KINDS.filter(kind => knownRows.filter(e => e.kind === kind).length > 1)
    return { ...part, missingKinds, duplicatedKinds, excludedEvidenceIds: rows.filter(e => !e.eligible).map(e => e.id),
      readyForEngineeringReview: !holds.length && missingKinds.length === 0 && duplicatedKinds.length === 0 && knownRows.every(e => e.eligible) }
  })
  const ready = assessments.every(p => p.readyForEngineeringReview)
  return economicReceipt("logistics.supplier-dossier.receipt.v1", base, value, { caseId, supplierId, customerOrderId, materialId, grade, specificationRevision, lotIds: [...lotIds].sort(), machineId, toolId,
    status: ready ? "READY_FOR_ENGINEERING_REVIEW" : "HELD", holds, mode: modes.size ? [...modes][0]! : null, parts: assessments, evidence,
    supplierIdentityAuthenticated: false, materialSuitabilityEstablished: false, certificateAuthenticityEstablished: false, qualityReleaseAuthorized: false, externalActionPerformed: false }, !ready, "RETAINED_CLAIM_ASSESSMENT")
}
