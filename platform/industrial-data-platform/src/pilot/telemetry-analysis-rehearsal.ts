import type { PilotRehearsalCase } from "./rehearsal"

export function telemetryAnalysisRehearsalCases(): PilotRehearsalCase[] {
  const source = "obs-pilot-telemetry-sample", traceId = "1".repeat(32)
  const common = { sourceObservationId: source, service: "pilot-ingestion", receivedAt: "2026-10-27T12:00:10.000Z", partial: false, conflictsWith: [] }
  const data = {
    window: { startAt: "2026-10-27T12:00:00.000Z", endAt: "2026-10-27T12:01:00.000Z", asOf: "2026-10-27T12:01:01.000Z" },
    collection: { complete: false, truncated: false, expectedServices: ["pilot-ingestion"], sourceObservationIds: [source] },
    policy: { minimumSampleCount: 2, maxErrorRatio: 0.1, maxLogP95DurationMs: 150, maxQueueDepth: 10 },
    records: [
      { ...common, id: "pilot-log-success", kind: "LOG", observedAt: "2026-10-27T12:00:01.000Z", value: { severity: "INFO", outcome: "SUCCESS", durationMs: 100, traceId } },
      { ...common, id: "pilot-log-failure", kind: "LOG", observedAt: "2026-10-27T12:00:02.000Z", value: { severity: "ERROR", outcome: "FAILURE", durationMs: 200, traceId } },
      { ...common, id: "pilot-queue-depth", kind: "METRIC", observedAt: "2026-10-27T12:00:03.000Z", value: { name: "queue-depth", unit: "count", temporality: "GAUGE", value: 12, intervalStartAt: null } },
      { ...common, id: "pilot-span", kind: "SPAN", observedAt: "2026-10-27T12:00:04.000Z", value: { traceId, spanId: "2".repeat(16), parentSpanId: null, operation: "pilot-retain", status: "ERROR", durationMs: 75 } },
    ],
  }
  return ["telemetry.normalize-events", "telemetry.window-assess"].map((id) => ({ transformationId: id, outputKind: "artifact", payload: { contract: `${id}.request.v1`, tenantId: "pilot-huron-south", operationId: "pilot-telemetry", inputObservationIds: [source], data: structuredClone(data) } }))
}
