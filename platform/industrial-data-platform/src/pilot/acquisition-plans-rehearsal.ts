import { hashCanonical } from "../foundation/canonical"
import { acquisitionCheckpointDigest, acquisitionPlanBindingDigest, acquisitionRunReceiptDigest, type AcquisitionCheckpointCandidate, type AcquisitionPlan, type AcquisitionPlanRequest, type AcquisitionRunReceipt } from "./acquisition-plans"
import type { PilotRehearsalCase } from "./rehearsal"

/** Synthetic source/configuration/custody declarations. These fixtures contact no provider or storage. */
export function acquisitionPlanRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south"
  const plan: AcquisitionPlan = {
    planId: "pilot-usgs-revisions", enabled: true, sourceEnabled: true, mode: "incremental", intervalSeconds: 3600,
    source: { sourceId: "pilot-usgs-earthquakes", adapterId: "pilot-usgs-geojson", adapterVersion: "pilot-usgs-geojson.v1", configurationDigest: `sha256:${hashCanonical({ synthetic: true, source: "usgs" })}`,
      parameters: { startTime: "2026-10-01", endTime: "2026-10-27", minimumMagnitude: 4 } },
    cursorPolicy: { kind: "source-revision-time", parameterName: "updatedafter", lookbackSeconds: 3600 }, sourceObservationIds: ["obs-pilot-acquisition-plan"],
  }
  const bindingDigest = acquisitionPlanBindingDigest(plan)
  const seed = { contract: "acquisition.checkpoint-candidate.v1" as const, tenantId, planId: plan.planId, bindingDigest, sequence: 1,
    position: "2026-10-26T12:00:00.000Z", lastSucceededAt: "2026-10-26T12:30:00.000Z", previousCheckpointDigest: null, runId: "pilot-acquisition-seed-run", runReceiptDigest: `sha256:${hashCanonical({ syntheticSeed: true })}`,
    retentionSupport: "UNVERIFIED_DECLARATION" as const, storageRetentionVerified: false as const, globalCheckpointHeadVerified: false as const,
    standing: "UNADMITTED" as const, authoritative: false as const, sourceLinkage: "DECLARED_REFERENCES" as const, measurementSupportEstablished: false as const, executionAuthorized: false as const }
  const prior: AcquisitionCheckpointCandidate = { ...seed, contentDigest: acquisitionCheckpointDigest(seed) }
  const base: AcquisitionPlanRequest = { contract: "acquisition.plan-assess.request.v1", tenantId, assessmentId: "pilot-plan-due-review", now: "2026-10-27T12:00:00.000Z",
    inputObservationIds: ["obs-pilot-acquisition-plan", "obs-pilot-acquisition-prior"], plan,
    priorCheckpoint: { value: prior, expectedDigest: prior.contentDigest, sourceObservationIds: ["obs-pilot-acquisition-prior"] } }
  const runBody = {
    runId: "pilot-acquisition-run-2", planId: plan.planId, bindingDigest, baseCheckpointDigest: prior.contentDigest,
    startedAt: "2026-10-27T11:58:00.000Z", finishedAt: "2026-10-27T11:59:00.000Z", status: "ACQUIRED" as const,
    complete: true, listingComplete: true, retention: "DECLARED_DURABLE" as const, retainedReceiptDigest: `sha256:${hashCanonical({ syntheticRetainedRun: true })}`,
    previousPosition: prior.position, nextPosition: "2026-10-27T11:57:00.000Z", positionRelation: "ADVANCE" as const,
    items: [{ artifactId: "pilot-usgs-event-001", versionId: "pilot-usgs-event-001-revision-2", rawDigest: `sha256:${"b".repeat(64)}`, retainedDigest: `sha256:${"c".repeat(64)}`, status: "ACQUIRED" as const, sourceObservationIds: ["obs-pilot-acquisition-raw"] }],
    sourceObservationIds: ["obs-pilot-acquisition-run"], conflictsWith: [],
  }
  const run: AcquisitionRunReceipt = { ...runBody, contentDigest: acquisitionRunReceiptDigest(runBody) }
  const transition: AcquisitionPlanRequest = { ...structuredClone(base), contract: "acquisition.checkpoint-transition.request.v1", assessmentId: "pilot-checkpoint-review",
    inputObservationIds: [...base.inputObservationIds, "obs-pilot-acquisition-run", "obs-pilot-acquisition-raw"], run }
  return [
    { transformationId: "acquisition.plan-assess", outputKind: "artifact", payload: structuredClone(base) },
    { transformationId: "acquisition.checkpoint-transition", outputKind: "artifact", payload: transition },
  ]
}
