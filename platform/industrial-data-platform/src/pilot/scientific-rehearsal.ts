import type { TruckReplayRequest } from "../logistics/truck-replay"
import type { GraphifyImportRequest } from "../scientific/graphify-import"
import { frameCalibrationDigest, type FrameCalibration, type FrameTransformRequest } from "../scientific/frame-transform"
import { evidenceTableDigest, type EvidenceTable, type EvidenceTableJoinRequest } from "../scientific/evidence-table"
import type { EnvironmentalExposureRequest } from "../scientific/environmental-exposure"
import type { PilotRehearsalCase } from "./rehearsal"

const tenantId = "pilot-huron-south"
const at = "2026-10-27T12:00:00.000Z"

/** Fixed synthetic inputs exercise library handoff semantics; they do not establish field fitness. */
export function scientificRehearsalCases(): PilotRehearsalCase[] {
  return [
    { transformationId: "simulation.truck-replay", outputKind: "artifact", payload: truckPayload() },
    { transformationId: "graph.import-graphify", outputKind: "artifact", payload: graphPayload() },
    { transformationId: "spatial.frame-transform", outputKind: "artifact", payload: framePayload() },
    { transformationId: "transformation.evidence-table-join", outputKind: "artifact", payload: tablePayload() },
    { transformationId: "environmental.corridor-exposure", outputKind: "artifact", payload: environmentalPayload() },
  ]
}

function environmentalPayload(): EnvironmentalExposureRequest {
  return {
    contract: "environmental.corridor-exposure.request.v1", tenantId, assessmentId: "pilot-environmental-exposure",
    inputObservationIds: ["obs-pilot-grid", "obs-pilot-grid-route", "obs-pilot-grid-cell"],
    grid: {
      contract: "environmental.frozen-grid.v1", modelId: "pilot-synthetic-model", producer: "Oceananigans", producerVersion: "0.116.1",
      codeDigest: `sha256:${"a".repeat(64)}`, configDigest: `sha256:${"b".repeat(64)}`, artifactDigest: `sha256:${"c".repeat(64)}`,
      frame: "pilot-yard-metric", coordinateUnit: "m", valueUnit: "m/s", calendar: "proleptic-gregorian", support: "declared-cell-interval-bounds",
      xEdges: [0, 100], yEdges: [0, 100], timeEdges: [at, "2026-10-27T13:00:00.000Z"], sourceObservationIds: ["obs-pilot-grid"],
      members: [
        { id: "pilot-member-1", cells: [{ mask: "valid", range: { lower: 1, upper: 2 }, sourceObservationIds: ["obs-pilot-grid-cell"] }] },
        { id: "pilot-member-2", cells: [{ mask: "missing", range: null, sourceObservationIds: [] }] },
      ],
    },
    samples: [{ id: "pilot-station-1", frame: "pilot-yard-metric", x: 50, y: 50, startAt: at, endAt: "2026-10-27T12:10:00.000Z", sourceObservationIds: ["obs-pilot-grid-route"] }],
    bounds: { unit: "m/s", minimum: null, maximum: 1.5 },
  }
}

function truckPayload(): TruckReplayRequest {
  return {
    contract: "simulation.truck-replay.request.v1", tenantId, replayId: "pilot-synthetic-truck-replay",
    evidenceMode: "simulated", frame: "pilot-synthetic-longitudinal-metric",
    inputObservationIds: ["obs-pilot-truck-model", "obs-pilot-truck-state"],
    model: {
      reactionTimeSeconds: { lower: 1, upper: 2 }, brakingDecelerationMps2: { lower: 2, upper: 4 },
      clearanceM: { lower: 2, upper: 3 }, sourceObservationIds: ["obs-pilot-truck-model"],
    },
    samples: [{
      id: "pilot-state-1", interval: { start: at, end: "2026-10-27T12:00:00.100Z" },
      egoSpeedMps: { lower: 10, upper: 12 }, leadingSpeedMps: { lower: 4, upper: 6 },
      bumperGapM: { lower: 70, upper: 80 }, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-truck-state"],
    }],
    policy: { maxUnsupportedGapSeconds: 1 },
  }
}

function graphPayload(): GraphifyImportRequest {
  return {
    contract: "graphify.import.request.v1", tenantId, importId: "pilot-graphify-import", namespace: "pilot-corpus",
    inputObservationIds: ["obs-pilot-graphify-export", "obs-pilot-graphify-source"], exportObservationId: "obs-pilot-graphify-export",
    sourceBindings: [{ sourceFile: "corridor.md", sourceObservationIds: ["obs-pilot-graphify-source"] }],
    relationMappings: [{ relation: "contradicts", kind: "conflicts-with", reverse: false }], unknownRelationPolicy: "hold",
    graph: {
      directed: false, multigraph: true, graph: {},
      nodes: [
        { id: "claim-a", label: "Facility opening claim A", file_type: "document", source_file: "corridor.md" },
        { id: "claim-b", label: "Facility opening claim B", file_type: "document", source_file: "corridor.md" },
      ],
      links: [
        { source: "claim-a", target: "claim-b", relation: "contradicts", confidence: "AMBIGUOUS", source_file: "corridor.md" },
        { source: "claim-a", target: "claim-b", relation: "related_to", confidence: "INFERRED", source_file: "corridor.md" },
      ],
    },
  }
}

function framePayload(): FrameTransformRequest {
  const calibration: Omit<FrameCalibration, "contentDigest"> = {
    id: "pilot-cal-sensor-yard", fromFrame: "pilot-sensor", toFrame: "pilot-yard", fromUnit: "m", toUnit: "m",
    rotation: [[0, -1, 0], [1, 0, 0], [0, 0, 1]], translation: [10, 20, 0],
    validFrom: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z",
    sourceObservationIds: ["obs-pilot-frame-calibration"],
  }
  return {
    contract: "spatial.frame-transform.request.v1", tenantId, transformationId: "pilot-frame-chain", capturedAt: at,
    inputObservationIds: ["obs-pilot-frame-calibration", "obs-pilot-frame-points"],
    calibrations: [{ ...calibration, contentDigest: frameCalibrationDigest(calibration) }],
    steps: [{ calibrationId: calibration.id, direction: "forward" }],
    samples: [
      { id: "pilot-point-1", kind: "point", frame: "pilot-sensor", unit: "m", coordinates: [1, 2, 3], covariance: [[1, 0.2, 0], [0.2, 4, 0], [0, 0, 9]], sourceObservationIds: ["obs-pilot-frame-points"] },
      { id: "pilot-point-partial", kind: "point", frame: "pilot-sensor", unit: "m", coordinates: [null, 2, 3], covariance: null, sourceObservationIds: ["obs-pilot-frame-points"] },
    ],
  }
}

function tablePayload(): EvidenceTableJoinRequest {
  const sourceObservationIds = ["obs-pilot-table-export"]
  const cell = (value: string | number | null) => ({ value, sourceObservationIds, absenceReason: value === null ? "not-observed" : null })
  const left: Omit<EvidenceTable, "contentDigest"> = {
    id: "pilot-loads", columns: [{ name: "facility", type: "string", unit: null }, { name: "mass", type: "number", unit: "t" }],
    rows: [{ id: "pilot-load-1", cells: { facility: cell("yard-a"), mass: cell(12) }, sourceObservationIds }],
    partial: false, sourceObservationIds,
  }
  const right: Omit<EvidenceTable, "contentDigest"> = {
    id: "pilot-yards", columns: [{ name: "facility", type: "string", unit: null }, { name: "capacity", type: "number", unit: "t" }],
    rows: [{ id: "pilot-yard-1", cells: { facility: cell("yard-a"), capacity: cell(null) }, sourceObservationIds }],
    partial: true, sourceObservationIds,
  }
  return {
    contract: "transformation.evidence-table.join-request.v1", tenantId, operationId: "pilot-table-join",
    inputObservationIds: sourceObservationIds, left: { ...left, contentDigest: evidenceTableDigest(left) },
    right: { ...right, contentDigest: evidenceTableDigest(right) }, keys: { leftColumn: "facility", rightColumn: "facility" }, nullKeyPolicy: "never-match",
  }
}
