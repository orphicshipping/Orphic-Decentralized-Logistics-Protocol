import type { SourceCorroborationRequest } from "../logistics/source-corroboration"

/** Synthetic declared support only; no captured provider data or cause claim. */
export function sourceCorroborationRehearsalCases() {
  const at = "2026-10-28T12:00:00.000Z"
  const payload: SourceCorroborationRequest = {
    contract: "evidence.source-corroboration.request.v1", tenantId: "pilot-huron-south", assessmentId: "pilot-declared-source-cross-check",
    asOf: at, inputObservationIds: ["obs-pilot-independent-source", "obs-pilot-source-family"],
    data: {
      maxAgeSeconds: 3600,
      lineage: [
        { id: "origin-a", upstreamIds: [], upstreamComplete: true, sourceObservationIds: ["obs-pilot-source-family"] },
        { id: "mirror-a", upstreamIds: ["origin-a"], upstreamComplete: true, sourceObservationIds: ["obs-pilot-source-family"] },
        { id: "origin-b", upstreamIds: [], upstreamComplete: true, sourceObservationIds: ["obs-pilot-independent-source"] },
      ],
      observations: [
        { id: "reading-a", lineageNodeId: "origin-a", kind: "DIRECT", quantity: "synthetic-ice-fraction", unit: "fraction", asset: { kind: "REGION", id: "synthetic-grid-cell" }, frame: "synthetic-declared-grid", spatialSupport: "cell-1", interval: { startAt: at, endAt: at }, availableAt: at, value: { lower: 0.2, upper: 0.3 }, partial: true, conflictsWith: [], sourceObservationIds: ["obs-pilot-source-family"] },
        { id: "reading-mirror", lineageNodeId: "mirror-a", kind: "DIRECT", quantity: "synthetic-ice-fraction", unit: "fraction", asset: { kind: "REGION", id: "synthetic-grid-cell" }, frame: "synthetic-declared-grid", spatialSupport: "cell-1", interval: { startAt: at, endAt: at }, availableAt: at, value: { lower: 0.2, upper: 0.3 }, partial: true, conflictsWith: [], sourceObservationIds: ["obs-pilot-source-family"] },
        { id: "reading-b", lineageNodeId: "origin-b", kind: "DIRECT", quantity: "synthetic-ice-fraction", unit: "fraction", asset: { kind: "REGION", id: "synthetic-grid-cell" }, frame: "synthetic-declared-grid", spatialSupport: "cell-1", interval: { startAt: at, endAt: at }, availableAt: at, value: { lower: 0.7, upper: 0.8 }, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-independent-source"] },
      ],
    },
  }
  return [{ transformationId: "evidence.source-corroboration", outputKind: "artifact" as const, payload }]
}
