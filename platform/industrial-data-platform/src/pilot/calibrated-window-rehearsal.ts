import type { PilotRehearsalCase } from "./rehearsal"
import type { CalibratedWindowRequest } from "../scientific/calibrated-window"

/** Synthetic two-sample fixture: independent variance1 and one shared offset variance9. */
export function calibratedWindowRehearsalCases(tenantId = "pilot-huron-south"): PilotRehearsalCase[] {
  const refs = ["obs-pilot-calibrated-window"], matrix = Array.from({ length: 8 }, () => Array<number>(8).fill(0))
  matrix[4][4] = matrix[5][5] = 1; matrix[7][7] = 9
  const request: CalibratedWindowRequest = {
    contract: "measurement.calibrated-window.request.v1", tenantId, operationId: "pilot-calibrated-window",
    inputObservationIds: [...refs], source: { sourceObservationIds: [...refs], partial: false, conflictsWith: [] },
    sensorId: "loadcell-synthetic", quantity: "mass", frame: "frame-yard-loadcell", inputUnit: "count", outputUnit: "kg",
    clock: { modelId: "clock-affine-synthetic", sourceClock: "clock-device", referenceClock: "clock-monotonic", deviceOriginS: 0, referenceOriginS: 0, skew: 1, offsetS: 0, validDeviceIntervalS: [-1, 10], parameterCovariance: [[0, 0], [0, 0]] },
    calibration: { profileId: "calibration-synthetic", sensorId: "loadcell-synthetic", quantity: "mass", inputUnit: "count", outputUnit: "kg", gain: 1, offset: 0, coefficientCovariance: [[0, 0], [0, 9]], validReferenceIntervalS: [-1, 10], indicatedRange: [0, 10] },
    samples: [2, 4].map((value, i) => ({ id: `sample-${i}`, sourceObservationId: refs[0], deviceTimeS: i, arrivalReferenceS: i + 1, rawValue: value, indicatedValue: value })),
    joint: { order: ["device-time:sample-0", "device-time:sample-1", "clock-skew", "clock-offset", "indicated:sample-0", "indicated:sample-1", "calibration-gain", "calibration-offset"], units: ["s", "s", "1", "s", "count", "count", "kg/count", "kg"], matrix, policy: "DECLARED_FULL_JOINT", sourceObservationIds: [...refs] },
    window: { startS: 0, periodS: 1, receivedByS: 3, decisionTimeS: 4, maximumLatencyS: 2, timePolicy: "NOMINAL_GRID_STATIONARY_HOLD" },
    features: [{ id: "mean", coefficients: [0.5, 0.5] }],
  }
  return [{ transformationId: "measurement.calibrated-window", payload: request, outputKind: "artifact" }]
}
