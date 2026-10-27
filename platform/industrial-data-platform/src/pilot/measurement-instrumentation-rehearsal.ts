import type { PilotRehearsalCase } from "./rehearsal"
import type { MeasurementInstrumentationRequest } from "../scientific/measurement-instrumentation"

/** Deterministic synthetic inputs; named references do not establish measurement support. */
export function measurementInstrumentationRehearsalCases(): PilotRehearsalCase[] {
  const source = { sourceObservationIds: ["obs-pilot-measurement-chain"], partial: false, conflictsWith: [] }
  const base = { tenantId: "pilot-huron-south", inputObservationIds: [...source.sourceObservationIds], source }
  const requests: [string, MeasurementInstrumentationRequest][] = [
    ["measurement.clock-affine", { ...base, operationId: "pilot-clock-affine", contract: "measurement.clock-affine.request.v1", model: { sourceClock: "clock-yard-counter", referenceClock: "clock-pilot-monotonic", deviceOriginS: 10, referenceOriginS: 1000, validDeviceIntervalS: [10, 20] }, jointValues: [12, 2, 1], jointCovariance: [[4, 0.1, 0.2], [0.1, 0.25, 0.05], [0.2, 0.05, 1]] }],
    ["measurement.calibration-affine", { ...base, operationId: "pilot-calibration-affine", contract: "measurement.calibration-affine.request.v1", profile: { profileId: "profile-pilot-loadcell-v1", sensorId: "sensor-pilot-loadcell", quantity: "mass", inputUnit: "count", outputUnit: "kg", validAcquisitionIntervalS: [0, 100], indicatedRange: [0, 10], gain: 2, offset: 1, coefficientCovariance: [[0.25, 0.05], [0.05, 1]] }, acquisitionTimeS: 20, sensorId: "sensor-pilot-loadcell", quantity: "mass", inputUnit: "count", outputUnit: "kg", rawValue: 3, jointValues: [3, 2, 1], jointCovariance: [[4, 0.1, 0.2], [0.1, 0.25, 0.05], [0.2, 0.05, 1]] }],
    ["measurement.streaming-linear", { ...base, operationId: "pilot-streaming-linear", contract: "measurement.streaming-linear.request.v1", clock: "clock-pilot-monotonic", frame: "frame-pilot-loadcell", unit: "kg", startS: 0, periodS: 1, receivedByS: 5, decisionTimeS: 6, maximumLatencyS: 2, samples: [2, 4, 6, 8].map((value, index) => ({ timeS: index, arrivalS: index + 1, value })), jointCovariance: [[1, 0.5, 0.5, 0.5], [0.5, 1, 0.5, 0.5], [0.5, 0.5, 1, 0.5], [0.5, 0.5, 0.5, 1]], features: [{ id: "mean", coefficients: [0.25, 0.25, 0.25, 0.25] }, { id: "last-minus-first", coefficients: [-1, 0, 0, 1] }] }],
    ["measurement.reservoir-linear", { ...base, operationId: "pilot-reservoir-linear", contract: "measurement.reservoir-linear.request.v1", clock: "clock-pilot-monotonic", sampleTimeS: 10, arrivalTimeS: 11, unit: "kg", reservoirIds: ["reservoir-port-0", "reservoir-port-1"], priorValues: [40, 60], measurementValues: [44, 58], jointCovariance: [[4, 0, 2, 0], [0, 9, 0, 3], [2, 0, 4, 0], [0, 3, 0, 9]] }],
  ]
  return requests.map(([transformationId, payload]) => ({ transformationId, payload: structuredClone(payload), outputKind: "artifact" }))
}
