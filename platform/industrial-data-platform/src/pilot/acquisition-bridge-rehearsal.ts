import type { PilotRehearsalCase } from "./rehearsal"
import type { AcquisitionInstrumentBatchRequest, AcquisitionIntentMatchRequest } from "../scientific/acquisition-bridge"

export function acquisitionBridgeRehearsalCases(): PilotRehearsalCase[] {
  const sources = ["obs-pilot-acquisition-intent", "obs-pilot-acquisition-capability"]
  const match: AcquisitionIntentMatchRequest = {
    contract: "acquisition.intent-match.request.v1", tenantId: "pilot-huron-south", assessmentId: "pilot-intent-capability-match", inputObservationIds: [...sources],
    intent: { id: "pilot-water-level-intent", subjectNaturalKey: "station:synthetic-yard", subjectKind: "monitoring_station", property: "water_level", role: "OBSERVED", targetContext: { datum: "MLLW", unit: "m" }, partial: false, sourceObservationIds: [sources[0]!] },
    sources: [{ id: "source-pilot-retained-water", enabled: true, properties: ["water_level"], subjectKinds: ["monitoring_station"], roles: ["OBSERVED"], contextKeys: ["datum", "unit"], allowedParameters: ["datum", "units", "station"], requiredParameters: ["datum", "units", "station"], fixedParameters: { station: "synthetic-yard" }, contextParameterMap: { datum: "datum", unit: "units" }, partial: false, sourceObservationIds: [sources[1]!] }],
  }
  const batchSources = ["obs-pilot-acquisition-batch-declaration", "obs-pilot-acquisition-scalar-window"]
  const batch: AcquisitionInstrumentBatchRequest = {
    contract: "acquisition.instrument-batch.request.v1", tenantId: "pilot-huron-south", batchId: "pilot-retained-telemetry-batch", inputObservationIds: [...batchSources],
    declarationSourceObservationIds: [batchSources[0]!], sourceArtifactRefs: ["source-artifact:synthetic-window"], admissionRef: "source-correspondence:declared-only", calibrationRefs: [],
    observedAt: "2026-10-27T12:00:00Z", receivedAt: "2026-10-27T12:00:04Z", clockBasis: "caller-declared UTC", supportInterval: { start: "2026-10-27T12:00:00Z", end: "2026-10-27T12:00:03Z" },
    frame: { id: "frame:scalar-water-level", semantics: "feature_space", basis: ["sample-at-0s", "sample-at-1s", "sample-at-2s"], evaluationPoint: null },
    components: [0, 1, 2].map((i) => ({ name: `water-level-${i}`, value: i + 1, unit: "m", absenceReason: null, sourceObservationIds: [batchSources[1]!] })),
    covariance: { status: "reported", matrix: [[1, 0.5, 0], [0.5, 4, 0.25], [0, 0.25, 9]], method: "supplied synthetic joint covariance", sourceRefs: ["source-artifact:synthetic-window"], calibrationRefs: [], crosscovPolicy: "declared" },
    telemetry: { channelId: "water-level", sampleTimes: [0, 1, 2], receivedTimes: [0.5, 1.5, 2.5], epoch: "2026-10-27T12:00:00Z", clockMappingRef: "clock-map:declared-identity", frameMappingRef: "frame-map:declared-identity", crosscovPolicy: "declared" },
    partial: true, assumptions: ["Synthetic retained scalar samples only; times, mappings and covariance are declarations, not authenticated physical measurements."],
  }
  const cases: PilotRehearsalCase[] = [{ transformationId: "acquisition.intent-match", outputKind: "artifact", payload: match }, { transformationId: "acquisition.instrument-batch", outputKind: "artifact", payload: batch }]
  return cases.map((item) => structuredClone(item))
}
