import { type MoldingReadinessRequest } from "../logistics/molding-readiness"
import { resinShipmentFixture } from "./resin-shipment-rehearsal"
import type { PilotRehearsalCase } from "./rehearsal"

/** Fictional same-site production plans; no customer, asset, price or operating approval is real. */
export function moldingReadinessFixture(tenantId = "pilot-huron-south"): MoldingReadinessRequest {
  const resin = resinShipmentFixture(tenantId)
  resin.data.shipment.requiredByAt = "2026-11-21T12:00:00.000Z"
  resin.data.shipment.stockCoverUntil = "2026-11-21T12:00:00.000Z"
  resin.data.shipment.handlingWindow.untilAt = "2026-11-22T12:00:00.000Z"
  const support = (name: string) => ({ observedAt: "2026-10-28T11:00:00.000Z", receivedAt: "2026-10-28T11:05:00.000Z", validUntil: "2026-11-30T00:00:00.000Z", partial: false, conflictsWith: [], sourceObservationIds: [`obs-pilot-molding-${name}`] })
  type Step = MoldingReadinessRequest["data"]["plans"][number]["steps"][number]
  const step = (planId: string, stepId: string, kind: Step["kind"], dependsOn: string[], availableAt: Step["availableAt"], duration: number): Step => ({
    id: stepId, kind, assetId: ["MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION"].includes(kind) ? "asset-machine" : `asset-${stepId}`, siteId: "customer-site-demo", processSpecificationRevision: "process-revision-1", dependsOn, availableAt,
    durationSeconds: { lower: duration, upper: duration },
    workWindow: ["MACHINE_INSTALLATION", "TOOL_SETUP", "PROCESS_QUALIFICATION"].includes(kind) ? { opensAt: "2026-11-10T00:00:00.000Z", closesAt: "2026-11-25T00:00:00.000Z" } : null,
    compatibility: "SUPPORTED", support: support(`${planId}-${stepId}`),
  })
  const plan = (planId: string, materialScenarioId: string, fasterMold: boolean) => ({ id: planId, materialScenarioId, terminalStepId: "ready",
    processCompatibility: { producerId: resin.data.shipment.producerId, gradeId: resin.data.shipment.gradeId, materialSpecificationRevision: resin.data.shipment.specificationRevision, machineAssetId: "asset-machine", moldAssetId: "asset-mold", processSpecificationRevision: "process-revision-1", status: "SUPPORTED" as const, support: support(`${planId}-compatibility`) }, steps: [
    step(planId, "mold", "MOLD_ON_SITE", [], { earliestAt: fasterMold ? "2026-11-13T12:00:00.000Z" : "2026-11-18T12:00:00.000Z", latestAt: fasterMold ? "2026-11-14T12:00:00.000Z" : "2026-11-19T12:00:00.000Z" }, 0),
    step(planId, "machine", "MACHINE_ON_SITE", [], { earliestAt: "2026-11-12T12:00:00.000Z", latestAt: "2026-11-12T12:00:00.000Z" }, 0),
    step(planId, "machine-install", "MACHINE_INSTALLATION", ["machine"], null, 86_400),
    step(planId, "setup", "TOOL_SETUP", ["mold", "machine-install"], null, 86_400),
    step(planId, "qualification", "PROCESS_QUALIFICATION", ["setup", "material"], null, 43_200),
    step(planId, "ready", "PROCESS_READY", ["qualification"], null, 0),
  ] })
  const data: MoldingReadinessRequest["data"] = {
    case: { id: "linked-molding-demo", customerId: resin.data.shipment.customerId, siteId: "customer-site-demo", processSpecificationRevision: "process-revision-1", materialShipmentId: resin.data.shipment.id, requiredMaterialMassG: 20_000,
      requiredByAt: "2026-11-20T12:00:00.000Z", usableUntilAt: "2026-11-22T00:00:00.000Z", support: support("case") },
    policy: { maxEvidenceAgeSeconds: 86_400, maxForecastSeconds: 60 * 86_400, minimumUsefulSeconds: 86_400 },
    material: { targetSiteId: "customer-site-demo", milestone: "CUSTOMER_MATERIAL_AVAILABLE", inputObservationIds: resin.inputObservationIds, data: resin.data }, baselinePlanId: "baseline",
    plans: [plan("baseline", "ocean", false), plan("air-only", "air-critical", false), plan("earlier-tool", "ocean", true), plan("air-and-earlier-tool", "air-critical", true)],
  }
  return { contract: "logistics.molding-readiness.request.v1", tenantId, assessmentId: "linked-molding-demo-assessment", asOf: resin.asOf,
    inputObservationIds: [...new Set([...resin.inputObservationIds, ...data.case.support.sourceObservationIds, ...data.plans.flatMap(plan => [...plan.processCompatibility!.support.sourceObservationIds, ...plan.steps.flatMap(step => step.support.sourceObservationIds)])])].sort(), data }
}

export function moldingReadinessRehearsalCases(): PilotRehearsalCase[] {
  return [{ transformationId: "logistics.molding-readiness", outputKind: "artifact", payload: moldingReadinessFixture() }]
}
