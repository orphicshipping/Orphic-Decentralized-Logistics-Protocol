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

const STAGES = ["INTAKE", "VALIDATION", "REVIEW"] as const
const STAGE_OWNER = { INTAKE: "intake", VALIDATION: "validation", REVIEW: "review" } as const
export type EvidenceStageName = typeof STAGES[number]
export type EvidenceStageLink = { stage: EvidenceStageName; ownerRole: typeof STAGE_OWNER[EvidenceStageName]; ownerId: string; sourceObservationId: string; artifactDigest: string; at: string; scopeId: string }

/** Bind intake, validation and review owners for one named workflow. A pure gate remains unresolved and historical receipts are not relabeled. */
export function linkEvidenceStages(input: { workflowId: string; bindingDigest: string; stages: EvidenceStageLink[]; historicalReceiptDigest: string | null }) {
  digest(input.bindingDigest)
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(input.workflowId)) fail("evidence", "Evidence linkage requires a named workflow.")
  if (input.historicalReceiptDigest !== null) digest(input.historicalReceiptDigest)
  if (!Array.isArray(input.stages) || input.stages.length > STAGES.length) fail("evidence", "Evidence stages must be the bounded intake, validation and review set.")
  const seen = new Set<string>()
  for (const stage of input.stages) {
    if (!STAGES.includes(stage.stage) || stage.ownerRole !== STAGE_OWNER[stage.stage] || seen.has(stage.stage)) fail("evidence", "Each evidence stage must be unique and bound to its own owner.")
    if (![stage.ownerId, stage.sourceObservationId, stage.scopeId].every(value => /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value))) fail("evidence", "Evidence owners, sources and scopes require bounded identities.")
    digest(stage.artifactDigest)
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(stage.at) || new Date(stage.at).toISOString() !== stage.at) fail("evidence", "Evidence stage time must be a canonical UTC instant.")
    seen.add(stage.stage)
  }
  const unresolvedStages = STAGES.filter(stage => !seen.has(stage))
  return {
    contract: "capability.evidence-stage-linkage.v1" as const,
    workflowId: input.workflowId,
    bindingDigest: input.bindingDigest,
    stages: input.stages.map(stage => ({ ...stage })),
    unresolvedStages,
    linkageComplete: unresolvedStages.length === 0,
    admission: "UNADMITTED" as const,
    approvalAuthority: false as const,
    historicalReceiptRelabeled: false as const,
  }
}

function digest(value: unknown): void {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("evidence", "Gate evidence requires an exact SHA-256 identity; a label cannot establish qualification.")
}
function fail(code: string, message: string): never { throw new FoundationError(`capability-${code}`, message, 409) }
