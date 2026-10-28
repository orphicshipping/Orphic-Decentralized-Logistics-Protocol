import { FoundationError, hashCanonical } from "../foundation/canonical"

export type GateStatus = "UNRESOLVED" | "PASS" | "FAIL"
export type ExecutionOutcome = "NOT_STARTED" | "RUNNING" | "SUCCEEDED" | "PARTIAL" | "FAILED" | "TIMED_OUT"
export type CapabilityAssessment = {
  contract: "capability.assessment.v1"
  bindingDigest: string
  sourceRights: GateStatus
  support: GateStatus
  runtimeBudget: GateStatus
  execution: ExecutionOutcome
  independentValidation: GateStatus
  domainQualification: GateStatus
  retention: GateStatus
  evidenceDigests: Record<string, string>
  admission: "UNADMITTED"
  physicalAuthorization: "EXTERNAL_AUTHORITY_REQUIRED"
}
export type AssessmentEvent =
  | { type: "SOURCE_RIGHTS" | "SUPPORT" | "RUNTIME_BUDGET" | "RETENTION" | "DOMAIN_QUALIFICATION"; status: Exclude<GateStatus, "UNRESOLVED">; evidenceDigest: string }
  | { type: "EXECUTION"; outcome: "RUNNING" }
  | { type: "EXECUTION"; outcome: "SUCCEEDED" | "PARTIAL" | "FAILED" | "TIMED_OUT"; evidenceDigest: string }
  | { type: "INDEPENDENT_VALIDATION"; status: Exclude<GateStatus, "UNRESOLVED">; evidenceDigest: string; validatorId: string; implementationId: string; bindingDigest: string }

/** Pure assessment, not a new evidence store or an approval authority. Only trusted owner adapters may supply evidence events. */
export function newCapabilityAssessment(bindingDigest: string): CapabilityAssessment {
  digest(bindingDigest)
  return { contract: "capability.assessment.v1", bindingDigest, sourceRights: "UNRESOLVED", support: "UNRESOLVED", runtimeBudget: "UNRESOLVED",
    execution: "NOT_STARTED", independentValidation: "UNRESOLVED", domainQualification: "UNRESOLVED", retention: "UNRESOLVED", evidenceDigests: {}, admission: "UNADMITTED", physicalAuthorization: "EXTERNAL_AUTHORITY_REQUIRED" }
}

export function transitionCapabilityAssessment(prior: CapabilityAssessment, event: AssessmentEvent): CapabilityAssessment {
  const next = structuredClone(prior)
  if (event.type === "EXECUTION") {
    const allowed = prior.execution === "NOT_STARTED" ? ["RUNNING"] : prior.execution === "RUNNING" ? ["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT"] : []
    if (!allowed.includes(event.outcome) || (event.outcome === "RUNNING" && (prior.support !== "PASS" || prior.runtimeBudget !== "PASS"))) {
      fail("transition", "Execution requires checked engineering support and runtime budget; terminal outcomes cannot be overwritten.")
    }
    next.execution = event.outcome
    if (event.outcome !== "RUNNING") { digest(event.evidenceDigest); next.evidenceDigests.EXECUTION = event.evidenceDigest }
  } else {
    digest(event.evidenceDigest)
    next.evidenceDigests[event.type] = event.evidenceDigest
    if (event.type === "INDEPENDENT_VALIDATION") {
      if (event.bindingDigest !== prior.bindingDigest || !event.validatorId || event.validatorId === event.implementationId
        || !["SUCCEEDED", "PARTIAL"].includes(prior.execution)) fail("independence", "Independent evidence must bind this completed implementation and a distinct validator identity.")
      next.independentValidation = event.status
    } else if (event.type === "SOURCE_RIGHTS") next.sourceRights = event.status
    else if (event.type === "SUPPORT") next.support = event.status
    else if (event.type === "RUNTIME_BUDGET") next.runtimeBudget = event.status
    else if (event.type === "DOMAIN_QUALIFICATION") next.domainQualification = event.status
    else if (event.type === "RETENTION") {
      if (!["SUCCEEDED", "PARTIAL", "FAILED", "TIMED_OUT"].includes(prior.execution)) fail("transition", "Retention assessment requires an explicit terminal execution outcome.")
      next.retention = event.status
    }
  }
  return next
}

export function capabilityGateDecisions(assessment: CapabilityAssessment) {
  return {
    engineeringRehearsalEligible: assessment.support === "PASS" && assessment.runtimeBudget === "PASS",
    operationalUseEligible: assessment.sourceRights === "PASS" && assessment.support === "PASS" && assessment.runtimeBudget === "PASS"
      && assessment.execution === "SUCCEEDED" && assessment.independentValidation === "PASS" && assessment.domainQualification === "PASS" && assessment.retention === "PASS",
    admission: "UNADMITTED", physicalActionAuthorized: false, physicalAuthorization: "EXTERNAL_AUTHORITY_REQUIRED",
    assessmentDigest: hashCanonical(assessment),
  } as const
}

export function denyCapabilityPhysicalAction(): never {
  fail("physical-authority", "Capability execution and validation cannot authorize a booking, dispatch, actuator, GPU workload or other physical action; the existing external authority must decide.")
}

function digest(value: unknown): void {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("evidence", "Gate evidence requires an exact SHA-256 identity; a label cannot establish qualification.")
}
function fail(code: string, message: string): never { throw new FoundationError(`capability-${code}`, message, 409) }
