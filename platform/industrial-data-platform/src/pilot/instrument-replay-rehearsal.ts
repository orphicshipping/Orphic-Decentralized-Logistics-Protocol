import { hashCanonical } from "../foundation/canonical"
import { projectCrsCoordinates, type CrsProjectionRequest } from "../scientific/crs-projection"
import { retainedComputeResultDigest } from "./governed-compute"
import { createReplayOriginalSummary, type InstrumentReplayRequest } from "./instrument-replay"
import type { PilotRehearsalCase } from "./rehearsal"

/** Synthetic retained original and declared current software snapshot; no historical execution is invented. */
export function instrumentReplayRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south"
  const originalInput: CrsProjectionRequest = {
    contract: "spatial.crs-project.request.v1", tenantId, projectionId: "pilot-replay-projection", sourceCrs: "OGC:CRS84", targetCrs: "EPSG:3857",
    inputObservationIds: ["obs-pilot-replay-source"], samples: [{ id: "pilot-replay-point", coordinates: [10, 45], partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-replay-source"] }],
  }
  const retainedResult = { jobId: "pilot-replay-original-job", contractId: "spatial.crs-project", contractVersion: "spatial.crs-project.v1",
    imageDigest: `sha256:${"1".repeat(64)}`, admission: "UNADMITTED" as const, value: projectCrsCoordinates(originalInput) }
  const payload: InstrumentReplayRequest = {
    contract: "instrumentation.replay-check.request.v1", tenantId, invocationId: "pilot-replay-fresh-invocation",
    inputObservationIds: ["obs-pilot-replay-source", "obs-pilot-replay-original-request", "obs-pilot-replay-original-result"],
    original: { jobId: retainedResult.jobId, resultDigest: retainedComputeResultDigest(retainedResult),
      requestObservationId: "obs-pilot-replay-original-request", resultObservationId: "obs-pilot-replay-original-result",
      payload: originalInput as unknown as Record<string, unknown>, summary: createReplayOriginalSummary(retainedResult, originalInput as unknown as Record<string, unknown>) },
    currentSoftwareBinding: { contractId: "spatial.crs-project", contractVersion: "spatial.crs-project.v1", sourceDigest: hashCanonical({ syntheticCurrentBinding: "spatial.crs-project.v1" }), imageDigest: null, libraries: { node: "22.23.4", proj4: "2.22.0" } },
  }
  return [{ transformationId: "instrumentation.replay-check", outputKind: "artifact", payload }]
}
