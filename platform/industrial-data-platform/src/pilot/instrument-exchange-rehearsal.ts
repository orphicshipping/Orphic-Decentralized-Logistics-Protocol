import type { PilotRehearsalCase } from "./rehearsal"
import type { InspectInstrumentArtifactRequest, MapInstrumentMeasurementRequest } from "../scientific/instrument-exchange"

/** Synthetic foreign exchange bytes; no observation, execution or source authenticity is asserted. */
export function instrumentExchangeRehearsalCases(): PilotRehearsalCase[] {
  const sourceObservationIds = ["obs-pilot-exchange-envelope"]
  const artifact = {
    schema: "notation.instrument.result-artifact.v1", result_id: "result:synthetic-exchange-1", operation_id: "declared.calibration.v1", execution_ref: "execution:synthetic-1",
    input_refs: ["evidence:synthetic-indicated-pair"], model_refs: ["model:synthetic-affine"], calibration_refs: [],
    components: [{ name: "east", value: 1.2, unit: "m" }, { name: "north", value: -0.4, unit: "m" }],
    covariance: { status: "propagated", variables: ["east", "north"], units: ["m", "m"], matrix: [[0.04, 0.01], [0.01, 0.09]], frame: { id: "frame:synthetic-plane", semantics: "intrinsic_physical", basis: ["east", "north"] }, method: "declared synthetic full covariance", source_refs: ["evidence:synthetic-indicated-pair"], calibration_refs: [], numerical_status: "unchecked" },
    applicability: "Synthetic mapping rehearsal only", created_at: "2026-10-27T12:00:01Z",
    computation: { source_revision: "a".repeat(40), source_revision_status: "caller_supplied_unattested", inputs: {}, numerical_result: {} }, verification_refs: [],
  }
  const common = { tenantId: "pilot-huron-south", inputObservationIds: [...sourceObservationIds], sourceObservationIds: [...sourceObservationIds], artifactJson: JSON.stringify(artifact) }
  const inspect: InspectInstrumentArtifactRequest = { ...common, contract: "exchange.inspect-artifact.request.v1", inspectionId: "pilot-exchange-inspection" }
  const map: MapInstrumentMeasurementRequest = {
    ...common, contract: "exchange.map-measurement.request.v1", mappingId: "pilot-exchange-mapping",
    mapping: { profile: "ordered-measurement-covariance.v1", sourceIdentity: artifact.result_id, quantityIds: ["position.east", "position.north"], units: ["m", "m"], frame: "frame:synthetic-plane", basis: JSON.stringify(["east", "north"]), observedAt: "2026-10-27T12:00:00Z", start: "2026-10-27T11:59:59Z", end: "2026-10-27T12:00:01Z", clockBasis: "caller-declared synthetic UTC", calibrationApplicability: "NOT_REQUIRED_BY_DECLARED_MAPPING", partial: true, assumptions: ["Synthetic fixed coordinate components only; reference values are not witnessed measurements."] },
  }
  const cases: PilotRehearsalCase[] = [
    { transformationId: "exchange.inspect-artifact", outputKind: "artifact", payload: inspect },
    { transformationId: "exchange.map-measurement", outputKind: "artifact", payload: map },
  ]
  return cases.map((item) => structuredClone(item))
}
