import type { PilotRehearsalCase } from "./rehearsal"

/** Deterministic synthetic inputs exercise actual local kernels, never physical field fitness. */
export function buildEstimationInstrumentationRehearsal(): PilotRehearsalCase[] {
  const coordinates = { frame: "pilot-local-state", names: ["position", "velocity"], units: ["m", "m/s"] }
  const base = (id: string, sources = ["obs-pilot-estimation-source"]) => ({ contract: `${id}.request.v1`, tenantId: "pilot-huron-south", modelId: "pilot-linear-model", inputObservationIds: sources, coordinates })
  return [
    { transformationId: "estimation.linear-gaussian", outputKind: "artifact", payload: {
      ...base("estimation.linear-gaussian"), prior: { mean: [0, 1], covariance: [[2, 1], [1, 2]], time: 0, clockFrame: "pilot-elapsed-seconds" },
      transition: [[1, 1], [0, 1]], processCovariance: [[0, 0], [0, 0]], predictionTime: 1,
      measurement: { values: [5], covariance: [[2]], time: 1, clockFrame: "pilot-elapsed-seconds", coordinates: { frame: "pilot-position-sensor", names: ["position"], units: ["m"] } },
      observationMatrix: [[1, 0]], noisePolicy: "declared-independent",
    } },
    { transformationId: "estimation.residual-replay", outputKind: "artifact", payload: {
      ...base("estimation.residual-replay"), scope: "declared-reference-residuals-only", absoluteTolerance: 1e-10, relativeTolerance: 1e-10,
      samples: [
        { id: "pilot-residual-0", time: 0, estimate: [2, 3], reference: [1, 1], covariance: [[2, 1], [1, 2]], claimedResidual: [1, 2] },
        { id: "pilot-residual-gap", time: 1, estimate: [3, 4], reference: null, covariance: null, claimedResidual: null },
      ],
    } },
    { transformationId: "estimation.observability", outputKind: "artifact", payload: {
      ...base("estimation.observability"), transition: [[1, 1], [0, 1]], observationMatrix: [[1, 0]], horizon: 2, stateScales: [1, 1], rankRelativeTolerance: 1e-10,
    } },
    { transformationId: "estimation.linear-fit", outputKind: "artifact", payload: {
      ...base("estimation.linear-fit", ["obs-pilot-fit-training", "obs-pilot-fit-holdout"]), coordinates: { frame: "pilot-scalar-state", names: ["x"], units: ["m"] },
      inputCoordinates: { frame: "pilot-input", names: ["u"], units: ["1"] }, clockFrame: "pilot-elapsed-seconds", sampleInterval: 1, conditionLimit: 100,
      training: { states: [[0], [2], [1], [4.5]], inputs: [[1], [0], [2]], times: [0, 1, 2, 3], sampleIds: ["pilot-train-0", "pilot-train-1", "pilot-train-2", "pilot-train-3"], sourceObservationIds: ["obs-pilot-fit-training"] },
      holdout: { states: [[1], [2.5], [1.25]], inputs: [[1], [0]], times: [10, 11, 12], sampleIds: ["pilot-holdout-0", "pilot-holdout-1", "pilot-holdout-2"], sourceObservationIds: ["obs-pilot-fit-holdout"] },
    } },
    { transformationId: "instrumentation.innovation-monitor", outputKind: "artifact", payload: {
      ...base("instrumentation.innovation-monitor"), residual: [1, 2], covariance: [[2, 1], [1, 2]], nisThreshold: 2,
      cusum: { value: 2, drift: 0.5, threshold: 3, positive: 1.5, negative: 0, sampleCount: 3, resetOnAlarm: true },
    } },
    { transformationId: "instrumentation.sensor-information", outputKind: "artifact", payload: {
      ...base("instrumentation.sensor-information"), priorCovariance: [[1, 0], [0, 1]], noisePolicy: "declared-independent-of-prior", criterion: "logdet-information-gain",
      candidates: [
        { id: "pilot-noisy", observationMatrix: [[1, 0]], noiseCovariance: [[4]] },
        { id: "pilot-precise", observationMatrix: [[1, 0]], noiseCovariance: [[1]] },
      ],
    } },
  ]
}
