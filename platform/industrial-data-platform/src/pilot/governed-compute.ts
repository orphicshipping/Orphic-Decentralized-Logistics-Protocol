import { canonical, FoundationError, hashCanonical, isFoundationError, sha256 } from "../foundation/canonical"
import type { DecisionCase } from "../decision/workflow"
import type { ComputeJob } from "../scaling/queue"
import { isOperationsTransformation, operationsInputLineage, OPERATIONS_COMPUTE_CONTRACTS } from "./operations-compute"
import { CATALOG_INPUT_CONTRACTS, catalogInputLineage, isCatalogInputContract, prepareCatalogInput } from "./catalog-request-profile"
import { CAPABILITY_MARKER, capabilityJobBinding, capabilityJobView } from "../capabilities/execution"

export const GOVERNED_COMPUTE_CONTRACTS = {
  ...OPERATIONS_COMPUTE_CONTRACTS,
  ...CATALOG_INPUT_CONTRACTS,
  "uncertainty.covariance-propagate": "uncertainty.covariance-propagate.v1",
  "uncertainty.covariance-propagate.julia": "uncertainty.covariance-propagate.julia.v1",
  "reconciliation.affine-exact": "reconciliation.affine-exact.v1",
  "graph.retrieve-bounded": "graph.retrieve-bounded.v1",
  "graph.kernel-eligibility": "graph.kernel-eligibility.v1",
  "decision.settlement-capture": "decision.settlement-capture.v1",
} as const

export const MAX_RETAINED_OBSERVATION_BYTES = 60 * 1024
const MAX_RETAINED_OBSERVATION_DEPTH = 32
const MAX_RETAINED_OBSERVATION_NODES = 4_096

export type GovernedComputeContractId = keyof typeof GOVERNED_COMPUTE_CONTRACTS

export type GovernedComputeSubmission = {
  contractId: GovernedComputeContractId
  contractVersion: string
  idempotencyKey: string
  inputDigest: string
  inputObservationIds: string[]
  parameters: { tenantBound: true; sourceEvidence: RetainedObservationReference[]; requestEvidence?: RetainedObservationReference }
  payload: Record<string, unknown>
  retainedInputs: RetainedComputeInput[]
}

export type RetainedObservationReference = {
  observationId: string
  observationDigest: string
  objectKey: string
}

export type RetainedObservationEnvelope = RetainedObservationReference & {
  contract: "pilot.retained-observation.v1"
  tenantId: string
  standing: "UNADMITTED"
  authoritative: false
  observation: Record<string, unknown>
}

export type RetainedObservationReceipt = RetainedObservationReference & {
  retainedObjectDigest: string
  duplicate: boolean
  standing: "UNADMITTED"
  authoritative: false
}

export type RetainedDecisionEnvelope = {
  contract: "pilot.retained-decision.v1"
  tenantId: string
  decisionId: string
  decisionDigest: string
  objectKey: string
  standing: "UNADMITTED"
  authoritative: false
  decision: DecisionCase
}

export type RetainedComputeInput = {
  key: string
  digest: string
  value: RetainedDecisionEnvelope
}

export type GovernedComputeJobView = {
  contract: "pilot.governed-compute-job.v1"
  id: string
  tenantId: string
  transformation: { id: string; version: string }
  state: ComputeJob["state"]
  attempt: number
  maxAttempts: number
  inputDigest: string
  inputObservationIds: string[]
  outputDigest: string | null
  outputObservationIds: string[]
  outputArtifactIds: string[]
  admission: "UNADMITTED"
  errorCode: string | null
  createdAt: string
  updatedAt: string
  capability?: NonNullable<ReturnType<typeof capabilityJobView>>
}

export type RetainedComputeResult = {
  jobId: string
  contractId: string
  contractVersion: string
  imageDigest: string | null
  admission: "UNADMITTED"
  value: unknown
  implementationEvidence?: Record<string, unknown>
}

export function prepareGovernedComputeSubmission(input: {
  tenantId: string
  contractId: unknown
  contractVersion: unknown
  idempotencyKey: unknown
  payload: unknown
  sourceEvidence?: unknown
  requestEvidence?: unknown
}): GovernedComputeSubmission {
  const tenantId = tenant(input.tenantId)
  const contractId = governedContract(input.contractId)
  const contractVersion = bounded(input.contractVersion, "contractVersion", 128)
  if (GOVERNED_COMPUTE_CONTRACTS[contractId] !== contractVersion) {
    throw new FoundationError("compute-contract", `Transformation ${contractId}@${contractVersion} is not an approved governed compute contract.`)
  }
  const idempotencyKey = identifier(input.idempotencyKey, "idempotencyKey", 128)
  const rawPayload = record(input.payload, "payload")
  let payload: Record<string, unknown>
  let retainedInputs: RetainedComputeInput[] = []
  if (contractId === "decision.settlement-capture") {
    const envelope = createRetainedDecisionEnvelope(tenantId, record(rawPayload.decision, "payload.decision") as DecisionCase)
    const retainedInputDigest = retainedEnvelopeDigest(envelope)
    payload = structuredClone({ tenantId, decisionEnvelope: envelope, retainedInputDigest, settlement: rawPayload.settlement })
    retainedInputs = [{ key: envelope.objectKey, digest: retainedInputDigest, value: envelope }]
  } else if (isCatalogInputContract(contractId)) {
    payload = prepareCatalogInput(contractId, rawPayload, tenantId)
  } else {
    payload = structuredClone({ ...rawPayload, tenantId })
  }
  const inputObservationIds = lineage(contractId, payload, tenantId)
  const sourceEvidence = retainedObservationReferences(input.sourceEvidence)
  const requiresRequestEvidence = isOperationsTransformation(contractId) || isCatalogInputContract(contractId)
  const requestEvidence = requiresRequestEvidence
    ? retainedObservationReferences([input.requestEvidence])[0]!
    : undefined
  if (!requiresRequestEvidence && input.requestEvidence != null) {
    throw new FoundationError("compute-request-evidence", "This legacy contract does not accept a retained request snapshot.")
  }
  if (requestEvidence && inputObservationIds.includes(requestEvidence.observationId)) {
    throw new FoundationError("compute-request-evidence", "Request custody must use a distinct observation identity from the declared source evidence.")
  }
  if (contractId === "decision.settlement-capture" && sourceEvidence.length > 0) {
    throw new FoundationError("compute-lineage", "Settlement lineage is retained inside its decision envelope and cannot be replaced by caller bindings.")
  }
  return {
    contractId,
    contractVersion,
    idempotencyKey,
    inputDigest: hashCanonical({ payload, sourceEvidence, ...(requestEvidence ? { requestEvidence } : {}) }),
    inputObservationIds,
    parameters: { tenantBound: true, sourceEvidence, ...(requestEvidence ? { requestEvidence } : {}) },
    payload,
    retainedInputs,
  }
}

export function createRetainedObservationEnvelope(tenantIdValue: string, observationValue: unknown): RetainedObservationEnvelope {
  const tenantId = tenant(tenantIdValue)
  const observation = structuredClone(record(observationValue, "observation"))
  validateRetainedObservationComplexity(observation, tenantId)
  const observationId = identifier(observation.id, "observation.id", 256)
  const observationDigest = `sha256:${hashCanonical(observation)}`
  const envelope: RetainedObservationEnvelope = {
    contract: "pilot.retained-observation.v1",
    tenantId,
    observationId,
    observationDigest,
    objectKey: retainedObservationObjectKey(observationDigest),
    standing: "UNADMITTED",
    authoritative: false,
    observation,
  }
  if (Buffer.byteLength(`${canonical(envelope)}\n`, "utf8") > MAX_RETAINED_OBSERVATION_BYTES) {
    throw new FoundationError("compute-source-evidence-size", `A retained observation envelope cannot exceed ${MAX_RETAINED_OBSERVATION_BYTES} bytes.`, 413)
  }
  return envelope
}

/** Retains the submitted analysis as a claim; it does not certify its declared measurement support. */
export function createOperationsRequestObservation(id: string, tenantIdValue: string, payload: unknown): Record<string, unknown> {
  const tenantId = tenant(tenantIdValue)
  const request = record(payload, "operational request snapshot")
  if (request.tenantId !== tenantId) throw new FoundationError("compute-tenant", "The retained operational request must match its tenant.", 403)
  return structuredClone({ id: identifier(id, "request observation id", 256), contract: "pilot.operational-request.v1", tenantId, request })
}

export function prepareRetainedObservationRequest(tenantIdValue: string, value: unknown): RetainedObservationEnvelope {
  const request = record(value, "retained observation request")
  if (!exactKeys(request, new Set(["observation"]))) {
    throw new FoundationError("compute-source-evidence", "A retained observation request must contain only observation.")
  }
  return createRetainedObservationEnvelope(tenantIdValue, request.observation)
}

export function validateRetainedObservationEnvelope(
  value: unknown,
  expectedTenantId: string,
  expected: RetainedObservationReference,
): RetainedObservationEnvelope {
  const envelope = record(value, "retained observation envelope")
  if (!exactKeys(envelope, new Set(["contract", "tenantId", "observationId", "observationDigest", "objectKey", "standing", "authoritative", "observation"]))) {
    throw new FoundationError("compute-source-evidence", "A retained observation envelope has an invalid shape.", 409)
  }
  const observation = record(envelope.observation, "retained observation envelope.observation")
  validateRetainedObservationComplexity(observation, tenant(expectedTenantId))
  if (Buffer.byteLength(`${canonical(envelope)}\n`, "utf8") > MAX_RETAINED_OBSERVATION_BYTES) {
    throw new FoundationError("compute-source-evidence-size", "A retained observation envelope exceeds the bounded compute evidence size.", 413)
  }
  const actualId = identifier(observation.id, "retained observation envelope.observation.id", 256)
  const actualDigest = `sha256:${hashCanonical(observation)}`
  if (
    envelope.contract !== "pilot.retained-observation.v1"
    || envelope.tenantId !== tenant(expectedTenantId)
    || envelope.observationId !== expected.observationId
    || actualId !== expected.observationId
    || envelope.observationDigest !== expected.observationDigest
    || actualDigest !== expected.observationDigest
    || envelope.objectKey !== expected.objectKey
    || expected.objectKey !== retainedObservationObjectKey(expected.observationDigest)
    || envelope.standing !== "UNADMITTED"
    || envelope.authoritative !== false
  ) {
    throw new FoundationError("compute-source-evidence", "Retained source evidence is not bound to the tenant, observation identity, digest, or authority boundary.", 409)
  }
  return structuredClone(envelope) as RetainedObservationEnvelope
}

export async function verifyRetainedSourceEvidence(
  submission: GovernedComputeSubmission,
  tenantIdValue: string,
  load: (key: string) => Promise<unknown>,
): Promise<RetainedObservationEnvelope[]> {
  const tenantId = tenant(tenantIdValue)
  if (submission.contractId === "decision.settlement-capture") {
    if (submission.parameters.sourceEvidence.length !== 0) throw new FoundationError("compute-source-evidence", "Settlement evidence must come from the retained decision envelope.")
    return []
  }
  const expectedIds = [...submission.inputObservationIds].sort()
  const suppliedIds = submission.parameters.sourceEvidence.map((item) => item.observationId).sort()
  if (canonical(expectedIds) !== canonical(suppliedIds)) {
    throw new FoundationError("compute-source-evidence", "Every source observation must resolve to one tenant-bound retained evidence object.", 409)
  }
  const verified: RetainedObservationEnvelope[] = []
  for (let offset = 0; offset < submission.parameters.sourceEvidence.length; offset += 16) {
    const batch = submission.parameters.sourceEvidence.slice(offset, offset + 16)
    verified.push(...await Promise.all(batch.map(async (reference) => (
      validateRetainedObservationEnvelope(await load(reference.objectKey), tenantId, reference)
    ))))
  }
  if (submission.contractId === "twin.spatial-neighborhood" || submission.contractId === "physical-ai.clip-custody") {
    const digests = new Map(verified.map((item) => [item.observationId, item.observationDigest]))
    const references: unknown[] = []
    if (submission.contractId === "twin.spatial-neighborhood") {
      for (const value of array(submission.payload.points, "payload.points")) references.push(record(value, "payload.point").source)
    } else {
      references.push(submission.payload.clipEvidence)
      for (const value of array(submission.payload.frames, "payload.frames")) {
        const frame = record(value, "payload.frame")
        references.push(frame.source)
        if (frame.calibration !== null) references.push(record(frame.calibration, "payload.frame.calibration").source)
      }
    }
    for (const value of references) {
      const reference = record(value, "payload.retainedReference")
      if (digests.get(String(reference.observationId)) !== reference.observationDigest) {
        throw new FoundationError("compute-source-evidence", "Declared source digest differs from its exact retained observation.", 409)
      }
    }
  }
  if (isOperationsTransformation(submission.contractId) || isCatalogInputContract(submission.contractId)) {
    const reference = submission.parameters.requestEvidence
    if (!reference) throw new FoundationError("compute-request-evidence", "Operational compute requires a separately retained exact request snapshot.", 409)
    const retained = validateRetainedObservationEnvelope(await load(reference.objectKey), tenantId, reference)
    const capability = capabilityJobBinding({ payload: submission.payload })
    const originalPayload = { ...submission.payload }
    delete originalPayload[CAPABILITY_MARKER]
    delete originalPayload._workflow
    if (capability && canonical(capability.request.requestEvidence) !== canonical(reference)) {
      throw new FoundationError("compute-request-evidence", "Native capability request custody differs from its immutable retained reference.", 409)
    }
    const expected = capability
      ? { id: reference.observationId, contract: "pilot.capability-request.v1", tenantId, request: originalPayload }
      : createOperationsRequestObservation(reference.observationId, tenantId, originalPayload)
    if (canonical(retained.observation) !== canonical(expected)) {
      throw new FoundationError("compute-request-evidence", "The submitted operational values differ from their immutable retained request claim.", 409)
    }
    verified.push(retained)
  }
  if (submission.contractId === "adapter.stac.pydantic") {
    const input = record(submission.payload.input, "STAC kernel input")
    const source = verified.find(item => item.observationId === submission.inputObservationIds[0])?.observation
    if (!source || source.contract !== "pilot.stac-document-claim.v1" || source.sourceDigest !== input.sourceDigest
      || source.sourceUrl !== input.sourceUrl || canonical(source.feature) !== canonical(input.feature)) {
      throw new FoundationError("compute-source-evidence", "STAC input must match its exact retained source document claim, digest and URL.", 409)
    }
  }
  return verified
}

export function createRetainedDecisionEnvelope(tenantIdValue: string, decisionValue: DecisionCase): RetainedDecisionEnvelope {
  const tenantId = tenant(tenantIdValue)
  const decision = record(decisionValue, "payload.decision") as DecisionCase
  const decisionId = identifier(decision.id, "payload.decision.id", 256)
  if (decision.production !== "NO-GO" || decision.admission !== "UNADMITTED") {
    throw new FoundationError("compute-authority", "A retained settlement decision must remain NO-GO and UNADMITTED.", 403)
  }
  const digestHex = hashCanonical(decision)
  const decisionDigest = `sha256:${digestHex}`
  return structuredClone({
    contract: "pilot.retained-decision.v1",
    tenantId,
    decisionId,
    decisionDigest,
    objectKey: `decisions/by-digest/${digestHex}.json`,
    standing: "UNADMITTED",
    authoritative: false,
    decision,
  })
}

export function validateRetainedDecisionEnvelope(value: unknown, expectedTenantId: string): RetainedDecisionEnvelope {
  const expectedTenant = tenant(expectedTenantId)
  const envelope = record(value, "payload.decisionEnvelope")
  if (!exactKeys(envelope, new Set(["contract", "tenantId", "decisionId", "decisionDigest", "objectKey", "standing", "authoritative", "decision"]))) {
    throw new FoundationError("compute-decision-envelope", "The retained decision envelope has an invalid shape.")
  }
  const decision = record(envelope.decision, "payload.decisionEnvelope.decision") as DecisionCase
  const decisionId = identifier(decision.id, "payload.decisionEnvelope.decision.id", 256)
  const digestHex = hashCanonical(decision)
  const expectedDigest = `sha256:${digestHex}`
  const expectedKey = `decisions/by-digest/${digestHex}.json`
  if (
    envelope.contract !== "pilot.retained-decision.v1"
    || envelope.tenantId !== expectedTenant
    || envelope.decisionId !== decisionId
    || envelope.decisionDigest !== expectedDigest
    || envelope.objectKey !== expectedKey
    || envelope.standing !== "UNADMITTED"
    || envelope.authoritative !== false
    || decision.production !== "NO-GO"
    || decision.admission !== "UNADMITTED"
  ) {
    throw new FoundationError("compute-decision-envelope", "The retained decision envelope is not bound to this tenant, decision version, or authority boundary.", 409)
  }
  return structuredClone(envelope) as RetainedDecisionEnvelope
}

export function assertRetainedDecisionMatch(expectedValue: unknown, retainedValue: unknown, tenantId: string): RetainedDecisionEnvelope {
  const expected = validateRetainedDecisionEnvelope(expectedValue, tenantId)
  const retained = validateRetainedDecisionEnvelope(retainedValue, tenantId)
  if (hashCanonical(expected) !== hashCanonical(retained)) {
    throw new FoundationError("compute-decision-retention", "The compute decision does not match its immutable retained version.", 409)
  }
  return retained
}

export async function bindRetainedDecisionInput(
  job: ComputeJob,
  load: (tenantId: string, key: string, signal?: AbortSignal) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<ComputeJob> {
  if (job.contractId !== "decision.settlement-capture" || job.contractVersion !== GOVERNED_COMPUTE_CONTRACTS["decision.settlement-capture"]) {
    throw new FoundationError("compute-decision-retention", "Only the governed settlement contract can bind a retained decision input.")
  }
  const payload = record(job.payload, "settlement job payload")
  if (payload.tenantId !== job.tenantId) throw new FoundationError("compute-tenant", "The settlement job payload does not match its leased tenant.", 403)
  const expected = validateRetainedDecisionEnvelope(payload.decisionEnvelope, job.tenantId)
  const retained = await load(job.tenantId, expected.objectKey, signal)
  const matched = assertRetainedDecisionMatch(expected, retained, job.tenantId)
  return { ...job, payload: { ...payload, decisionEnvelope: matched } }
}

export function governedComputeJobView(job: ComputeJob): GovernedComputeJobView {
  const expectedVersion = GOVERNED_COMPUTE_CONTRACTS[job.contractId as GovernedComputeContractId]
  if (!Object.hasOwn(GOVERNED_COMPUTE_CONTRACTS, job.contractId) || !expectedVersion || expectedVersion !== job.contractVersion || job.outputAdmission !== "UNADMITTED") {
    throw new FoundationError("compute-contract", "The compute job is outside the governed API allowlist.", 403)
  }
  const capability = capabilityJobView(job)
  return {
    contract: "pilot.governed-compute-job.v1",
    id: job.id,
    tenantId: job.tenantId,
    transformation: { id: job.contractId, version: job.contractVersion },
    state: job.state,
    attempt: job.attempt,
    maxAttempts: job.maxAttempts,
    inputDigest: job.inputDigest,
    inputObservationIds: [...job.inputObservationIds],
    outputDigest: job.outputDigest,
    outputObservationIds: [...job.outputObservationIds],
    outputArtifactIds: [...job.outputArtifactIds],
    admission: "UNADMITTED",
    errorCode: job.errorCode,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(capability ? { capability } : {}),
  }
}

export function validateRetainedComputeResult(value: unknown, job: Pick<ComputeJob, "id" | "contractId" | "contractVersion" | "outputDigest" | "payload">): RetainedComputeResult {
  const result = record(value, "retained compute result")
  if (
    result.jobId !== job.id
    || result.contractId !== job.contractId
    || result.contractVersion !== job.contractVersion
    || result.admission !== "UNADMITTED"
    || !(result.imageDigest === null || (typeof result.imageDigest === "string" && /^sha256:[a-f0-9]{64}$/i.test(result.imageDigest)))
    || !("value" in result)
  ) {
    throw new FoundationError("compute-result-integrity", "The retained compute result does not match its tenant-bound job.", 409)
  }
  if (job.contractId === "uncertainty.covariance-propagate.julia") {
    const evidence = record(result.implementationEvidence, "Julia covariance implementation evidence")
    const capability = capabilityJobBinding(job)
    if (evidence.contract !== "capability.covariance-implementation-evidence.v1"
      || hashCanonical(evidence.kernelOutput) !== evidence.kernelOutputCanonicalDigest
      || capability && evidence.implementationSpecDigest !== capability.request.implementation.specDigest) {
      throw new FoundationError("compute-result-integrity", "Julia covariance evidence is not bound to its retained kernel output and chosen implementation.", 409)
    }
  }
  if (!job.outputDigest || retainedComputeResultDigest(result) !== job.outputDigest) {
    throw new FoundationError("compute-result-integrity", "The retained compute result digest does not match the completed job.", 409)
  }
  return structuredClone(result) as RetainedComputeResult
}

export async function loadRetainedComputeResult(
  job: ComputeJob,
  load: (key: string) => Promise<unknown>,
): Promise<RetainedComputeResult> {
  if (!job.outputDigest) throw new FoundationError("compute-result-integrity", "The completed compute job has no result digest.", 409)
  let value: unknown
  try {
    value = await load(computeResultObjectKey(job.id, job.outputDigest))
  } catch (error) {
    if (!isFoundationError(error) || error.code !== "object-not-found" || error.http !== 404) throw error
    value = await load(legacyComputeResultObjectKey(job.id))
  }
  return validateRetainedComputeResult(value, job)
}

export function retainedComputeResultDigest(value: unknown): string {
  return sha256(Buffer.from(`${canonical(value)}\n`, "utf8"))
}

export function retainedEnvelopeDigest(value: RetainedDecisionEnvelope): string {
  return sha256(Buffer.from(`${canonical(value)}\n`, "utf8"))
}

export function computeResultObjectKey(jobIdValue: string, digestValue: string): string {
  const jobId = identifier(jobIdValue, "jobId", 256)
  if (!/^[a-f0-9]{64}$/i.test(digestValue)) throw new FoundationError("compute-result-integrity", "A compute result object key requires a SHA-256 digest.")
  return `compute/${jobId}/results/${digestValue.toLowerCase()}.json`
}

export function retainedObservationReferences(value: unknown): RetainedObservationReference[] {
  if (value == null) return []
  const entries = array(value, "sourceEvidence")
  if (entries.length > 1_000) throw new FoundationError("compute-source-evidence", "Source evidence exceeds the 1,000-observation boundary.")
  const references = entries.map((item, index) => {
    const reference = record(item, `sourceEvidence[${index}]`)
    if (!exactKeys(reference, new Set(["observationId", "observationDigest"]))) {
      throw new FoundationError("compute-source-evidence", `sourceEvidence[${index}] must contain only observationId and observationDigest.`)
    }
    const observationId = identifier(reference.observationId, `sourceEvidence[${index}].observationId`, 256)
    if (typeof reference.observationDigest !== "string" || !/^sha256:[a-f0-9]{64}$/i.test(reference.observationDigest)) {
      throw new FoundationError("compute-source-evidence", `sourceEvidence[${index}].observationDigest must be a SHA-256 digest.`)
    }
    const observationDigest = reference.observationDigest.toLowerCase()
    return { observationId, observationDigest, objectKey: retainedObservationObjectKey(observationDigest) }
  }).sort((left, right) => left.observationId.localeCompare(right.observationId))
  if (new Set(references.map((item) => item.observationId)).size !== references.length) {
    throw new FoundationError("compute-source-evidence", "Source evidence cannot repeat an observation identity.")
  }
  return references
}

function retainedObservationObjectKey(digestValue: string): string {
  if (!/^sha256:[a-f0-9]{64}$/i.test(digestValue)) throw new FoundationError("compute-source-evidence", "Retained observation keys require a SHA-256 digest.")
  return `observations/by-digest/${digestValue.slice(7).toLowerCase()}.json`
}

function legacyComputeResultObjectKey(jobIdValue: string): string {
  return `compute/${identifier(jobIdValue, "jobId", 256)}/result.json`
}

function governedContract(value: unknown): GovernedComputeContractId {
  const contract = bounded(value, "contractId", 128)
  if (!Object.hasOwn(GOVERNED_COMPUTE_CONTRACTS, contract)) throw new FoundationError("compute-contract", "The requested transformation is outside the governed compute allowlist.", 403)
  return contract as GovernedComputeContractId
}

function lineage(contractId: GovernedComputeContractId, payload: Record<string, unknown>, tenantId: string): string[] {
  if (isOperationsTransformation(contractId)) return operationsInputLineage(contractId, payload, tenantId)
  if (isCatalogInputContract(contractId)) return catalogInputLineage(contractId, record(payload.input, "catalog kernel input"), sourceIds(payload.inputObservationIds, "payload.inputObservationIds"))
  if (contractId === "uncertainty.covariance-propagate" || contractId === "uncertainty.covariance-propagate.julia") {
    requireContract(payload, "governed-covariance-propagation.request.v1")
    return uniqueSources(sourceIds(record(payload.input, "payload.input").sourceObservationIds, "payload.input.sourceObservationIds"))
  }
  if (contractId === "reconciliation.affine-exact") {
    requireContract(payload, "governed-affine-reconciliation.request.v1")
    const covariance = sourceIds(record(payload.covariance, "payload.covariance").sourceObservationIds, "payload.covariance.sourceObservationIds")
    const constraints = array(payload.constraints, "payload.constraints").flatMap((item, index) => sourceIds(record(item, `payload.constraints[${index}]`).sourceObservationIds, `payload.constraints[${index}].sourceObservationIds`))
    return uniqueSources([...covariance, ...constraints])
  }
  if (contractId === "graph.retrieve-bounded" || contractId === "graph.kernel-eligibility") {
    const graph = record(payload.graph, "payload.graph")
    if (graph.contract !== "governed-system-graph.v1" || graph.tenantId !== tenantId) {
      throw new FoundationError("compute-tenant", "The governed graph must match the authenticated tenant boundary.", 403)
    }
    const nodes = array(graph.nodes, "payload.graph.nodes")
    const edges = array(graph.edges, "payload.graph.edges")
    const sources = [...nodes, ...edges].flatMap((item, index) => {
      const entry = record(item, `payload.graph.item[${index}]`)
      if (entry.tenantId !== tenantId) throw new FoundationError("compute-tenant", "Every governed graph item must match the authenticated tenant boundary.", 403)
      return sourceIds(entry.sourceObservationIds, `payload.graph.item[${index}].sourceObservationIds`)
    })
    if (contractId === "graph.retrieve-bounded") record(payload.query, "payload.query")
    else {
      const binding = record(payload.binding, "payload.binding")
      if (binding.contract !== "governed-kernel-binding.v1") throw new FoundationError("compute-payload", "Kernel eligibility needs a governed v1 binding.")
      sources.push(...sourceIds(binding.sourceObservationIds, "payload.binding.sourceObservationIds"))
    }
    return uniqueSources(sources)
  }
  const envelope = validateRetainedDecisionEnvelope(payload.decisionEnvelope, tenantId)
  const decision = record(envelope.decision, "payload.decisionEnvelope.decision")
  const settlement = record(payload.settlement, "payload.settlement")
  const knownObservationIds = new Set(array(decision.observations, "payload.decision.observations").map((item, index) => bounded(record(item, `payload.decision.observations[${index}]`).id, `payload.decision.observations[${index}].id`, 256)))
  const sources: string[] = []
  for (const [name, field] of Object.entries(settlement)) {
    if (name === "settlementId" || name === "knownAt" || name === "timeScale") continue
    sources.push(...sourceIds(record(field, `payload.settlement.${name}`).sourceIds, `payload.settlement.${name}.sourceIds`))
  }
  const retained = uniqueSources(sources)
  if (retained.some((id) => !knownObservationIds.has(id))) throw new FoundationError("compute-lineage", "Settlement sources must already be retained on the tenant-bound decision.")
  return retained
}

function requireContract(payload: Record<string, unknown>, expected: string): void {
  if (payload.contract !== expected) throw new FoundationError("compute-payload", `The payload must use ${expected}.`)
}

function sourceIds(value: unknown, name: string): string[] {
  const values = array(value, name)
  if (values.length < 1 || values.length > 1_000 || values.some((item) => typeof item !== "string" || item.trim() !== item || item.length < 1 || item.length > 256 || /[\u0000-\u001f\u007f]/.test(item))) {
    throw new FoundationError("compute-lineage", `${name} must contain bounded source observation identities.`)
  }
  return values as string[]
}

function uniqueSources(values: string[]): string[] {
  const sources = [...new Set(values)].sort()
  if (sources.length < 1 || sources.length > 1_000) throw new FoundationError("compute-lineage", "Governed compute lineage must contain from 1 through 1,000 source observations.")
  return sources
}

function bounded(value: unknown, name: string, maximum: number): string {
  if (typeof value !== "string" || value.trim() !== value || value.length < 1 || value.length > maximum) throw new FoundationError("compute-input", `${name} must be a bounded string.`)
  return value
}

function identifier(value: unknown, name: string, maximum: number): string {
  const result = bounded(value, name, maximum)
  if (!/^[a-z0-9][a-z0-9_.:-]*$/i.test(result)) throw new FoundationError("compute-input", `${name} must be a bounded identifier.`)
  return result
}

function tenant(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(value)) throw new FoundationError("compute-input", "tenantId must be a bounded tenant identifier.")
  return value
}

function record(value: unknown, name: string): Record<string, unknown> {
  const prototype = value !== null && typeof value === "object" ? Object.getPrototypeOf(value) : undefined
  if (value === null || typeof value !== "object" || Array.isArray(value) || (prototype !== Object.prototype && prototype !== null)) throw new FoundationError("compute-payload", `${name} must be an object.`)
  return value as Record<string, unknown>
}

function array(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value)) throw new FoundationError("compute-payload", `${name} must be an array.`)
  return value
}

function exactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  const keys = Object.keys(value)
  return keys.length === allowed.size && keys.every((key) => allowed.has(key))
}

function validateRetainedObservationComplexity(value: Record<string, unknown>, expectedTenantId: string): void {
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }]
  let nodes = 0
  while (pending.length > 0) {
    const current = pending.pop()!
    nodes += 1
    if (nodes > MAX_RETAINED_OBSERVATION_NODES || current.depth > MAX_RETAINED_OBSERVATION_DEPTH) {
      throw new FoundationError("compute-source-evidence-size", "A retained observation exceeds the bounded structural complexity.", 413)
    }
    if (Array.isArray(current.value)) {
      for (const item of current.value) pending.push({ value: item, depth: current.depth + 1 })
      continue
    }
    if (current.value !== null && typeof current.value === "object") {
      const currentRecord = current.value as Record<string, unknown>
      if (Object.hasOwn(currentRecord, "tenantId") && currentRecord.tenantId !== expectedTenantId) {
        throw new FoundationError("compute-tenant", "A retained observation cannot carry a different tenant identity.", 403)
      }
      if (Object.hasOwn(currentRecord, "authoritative") && currentRecord.authoritative !== false) {
        throw new FoundationError("compute-authority", "A retained observation cannot claim authoritative standing.", 403)
      }
      for (const authorityField of ["standing", "admission"] as const) {
        if (Object.hasOwn(currentRecord, authorityField) && currentRecord[authorityField] !== "UNADMITTED") {
          throw new FoundationError("compute-authority", `A retained observation ${authorityField} must remain UNADMITTED.`, 403)
        }
      }
      for (const item of Object.values(currentRecord)) {
        pending.push({ value: item, depth: current.depth + 1 })
      }
    }
  }
}
