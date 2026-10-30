import { equipmentEpochDigest } from "../logistics/equipment-review"
import type { PilotRehearsalCase } from "./rehearsal"

function base(contract: string, operationId: string, tenantId: string, refs: string[]) {
  return { contract, operationId, tenantId, asOf: "2026-10-29T12:00:00.000Z", inputObservationIds: refs,
    support: { observedAt: "2026-10-29T09:00:00.000Z", receivedAt: "2026-10-29T09:01:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", partial: false, conflictsWith: [] as string[], sourceObservationIds: refs } }
}
export function materialGenealogyFixture(tenantId = "pilot-huron-south") {
  const refs = ["obs-pilot-material-genealogy"], lineage = { sourceObservationIds: refs, conflictsWith: [] as string[], partial: false }
  const material = { materialId: "resin", grade: "grade-A", specificationRevision: "spec-r1" }
  return { ...base("logistics.material-genealogy.request.v1", "material-genealogy-example", tenantId, refs), data: {
    caseId: "molding-case", massUnit: "kg", lots: ["supplier-lot", "package-A", "package-B"].map(id => ({ id, ...material })),
    events: [
      { id: "receipt", kind: "RECEIPT", occurredAt: "2026-10-29T09:00:00.000Z", receivedAt: "2026-10-29T09:01:00.000Z", inputs: [] as { lotId: string; massKg: string | null }[], outputs: [{ lotId: "supplier-lot", massKg: "0.3" as string | null }], lossKg: "0" as string | null, withdrawnKg: "0" as string | null, ...lineage },
      { id: "pack", kind: "SPLIT", occurredAt: "2026-10-29T10:00:00.000Z", receivedAt: "2026-10-29T10:01:00.000Z", inputs: [{ lotId: "supplier-lot", massKg: "0.3" as string | null }], outputs: [{ lotId: "package-A", massKg: "0.1" as string | null }, { lotId: "package-B", massKg: "0.2" as string | null }], lossKg: "0" as string | null, withdrawnKg: "0" as string | null, ...lineage },
    ],
    qualityEvents: [] as { id: string; lotId: string; kind: string; reason: string; supersedes: string | null; occurredAt: string; receivedAt: string; partial: boolean; sourceObservationIds: string[]; conflictsWith: string[] }[],
  } }
}
export function supplierDossierFixture(tenantId = "pilot-huron-south") {
  const kinds = ["MATERIAL_CERTIFICATE", "SPECIFICATION", "PROCESS_RECORD", "QUALITY_RESULT"]
  const refs = kinds.map((_, i) => `obs-pilot-supplier-${i}`)
  const binding = { caseId: "supplier-case", supplierId: "supplier-A", customerOrderId: "customer-order", materialId: "resin", grade: "grade-A", specificationRevision: "spec-r1", machineId: "press-1", toolId: "mold-1" }
  return { ...base("logistics.supplier-dossier.request.v1", "supplier-dossier-example", tenantId, refs), data: {
    ...binding, lotIds: ["supplier-lot"],
    parts: [{ serialId: "part-001", partRevision: "part-r1", lotId: "supplier-lot", cycleId: "cycle-1", cavity: 1, cycleStart: "2026-10-29T09:00:00.000Z", cycleEnd: "2026-10-29T09:01:00.000Z" }],
    evidence: kinds.map((kind, i) => ({ id: `evidence-${i}`, kind, mode: "SYNTHETIC", occurrenceId: `occurrence-${i}`, serialId: "part-001", partRevision: "part-r1", lotId: "supplier-lot", ...binding, cycleId: "cycle-1", cavity: 1,
      occurredAt: kind === "QUALITY_RESULT" ? "2026-10-29T09:02:00.000Z" : "2026-10-29T09:00:00.000Z", receivedAt: "2026-10-29T09:03:00.000Z", validUntil: "2026-10-30T00:00:00.000Z" as string | null, partial: false, sourceObservationIds: [refs[i]!], conflictsWith: [] as string[] })),
  } }
}
export function equipmentReviewFixture(tenantId = "pilot-huron-south") {
  const refs = ["obs-pilot-equipment"], lineage = { partial: false, sourceObservationIds: refs, conflictsWith: [] as string[] }
  const event = { id: "baseline", commandId: "baseline-command", equipmentId: "press-1", generation: 0, kind: "BASELINE", configurationRevision: "config-r1", conditionRevision: "condition-r1", occurredAt: "2026-10-29T09:00:00.000Z", receivedAt: "2026-10-29T09:01:00.000Z", ...lineage }
  return { ...base("logistics.equipment-review.request.v1", "equipment-review-example", tenantId, refs), data: {
    equipmentId: "press-1", requiredScopes: ["HANDLING"], events: [event],
    reviews: [{ id: "handling-review", equipmentId: "press-1", scope: "HANDLING", decision: "ACCEPTABLE_CLAIM", epochDigest: equipmentEpochDigest(null, event), supersedesReviewIds: [] as string[], reviewedAt: "2026-10-29T09:02:00.000Z", receivedAt: "2026-10-29T09:03:00.000Z", validUntil: "2026-10-30T00:00:00.000Z", ...lineage }],
    cost: { currency: "CAD" as string | null, amountMinor: null as number | null },
  } }
}
/** Entirely synthetic fixture claims; no warehouse, product or machine authority. */
export function industrialEvidenceRehearsalCases(tenantId = "pilot-huron-south"): PilotRehearsalCase[] {
  return [
    { transformationId: "logistics.material-genealogy", outputKind: "artifact", payload: materialGenealogyFixture(tenantId) },
    { transformationId: "logistics.supplier-dossier", outputKind: "artifact", payload: supplierDossierFixture(tenantId) },
    { transformationId: "logistics.equipment-review", outputKind: "artifact", payload: equipmentReviewFixture(tenantId) },
  ]
}
