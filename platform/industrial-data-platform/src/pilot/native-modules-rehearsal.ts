import type { PilotRehearsalCase } from "./rehearsal"
import type { VehicleRoutingRequest } from "../logistics/vehicle-routing"
import type { TerminalEventSimulationRequest } from "../logistics/terminal-event-simulation"

const TENANT = "pilot-huron-south", AT = "2026-10-27T12:00:00.000Z", SOURCE = "obs-pilot-native-evidence"
/** Synthetic supported/partial examples, returned as independent objects. Not physical qualification. */
export function nativeModulesRehearsalCases(): PilotRehearsalCase[] {
  const freight = { tenantId: TENANT, assessmentId: "pilot-native-freight", asOf: AT, inputObservationIds: [SOURCE], evidenceMode: "simulated" }
  const industrial = { tenantId: TENANT, operationId: "pilot-native-industrial", inputObservationIds: [SOURCE], source: { sourceObservationIds: [SOURCE], conflictsWith: [], partial: true } }
  const cases: PilotRehearsalCase[] = [
    { transformationId: "routing.vehicle-routing", outputKind: "artifact", payload: vehicleRoutingPayload() },
    { transformationId: "logistics.terminal-events", outputKind: "artifact", payload: terminalEventsPayload() },
    { transformationId: "logistics.satellite-activity", outputKind: "artifact", payload: { ...freight, contract: "logistics.satellite-activity.request.v1", minimumClearRoadFraction: 0.8, observations: [{ id: "pilot-scene-count", sceneId: "pilot-scene", corridorId: "pilot-corridor", acquisition: { start: AT, end: AT }, availableAt: AT, status: "completed", roadPixels: 100, clearRoadPixels: 80, detectionCount: 0, sourceObservationIds: [SOURCE] }] } },
    { transformationId: "logistics.terminal-readiness", outputKind: "artifact", payload: { ...freight, contract: "logistics.terminal-readiness.request.v1", planningCutoffAt: AT, containers: [{ id: "pilot-container", destinationZone: "pilot-zone", verifiedGrossMassKg: 0, dataAvailableAt: AT, ics2Approved: null, customsChannel: null, commercialRelease: null, sourceObservationIds: [SOURCE] }] } },
    { transformationId: "logistics.terminal-allocation", outputKind: "artifact", payload: { ...freight, contract: "logistics.terminal-allocation.request.v1", containers: [{ id: "pilot-container-a", zoneId: "pilot-zone", massKg: { lower: 80, upper: 100 }, slots: 1, sourceObservationIds: [SOURCE] }, { id: "pilot-container-b", zoneId: "pilot-zone", massKg: { lower: 1, upper: 1 }, slots: 1, sourceObservationIds: [SOURCE] }], units: [{ id: "pilot-unit", allowedZoneIds: ["pilot-zone"], massCapacityKg: 100, slotCapacity: 1, sourceObservationIds: [SOURCE] }] } },
    { transformationId: "inference.clock-heading", outputKind: "artifact", payload: { contract: "inference.clock-heading.request.v1", tenantId: TENANT, operationId: "pilot-clock-heading", inputObservationIds: [SOURCE], source: { sourceObservationIds: [SOURCE], conflictsWith: [], partial: false }, clock: { contract: "measurement.clock-affine.request.v1", tenantId: TENANT, operationId: "pilot-deterministic-clock", inputObservationIds: [SOURCE], source: { sourceObservationIds: [SOURCE], conflictsWith: [], partial: false }, model: { sourceClock: "pilot-device", referenceClock: "pilot-port", deviceOriginS: 0, referenceOriginS: 100, validDeviceIntervalS: [0, 10] }, jointValues: [1, 1, 0], jointCovariance: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }, heading: { frame: "pilot-yard-heading", modelId: "pilot-local-identity", priorTimeS: 100, priorAngleRad: 179 * Math.PI / 180, priorVarianceRad2: 0.01, measuredAngleRad: -179 * Math.PI / 180, measurementVarianceRad2: 0.01, processVarianceRad2: 0, applicability: "declared-local-concentrated", noisePolicy: "declared-independent" }, arrivalTimeS: 101.1, decisionTimeS: 102 } },
    { transformationId: "inference.trajectory-prefix", outputKind: "artifact", payload: { contract: "geometry.square-tile-flow.request.v1", tenantId: TENANT, operationId: "pilot-trajectory-prefix", frame: "pilot-square", unit: "normalized_length", partial: true, inputObservationIds: [SOURCE], sourceObservationIds: [SOURCE], data: { right: [0], up: [0], start: { tile: 0, position: ["1/2", "1/2"] }, direction: ["1", "1"], duration: "1/2", maxEvents: 1 } } },
    { transformationId: "industrial.recorded-machine", outputKind: "artifact", payload: { ...industrial, contract: "industrial.recorded-machine.request.v1", assetId: "pilot-asset", instrumentId: "pilot-sensor", clock: "pilot-device", text: "sampleS\tarrivalS\tchannel\tunit\tvalue\tuncertaintyBound\tcalibrationId\n0\t0\tload\tkg\t0\t0\tpilot-calibration\n1\t1\tload\tkg\tNA\tNA\tNA\nbroken-row" } },
    { transformationId: "industrial.thermal-support", outputKind: "artifact", payload: { ...industrial, contract: "industrial.thermal-support.request.v1", assetId: "pilot-asset", clock: "pilot-device", bandC: [0, 8], inspections: [{ id: "pilot-inspection", kind: "contact-temperature", sourceObservationId: SOURCE, instrumentId: "pilot-thermometer", procedureId: "pilot-procedure", sampleIntervalS: [0, 1], temperatureC: 4, uncertaintyBoundC: 1, calibration: { id: "pilot-calibration", instrumentId: "pilot-thermometer", unit: "Cel", validIntervalS: [0, 2] } }] } },
    { transformationId: "industrial.segmented-ewma", outputKind: "artifact", payload: { ...industrial, contract: "industrial.segmented-ewma.request.v1", clock: "pilot-device", unit: "Cel", lambda: 0.5, initialValue: 0, maximumGapS: 2, samples: [{ id: "pilot-sample-a", timeS: 0, value: 4, sourceObservationId: SOURCE, conflicted: false }, { id: "pilot-sample-b", timeS: 1, value: null, sourceObservationId: SOURCE, conflicted: false }, { id: "pilot-sample-c", timeS: 4, value: 4, sourceObservationId: SOURCE, conflicted: false }] } },
    { transformationId: "twin.spatial-neighborhood", outputKind: "artifact", payload: { contract: "twin.spatial-neighborhood.request.v1", tenantId: TENANT, indexId: "pilot-native-spatial", inputObservationIds: [SOURCE], frame: { id: "pilot-yard-en", dimensions: 2, unit: "m" }, asOf: AT, maxAgeMs: 1000, partial: true, originM: [1, 2], points: [{ id: "pilot-point-a", entityId: "pilot-truck", positionM: [3, 4], observedAt: AT, recordedAt: AT, partial: true, conflictsWith: [], source: { tenantId: TENANT, observationId: SOURCE, observationDigest: `sha256:${"a".repeat(64)}` } }, { id: "pilot-point-gap", entityId: "pilot-truck", positionM: [null, 4], observedAt: AT, recordedAt: AT, partial: true, conflictsWith: [], source: { tenantId: TENANT, observationId: SOURCE, observationDigest: `sha256:${"a".repeat(64)}` } }], queries: [{ id: "pilot-nearby", centerM: [0, 0], radiusM: 5, limit: 10 }] } },
    { transformationId: "physical-ai.clip-custody", outputKind: "artifact", payload: { contract: "physical-ai.clip-custody.request.v1", tenantId: TENANT, operationId: "pilot-clip-custody", profile: "alpamayo-1-camera-metadata.v1", clipId: "pilot-synthetic-clip", inputObservationIds: [SOURCE], clipEvidence: { tenantId: TENANT, observationId: SOURCE, observationDigest: `sha256:${"a".repeat(64)}` }, clockBasis: "clip-relative-microseconds", timeUncertaintyUs: "0", decisionTimeUs: "10", maxFrameAgeUs: "2", requestedOffsetsUs: ["-1", "0"], cameras: ["camera_front_wide_120fov"], frames: [{ id: "pilot-clip-frame", cameraId: "camera_front_wide_120fov", sampledAtUs: "9", availableAtUs: "9", source: { tenantId: TENANT, observationId: SOURCE, observationDigest: `sha256:${"a".repeat(64)}` }, artifactDigest: `sha256:${"d".repeat(64)}`, origin: "OBSERVED", calibration: { id: "pilot-camera-calibration", cameraId: "camera_front_wide_120fov", validFromUs: "0", validUntilUs: "11", source: { tenantId: TENANT, observationId: SOURCE, observationDigest: `sha256:${"a".repeat(64)}` } }, partial: false, conflictsWith: [] }], partial: false, conflictsWith: [] } },
  ]
  return cases.map((item) => structuredClone(item))
}

function vehicleRoutingPayload(): VehicleRoutingRequest {
  const matrixSource = "obs-pilot-routing-matrix", vehicleSource = "obs-pilot-routing-vehicle", jobSource = "obs-pilot-routing-jobs"
  const values = [[0, 1, 10, 10], [10, 0, 1, 10], [10, 10, 0, 1], [1, 10, 10, 0]]
  return {
    contract: "routing.vehicle-routing.request.v1", tenantId: TENANT, operationId: "pilot-static-vehicle-routing", action: "SEARCH",
    inputObservationIds: [matrixSource, vehicleSource, jobSource], measurementSupportEstablished: false,
    timeBasis: { originUTC: AT, unit: "s", windows: "service-start-inclusive" },
    matrix: { id: "pilot-supplied-asymmetric-matrix", locationIds: ["depot", "a", "b", "c"], travelSeconds: values.map(row => row.map(value => ({ lower: value, upper: value }))), access: values.map(row => row.map(() => "open")), partial: false, sourceObservationIds: [matrixSource] },
    vehicles: [{ id: "pilot-route-truck", startLocationId: "depot", endLocationId: "depot", departureSeconds: 0, latestReturnSeconds: 100, capacity: { massG: 3, volumeCm3: 0 }, initialLoad: { massG: 3, volumeCm3: 0 }, capabilities: [], sourceObservationIds: [vehicleSource] }],
    jobs: ["a", "b", "c"].map(id => ({ id, locationId: id, serviceSeconds: 1, timeWindow: { start: 0, end: 100 }, loadChange: { massG: -1, volumeCm3: 0 }, requiredCapabilities: [], sourceObservationIds: [jobSource] })),
    shipments: [], evidence: { partial: false, conflictsWith: [] }, candidate: null, budget: { maxSearchNodes: 50_000 },
  }
}

function terminalEventsPayload(): TerminalEventSimulationRequest {
  const populationSource = "obs-pilot-terminal-population", poolSource = "obs-pilot-terminal-pool", jobSource = "obs-pilot-terminal-jobs"
  return {
    contract: "logistics.terminal-events.request.v1", tenantId: TENANT, simulationId: "pilot-terminal-events", evidenceMode: "simulated",
    inputObservationIds: [populationSource, poolSource, jobSource], timeOrigin: AT, timeUnit: "ms", horizonMs: 25, maxEvents: 64, population: "supplied-jobs-only",
    source: { sourceObservationIds: [populationSource], partial: false, conflictsWith: [] },
    pool: { id: "pilot-single-service-unit", capacity: 1, availableAtMs: 0, sourceObservationIds: [poolSource] },
    jobs: ["a", "b"].map(id => ({ id, arrivalAtMs: 0, serviceDurationMs: 10, sourceObservationIds: [jobSource] })),
  }
}

/** Fixture construction only: bind reference declarations to sources actually retained by a rehearsal. */
export function bindNativeRehearsalSources(payload: unknown, sources: readonly { observationId: string; observationDigest: string }[]): void {
  type Reference = { observationId: string; observationDigest: string }
  const request = payload as { contract?: string; clipEvidence?: Reference; points?: { source: Reference }[]; frames?: { source: Reference; calibration: { source: Reference } | null }[] }
  const references: Reference[] = []
  if (request.contract === "twin.spatial-neighborhood.request.v1") references.push(...(request.points ?? []).map((point) => point.source))
  else if (request.contract === "physical-ai.clip-custody.request.v1") {
    references.push(request.clipEvidence!)
    for (const frame of request.frames ?? []) {
      references.push(frame.source)
      if (frame.calibration !== null) references.push(frame.calibration.source)
    }
  } else return
  const digests = new Map(sources.map((item) => [item.observationId, item.observationDigest]))
  for (const reference of references) {
    const digest = digests.get(reference.observationId)
    if (!digest) throw new Error("Synthetic fixture lacks its actual retained source.")
    reference.observationDigest = digest
  }
}
