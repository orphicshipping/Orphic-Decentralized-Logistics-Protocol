import { POLYMER_TRANSFER_TRANSFORMATIONS, assessPolymerTransfer } from "../logistics/polymer-transfer"
import { DOMAIN_FREIGHT_BROKERAGE_TRANSFORMATIONS, assessDomainFreightBrokerage } from "../logistics/domain-freight-brokerage"
import { OVERSIZE_DOSSIER_TRANSFORMATIONS, assessOversizeDossier } from "../logistics/oversize-dossier"
import { PHYSICAL_ECONOMY_TRANSFORMATIONS, assessPhysicalEconomy } from "../logistics/physical-economy"
import { canonical, FoundationError } from "../foundation/canonical"
import { assessSupplyChainRisk } from "../logistics/donor-risk"
import { assessFleetDispatch } from "../logistics/fleet-dispatch"
import { assessBookingHandoff } from "../logistics/booking-handoff"
import { explainDecision } from "../scientific/decision-explanation"
import { projectCameraToGround } from "../scientific/bev-projection"
import { assessTruckReplay } from "../logistics/truck-replay"
import { importGraphifyEvidence } from "../scientific/graphify-import"
import { transformFrameChain } from "../scientific/frame-transform"
import { leftJoinEvidenceTables } from "../scientific/evidence-table"
import { assessEnvironmentalExposure } from "../scientific/environmental-exposure"
import { assessSpectralIndices } from "../scientific/spectral-indices"
import { projectGeodeticCoordinates } from "../scientific/geodetic-coordinates"
import { estimateSpatialField } from "../scientific/spatial-estimation"
import { assessMovementEvidence } from "../logistics/movement-evidence"
import { searchRouteCandidates } from "../logistics/route-search"
import { VEHICLE_ROUTING_TRANSFORMATIONS, evaluateVehicleRouting } from "../logistics/vehicle-routing"
import { TERMINAL_EVENT_SIMULATION_TRANSFORMATIONS, simulateTerminalEvents } from "../logistics/terminal-event-simulation"
import { assessImageryQualification } from "../logistics/imagery-qualification"
import { assessGnssSolution } from "../scientific/gnss-solution"
import { assessGeofenceEvidence } from "../scientific/geofence-evidence"
import { projectCrsCoordinates } from "../scientific/crs-projection"
import { MEASUREMENT_TRANSFORMATIONS, executeMeasurementInstrumentation } from "../scientific/measurement-instrumentation"
import { ESTIMATION_TRANSFORMATIONS, executeEstimationInstrumentation } from "../scientific/estimation-instrumentation"
import { GEOMETRY_TRANSFORMATIONS, executeGeometryInstrumentation } from "../scientific/geometry-instrumentation"
import { DOMAIN_TRANSFORMATIONS, executeDomainInstrumentation } from "../scientific/domain-instrumentation"
import { INVESTIGATION_TRANSFORMATIONS, executeInstrumentationInvestigation } from "./instrumentation-investigation"
import { RATIONAL_RECONCILIATION_TRANSFORMATIONS, executeRationalReconciliation } from "../scientific/rational-reconciliation"
import { DYNAMICS_REFERENCE_TRANSFORMATIONS, executeDynamicsReference } from "../scientific/dynamics-reference"
import { EXCHANGE_TRANSFORMATIONS, executeInstrumentExchange } from "../scientific/instrument-exchange"
import { WORKFLOW_TRANSFORMATIONS, executeInstrumentWorkflow } from "./instrument-workflows"
import { REPLAY_TRANSFORMATIONS, executeInstrumentReplay } from "./instrument-replay"
import { ACQUISITION_EXTRACTOR_TRANSFORMATIONS, executeAcquisitionExtractor } from "../scientific/acquisition-extractors"
import { PLAN_TRANSFORMATIONS, executeAcquisitionPlan } from "./acquisition-plans"
import { ACQUISITION_SCIENCE_TRANSFORMATIONS, executeAcquisitionScience } from "../scientific/acquisition-science"
import { ACQUISITION_BRIDGE_TRANSFORMATIONS, executeAcquisitionBridge } from "../scientific/acquisition-bridge"
import { CORRECTION_IMPACT_TRANSFORMATIONS, executeCorrectionImpact } from "../scientific/correction-impact"
import { TOPOLOGY_TRANSFORMATIONS, executeTopologyAnalysis } from "../scientific/topology-analysis"
import { GRAPH_DYNAMICS_TRANSFORMATIONS, executeGraphDynamics } from "../scientific/graph-dynamics"
import { WIND_ROUTE_TRANSFORMATIONS, executeWindRoute } from "../logistics/wind-route"
import { COOPERATIVE_FLEET_TRANSFORMATIONS, executeCooperativeFleet } from "../logistics/cooperative-fleet"
import { TELEMETRY_ANALYSIS_TRANSFORMATIONS, executeTelemetryAnalysis } from "./telemetry-analysis"
import { MANIFOLD_GEOMETRY_TRANSFORMATIONS, executeManifoldGeometry } from "../scientific/manifold-geometry"
import { FREIGHT_ETA_TRANSFORMATIONS, executeFreightEta } from "../logistics/freight-eta"
import { FACILITY_RENDER_TRANSFORMATIONS, executeFacilityRender } from "../scientific/facility-render"
import { VESSEL_DOMAIN_TRANSFORMATIONS, executeVesselDomain } from "../logistics/vessel-domain"
import { CARRIER_SAFER_TRANSFORMATIONS, executeCarrierSafer } from "../logistics/carrier-safer"
import { SHIP_REPLAY_TRANSFORMATIONS, executeShipReplay } from "../scientific/ship-replay"
import { SOURCE_CORROBORATION_TRANSFORMATIONS, executeSourceCorroboration } from "../logistics/source-corroboration"
import { RESIN_SHIPMENT_TRANSFORMATIONS, assessResinShipment } from "../logistics/resin-shipment"
import { MOLDING_READINESS_TRANSFORMATIONS, assessMoldingReadiness } from "../logistics/molding-readiness"
import { ECONOMIC_GAME_TRANSFORMATIONS, assessFiniteGame } from "../logistics/finite-game"
import { POLICY_REPLAY_TRANSFORMATIONS, replayPopulationPolicies } from "../logistics/policy-replay"
import { ECONOMIC_SCENARIO_TRANSFORMATIONS, assessEconomicScenario } from "../logistics/economic-scenario"
import { OPERATIONAL_RECORD_TRANSFORMATIONS, assessShipmentState, reconcileFinancialClaims } from "../logistics/operational-records"
import { SHIPMENT_EXCEPTION_TRANSFORMATIONS, assessShipmentException } from "../logistics/shipment-exception"
import { SHIPMENT_EXCEPTION_EVALUATION_TRANSFORMATIONS, evaluateShipmentExceptions } from "../logistics/shipment-exception-evaluation"
import { MATERIAL_GENEALOGY_TRANSFORMATIONS, assessMaterialGenealogy } from "../logistics/material-genealogy"
import { SUPPLIER_DOSSIER_TRANSFORMATIONS, assessSupplierDossier } from "../logistics/supplier-dossier"
import { EQUIPMENT_REVIEW_TRANSFORMATIONS, assessEquipmentReview } from "../logistics/equipment-review"
import { ACTION_RECONCILIATION_TRANSFORMATIONS, assessActionReconciliation } from "../logistics/action-reconciliation"
import { CALIBRATED_WINDOW_TRANSFORMATIONS, executeCalibratedWindow } from "../scientific/calibrated-window"

import { FREIGHT_PORTFOLIO_TRANSFORMATIONS, assessSatelliteActivity, assessTerminalReadiness, allocateTerminalLoads } from "../logistics/freight-portfolio"
import { INFERENCE_TIME_TRANSFORMATIONS, executeClockAlignedHeading, executeTrajectoryPrefix } from "../scientific/inference-time-integration"
import { INDUSTRIAL_OBSERVATION_TRANSFORMATIONS, executeIndustrialObservations } from "../scientific/industrial-observations"
import { PHYSICAL_AI_CUSTODY_TRANSFORMATION, selectPhysicalAiClip } from "../scientific/physical-ai-custody"
import { TWIN_SPATIAL_TRANSFORMATIONS, queryTwinNeighborhood } from "../scientific/twin-spatial-index"

/** Original implementations of useful donor concepts, within the existing control plane. */
export const OPERATIONS_TRANSFORMATIONS = {
  ...POLYMER_TRANSFER_TRANSFORMATIONS,
  ...DOMAIN_FREIGHT_BROKERAGE_TRANSFORMATIONS,
  ...OVERSIZE_DOSSIER_TRANSFORMATIONS,
  ...PHYSICAL_ECONOMY_TRANSFORMATIONS,

  ...MATERIAL_GENEALOGY_TRANSFORMATIONS,
  ...SUPPLIER_DOSSIER_TRANSFORMATIONS,
  ...EQUIPMENT_REVIEW_TRANSFORMATIONS,
  ...ACTION_RECONCILIATION_TRANSFORMATIONS,
  ...CALIBRATED_WINDOW_TRANSFORMATIONS,
  ...SHIPMENT_EXCEPTION_TRANSFORMATIONS,
  ...SHIPMENT_EXCEPTION_EVALUATION_TRANSFORMATIONS,
  ...ECONOMIC_GAME_TRANSFORMATIONS,
  ...POLICY_REPLAY_TRANSFORMATIONS,
  ...ECONOMIC_SCENARIO_TRANSFORMATIONS,
  ...OPERATIONAL_RECORD_TRANSFORMATIONS,
  ...MOLDING_READINESS_TRANSFORMATIONS,
  ...RESIN_SHIPMENT_TRANSFORMATIONS,
  ...SOURCE_CORROBORATION_TRANSFORMATIONS,
  ...VEHICLE_ROUTING_TRANSFORMATIONS,
  ...TERMINAL_EVENT_SIMULATION_TRANSFORMATIONS,
  ...FREIGHT_PORTFOLIO_TRANSFORMATIONS,
  ...INFERENCE_TIME_TRANSFORMATIONS,
  ...INDUSTRIAL_OBSERVATION_TRANSFORMATIONS,
  ...TWIN_SPATIAL_TRANSFORMATIONS,
  [PHYSICAL_AI_CUSTODY_TRANSFORMATION.id]: PHYSICAL_AI_CUSTODY_TRANSFORMATION,
  ...MEASUREMENT_TRANSFORMATIONS,
  ...ESTIMATION_TRANSFORMATIONS,
  ...GEOMETRY_TRANSFORMATIONS,
  ...DOMAIN_TRANSFORMATIONS,
  ...INVESTIGATION_TRANSFORMATIONS,
  ...RATIONAL_RECONCILIATION_TRANSFORMATIONS,
  ...DYNAMICS_REFERENCE_TRANSFORMATIONS,
  ...EXCHANGE_TRANSFORMATIONS,
  ...WORKFLOW_TRANSFORMATIONS,
  ...REPLAY_TRANSFORMATIONS,
  ...ACQUISITION_EXTRACTOR_TRANSFORMATIONS,
  ...PLAN_TRANSFORMATIONS,
  ...ACQUISITION_SCIENCE_TRANSFORMATIONS,
  ...ACQUISITION_BRIDGE_TRANSFORMATIONS,
  ...CORRECTION_IMPACT_TRANSFORMATIONS,
  ...TOPOLOGY_TRANSFORMATIONS,
  ...GRAPH_DYNAMICS_TRANSFORMATIONS,
  ...WIND_ROUTE_TRANSFORMATIONS,
  ...COOPERATIVE_FLEET_TRANSFORMATIONS,
  ...TELEMETRY_ANALYSIS_TRANSFORMATIONS,
  ...MANIFOLD_GEOMETRY_TRANSFORMATIONS,
  ...FREIGHT_ETA_TRANSFORMATIONS,
  ...FACILITY_RENDER_TRANSFORMATIONS,
  ...VESSEL_DOMAIN_TRANSFORMATIONS,
  ...CARRIER_SAFER_TRANSFORMATIONS,
  ...SHIP_REPLAY_TRANSFORMATIONS,
  "logistics.supply-chain-risk": {
    version: "logistics.supply-chain-risk.v1", entrypoint: "src/logistics/donor-risk.ts",
    inputSchema: "logistics.supply-chain-risk.request.v1", outputSchema: "logistics.supply-chain-risk.v1",
  },
  "fleet.dispatch-feasibility": {
    version: "fleet.dispatch-feasibility.v1", entrypoint: "src/logistics/fleet-dispatch.ts",
    inputSchema: "fleet.dispatch.request.v1", outputSchema: "fleet.dispatch.receipt.v1",
  },
  "booking.intent-check": {
    version: "booking.intent-check.v1", entrypoint: "src/logistics/booking-handoff.ts",
    inputSchema: "logistics.booking-handoff.request.v1", outputSchema: "logistics.booking-handoff.receipt.v1",
  },
  "decision.explain-additive": {
    version: "decision.explain-additive.v1", entrypoint: "src/scientific/decision-explanation.ts",
    inputSchema: "governed-decision-explanation.request.v1", outputSchema: "governed-decision-explanation.receipt.v1",
  },
  "sensing.camera-ground": {
    version: "sensing.camera-ground.v1", entrypoint: "src/scientific/bev-projection.ts",
    inputSchema: "sensing.camera-ground.request.v1", outputSchema: "sensing.camera-ground.receipt.v1",
  },
  "simulation.truck-replay": {
    version: "simulation.truck-replay.v1", entrypoint: "src/logistics/truck-replay.ts",
    inputSchema: "simulation.truck-replay.request.v1", outputSchema: "simulation.truck-replay.receipt.v1",
  },
  "graph.import-graphify": {
    version: "graph.import-graphify.v1", entrypoint: "src/scientific/graphify-import.ts",
    inputSchema: "graphify.import.request.v1", outputSchema: "graphify.import.receipt.v1",
  },
  "spatial.frame-transform": {
    version: "spatial.frame-transform.v1", entrypoint: "src/scientific/frame-transform.ts",
    inputSchema: "spatial.frame-transform.request.v1", outputSchema: "spatial.frame-transform.receipt.v1",
  },
  "transformation.evidence-table-join": {
    version: "transformation.evidence-table-join.v1", entrypoint: "src/scientific/evidence-table.ts",
    inputSchema: "transformation.evidence-table.join-request.v1", outputSchema: "transformation.evidence-table.join-receipt.v1",
  },
  "environmental.corridor-exposure": {
    version: "environmental.corridor-exposure.v1", entrypoint: "src/scientific/environmental-exposure.ts",
    inputSchema: "environmental.corridor-exposure.request.v1", outputSchema: "environmental.corridor-exposure.receipt.v1",
  },
  "sensing.spectral-indices": {
    version: "sensing.spectral-indices.v1", entrypoint: "src/scientific/spectral-indices.ts",
    inputSchema: "sensing.spectral-indices.request.v1", outputSchema: "sensing.spectral-indices.receipt.v1",
  },
  "spatial.geodetic-coordinates": {
    version: "spatial.geodetic-coordinates.v1", entrypoint: "src/scientific/geodetic-coordinates.ts",
    inputSchema: "spatial.geodetic-coordinates.request.v1", outputSchema: "spatial.geodetic-coordinates.receipt.v1",
  },
  "spatial.kriging-ordinary": {
    version: "spatial.kriging-ordinary.v1", entrypoint: "src/scientific/spatial-estimation.ts",
    inputSchema: "spatial.ordinary-kriging.request.v1", outputSchema: "spatial.ordinary-kriging.receipt.v1",
  },
  "logistics.movement-evidence": {
    version: "logistics.movement-evidence.v1", entrypoint: "src/logistics/movement-evidence.ts",
    inputSchema: "logistics.movement-evidence.request.v1", outputSchema: "logistics.movement-evidence.receipt.v1",
  },
  "routing.route-search": {
    version: "routing.route-search.v1", entrypoint: "src/logistics/route-search.ts",
    inputSchema: "routing.route-search.request.v1", outputSchema: "routing.route-search.receipt.v1",
  },
  "imagery.qualify-candidates": {
    version: "imagery.qualify-candidates.v1", entrypoint: "src/logistics/imagery-qualification.ts",
    inputSchema: "imagery.qualification.request.v1", outputSchema: "imagery.qualification.receipt.v1",
  },
  "sensing.gnss-solution": {
    version: "sensing.gnss-solution.v1", entrypoint: "src/scientific/gnss-solution.ts",
    inputSchema: "sensing.gnss-solution.request.v1", outputSchema: "sensing.gnss-solution.receipt.v1",
  },
  "spatial.geofence-evidence": {
    version: "spatial.geofence-evidence.v1", entrypoint: "src/scientific/geofence-evidence.ts",
    inputSchema: "spatial.geofence-evidence.request.v1", outputSchema: "spatial.geofence-evidence.receipt.v1",
  },
  "spatial.crs-project": {
    version: "spatial.crs-project.v1", entrypoint: "src/scientific/crs-projection.ts",
    inputSchema: "spatial.crs-project.request.v1", outputSchema: "spatial.crs-project.receipt.v1",
  },
} as const

export type OperationsTransformationId = keyof typeof OPERATIONS_TRANSFORMATIONS

/** Runtime package identities supplement source/image digests for library-backed operations. */
export const OPERATIONS_PACKAGE_LIBRARIES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "spatial.crs-project": { proj4: "2.22.0" },
  "spatial.geofence-evidence": { "@turf/boolean-point-in-polygon": "7.4.0", "@turf/line-intersect": "7.4.0" },
  "logistics.geofence-transitions": { "@turf/boolean-point-in-polygon": "7.4.0", "@turf/line-intersect": "7.4.0" },
  "instrumentation.investigate": { proj4: "2.22.0", "@turf/boolean-point-in-polygon": "7.4.0", "@turf/line-intersect": "7.4.0" },
  "instrumentation.replay-check": { proj4: "2.22.0", "@turf/boolean-point-in-polygon": "7.4.0", "@turf/line-intersect": "7.4.0" },
}

export const OPERATIONS_COMPUTE_CONTRACTS = Object.fromEntries(
  Object.entries(OPERATIONS_TRANSFORMATIONS).map(([id, declaration]) => [id, declaration.version]),
) as { [Id in OperationsTransformationId]: typeof OPERATIONS_TRANSFORMATIONS[Id]["version"] }

export function isOperationsTransformation(id: string): id is OperationsTransformationId {
  return Object.hasOwn(OPERATIONS_TRANSFORMATIONS, id)
}

export function executeOperationsTransformation(id: OperationsTransformationId, payload: unknown, tenantId: string): unknown {
  return executeLocalOperation(id, payload, tenantId, [])
}

function executeLocalOperation(id: OperationsTransformationId, payload: unknown, tenantId: string, active: readonly string[]): unknown {
  if (active.length >= 4 || active.includes(id)) throw new FoundationError("compute-recursion", "Local compositions require an acyclic call chain of at most four operation levels.")
  const executeChild = (childId: string, childPayload: unknown, childTenant: string): unknown => {
    if (!isOperationsTransformation(childId) || childTenant !== tenantId) throw new FoundationError("compute-contract", "Compositions require registered local operations in the same tenant.")
    return executeLocalOperation(childId, childPayload, childTenant, [...active, id])
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)
    || (payload as Record<string, unknown>).tenantId !== tenantId) {
    throw new FoundationError("compute-tenant", "The operational request must match the authenticated or leased tenant.", 403)
  }
  let value: unknown
  if (id === "logistics.polymer-transfer") value = assessPolymerTransfer(payload)
  else if (id === "logistics.domain-freight-brokerage") value = assessDomainFreightBrokerage(payload)
  else if (id === "logistics.oversize-dossier") value = assessOversizeDossier(payload)
  else if (id === "logistics.physical-economy") value = assessPhysicalEconomy(payload)
  else if (id === "logistics.shipment-exception") value = assessShipmentException(payload)
  else if (id === "logistics.material-genealogy") value = assessMaterialGenealogy(payload)
  else if (id === "logistics.supplier-dossier") value = assessSupplierDossier(payload)
  else if (id === "logistics.equipment-review") value = assessEquipmentReview(payload)
  else if (id === "logistics.action-reconciliation") value = assessActionReconciliation(payload)
  else if (id === "measurement.calibrated-window") value = executeCalibratedWindow(payload)
  else if (id === "logistics.shipment-exception-evaluation") value = evaluateShipmentExceptions(payload)
  else if (id === "simulation.finite-game") value = assessFiniteGame(payload)
  else if (id === "logistics.shipment-state") value = assessShipmentState(payload)
  else if (id === "logistics.financial-reconciliation") value = reconcileFinancialClaims(payload)
  else if (id === "logistics.economic-scenario") value = assessEconomicScenario(payload)
  else if (id === "simulation.policy-replay") value = replayPopulationPolicies(payload)
  else if (id === "logistics.molding-readiness") value = assessMoldingReadiness(payload)
  else if (id === "logistics.resin-shipment-assessment") value = assessResinShipment(payload)
  else if (id === "evidence.source-corroboration") value = executeSourceCorroboration(id, payload)
  else if (id === "logistics.satellite-activity") value = assessSatelliteActivity(payload as Parameters<typeof assessSatelliteActivity>[0])
  else if (id === "logistics.terminal-readiness") value = assessTerminalReadiness(payload as Parameters<typeof assessTerminalReadiness>[0])
  else if (id === "logistics.terminal-allocation") value = allocateTerminalLoads(payload as Parameters<typeof allocateTerminalLoads>[0])
  else if (id === "inference.clock-heading") value = executeClockAlignedHeading(payload)
  else if (id === "inference.trajectory-prefix") value = executeTrajectoryPrefix(payload)
  else if (Object.hasOwn(INDUSTRIAL_OBSERVATION_TRANSFORMATIONS, id)) value = executeIndustrialObservations(payload)
  else if (id === "physical-ai.clip-custody") value = selectPhysicalAiClip(payload)
  else if (id === "twin.spatial-neighborhood") value = queryTwinNeighborhood(payload as Parameters<typeof queryTwinNeighborhood>[0])
  else if (id === "logistics.supply-chain-risk") value = assessSupplyChainRisk(payload as Parameters<typeof assessSupplyChainRisk>[0])
  else if (id === "fleet.dispatch-feasibility") value = assessFleetDispatch(payload as Parameters<typeof assessFleetDispatch>[0])
  else if (id === "booking.intent-check") value = assessBookingHandoff(payload as Parameters<typeof assessBookingHandoff>[0])
  else if (id === "decision.explain-additive") value = explainDecision(payload as Parameters<typeof explainDecision>[0])
  else if (id === "sensing.camera-ground") value = projectCameraToGround(payload as Parameters<typeof projectCameraToGround>[0])
  else if (id === "simulation.truck-replay") value = assessTruckReplay(payload as Parameters<typeof assessTruckReplay>[0])
  else if (id === "graph.import-graphify") value = importGraphifyEvidence(payload as Parameters<typeof importGraphifyEvidence>[0])
  else if (id === "spatial.frame-transform") value = transformFrameChain(payload as Parameters<typeof transformFrameChain>[0])
  else if (id === "transformation.evidence-table-join") value = leftJoinEvidenceTables(payload as Parameters<typeof leftJoinEvidenceTables>[0])
  else if (id === "environmental.corridor-exposure") value = assessEnvironmentalExposure(payload as Parameters<typeof assessEnvironmentalExposure>[0])
  else if (id === "sensing.spectral-indices") value = assessSpectralIndices(payload as Parameters<typeof assessSpectralIndices>[0])
  else if (id === "spatial.geodetic-coordinates") value = projectGeodeticCoordinates(payload as Parameters<typeof projectGeodeticCoordinates>[0])
  else if (id === "spatial.kriging-ordinary") value = estimateSpatialField(payload as Parameters<typeof estimateSpatialField>[0])
  else if (id === "logistics.movement-evidence") value = assessMovementEvidence(payload as Parameters<typeof assessMovementEvidence>[0])
  else if (id === "routing.route-search") value = searchRouteCandidates(payload as Parameters<typeof searchRouteCandidates>[0])
  else if (id === "routing.vehicle-routing") value = evaluateVehicleRouting(payload)
  else if (id === "logistics.terminal-events") value = simulateTerminalEvents(payload)
  else if (id === "imagery.qualify-candidates") value = assessImageryQualification(payload as Parameters<typeof assessImageryQualification>[0])
  else if (id === "sensing.gnss-solution") value = assessGnssSolution(payload as Parameters<typeof assessGnssSolution>[0])
  else if (id === "spatial.geofence-evidence") value = assessGeofenceEvidence(payload as Parameters<typeof assessGeofenceEvidence>[0])
  else if (id === "spatial.crs-project") value = projectCrsCoordinates(payload as Parameters<typeof projectCrsCoordinates>[0])
  else if (Object.hasOwn(MEASUREMENT_TRANSFORMATIONS, id)) value = executeMeasurementInstrumentation(payload)
  else if (Object.hasOwn(ESTIMATION_TRANSFORMATIONS, id)) value = executeEstimationInstrumentation(id, payload)
  else if (Object.hasOwn(GEOMETRY_TRANSFORMATIONS, id)) value = executeGeometryInstrumentation(id, payload)
  else if (Object.hasOwn(DOMAIN_TRANSFORMATIONS, id)) value = executeDomainInstrumentation(id, payload)
  else if (id === "reconciliation.rational-constraints") value = executeRationalReconciliation(payload)
  else if (Object.hasOwn(DYNAMICS_REFERENCE_TRANSFORMATIONS, id)) value = executeDynamicsReference(id, payload)
  else if (Object.hasOwn(EXCHANGE_TRANSFORMATIONS, id)) value = executeInstrumentExchange(id, payload)
  else if (Object.hasOwn(WORKFLOW_TRANSFORMATIONS, id)) value = executeInstrumentWorkflow(id, payload, tenantId, executeChild, OPERATIONS_TRANSFORMATIONS)
  else if (id === "instrumentation.replay-check") value = executeInstrumentReplay(payload, tenantId, OPERATIONS_TRANSFORMATIONS, executeChild)
  else if (Object.hasOwn(ACQUISITION_EXTRACTOR_TRANSFORMATIONS, id)) value = executeAcquisitionExtractor(id, payload)
  else if (Object.hasOwn(PLAN_TRANSFORMATIONS, id)) value = executeAcquisitionPlan(id, payload)
  else if (Object.hasOwn(ACQUISITION_SCIENCE_TRANSFORMATIONS, id)) value = executeAcquisitionScience(id, payload)
  else if (Object.hasOwn(ACQUISITION_BRIDGE_TRANSFORMATIONS, id)) value = executeAcquisitionBridge(id, payload)
  else if (id === "evidence.correction-impact") value = executeCorrectionImpact(payload)
  else if (Object.hasOwn(TOPOLOGY_TRANSFORMATIONS, id)) value = executeTopologyAnalysis(id, payload)
  else if (Object.hasOwn(GRAPH_DYNAMICS_TRANSFORMATIONS, id)) value = executeGraphDynamics(id, payload)
  else if (Object.hasOwn(WIND_ROUTE_TRANSFORMATIONS, id)) value = executeWindRoute(id, payload)
  else if (Object.hasOwn(COOPERATIVE_FLEET_TRANSFORMATIONS, id)) value = executeCooperativeFleet(id, payload)
  else if (Object.hasOwn(TELEMETRY_ANALYSIS_TRANSFORMATIONS, id)) value = executeTelemetryAnalysis(id, payload)
  else if (Object.hasOwn(MANIFOLD_GEOMETRY_TRANSFORMATIONS, id)) value = executeManifoldGeometry(id, payload)
  else if (Object.hasOwn(FREIGHT_ETA_TRANSFORMATIONS, id)) value = executeFreightEta(id, payload)
  else if (Object.hasOwn(FACILITY_RENDER_TRANSFORMATIONS, id)) value = executeFacilityRender(id, payload)
  else if (Object.hasOwn(VESSEL_DOMAIN_TRANSFORMATIONS, id)) value = executeVesselDomain(id, payload)
  else if (Object.hasOwn(CARRIER_SAFER_TRANSFORMATIONS, id)) value = executeCarrierSafer(id, payload)
  else if (Object.hasOwn(SHIP_REPLAY_TRANSFORMATIONS, id)) value = executeShipReplay(id, payload)
  else if (id === "instrumentation.investigate") value = executeInstrumentationInvestigation(payload, tenantId, OPERATIONS_TRANSFORMATIONS,
    (childId, childPayload, childTenant) => {
      if (!isOperationsTransformation(childId) || childId === "instrumentation.investigate") throw new FoundationError("compute-contract", "Investigation requires a nonrecursive registered local operation.")
      return executeChild(childId, childPayload, childTenant)
    })
  else throw new FoundationError("worker-handler-missing", "No operational transformation handler is available.")
  const output = value as Record<string, unknown>
  const inputSources = (payload as Record<string, unknown>).inputObservationIds
  if (output.contract !== OPERATIONS_TRANSFORMATIONS[id].outputSchema || output.tenantId !== tenantId
    || output.authoritative !== false || output.standing !== "UNADMITTED"
    || output.sourceLinkage !== "DECLARED_REFERENCES" || output.measurementSupportEstablished !== false
    || !validSources(inputSources) || !validSources(output.sourceObservationIds)
    || canonical([...inputSources].sort()) !== canonical([...output.sourceObservationIds].sort())) {
    throw new FoundationError("worker-output-contract", "Operational output must preserve the exact input lineage, tenant, schema, and non-authority boundary.")
  }
  // Isolated executors and retained artifacts cross JSON boundaries. Use the
  // same numeric normal form in-process (including -0 -> 0); canonical digests
  // already follow these JSON semantics.
  return JSON.parse(canonical(value)) as unknown
}

export function operationsInputLineage(id: OperationsTransformationId, payload: unknown, tenantId: string): string[] {
  const output = executeOperationsTransformation(id, payload, tenantId) as { sourceObservationIds: string[] }
  return [...output.sourceObservationIds].sort()
}

/** The credentialed supervisor recomputes these bounded kernels before retaining an executor result. */
export function validateOperationsOutput(id: OperationsTransformationId, payload: unknown, tenantId: string, emitted: unknown): unknown {
  const expected = executeOperationsTransformation(id, payload, tenantId)
  if (canonical(expected) !== canonical(emitted)) {
    throw new FoundationError("worker-output-contract", "Operational executor output differs from its exact tenant-bound deterministic request.")
  }
  return structuredClone(expected)
}

function validSources(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 1_000
    && value.every((id) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(id))
    && new Set(value).size === value.length
}
