import type { CalibrationAffineRequest } from "../../src/scientific/measurement-instrumentation"
import { measurementInstrumentationRehearsalCases } from "../../src/pilot/measurement-instrumentation-rehearsal"
import type { MassWorkflowDefinition, WorkflowReference } from "../../src/pilot/durable-workflow"

export function massWorkflowFixture(tenantId="tenant-workflow", sourceEvidence:WorkflowReference[]=[{observationId:"obs-workflow-source",observationDigest:`sha256:${"a".repeat(64)}`}],planId="synthetic-loadcell-mass"):MassWorkflowDefinition {
  const calibration=structuredClone(measurementInstrumentationRehearsalCases().find(item=>item.transformationId==="measurement.calibration-affine")!.payload) as unknown as CalibrationAffineRequest
  calibration.tenantId=tenantId;calibration.inputObservationIds=sourceEvidence.map(ref=>ref.observationId);calibration.source={sourceObservationIds:[...calibration.inputObservationIds],partial:false,conflictsWith:[]}
  const semantics={quantity:"mass",unit:"kg",frame:"frame-loadcell-mass",clock:"clock-yard-elapsed",timeS:20}
  return {contract:"pilot.durable-workflow-definition.v1",workflow:"calibrated-mass.v1",planId,enabled:false,controllerServiceId:"workflow-controller",calibration,
    measurementSemantics:{...semantics},model:{id:"model-stationary-mass",version:"fixed-scalar-mass.v1",state:{...semantics},prior:{mean:6,variance:4,timeS:19},processVariance:0,noisePolicy:"declared-independent"},
    bounds:{maxLeaseAttempts:3,maxResumes:2,maxDurationMs:180000},sourceEvidence:structuredClone(sourceEvidence)}
}
