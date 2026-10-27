import type { DomainInstrumentationRequest } from "../scientific/domain-instrumentation"
import type { PilotRehearsalCase } from "./rehearsal"

/** Synthetic declaration-only fixtures; these do not qualify physical facilities or controllers. */
export function domainInstrumentationRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south", at = "2026-10-27T12:00:00.000Z", pin = `sha256:${"a".repeat(64)}`
  const requests: DomainInstrumentationRequest[] = [
    {
      contract: "control.lyapunov-verdict.request.v1", tenantId, assessmentId: "pilot-lyapunov", inputObservationIds: ["obs-pilot-linear-model"],
      mode: "continuous", minimumDecrease: 0.1,
      model: { A: [[-1, 0], [0, -2]], P: [[1, 0], [0, 1]], modelDigest: pin, frame: "pilot-state-frame", partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-linear-model"] },
    },
    {
      contract: "facility.bim-disposition.request.v1", tenantId, assessmentId: "pilot-facility-disposition", asOf: at, maximumAgeSeconds: 3600, toleranceM: 0.01,
      inputObservationIds: ["obs-pilot-facility-design", "obs-pilot-facility-measurement"],
      target: { facilityId: "pilot-yard", entityId: "pilot-gate", quantityId: "width", revisionDigest: pin, frame: "pilot-yard-local", unit: "m", value: { lower: 4, upper: 4 }, sourceObservationIds: ["obs-pilot-facility-design"] },
      evidence: [{ id: "pilot-gate-width", facilityId: "pilot-yard", entityId: "pilot-gate", quantityId: "width", revisionDigest: pin, frame: "pilot-yard-local", unit: "m", value: { lower: 3.995, upper: 4.005 }, observedAt: at, partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-facility-measurement"] }],
    },
    {
      contract: "retrieval.retained-candidate-rank.request.v1", tenantId, assessmentId: "pilot-retained-rank", inputObservationIds: ["obs-pilot-retrieval-query", "obs-pilot-retained-candidate"],
      query: { entityId: "pilot-yard", kind: "facility-measurement", terms: ["gate", "width"], minimumTermMatches: 1, asOf: at, maximumAgeSeconds: 3600, limit: 2, sourceObservationIds: ["obs-pilot-retrieval-query"] },
      candidates: [{ id: "pilot-gate-record", entityId: "pilot-yard", kind: "facility-measurement", contentDigest: pin, recordedAt: at, terms: ["Gate", "width"], partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-retained-candidate"] }],
    },
    {
      contract: "workload.yield-budget.request.v1", tenantId, assessmentId: "pilot-yield-plan", inputObservationIds: ["obs-pilot-workload-budget", "obs-pilot-workload-proposal"],
      budget: { caps: { tokens: 100, computeMillis: 1000 }, previouslySpent: { tokens: 10, computeMillis: 100 }, previouslyReserved: { tokens: 10, computeMillis: 100 }, sourceObservationIds: ["obs-pilot-workload-budget"] },
      proposals: [{ id: "pilot-local-assessment", declaredYield: 2, requested: { tokens: 20, computeMillis: 200 }, actual: { tokens: 15, computeMillis: 150 }, partial: false, sourceObservationIds: ["obs-pilot-workload-proposal"] }],
    },
  ]
  return requests.map((payload) => ({ transformationId: payload.contract.replace(/\.request\.v1$/, ""), outputKind: "artifact", payload }))
}
