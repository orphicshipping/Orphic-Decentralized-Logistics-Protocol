import type { PilotRehearsalCase } from "./rehearsal"

export function dynamicsReferenceRehearsalCases(): PilotRehearsalCase[] {
  const shared = { tenantId: "pilot-huron-south", operationId: "pilot-dynamics", frame: "pilot-declared-model", partial: false, inputObservationIds: ["obs-pilot-dynamics"], sourceObservationIds: ["obs-pilot-dynamics"] }
  return [
    { transformationId: "simulation.oscillator", outputKind: "artifact", payload: { ...structuredClone(shared), contract: "simulation.oscillator.request.v1", data: { massKg: 1, omega0RadPerSecond: 2, gammaPerSecond: 0, initialState: [1, 0], durationSeconds: Math.PI, sampleCount: 4, initialCovariance: { matrix: [[4, 1], [1, 9]], basis: "assumed", note: "Synthetic correlated initial-state distribution; no calibration." } } } },
    { transformationId: "geometry.curvature-transfer", outputKind: "artifact", payload: { ...structuredClone(shared), contract: "geometry.curvature-transfer.request.v1", data: { arclength: [0, 0.1, 0.2, 0.3], gaussianCurvature: 1, units: { length: "m", angle: "radian" }, initialPerturbation: [0.01, 0.001], startingCovariance: { matrix: [[0.01, 0.002], [0.002, 0.02]], basis: "assumed", note: "Supplied synthetic lateral-heading distribution." }, relativeTolerance: 0.001 } } },
  ]
}
