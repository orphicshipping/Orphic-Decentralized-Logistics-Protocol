import type { SpectralBand, SpectralIndicesRequest } from "../scientific/spectral-indices"
import type { GeodeticCoordinatesRequest } from "../scientific/geodetic-coordinates"
import type { SpatialEstimationRequest } from "../scientific/spatial-estimation"
import type { MovementEvidenceRequest } from "../logistics/movement-evidence"
import { routeGraphDigest, type FrozenRouteGraph, type RouteEdge, type RouteSearchRequest } from "../logistics/route-search"
import type { PilotRehearsalCase } from "./rehearsal"

const tenantId = "pilot-huron-south"
const at = "2026-10-27T12:00:00.000Z"

/** Synthetic immutable-claim inputs exercise geospatial contracts without implying field qualification. */
export function geospatialRehearsalCases(): PilotRehearsalCase[] {
  return [
    { transformationId: "sensing.spectral-indices", outputKind: "artifact", payload: spectralPayload() },
    { transformationId: "spatial.geodetic-coordinates", outputKind: "artifact", payload: geodeticPayload() },
    { transformationId: "spatial.kriging-ordinary", outputKind: "artifact", payload: spatialPayload() },
    { transformationId: "logistics.movement-evidence", outputKind: "artifact", payload: movementPayload() },
    { transformationId: "routing.route-search", outputKind: "artifact", payload: routePayload() },
  ]
}

function routePayload(): RouteSearchRequest {
  const edge = (id: string, from: string, to: string, distance: number, seconds: number, energy: number): RouteEdge => ({
    id, from, to, distanceM: { lower: distance, upper: distance }, travelSeconds: { lower: seconds, upper: seconds },
    energyKWh: { lower: energy, upper: energy }, access: "open", partial: false, sourceObservationIds: ["obs-pilot-route-graph"],
  })
  const graph: Omit<FrozenRouteGraph, "contentDigest"> = {
    contract: "routing.frozen-graph.v1", id: "pilot-route-network",
    producer: { name: "orphic-normalized", version: "synthetic-v1", artifactDigest: `sha256:${"a".repeat(64)}` },
    vertices: ["a", "b", "c"], edges: [edge("ab", "a", "b", 10, 5, 1), edge("bc", "b", "c", 10, 5, 1), edge("ac", "a", "c", 15, 6, 3)],
    forbiddenTurns: [], partial: false, sourceObservationIds: ["obs-pilot-route-graph"],
  }
  return {
    contract: "routing.route-search.request.v1", tenantId, searchId: "pilot-route-search",
    inputObservationIds: ["obs-pilot-route-graph", "obs-pilot-route-query"], graph: { ...graph, contentDigest: routeGraphDigest(graph) },
    query: { origin: "a", destination: "c", weights: { distanceM: 0, travelSeconds: 0, energyKWh: 1 }, maxTravelSeconds: null, maxEnergyKWh: null, sourceObservationIds: ["obs-pilot-route-query"] },
    budget: { maxExpandedLabels: 100, maxFrontierLabels: 100 },
  }
}

function movementPayload(): MovementEvidenceRequest {
  return {
    contract: "logistics.movement-evidence.request.v1", tenantId, assessmentId: "pilot-movement", feedId: "pilot-moveet", vehicleId: "pilot-truck",
    asOf: "2026-10-27T12:01:00.000Z", evidenceMode: "simulated",
    inputObservationIds: ["obs-pilot-movement-plan", "obs-pilot-movement-feed", "obs-pilot-device-binding"],
    deviceBindings: [{ deviceId: "pilot-tracker", vehicleId: "pilot-truck", sourceObservationIds: ["obs-pilot-device-binding"] }],
    plan: { expectedWaypointIndices: [0, 1], sourceObservationIds: ["obs-pilot-movement-plan"] },
    policy: { maxDeviceAgeSeconds: 120, maxClockSkewSeconds: 5, maxGapSeconds: 30 },
    records: [
      {
        receiptId: "pilot-receipt-1", receivedAt: "2026-10-27T12:00:01.000Z", collectorSequence: 1,
        sourceObservationIds: ["obs-pilot-movement-feed"], format: "vehicle-update",
        message: { id: "pilot-truck", latitude: 45, longitude: 9, speed: 36, heading: 90, timestamp: Date.parse(at) },
      },
      {
        receiptId: "pilot-receipt-2", receivedAt: "2026-10-27T12:00:10.000Z", collectorSequence: 2,
        sourceObservationIds: ["obs-pilot-movement-feed"], format: "websocket",
        message: { type: "waypoint:reached", data: { vehicleId: "pilot-truck", waypointIndex: 0, remaining: 1 } },
      },
      {
        receiptId: "pilot-receipt-3", receivedAt: "2026-10-27T12:00:21.000Z", collectorSequence: 3,
        sourceObservationIds: ["obs-pilot-movement-feed"], format: "canonical-telemetry-v1",
        message: {
          event_id: "pilot-provider-event-3", event_type: "telemetry.location.reported", event_version: 1,
          occurred_at: "2026-10-27T12:00:20.500Z", source: { service: "pilot-synthetic-adapter", environment: "test" },
          metadata: { correlation_id: "pilot-request", causation_id: null, trace_id: "pilot-request" },
          data: { device_id: "pilot-tracker", source: "GPS", recorded_at: "2026-10-27T12:00:20.000Z", latitude: 45, longitude: 9, speed_mps: 10, accuracy_meters: 5 },
        },
      },
    ],
  }
}

function spectralPayload(): SpectralIndicesRequest {
  const band = (bandId: string, lower: number, upper: number, wavelengthNm: { lower: number; upper: number }): SpectralBand => ({
    bandId, wavelengthNm, supportId: "pilot-pixel-1", observedAt: at, unit: "reflectance-0-1",
    reflectance: { lower, upper }, quality: "clear", partial: false,
    calibrationDigest: `sha256:${"a".repeat(64)}`, sourceObservationIds: ["obs-pilot-spectral-band"],
  })
  return {
    contract: "sensing.spectral-indices.request.v1", tenantId, assessmentId: "pilot-spectral-indices",
    frame: "pilot-co-registered-grid", capturedAt: at,
    inputObservationIds: ["obs-pilot-spectral-sample", "obs-pilot-spectral-band"],
    indices: ["NDVI", "NDWI", "NBR"], minimumDenominator: 1e-9,
    samples: [{
      id: "pilot-pixel-1", supportId: "pilot-pixel-1", sourceObservationIds: ["obs-pilot-spectral-sample"],
      bands: {
        N: band("B08", 0.6, 0.8, { lower: 800, upper: 900 }),
        R: band("B04", 0.2, 0.3, { lower: 640, upper: 670 }),
        G: band("B03", 0.4, 0.5, { lower: 530, upper: 570 }),
      },
    }],
  }
}

function geodeticPayload(): GeodeticCoordinatesRequest {
  return {
    contract: "spatial.geodetic-coordinates.request.v1", tenantId, projectionId: "pilot-geodesy",
    inputObservationIds: ["obs-pilot-origin", "obs-pilot-geodetic-point"],
    datum: { ellipsoid: "WGS84", heightReference: "ellipsoidal", realization: null, coordinateEpoch: null },
    origin: { id: "pilot-origin", latitudeDegrees: 0, longitudeDegrees: 0, ellipsoidalHeightM: 0, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-origin"] },
    samples: [
      { id: "pilot-height-point", latitudeDegrees: 0, longitudeDegrees: 0, ellipsoidalHeightM: 10, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-geodetic-point"] },
      { id: "pilot-unknown-height", latitudeDegrees: 0, longitudeDegrees: 0, ellipsoidalHeightM: null, partial: true, conflictsWith: [], sourceObservationIds: ["obs-pilot-geodetic-point"] },
    ],
  }
}

function spatialPayload(): SpatialEstimationRequest {
  return {
    contract: "spatial.ordinary-kriging.request.v1", tenantId, estimationId: "pilot-spatial-estimate", snapshotAt: at,
    frame: "pilot-yard-metric", coordinateSystem: "local-cartesian-2d", coordinateUnit: "m", valueUnit: "hour",
    inputObservationIds: ["obs-pilot-kriging-model", "obs-pilot-kriging-a", "obs-pilot-kriging-b", "obs-pilot-kriging-target"],
    model: { id: "pilot-exponential", covariance: "exponential", processVariance: 4, correlationLengthM: 10, sourceObservationIds: ["obs-pilot-kriging-model"] },
    observations: [
      { id: "pilot-reading-a", positionM: [0, 0], value: 2, noiseVariance: 0, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-kriging-a"] },
      { id: "pilot-reading-b", positionM: [20, 0], value: 6, noiseVariance: 0, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-kriging-b"] },
    ],
    targets: [
      { id: "pilot-midpoint", positionM: [10, 0], sourceObservationIds: ["obs-pilot-kriging-target"] },
      { id: "pilot-outside", positionM: [1000, 0], sourceObservationIds: ["obs-pilot-kriging-target"] },
    ],
    neighborhood: { radiusM: 30, minNeighbors: 2, maxNeighbors: 2 },
  }
}
