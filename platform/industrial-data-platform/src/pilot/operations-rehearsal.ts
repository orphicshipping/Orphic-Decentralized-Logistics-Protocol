import { domainExtensionsRehearsalCases } from "./domain-extensions-rehearsal"
import type { BookingHandoffRequest } from "../logistics/booking-handoff"
import type { SupplyChainRiskRequest } from "../logistics/donor-risk"
import type { FleetDispatchRequest } from "../logistics/fleet-dispatch"
import { bevCalibrationDigest, type BevCalibration, type BevProjectionRequest } from "../scientific/bev-projection"
import { decisionExplanationModelDigest, type DecisionExplanationRequest } from "../scientific/decision-explanation"
import type { PilotRehearsalCase } from "./rehearsal"
import { scientificRehearsalCases } from "./scientific-rehearsal"
import { economicScenariosRehearsalCases } from "./economic-scenarios-rehearsal"
import { shipmentExceptionRehearsalCases } from "./shipment-exception-rehearsal"
import { industrialEvidenceRehearsalCases } from "./industrial-evidence-rehearsal"
import { actionReconciliationRehearsalCases } from "./action-reconciliation-rehearsal"
import { calibratedWindowRehearsalCases } from "./calibrated-window-rehearsal"
import { geospatialRehearsalCases } from "./geospatial-rehearsal"
import { geospatialToolkitRehearsalCases } from "./geospatial-toolkit-rehearsal"
import { measurementInstrumentationRehearsalCases } from "./measurement-instrumentation-rehearsal"
import { buildEstimationInstrumentationRehearsal } from "./estimation-instrumentation-rehearsal"
import { geometryInstrumentationRehearsalCases } from "./geometry-instrumentation-rehearsal"
import { domainInstrumentationRehearsalCases } from "./domain-instrumentation-rehearsal"
import { instrumentationInvestigationRehearsalCases } from "./instrumentation-investigation-rehearsal"
import { rationalReconciliationRehearsalCases } from "./rational-reconciliation-rehearsal"
import { dynamicsReferenceRehearsalCases } from "./dynamics-reference-rehearsal"
import { instrumentExchangeRehearsalCases } from "./instrument-exchange-rehearsal"
import { instrumentWorkflowRehearsalCases } from "./instrument-workflows-rehearsal"
import { instrumentReplayRehearsalCases } from "./instrument-replay-rehearsal"
import { acquisitionExtractorRehearsalCases } from "./acquisition-extractors-rehearsal"
import { acquisitionPlanRehearsalCases } from "./acquisition-plans-rehearsal"
import { acquisitionScienceRehearsalCases } from "./acquisition-science-rehearsal"
import { acquisitionBridgeRehearsalCases } from "./acquisition-bridge-rehearsal"
import { correctionImpactRehearsalCases } from "./correction-impact-rehearsal"
import { topologyAnalysisRehearsalCases } from "./topology-analysis-rehearsal"
import { graphDynamicsRehearsalCases } from "./graph-dynamics-rehearsal"
import { windRouteRehearsalCases } from "./wind-route-rehearsal"
import { cooperativeFleetRehearsalCases } from "./cooperative-fleet-rehearsal"
import { telemetryAnalysisRehearsalCases } from "./telemetry-analysis-rehearsal"
import { manifoldGeometryRehearsalCases } from "./manifold-geometry-rehearsal"
import { freightEtaRehearsalCases } from "./freight-eta-rehearsal"
import { facilityRenderRehearsalCases } from "./facility-render-rehearsal"
import { vesselDomainRehearsalCases } from "./vessel-domain-rehearsal"
import { carrierSaferRehearsalCases } from "./carrier-safer-rehearsal"
import { shipReplayRehearsalCases } from "./ship-replay-rehearsal"
import { sourceCorroborationRehearsalCases } from "./source-corroboration-rehearsal"
import { resinShipmentRehearsalCases } from "./resin-shipment-rehearsal"
import { moldingReadinessRehearsalCases } from "./molding-readiness-rehearsal"

import { nativeModulesRehearsalCases } from "./native-modules-rehearsal"

const TENANT = "pilot-huron-south"
const AT = "2026-10-27T12:00:00.000Z"

/** Synthetic planning-only inputs; fresh objects and content-bound deterministic payloads on every call. */
export function operationsRehearsalCases(): PilotRehearsalCase[] {
  return [
    ...domainExtensionsRehearsalCases(),
    ...industrialEvidenceRehearsalCases(),
    ...actionReconciliationRehearsalCases(),
    ...calibratedWindowRehearsalCases(),
    ...shipmentExceptionRehearsalCases(),
    ...economicScenariosRehearsalCases(),
    ...moldingReadinessRehearsalCases(),
    ...resinShipmentRehearsalCases(),
    ...sourceCorroborationRehearsalCases(),
    { transformationId: "logistics.supply-chain-risk", outputKind: "artifact", payload: riskPayload() },
    { transformationId: "fleet.dispatch-feasibility", outputKind: "artifact", payload: fleetPayload() },
    { transformationId: "booking.intent-check", outputKind: "artifact", payload: bookingPayload() },
    { transformationId: "decision.explain-additive", outputKind: "artifact", payload: explanationPayload() },
    { transformationId: "sensing.camera-ground", outputKind: "artifact", payload: sensingPayload() },
    ...scientificRehearsalCases(),
    ...geospatialRehearsalCases(),
    ...geospatialToolkitRehearsalCases(),
    ...measurementInstrumentationRehearsalCases(),
    ...buildEstimationInstrumentationRehearsal(),
    ...geometryInstrumentationRehearsalCases(),
    ...domainInstrumentationRehearsalCases(),
    ...instrumentationInvestigationRehearsalCases(),
    ...rationalReconciliationRehearsalCases(),
    ...dynamicsReferenceRehearsalCases(),
    ...instrumentExchangeRehearsalCases(),
    ...instrumentWorkflowRehearsalCases(),
    ...instrumentReplayRehearsalCases(),
    ...acquisitionExtractorRehearsalCases(),
    ...acquisitionPlanRehearsalCases(),
    ...acquisitionScienceRehearsalCases(),
    ...acquisitionBridgeRehearsalCases(),
    ...correctionImpactRehearsalCases(),
    ...topologyAnalysisRehearsalCases(),
    ...graphDynamicsRehearsalCases(),
    ...windRouteRehearsalCases(),
    ...cooperativeFleetRehearsalCases(),
    ...telemetryAnalysisRehearsalCases(),
    ...manifoldGeometryRehearsalCases(),
    ...freightEtaRehearsalCases(),
    ...facilityRenderRehearsalCases(),
    ...vesselDomainRehearsalCases(),
    ...carrierSaferRehearsalCases(),
    ...shipReplayRehearsalCases(),
    ...nativeModulesRehearsalCases(),
  ]
}

function bookingPayload(): BookingHandoffRequest {
  return {
    contract: "logistics.booking-handoff.request.v1", tenantId: TENANT,
    requestId: "pilot-synthetic-booking-review", asOf: AT, inputObservationIds: ["obs-pilot-booking-expectation"],
    expected: {
      sourceObservationId: "obs-pilot-booking-expectation", providerId: "pilot-synthetic-provider", capability: "book-pickup-slot",
      endpoint: "https://provider.example.test/booking", scopeDigest: "c".repeat(64), network: "pilot-synthetic-network",
      token: "0x" + "1".repeat(40), recipient: "0x" + "2".repeat(40), keyFingerprint: null, maxAmountAtomic: null,
    },
    provider: null, offer: null, consumedNonces: [],
  }
}

function riskPayload(): SupplyChainRiskRequest {
  const metric = (lower: number, upper: number, unit: string, sourceId: string) => ({
    lower, upper, unit, observedAt: AT, sourceObservationIds: [sourceId], partial: false, conflictsWith: [],
  })
  return {
    contract: "logistics.supply-chain-risk.request.v1", tenantId: TENANT,
    assessmentId: "pilot-synthetic-risk", asOf: AT, quantityUnit: "pallet",
    inputObservationIds: ["obs-pilot-stock", "obs-pilot-demand", "obs-pilot-lead", "obs-pilot-delay"],
    metrics: {
      inventoryUnits: metric(100, 120, "pallet", "obs-pilot-stock"),
      demandUnitsPerDay: metric(8, 10, "pallet/day", "obs-pilot-demand"),
      leadTimeDays: metric(4, 5, "day", "obs-pilot-lead"),
      transitDelayDays: metric(1, 2, "day", "obs-pilot-delay"),
    },
    policy: { maxEvidenceAgeHours: 24, warningBufferDays: 2, criticalBufferDays: 0, supplierReliabilityMinimum: 0.9 },
  }
}

function fleetPayload(): FleetDispatchRequest {
  return {
    contract: "fleet.dispatch.request.v1", tenantId: TENANT, operationId: "pilot-synthetic-dispatch", asOf: AT,
    order: {
      id: "pilot-synthetic-load", tenantId: TENANT, requiredMassKg: 1000, requiredVolumeM3: 4,
      requiredCapabilities: ["refrigerated"], sourceObservationIds: ["obs-pilot-load"],
      stops: [
        { id: "pickup", earliestAt: "2026-10-27T12:30:00.000Z", latestAt: "2026-10-27T12:40:00.000Z", serviceMinutes: 10 },
        { id: "handoff", earliestAt: "2026-10-27T12:00:00.000Z", latestAt: "2026-10-27T13:10:00.000Z", serviceMinutes: 10 },
      ],
    },
    candidates: [
      {
        id: "pilot-synthetic-truck", tenantId: TENANT, observedAt: "2026-10-27T11:59:00.000Z", availableAt: AT,
        driverDutyMinutesRemaining: 70, massCapacityKg: 1000, volumeCapacityM3: 4, capabilities: ["refrigerated"],
        travelMinutes: [{ min: 10, max: 20 }, { min: 10, max: 15 }], sourceObservationIds: ["obs-pilot-truck"],
      },
      {
        id: "pilot-synthetic-unconfirmed-truck", tenantId: TENANT, observedAt: null, availableAt: null,
        driverDutyMinutesRemaining: null, massCapacityKg: null, volumeCapacityM3: null, capabilities: null,
        travelMinutes: [null, null], sourceObservationIds: ["obs-pilot-truck-unconfirmed"],
      },
    ],
    policy: { maxTelemetryAgeSeconds: 120 },
    inputObservationIds: ["obs-pilot-load", "obs-pilot-truck", "obs-pilot-truck-unconfirmed"],
  }
}

function explanationPayload(): DecisionExplanationRequest {
  const model: DecisionExplanationRequest["model"] = {
    id: "pilot-synthetic-delay-margin", version: "1.0.0", kind: "additive-linear", outputUnit: "USD", intercept: 100,
    terms: [{ featureId: "delay", inputUnit: "hour", coefficient: -20 }, { featureId: "volume", inputUnit: "pallet", coefficient: 10 }],
  }
  return {
    contract: "governed-decision-explanation.request.v1", tenantId: TENANT, explanationId: "pilot-synthetic-explanation",
    model, modelContentDigest: decisionExplanationModelDigest(model), baselineId: "pilot-synthetic-baseline",
    inputObservationIds: ["obs-pilot-baseline-delay", "obs-pilot-baseline-volume", "obs-pilot-current-delay", "obs-pilot-reported-prediction"],
    features: [
      { id: "delay", unit: "hour", baselineValue: 1, baselineSourceObservationIds: ["obs-pilot-baseline-delay"], value: 3, sourceObservationIds: ["obs-pilot-current-delay"], absenceReason: null, sensitivityDomain: { minimum: 0, maximum: 5 } },
      { id: "volume", unit: "pallet", baselineValue: 5, baselineSourceObservationIds: ["obs-pilot-baseline-volume"], value: null, sourceObservationIds: [], absenceReason: "Synthetic rehearsal: volume confirmation absent.", sensitivityDomain: { minimum: 0, maximum: 10 } },
    ],
    reportedPrediction: { value: 120, unit: "USD", sourceObservationIds: ["obs-pilot-reported-prediction"] },
    absoluteTolerance: 1e-9,
  }
}

function sensingPayload(): BevProjectionRequest {
  const calibration: Omit<BevCalibration, "contentDigest"> = {
    id: "pilot-synthetic-nadir-calibration", validFrom: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z",
    imageWidth: 100, imageHeight: 100, fx: 100, fy: 100, cx: 50, cy: 50,
    cameraToWorldRotation: [[1, 0, 0], [0, -1, 0], [0, 0, -1]], cameraOriginM: [10, 20, 10],
    groundZM: 0, frame: "pilot-synthetic-yard-metric", horizontalErrorBoundM: null,
    sourceObservationIds: ["obs-pilot-camera-calibration"],
  }
  return {
    contract: "sensing.camera-ground.request.v1", tenantId: TENANT, projectionId: "pilot-synthetic-ground-projection", capturedAt: AT,
    inputObservationIds: ["obs-pilot-camera-calibration", "obs-pilot-camera-frame"],
    calibration: { ...calibration, contentDigest: bevCalibrationDigest(calibration) },
    bounds: { minX: -200, maxX: 200, minY: -200, maxY: 200, maxGroundRangeM: 150 },
    samples: [
      { id: "pixel-observed", pixel: [60, 70], visibility: "observed", pixelCovariance: [[4, 1], [1, 9]], sourceObservationIds: ["obs-pilot-camera-frame"] },
      { id: "pixel-occluded", pixel: [50, 50], visibility: "occluded", pixelCovariance: null, sourceObservationIds: ["obs-pilot-camera-frame"] },
      { id: "pixel-missing", pixel: null, visibility: "missing", pixelCovariance: null, sourceObservationIds: ["obs-pilot-camera-frame"] },
    ],
  }
}
