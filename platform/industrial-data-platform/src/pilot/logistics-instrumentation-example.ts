import { buildEstimationInstrumentationRehearsal } from "./estimation-instrumentation-rehearsal"
import { measurementInstrumentationRehearsalCases } from "./measurement-instrumentation-rehearsal"
import type { InvestigationRequest } from "./instrumentation-investigation"

/** Synthetic load-cell -> conditional mass estimate -> innovation check, with explicit data bindings. */
export function logisticsInstrumentationExample(): InvestigationRequest {
  const calibration = structuredClone(measurementInstrumentationRehearsalCases().find((item) => item.transformationId === "measurement.calibration-affine")!.payload) as Record<string, unknown>
  const inputObservationIds = [...calibration.inputObservationIds as string[]]
  const coordinates = { frame: "pilot-loadcell-mass", names: ["mass"], units: ["kg"] }
  const gaussian = structuredClone(buildEstimationInstrumentationRehearsal().find((item) => item.transformationId === "estimation.linear-gaussian")!.payload) as Record<string, unknown>
  Object.assign(gaussian, {
    inputObservationIds: [...inputObservationIds], coordinates,
    prior: { mean: [6], covariance: [[4]], time: 19, clockFrame: "pilot-elapsed-seconds" },
    transition: [[1]], processCovariance: [[0]], predictionTime: 20,
    measurement: { values: [0], covariance: [[1]], time: 20, clockFrame: "pilot-elapsed-seconds", coordinates: structuredClone(coordinates) },
    observationMatrix: [[1]],
  })
  const monitor = structuredClone(buildEstimationInstrumentationRehearsal().find((item) => item.transformationId === "instrumentation.innovation-monitor")!.payload) as Record<string, unknown>
  Object.assign(monitor, { inputObservationIds: [...inputObservationIds], coordinates: structuredClone(coordinates), residual: [0], covariance: [[1]] })
  return {
    contract: "instrumentation.investigate.request.v1", tenantId: "pilot-huron-south", investigationId: "pilot-loadcell-mass-investigation", inputObservationIds,
    steps: [
      { id: "calibrate", transformationId: "measurement.calibration-affine", payload: calibration, bindings: [] },
      { id: "estimate", transformationId: "estimation.linear-gaussian", payload: gaussian, bindings: [
        { fromStep: "calibrate", fromPath: "/result/correctedValue", toPath: "/measurement/values/0", interpretation: "Declared load-cell mass in kg at elapsed second20; synthetic prior and measurement errors explicitly declared independent." },
        { fromStep: "calibrate", fromPath: "/result/correctedCovariance", toPath: "/measurement/covariance", interpretation: "First-order joint calibration variance in kg²; excludes any additional model error." },
      ] },
      { id: "monitor", transformationId: "instrumentation.innovation-monitor", payload: monitor, bindings: [
        { fromStep: "estimate", fromPath: "/result/innovation", toPath: "/residual", interpretation: "Conditional load-cell innovation in kg; no physical fault attribution." },
        { fromStep: "estimate", fromPath: "/result/innovationCovariance", toPath: "/covariance", interpretation: "Full conditional innovation covariance in kg² under the declared fixed model." },
      ] },
    ],
  }
}
