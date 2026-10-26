import { FoundationError } from "../foundation/canonical"
import type { TrackedSource } from "./inventory"

/**
 * Shared ingestion contract.
 * Order CL-20261025-INGESTION-02.
 * Retained bytes stay immutable. Transformations are versioned.
 * Admission is a separate authority. Execution cannot admit its own output.
 */

export const CONTRACT_VERSION = "contract.ingestion.v1"
export const CONTRACT_ORDER = "CL-20261025-INGESTION-02"
export const DEFAULT_PARSER_VERSION = "parser.portfolio.v1"
export const DEFAULT_SCHEMA_VERSION = "schema.observation.v1"

export const COVERAGE_STANDINGS = [
  "catalogued",
  "implemented",
  "replay-demonstrated",
  "live-demonstrated",
  "qualified",
] as const

export type CoverageStanding = (typeof COVERAGE_STANDINGS)[number]

export const JOB_STATES = [
  "scheduled",
  "leased",
  "acquiring",
  "retained",
  "parsing",
  "admitting",
  "publishing",
  "published",
  "failed",
  "cancelled",
  "quarantined",
  "blocked",
  "budget-exhausted",
] as const

export type JobState = (typeof JOB_STATES)[number]

export const FAILURE_CLASSES = [
  "acquisition-failed",
  "parse-failed",
  "admission-refused",
  "publication-failed",
] as const

export type FailureClass = (typeof FAILURE_CLASSES)[number]

export type ClockValue = {
  value: string | null
  presence: "PRESENT" | "UNOBSERVED" | "UNAVAILABLE"
  note: string
}

export type PermittedUse = {
  audience: "INTERNAL"
  ingest: boolean
  derive: boolean
  retrieve: boolean
  redistribute: false
  customerDelivery: false
  modelTraining: false
  trading: false
  admission: false
  attribution: "NOT_GRANTED" | "ATTRIBUTION_REQUIRED"
}

export type LineageStep = {
  transform: string
  version: string
  inputDigest: string
  outputDigest: string
}

export type SourceRegistration = {
  contract: "source.registration"
  contractVersion: typeof CONTRACT_VERSION
  orderId: typeof CONTRACT_ORDER
  id: string
  sourceId: string
  workspaceId: string
  owner: "acquisition"
  family: TrackedSource["family"]
  format: string
  endpoint: string | null
  acquisitionMethod: "fixed-https-or-retained-replay" | "not-authorized"
  permissions: PermittedUse
  refresh: "operator-requested" | "not-authorized"
  implementation: string
  dependencies: string[]
  acceptance: string
  blocker: string | null
  standing: "catalogued" | "implemented"
  qualified: false
  production: "NO-GO"
  capture: {
    contentDigest: null
    presence: "UNAVAILABLE"
    note: string
  }
}

export type JobCheckpoint = {
  stage: "retained"
  contentDigest: string
  artifactHash: string
  documentId: string
  byteLength: number
}

export type JobPublication = {
  generation: number
  journalSeq: number
  authority: false
  rebuildable: true
}

export type JobRetrieval = {
  authorized: true
  hitCount: number
  indexAuthority: false
}

export type JobProgress = {
  attemptRank: number
  acquisition: "pending" | "retained" | "blocked" | "cancelled" | "exhausted"
  publication: "pending" | "committed" | "failed"
  retrieval: "pending" | "completed" | "failed"
}

export type JobObligation = {
  id: string
  version: "v1"
  scope: "observation" | "job"
  status: "checked" | "refused" | "unverified" | "not-applicable"
  detail: string
}

export type JobRecord = {
  contract: "acquisition.job"
  contractVersion: typeof CONTRACT_VERSION
  jobId: string
  sourceId: string
  workspaceId: string
  state: JobState
  failureClass: FailureClass | null
  admissionDisposition: "REFUSED" | "NOT_RUN" | null
  mode: "replay" | "live"
  parserVersion: string
  schemaVersion: string
  workerId: string | null
  leaseUntil: string | null
  attempt: number
  retryBudget: number
  cancelRequested: boolean
  checkpoint: JobCheckpoint | null
  contentDigest: string | null
  artifactHash: string | null
  acquiredAt: string | null
  sourceTime: ClockValue
  eventTime: ClockValue
  idempotencyKey: string
  permittedUse: PermittedUse
  lineage: LineageStep[]
  candidateIds: string[]
  duplicateOf: string | null
  outcome: "PENDING" | "PARSED" | "NOT_RETURNED" | "QUARANTINED" | "BLOCKED" | "FAILED"
  coverage: CoverageStanding
  publication: JobPublication | null
  retrieval: JobRetrieval | null
  scientificAuthority: false
  note: string
  progress: JobProgress
  obligations: JobObligation[]
}

export type NormalizedObservation = {
  contract: "observation.normalized"
  contractVersion: typeof CONTRACT_VERSION
  id: string
  workspaceId: string
  sourceId: string
  acquisitionId: string
  documentId: string
  documentHash: string
  contentDigest: string
  artifactHash: string
  acquiredAt: string
  sourceTime: ClockValue
  eventTime: ClockValue
  temporal: {
    validFrom: string | null
    validTo: string | null
    validity: "POINT" | "UNOBSERVED" | "UNAVAILABLE"
  }
  spatial: {
    geometry: null
    coordinateReference: null
    presence: "UNAVAILABLE"
    note: string
  }
  parserVersion: string
  schemaVersion: string
  permittedUse: PermittedUse
  lineage: LineageStep[]
  standing: "UNADMITTED"
  sourceTruthClaimed: false
  canonicalId: null
  identity: "UNRESOLVED"
  recordKey: string
  native: Record<string, { raw: string | null; presence: string; typed: string | number | null; unit: string | null }>
  uncertainty: {
    kind: "extracted" | "missing" | "unresolved"
    notes: string[]
  }
  attribution: string
  scientificAuthority: false
}

export type IdentityCandidate = {
  contract: "identity.candidate"
  contractVersion: typeof CONTRACT_VERSION
  id: string
  workspaceId: string
  sourceId: string
  observationId: string
  contentDigest: string
  recordKey: string
  label: string | null
  labelPresence: "PRESENT" | "UNAVAILABLE"
  status: "UNRESOLVED"
  canonicalId: null
  parserVersion: string
  schemaVersion: string
  permittedUse: PermittedUse
  lineage: LineageStep[]
  scientificAuthority: false
}

export type IdentityResolution = {
  contract: "identity.resolution"
  contractVersion: typeof CONTRACT_VERSION
  id: string
  workspaceId: string
  sourceId: string
  decision: "REFUSED" | "ISSUED"
  policy: string
  scope: string
  conditions: string
  supportingObservations: string[]
  contentDigests: string[]
  canonicalId: string | null
  assurance: "local-development" | null
  admission: "UNADMITTED"
  productionIdentity: false
  scientificAuthority: false
  basis: "name" | "source-key" | "issuer-assigned-key"
}

export const SHARED_BOUNDARIES = [
  {
    id: "source.registration",
    rule: "A catalogue row names owner, method, format, permission, refresh, implementation, acceptance and blocker. It is not a connector.",
  },
  {
    id: "acquisition.job",
    rule: "A job has a durable state, a lease, a retry budget and a failure class. Blocked sources are not fetched.",
  },
  {
    id: "retained.raw",
    rule: "Original bytes are content-addressed and are not rewritten by a later parser.",
  },
  {
    id: "observation.normalized",
    rule: "Every observation cites retained bytes, source identity, digests, clocks, parser and schema versions, scope, permitted use and lineage.",
  },
  {
    id: "identity.candidate",
    rule: "A candidate stays unresolved. Similar names are not merged. An issuer-assigned key may issue a local-development id, and that id does not admit the observation.",
  },
  {
    id: "admission.refusal",
    rule: "Qualification records a refusal. Execution cannot admit its own output.",
  },
  {
    id: "publication.ref",
    rule: "The index is rebuildable and has no scientific authority.",
  },
  {
    id: "retrieval.hit",
    rule: "A hit is an authorized read of unadmitted observations. Publication does not make them true.",
  },
] as const

const DIGEST = /^sha256:[a-f0-9]{64}$/

export function unavailableClock(note: string): ClockValue {
  return { value: null, presence: "UNAVAILABLE", note }
}

export function clockFrom(value: string | null, note: string): ClockValue {
  if (value) return { value, presence: "PRESENT", note }
  if (note.toUpperCase().includes("UNOBSERVED")) return { value: null, presence: "UNOBSERVED", note }
  return unavailableClock(note)
}

export function permittedUse(source: TrackedSource): PermittedUse {
  const allowed = source.status === "eligible"
  return {
    audience: "INTERNAL",
    ingest: allowed,
    derive: allowed,
    retrieve: allowed,
    redistribute: false,
    customerDelivery: false,
    modelTraining: false,
    trading: false,
    admission: false,
    attribution: source.redistribution,
  }
}

export function sourceRegistration(source: TrackedSource, workspaceId: string): SourceRegistration {
  const eligible = source.status === "eligible"
  return {
    contract: "source.registration",
    contractVersion: CONTRACT_VERSION,
    orderId: CONTRACT_ORDER,
    id: `registration-${source.id}`,
    sourceId: source.id,
    workspaceId,
    owner: "acquisition",
    family: source.family,
    format: source.format,
    endpoint: eligible ? source.endpoint : null,
    acquisitionMethod: eligible ? "fixed-https-or-retained-replay" : "not-authorized",
    permissions: permittedUse(source),
    refresh: eligible ? "operator-requested" : "not-authorized",
    implementation: eligible ? "src/platform/adapters.ts + src/platform/runtime.ts" : "catalogued-only",
    dependencies: eligible
      ? ["source-registration", "retained-bytes", "versioned-parser", "admission-refusal"]
      : ["permission", "pinned-artifact", "or-provider-terms"],
    acceptance: eligible
      ? "Replay retains bytes, parses them, refuses admission, publishes a rebuildable index and retrieves the observations. Production qualification stays withheld."
      : "The job records the blocker and does not fetch.",
    blocker: source.blocker,
    standing: eligible ? "implemented" : "catalogued",
    qualified: false,
    production: "NO-GO",
    capture: {
      contentDigest: null,
      presence: "UNAVAILABLE",
      note: "Registration is not a capture. No bytes are invented for a catalogue row.",
    },
  }
}

function assertPermitted(use: PermittedUse, label: string) {
  if (use.admission !== false || use.customerDelivery !== false || use.redistribute !== false) {
    throw new FoundationError(
      "contract",
      `${label} cannot grant admission, customer delivery, or redistribution.`,
    )
  }
  if (use.modelTraining !== false || use.trading !== false || use.audience !== "INTERNAL") {
    throw new FoundationError("contract", `${label} stays inside internal qualification.`)
  }
}

function assertDigest(value: string, label: string) {
  if (!DIGEST.test(value)) {
    throw new FoundationError("contract", `${label} must be a sha256 content digest.`)
  }
}

export function assertSourceRegistration(value: SourceRegistration) {
  if (value.contract !== "source.registration" || value.contractVersion !== CONTRACT_VERSION) {
    throw new FoundationError("contract", "Source registration is not on contract.ingestion.v1.")
  }
  if (value.qualified !== false || value.production !== "NO-GO") {
    throw new FoundationError("contract", "Registration cannot qualify a source or clear production release.")
  }
  if (!value.sourceId || !value.workspaceId) {
    throw new FoundationError("contract", "Registration requires a source and a workspace.")
  }
  if (value.standing === "catalogued" && !value.blocker) {
    throw new FoundationError("contract", "A catalogued source that cannot run must name its blocker.")
  }
  if (value.capture.contentDigest !== null || value.capture.presence !== "UNAVAILABLE") {
    throw new FoundationError("contract", "Registration must not pretend that bytes were captured.")
  }
  assertPermitted(value.permissions, value.sourceId)
}

export function assertAcquisitionJob(value: JobRecord) {
  if (value.contract !== "acquisition.job" || value.contractVersion !== CONTRACT_VERSION) {
    throw new FoundationError("contract", "Acquisition job is not on contract.ingestion.v1.")
  }
  if (!JOB_STATES.includes(value.state)) {
    throw new FoundationError("contract", `Unknown job state ${value.state}.`)
  }
  if (value.failureClass && !FAILURE_CLASSES.includes(value.failureClass)) {
    throw new FoundationError("contract", "Unknown acquisition failure class.")
  }
  if (value.coverage === "qualified" || value.scientificAuthority !== false) {
    throw new FoundationError("contract", "A job cannot qualify production or claim scientific authority.")
  }
  if (!value.jobId || !value.sourceId || !value.workspaceId || !value.parserVersion || !value.schemaVersion) {
    throw new FoundationError("contract", "A job needs an id, source, workspace, parser version and schema version.")
  }
  if (value.retryBudget < 1 || value.attempt < 0) {
    throw new FoundationError("contract", "Retry budget is a positive bound.")
  }
  assertPermitted(value.permittedUse, value.jobId)
  if (value.contentDigest) assertDigest(value.contentDigest, value.jobId)
  if (value.state === "blocked" && value.coverage !== "catalogued") {
    throw new FoundationError("contract", "A blocked job stays catalogued.")
  }
  if (value.state === "published") {
    if (!value.contentDigest || !value.publication || !value.retrieval) {
      throw new FoundationError("contract", "A published job cites retained bytes, a publication and a retrieval.")
    }
    if (value.publication.authority !== false || value.retrieval.indexAuthority !== false) {
      throw new FoundationError("contract", "Publication and retrieval do not grant authority.")
    }
    if (value.mode === "replay" && value.coverage !== "replay-demonstrated") {
      throw new FoundationError("contract", "Replay publication is replay-demonstrated, not qualified.")
    }
    if (value.mode === "live" && value.coverage !== "live-demonstrated") {
      throw new FoundationError("contract", "Live publication is live-demonstrated, not qualified.")
    }
  }
  if (value.state === "quarantined" && value.failureClass !== "parse-failed") {
    throw new FoundationError("contract", "Quarantine is a parse failure, not an acquisition failure.")
  }
  if (value.state === "budget-exhausted" && value.failureClass !== "acquisition-failed") {
    throw new FoundationError("contract", "Budget exhaustion is an acquisition failure.")
  }
  if (value.failureClass === "publication-failed" && !value.checkpoint) {
    throw new FoundationError("contract", "A publication failure must keep the retained-byte checkpoint.")
  }
}

export function assertNormalizedObservation(value: NormalizedObservation) {
  if (value.contract !== "observation.normalized" || value.contractVersion !== CONTRACT_VERSION) {
    throw new FoundationError("contract", "Observation is not on contract.ingestion.v1.")
  }
  if (value.standing !== "UNADMITTED" || value.sourceTruthClaimed !== false || value.canonicalId !== null) {
    throw new FoundationError("contract", "A normalized observation stays unadmitted and unresolved.")
  }
  if (value.scientificAuthority !== false || value.identity !== "UNRESOLVED") {
    throw new FoundationError("contract", "Normalization does not issue identity or scientific authority.")
  }
  assertDigest(value.contentDigest, value.id)
  if (value.contentDigest !== `sha256:${value.artifactHash}` || value.documentHash !== value.artifactHash) {
    throw new FoundationError("contract", "Observation digest does not match the retained bytes.")
  }
  if (!value.acquiredAt || !value.parserVersion || !value.schemaVersion || !value.workspaceId || !value.sourceId) {
    throw new FoundationError("contract", "Observation is missing source, time, scope, or parser identity.")
  }
  if (!value.lineage.length) {
    throw new FoundationError("contract", "Observation lineage is empty.")
  }
  for (const step of value.lineage) {
    assertDigest(step.inputDigest, step.transform)
    assertDigest(step.outputDigest, step.transform)
    if (!step.version) throw new FoundationError("contract", "A lineage step needs a version.")
  }
  if (!value.sourceTime?.presence || !value.eventTime?.presence) {
    throw new FoundationError("contract", "Source time and event time must be explicit when they are missing.")
  }
  if (value.spatial.geometry !== null || value.spatial.presence !== "UNAVAILABLE") {
    throw new FoundationError("contract", "Coordinates are unavailable unless a source actually supplied them.")
  }
  assertPermitted(value.permittedUse, value.id)
  if (value.uncertainty.kind === "missing" && !value.uncertainty.notes.length) {
    throw new FoundationError("contract", "A missing measurement must say what is missing.")
  }
}

export function assertIdentityCandidate(value: IdentityCandidate) {
  if (value.contract !== "identity.candidate" || value.status !== "UNRESOLVED" || value.canonicalId !== null) {
    throw new FoundationError("contract", "An identity candidate stays unresolved.")
  }
  if (value.scientificAuthority !== false) {
    throw new FoundationError("contract", "An identity candidate is not an authority.")
  }
  assertDigest(value.contentDigest, value.id)
  if (!value.observationId || !value.recordKey || !value.workspaceId) {
    throw new FoundationError("contract", "Identity must point at an observation, a source key and a workspace.")
  }
  if (!value.label && value.labelPresence !== "UNAVAILABLE") {
    throw new FoundationError("contract", "A missing label must be marked unavailable.")
  }
  assertPermitted(value.permittedUse, value.id)
}

export function assertIdentityResolution(value: IdentityResolution) {
  if (value.contract !== "identity.resolution" || (value.decision !== "REFUSED" && value.decision !== "ISSUED")) {
    throw new FoundationError("contract", "An identity resolution is refused or locally issued. It is not a merge.")
  }
  if (value.scientificAuthority !== false || value.productionIdentity !== false || value.admission !== "UNADMITTED") {
    throw new FoundationError("contract", "A resolution claims no scientific authority, no production identity, and no admission.")
  }
  if (!value.policy || !value.conditions || !value.scope) {
    throw new FoundationError("contract", "A resolution names its policy, scope and conditions.")
  }
  if (value.supportingObservations.length < 2 || value.contentDigests.length < 2) {
    throw new FoundationError("contract", "A resolution must cite the observations it compared.")
  }
  if (value.basis === "name" && value.decision !== "REFUSED") {
    throw new FoundationError("contract", "A name is not an issued entity.")
  }
  if (value.decision === "REFUSED" && (value.canonicalId !== null || value.assurance !== null)) {
    throw new FoundationError("contract", "A refusal does not carry an entity id.")
  }
  if (value.decision === "ISSUED") {
    if (value.basis !== "issuer-assigned-key" || value.assurance !== "local-development") {
      throw new FoundationError("contract", "A local entity id is issued only from an issuer-assigned key.")
    }
    if (!value.canonicalId || !/^entity\.local\.[a-f0-9]{24}$/.test(value.canonicalId)) {
      throw new FoundationError("contract", "A local entity id is an opaque entity.local digest, not a name.")
    }
  }
}
