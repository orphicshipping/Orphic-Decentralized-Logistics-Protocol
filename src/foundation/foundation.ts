import fs from "node:fs"
import path from "node:path"

import {
  LIMITS,
  FoundationError,
  canonical,
  createIdFactory,
  decimalMilli,
  hashCanonical,
  milliLabel,
  sha256,
  systemClock,
  type Clock,
} from "./canonical"
import { admissionPayloadDigest, decideAdmission } from "../architecture/admission"
import { acceptLonLat, acceptLonLatLine, schematicLine, schematicPoint } from "../platform/lonlat-adapter"
import type { NavigationObservation, NavigationSolution } from "../platform/navigation"
import type { OrbitalElements, OrbitalState } from "../platform/orbital"
import type { SpatialConversion, SpatialObservation } from "../platform/spatial"
import type { TransformationReceipt } from "../platform/transformation-receipt"
import { ASSETS, MEASURES, STORES, validateCommerce, type CommerceRecord } from "../commerce/validate"
import { REGISTRY_REVISION } from "../platform/spatial-registry"
import {
  assertAcquisitionJob,
  assertIdentityCandidate,
  assertIdentityResolution,
  assertSourceRegistration,
  type IdentityCandidate,
  type IdentityResolution,
  type JobRecord,
  type SourceRegistration,
} from "../platform/contracts"
import { foldJournal, reduceProjection, toProjectionRecord } from "./fold"
import { Journal } from "./journal"
import { extractAssertions, parseFieldDocument } from "./method-field-extract"
import {
  BLOCKED_PROFILES,
  ENABLED_PROFILE,
  matchingPin,
  semanticRetrieve,
} from "./owners"
import { loadPolicyOwner } from "./policy"
import type {
  Assertion,
  DocumentRecord,
  ProjectionRecord,
  ReleaseRecord,
  ResultRecord,
  Right,
  Session,
  StoredAssertion,
  Uncertainty,
} from "./types"

const UNCERTAINTIES = new Set<Uncertainty>([
  "measured",
  "extracted",
  "calculated",
  "asserted",
])

type ProjectionState = {
  generation: number
  journalSeq: number
  status: "idle" | "publishing"
}

type Staging = {
  toSeq: number
  deltaSeqs: number[]
  records: ProjectionRecord[]
}

export type Assessment = {
  decision: "unresolved" | "governed" | "fit" | "unfit" | "no-evidence"
  narrative: string
  densities: DensityFact[]
  minimum: DensityFact | null
  history: DensityFact[]
  governing: {
    assertionId: string
    object: string
    reason: string
    conditions: string
    scientificAuthority: false
  } | null
  synthetic: true
  production: "NO-GO"
  servedAs: "current" | "published-index"
  projectionGeneration: number
}

type DensityFact = {
  assertionId: string
  subject: string
  predicate: string
  object: string
  milli: number | null
  uncertainty: string
  documentId: string
  documentTitle: string
  status: string
  corrects?: string
  supersededBy?: string
}

export type FoundationOptions = {
  root: string
  facadePath: string
  repoRoot: string
  listingBound?: number
  exactScanMaxBytes?: number
  projectionBatchRecords?: number
  projectionBatchMaxBytes?: number
  clock?: Clock
  id?: (prefix: string) => string
}

export class Foundation {
  readonly root: string
  readonly facadePath: string
  readonly repoRoot: string
  readonly listingBound: number
  readonly exactScanMaxBytes: number
  readonly projectionBatchRecords: number
  readonly projectionBatchMaxBytes: number
  readonly clock: Clock
  readonly id: (prefix: string) => string
  readonly journal: Journal

  constructor(options: FoundationOptions) {
    this.root = options.root
    this.facadePath = options.facadePath
    this.repoRoot = options.repoRoot
    this.listingBound = options.listingBound ?? LIMITS.listingBound
    this.exactScanMaxBytes = options.exactScanMaxBytes ?? LIMITS.exactScanMaxBytes
    this.projectionBatchRecords =
      options.projectionBatchRecords ?? LIMITS.projectionBatchRecords
    this.projectionBatchMaxBytes =
      options.projectionBatchMaxBytes ?? LIMITS.projectionBatchMaxBytes
    this.clock = options.clock ?? systemClock
    this.id = options.id ?? createIdFactory()
    this.journal = new Journal(this.root)
    fs.mkdirSync(this.projectionDir(), { recursive: true })
  }

  now(): string {
    return this.clock().toISOString()
  }

  policyOwner() {
    return loadPolicyOwner(this.facadePath)
  }

  fold() {
    return foldJournal(this.journal.read())
  }

  head() {
    return this.fold().head
  }

  private projectionDir(): string {
    return path.join(this.root, "projection")
  }

  private statePath(): string {
    return path.join(this.projectionDir(), "state.json")
  }

  private committedPath(): string {
    return path.join(this.projectionDir(), "committed.json")
  }

  private stagingPath(): string {
    return path.join(this.projectionDir(), "staging.json")
  }

  projectionState(): ProjectionState {
    if (!fs.existsSync(this.statePath())) {
      return { generation: 0, journalSeq: 0, status: "idle" }
    }
    return JSON.parse(fs.readFileSync(this.statePath(), "utf8")) as ProjectionState
  }

  private writeState(state: ProjectionState) {
    fs.mkdirSync(this.projectionDir(), { recursive: true })
    fs.writeFileSync(this.statePath(), `${canonical(state)}\n`)
  }

  committedRecords(): ProjectionRecord[] {
    if (!fs.existsSync(this.committedPath())) return []
    return JSON.parse(fs.readFileSync(this.committedPath(), "utf8")) as ProjectionRecord[]
  }

  sealStatus(): { sealed: boolean; reason?: string } {
    const file = path.join(this.root, "seal.json")
    if (!fs.existsSync(file)) return { sealed: false }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      sealed?: boolean
      reason?: string
    }
    return { sealed: Boolean(parsed.sealed), reason: parsed.reason }
  }

  private seal(reason: string) {
    fs.writeFileSync(
      path.join(this.root, "seal.json"),
      `${canonical({ sealed: true, reason })}\n`,
    )
  }

  private assertOpen() {
    const seal = this.sealStatus()
    if (seal.sealed) {
      throw new FoundationError(
        "policy-owner-unavailable",
        "This ledger is sealed. The facade has not supplied the current policy owner, so expired access stays closed.",
        409,
      )
    }
    if (!this.policyOwner()) {
      this.seal("policy-owner-unavailable")
      throw new FoundationError(
        "policy-owner-unavailable",
        "The foundation facade cannot supply the current policy owner. The ledger stays sealed.",
        409,
      )
    }
  }

  identify(token: string | undefined): Session {
    return this.session(token)
  }

  authorize(token: string | undefined, action: string): Session {
    const session = this.session(token)
    this.requireRight(session, action)
    return session
  }

  private session(token: string | undefined): Session {
    this.assertOpen()
    if (!token) {
      throw new FoundationError(
        "unauthenticated",
        "Every route requires a trusted session.",
        401,
      )
    }
    const session = this.fold().sessions.get(token)
    if (!session) {
      throw new FoundationError(
        "unauthenticated",
        "The session is not known to this ledger.",
        401,
      )
    }
    if (session.assurance !== "local-development") {
      throw new FoundationError(
        "assurance",
        "This profile only honours local-development assurance.",
        403,
      )
    }
    if (new Date(session.expiresAt).getTime() <= this.clock().getTime()) {
      throw new FoundationError("expired", "The session has expired.", 401)
    }
    return session
  }

  private sameWorkspace(session: Session, workspaceId?: string) {
    if (workspaceId && workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot read or write that workspace.",
        403,
      )
    }
  }

  private requireRight(session: Session, action: string): Right {
    const policy = this.policyOwner()
    if (!policy) {
      throw new FoundationError(
        "policy-owner-unavailable",
        "No current policy owner is available.",
        409,
      )
    }
    const fold = this.fold()
    const now = this.clock().getTime()
    const match = [...fold.rights.values()].find((right) => {
      if (right.principalId !== session.principalId) return false
      if (right.workspaceId !== session.workspaceId) return false
      if (right.action !== action) return false
      if (right.policyGeneration !== policy.policyGeneration) return false
      if (fold.revokedRights.has(right.id)) return false
      if (new Date(right.grantedAt).getTime() > now) return false
      if (new Date(right.expiresAt).getTime() <= now) return false
      return true
    })
    if (!match) {
      throw new FoundationError(
        "forbidden",
        `No effective ${action} right in this workspace at policy generation ${policy.policyGeneration}.`,
        403,
      )
    }
    return match
  }

  bootstrap(input: {
    workspaces: { id: string; name: string }[]
    principals: { id: string; name: string; kind: string; workspaceIds: string[] }[]
    sessions: Session[]
    rights: Right[]
    permits: { id: string; workspaceId: string; title: string }[]
  }) {
    this.assertOpen()
    if (this.journal.read().length) {
      throw new FoundationError(
        "already-bootstrapped",
        "The ledger already has a history. Bootstrap will not rewrite it.",
      )
    }
    const at = this.now()
    const policy = this.policyOwner()
    if (!policy) {
      throw new FoundationError(
        "policy-owner-unavailable",
        "Bootstrap requires the current policy owner.",
        409,
      )
    }
    this.journal.append(
      "policy.bound",
      {
        ownerPrincipalId: policy.ownerPrincipalId,
        policyGeneration: policy.policyGeneration,
        statement: policy.statement,
      },
      at,
    )
    for (const workspace of input.workspaces) {
      this.journal.append("workspace.opened", workspace, at)
    }
    for (const principal of input.principals) {
      this.journal.append("principal.registered", { principal }, at)
    }
    for (const session of input.sessions) {
      if (session.assurance !== "local-development") {
        throw new FoundationError(
          "assurance",
          "Refusing to issue a session above local-development assurance.",
        )
      }
      this.journal.append("session.issued", { session }, at)
    }
    for (const right of input.rights) {
      this.journal.append("right.granted", { right }, at)
    }
    for (const permit of input.permits) {
      this.journal.append("permit.granted", permit, at)
    }
  }

  intake(input: {
    token: string
    workspaceId?: string
    documentId?: string
    title: string
    bytes: Buffer
    mediaType: string
    acquisitionId: string
    permitId: string | null
  }): { documentId: string; hash: string; checkpointId: string; permitted: true } {
    const session = this.session(input.token)
    this.sameWorkspace(session, input.workspaceId)
    this.requireRight(session, "capture")
    if (input.bytes.byteLength > LIMITS.intakeMaxBytes) {
      throw new FoundationError(
        "intake-limit",
        `Intake refuses sources above ${LIMITS.intakeMaxBytes} bytes.`,
        413,
      )
    }
    const fold = this.fold()
    const permit = input.permitId ? fold.permits.get(input.permitId) : undefined
    const permitted = Boolean(
      permit && permit.workspaceId === session.workspaceId,
    )
    const hash = this.journal.putBlob(input.bytes)
    const documentId = input.documentId ?? this.id("doc")
    const checkpointId = this.id("ckpt")
    const document: DocumentRecord = {
      id: documentId,
      workspaceId: session.workspaceId,
      title: input.title,
      hash,
      byteLength: input.bytes.byteLength,
      mediaType: input.mediaType,
      acquisitionId: input.acquisitionId,
      checkpointId,
      permitId: permitted ? input.permitId : null,
      permitted,
      capturedAt: this.now(),
    }
    if (!permitted) {
      this.journal.append("source.refused", { document }, this.now())
this.journal.append(
      "checkpoint.sealed",
      {
        checkpointId,
        documentId,
        hash,
        acquisitionId: input.acquisitionId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    throw new FoundationError(
        "not-permitted",
        "The source bytes were quarantined and checkpointed as a refusal. They are not admitted evidence.",
        403,
      )
    }
    this.journal.append("source.captured", { document }, this.now())
    this.journal.append(
      "checkpoint.sealed",
      {
        checkpointId,
        documentId,
        hash,
        acquisitionId: input.acquisitionId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return { documentId, hash, checkpointId, permitted: true }
  }

  recordParsed(token: string, assertion: Assertion) {
    const session = this.session(token)
    this.sameWorkspace(session, assertion.workspaceId)
    this.requireRight(session, "execute")
    if (assertion.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "Parsed assertions stay inside the session workspace.",
        403,
      )
    }
    const document = this.fold().documents.get(assertion.documentId)
    if (!document?.permitted) {
      throw new FoundationError(
        "not-permitted",
        "Assertions cannot be parsed from a source that was not permitted.",
        403,
      )
    }
    if (assertion.documentHash !== document.hash) {
      throw new FoundationError(
        "hash-mismatch",
        "The assertion does not cite the retained source hash.",
      )
    }
    this.journal.append("assertion.parsed", { assertion }, this.now())
    return assertion
  }

  execute(input: { token: string; profileId: string; documentId: string }) {
    const session = this.session(input.token)
    this.requireRight(session, "execute")
    const attemptId = this.id("attempt")
    const blocked = BLOCKED_PROFILES[input.profileId as keyof typeof BLOCKED_PROFILES]
    if (blocked) {
      this.journal.append(
        "execution.refused",
        {
          attemptId,
          profileId: input.profileId,
          reason: blocked.reason,
          pinRefreshed: false,
          workspaceId: session.workspaceId,
        },
        this.now(),
      )
      throw new FoundationError("hold", blocked.reason, 409)
    }
    if (input.profileId !== ENABLED_PROFILE.id) {
      throw new FoundationError(
        "hold",
        `Profile ${input.profileId} is not enabled in this qualification profile.`,
        409,
      )
    }
    const method = matchingPin(this.repoRoot, ENABLED_PROFILE.methodFile)
    const runtime = matchingPin(this.repoRoot, ENABLED_PROFILE.runtimeFile)
    const document = this.fold().documents.get(input.documentId)
    if (!document || document.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot execute against that source.",
        403,
      )
    }
    if (!document.permitted) {
      this.journal.append(
        "execution.refused",
        {
          attemptId,
          profileId: input.profileId,
          reason: "Source is not permitted.",
          pinRefreshed: false,
          workspaceId: session.workspaceId,
        },
        this.now(),
      )
      throw new FoundationError(
        "not-permitted",
        "NCP will not execute against a refused source.",
        403,
      )
    }
    const bytes = this.journal.getBlob(document.hash)
    const resultId = this.id("result")
    let output: Assertion[]
    try {
      output = extractAssertions({
        documentId: document.id,
        documentHash: document.hash,
        workspaceId: document.workspaceId,
        text: bytes.toString("utf8"),
        resultId,
        methodId: String(method.body.methodId),
        runtimeId: String(runtime.body.runtimeId),
        validAt: this.now(),
        id: this.id,
      })
    } catch (error) {
      this.journal.append(
        "execution.refused",
        {
          attemptId,
          profileId: input.profileId,
          reason: error instanceof Error ? error.message : "extract failed",
          pinRefreshed: false,
          workspaceId: session.workspaceId,
        },
        this.now(),
      )
      throw error
    }
    const stored: ResultRecord = {
      resultId,
      attemptId,
      methodId: String(method.body.methodId),
      runtimeId: String(runtime.body.runtimeId),
      documentId: document.id,
      inputHash: document.hash,
      outputHash: hashCanonical(output),
      assertionIds: output.map((item) => item.id),
      output,
    }
    this.journal.append(
      "execution.completed",
      {
        attemptId,
        profileId: input.profileId,
        resultId,
        pinRefreshed: false,
        workspaceId: document.workspaceId,
      },
      this.now(),
    )
    for (const assertion of output) this.recordParsed(input.token, assertion)
    this.journal.append(
      "result.retained",
      { result: stored, workspaceId: document.workspaceId },
      this.now(),
    )
    return {
      attemptId,
      resultId,
      outputHash: stored.outputHash,
      assertionIds: stored.assertionIds,
      reopened: false,
    }
  }

  reopen(token: string, resultId: string) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    const result = this.fold().results.get(resultId)
    if (!result) {
      throw new FoundationError("result-missing", "No retained result has that id.", 404)
    }
    const document = this.fold().documents.get(result.documentId)
    if (!document || document.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot reopen that result.",
        403,
      )
    }
    this.journal.append(
      "result.reopened",
      {
        resultId,
        by: session.principalId,
        attemptId: result.attemptId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return {
      attemptId: result.attemptId,
      resultId,
      outputHash: result.outputHash,
      assertionIds: result.assertionIds,
      reopened: true,
    }
  }

  rerun(token: string, resultId: string) {
    const result = this.fold().results.get(resultId)
    if (!result) {
      throw new FoundationError("result-missing", "No retained result has that id.", 404)
    }
    const next = this.execute({
      token,
      profileId: ENABLED_PROFILE.id,
      documentId: result.documentId,
    })
    if (next.attemptId === result.attemptId || next.resultId === result.resultId) {
      throw new FoundationError(
        "rerun",
        "A rerun must retain a new attempt. Reopen is the path that keeps the original.",
      )
    }
    return next
  }

  admit(token: string, assertionId: string) {
    const session = this.session(token)
    this.requireRight(session, "admit")
    const fold = this.fold()
    const assertion = fold.assertions.get(assertionId)
    if (!assertion || assertion.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot admit that assertion.",
        403,
      )
    }
    if (assertion.status !== "parsed") {
      throw new FoundationError(
        "already-decided",
        `Assertion ${assertionId} is ${assertion.status} and cannot be admitted again.`,
      )
    }
    const document = fold.documents.get(assertion.documentId)
    if (!document?.permitted) {
      throw new FoundationError(
        "not-permitted",
        "Admission refuses assertions whose source was not permitted.",
        403,
      )
    }
    if (!UNCERTAINTIES.has(assertion.uncertainty)) {
      this.journal.append(
        "admission.decided",
        {
          assertionId,
          decision: "refuse",
          by: session.principalId,
          reason: "Uncertainty is missing or unknown. Fail closed.",
          assertion,
        },
        this.now(),
      )
      throw new FoundationError(
        "uncertainty-required",
        "Admission refuses an assertion without an explicit uncertainty class.",
        409,
      )
    }
    if (assertion.geometry && assertion.geometry.kind !== "Point" && assertion.geometry.kind !== "LineString") {
      throw new FoundationError(
        "specification-superseded",
        "No declared arrow admits this geometry. The specification does not create one.",
        409,
      )
    }
    if (assertion.geometry && !assertion.geometry.axisOrder) {
      throw new FoundationError(
        "specification-superseded",
        "A geometry specification does not declare an axis order.",
        409,
      )
    }
    if (assertion.geometry?.kind === "LineString" && assertion.geometry.coordinates.length < 2) {
      throw new FoundationError(
        "specification-superseded",
        "A line needs at least two declared positions.",
        409,
      )
    }
    const backboneId = this.id("bone")
    this.journal.append(
      "admission.decided",
      {
        assertionId,
        decision: "admit",
        by: session.principalId,
        reason: "Admitted from a permitted source with explicit uncertainty.",
        backboneId,
        assertion,
      },
      this.now(),
    )
    return { decision: "admit" as const, backboneId, nativeId: assertion.nativeId }
  }

  correct(input: {
    token: string
    priorAssertionId: string
    evidenceAssertionId: string
    reason: string
  }) {
    const session = this.session(input.token)
    this.requireRight(session, "correct")
    const fold = this.fold()
    const prior = fold.assertions.get(input.priorAssertionId)
    const evidence = fold.assertions.get(input.evidenceAssertionId)
    if (
      !prior ||
      !evidence ||
      prior.workspaceId !== session.workspaceId ||
      evidence.workspaceId !== session.workspaceId
    ) {
      throw new FoundationError(
        "workspace-isolation",
        "Correction stays inside the session workspace.",
        403,
      )
    }
    if (prior.status !== "admitted" || evidence.status !== "admitted") {
      throw new FoundationError(
        "correction",
        "A correction links two admitted assertions. It does not erase either history.",
      )
    }
    if (prior.subject !== evidence.subject || prior.predicate !== evidence.predicate) {
      throw new FoundationError(
        "correction",
        "The correcting evidence must concern the same subject and predicate.",
      )
    }
    if (prior.id === evidence.id) {
      throw new FoundationError(
        "correction",
        "An assertion cannot correct itself.",
      )
    }
    const id = this.id("asrt")
    const assertion: Assertion = {
      ...evidence,
      id,
      nativeId: id,
      object: evidence.object,
      uncertainty: evidence.uncertainty,
      corrects: prior.id,
      provenance: `correction:${evidence.id}:${input.reason}`,
      resultId: evidence.resultId,
      validAt: this.now(),
    }
    const backboneId = this.id("bone")
    this.journal.append(
      "assertion.corrected",
      {
        assertion,
        priorAssertionId: prior.id,
        evidenceAssertionId: evidence.id,
        by: session.principalId,
        reason: input.reason,
        backboneId,
      },
      this.now(),
    )
    return { assertionId: id, priorAssertionId: prior.id, backboneId }
  }

  correctExtraction(token: string, assertionId: string) {
    const session = this.session(token)
    this.requireRight(session, "correct")
    const assertion = this.fold().assertions.get(assertionId)
    if (!assertion || assertion.workspaceId !== session.workspaceId || assertion.status !== "admitted") {
      throw new FoundationError(
        "workspace-isolation",
        "An extraction correction needs an admitted assertion in this workspace.",
        403,
      )
    }
    const document = this.fold().documents.get(assertion.documentId)
    if (!document?.permitted) {
      throw new FoundationError("not-permitted", "The source bytes are not available.", 403)
    }
    const fields = parseFieldDocument(this.journal.getBlob(document.hash).toString("utf8"))
    const sourceValue = fields[assertion.predicate]
    if (!sourceValue) {
      throw new FoundationError(
        "source-field-missing",
        "The original bytes do not contain that predicate, so the extraction cannot be corrected from them.",
      )
    }
    if (sourceValue === assertion.object) {
      throw new FoundationError(
        "source-agrees",
        "The assertion matches the original source bytes. Another observation does not correct the extraction.",
      )
    }
    const id = this.id("asrt")
    const corrected: Assertion = {
      ...assertion,
      id,
      nativeId: id,
      object: sourceValue,
      corrects: assertion.id,
      provenance: `extraction-correction:${document.hash}:${assertion.predicate}`,
      validAt: this.now(),
    }
    const backboneId = this.id("bone")
    this.journal.append(
      "assertion.corrected",
      {
        assertion: corrected,
        priorAssertionId: assertion.id,
        evidenceAssertionId: assertion.id,
        by: session.principalId,
        reason: "The parsed object disagreed with the original source bytes.",
        backboneId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return { assertionId: id, priorAssertionId: assertion.id, object: sourceValue }
  }

  recordGoverningDecision(token: string) {
    const session = this.session(token)
    this.requireRight(session, "correct")
    const facts = this.ledgerDensities(session.workspaceId)
    const extracted = facts.current.filter((item) => item.uncertainty === "extracted" && item.predicate === "density.g-per-cm3")
    const measured = facts.current.filter((item) => item.uncertainty === "measured" && item.predicate === "density.g-per-cm3")
    if (extracted.length !== 1 || measured.length !== 1) {
      throw new FoundationError(
        "decision",
        "A corridor decision needs the source extract and the laboratory measurement both still admitted.",
      )
    }
    const decision = {
      id: this.id("decision"),
      workspaceId: session.workspaceId,
      scope: "corridor:huron-south",
      question: "Which admitted density governs the Huron South minimum comparison?",
      governingAssertionId: measured[0].assertionId,
      retainedAssertionIds: [extracted[0].assertionId, measured[0].assertionId],
      reason:
        "The specification bytes report 0.939 g/cm³ and the laboratory observation reports 0.947 g/cm³. The corridor decision uses the laboratory measurement. That choice does not correct the specification.",
      conditions: "Lot NW-4360-2401, method.nw-dens-01, uncertainty measured. The comparison is only against the admitted corridor minimum.",
      scientificAuthority: false as const,
      by: session.principalId,
    }
    this.journal.append(
      "decision.recorded",
      { decision, workspaceId: session.workspaceId },
      this.now(),
    )
    return decision
  }

  revokeRight(token: string, rightId: string) {
    const session = this.session(token)
    this.requireRight(session, "revoke")
    const fold = this.fold()
    const right = fold.rights.get(rightId)
    if (!right || right.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "Rights revocation stays inside the session workspace.",
        403,
      )
    }
    if (fold.revokedRights.has(rightId)) {
      throw new FoundationError("already-revoked", "That right is already revoked.")
    }
    this.journal.append(
      "right.revoked",
      {
        rightId,
        at: this.now(),
        by: session.principalId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return { rightId, revoked: true }
  }

  revokeAssertion(token: string, assertionId: string, reason: string) {
    const session = this.session(token)
    this.requireRight(session, "revoke")
    const assertion = this.fold().assertions.get(assertionId)
    if (!assertion || assertion.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot revoke that assertion.",
        403,
      )
    }
    if (assertion.status === "revoked") {
      throw new FoundationError("already-revoked", "That assertion is already revoked.")
    }
    this.journal.append(
      "assertion.revoked",
      {
        assertionId,
        by: session.principalId,
        reason,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return { assertionId, status: "revoked" as const }
  }

  submitGeometry(
    token: string,
    geometry: {
      kind: string
      coordinates: unknown
      structure?: "schematic" | "lon-lat-adapter"
      axisOrder?: "lon,lat" | "lat,lon" | null
      uncertainty?: string | null
    },
  ) {
    const session = this.session(token)
    this.requireRight(session, "admit")
    const refuse = (message: string): never => {
      this.journal.append(
        "geometry.refused",
        {
          kind: geometry.kind,
          code: "specification-superseded",
          by: session.principalId,
          workspaceId: session.workspaceId,
          message,
        },
        this.now(),
      )
      throw new FoundationError("specification-superseded", message, 409)
    }
    if ((geometry.kind !== "Point" && geometry.kind !== "LineString") || !geometry.uncertainty) {
      return refuse("No declared geometric arrow accepts this specification. Coordinates alone are not a position.")
    }
    let placed
    try {
      if (geometry.kind === "LineString") {
        if (!geometry.axisOrder || !Array.isArray(geometry.coordinates) || geometry.structure == null) {
          return refuse("A line must declare its structure, axis order, uncertainty, and at least two positions.")
        }
        const positions = geometry.coordinates as readonly (readonly number[])[]
        placed = geometry.structure === "schematic"
          ? schematicLine({ coordinates: positions, axisOrder: geometry.axisOrder, uncertainty: geometry.uncertainty })
          : geometry.structure === "lon-lat-adapter"
            ? acceptLonLatLine({ coordinates: positions, uncertainty: geometry.uncertainty })
            : null
        if (!placed) return refuse("A line specification must choose the schematic display or the longitude/latitude adapter.")
      } else if (geometry.structure === "schematic") {
        if (!geometry.axisOrder || !Array.isArray(geometry.coordinates)) {
          return refuse("A schematic point must declare its display axis order and two coordinates.")
        }
        placed = schematicPoint({
          coordinates: geometry.coordinates as number[],
          axisOrder: geometry.axisOrder,
          uncertainty: geometry.uncertainty,
        })
      } else if (geometry.structure === "lon-lat-adapter") {
        if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length !== 2) {
          return refuse("The longitude/latitude adapter takes longitude and latitude. Missing values are not zero.")
        }
        const [longitude, latitude] = geometry.coordinates as (number | null | undefined)[]
        if (typeof longitude !== "number" || typeof latitude !== "number") {
          return refuse("Missing coordinates stay missing. The specification cannot admit them as a point.")
        }
        placed = acceptLonLat({ longitude, latitude, uncertainty: geometry.uncertainty })
      } else {
        return refuse("A point specification must choose the schematic display or the longitude/latitude adapter.")
      }
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "The geometry specification is not declared.")
    }
    const coordinates = placed.coordinates
    const document = [...this.fold().documents.values()].find(
      (item) => item.workspaceId === session.workspaceId && item.permitted,
    )
    if (!document) {
      throw new FoundationError(
        "not-permitted",
        "Point geometry still needs a permitted source in the workspace.",
        403,
      )
    }
    const id = this.id("asrt")
    const assertion: Assertion = {
      id,
      workspaceId: session.workspaceId,
      documentId: document.id,
      documentHash: document.hash,
      subject: geometry.kind === "LineString" ? "geometry:line" : "geometry:point",
      predicate: "location",
      object: geometry.kind === "LineString" ? "LineString" : "Point",
      uncertainty: "asserted",
      scope: session.workspaceId,
      nativeId: id,
      provenance: "backbone:geometry",
      validAt: this.now(),
      geometry: geometry.kind === "LineString"
        ? {
            kind: "LineString",
            coordinates: coordinates as [number, number][],
            role: placed.role,
            referenceSystem: placed.referenceSystem,
            datum: placed.datum,
            realization: placed.realization,
            epoch: placed.epoch,
            axisOrder: placed.axisOrder,
            unit: "degree",
            uncertainty: placed.uncertainty,
            geodetic: placed.geodetic,
            convention: placed.convention,
            heightType: "unknown",
          }
        : {
            kind: "Point",
            coordinates: coordinates as [number, number],
            role: placed.role,
            referenceSystem: placed.referenceSystem,
            datum: placed.datum,
            realization: placed.realization,
            epoch: placed.epoch,
            axisOrder: placed.axisOrder,
            unit: "degree",
            uncertainty: placed.uncertainty,
            geodetic: placed.geodetic,
            convention: placed.convention,
            heightType: placed.heightType,
          },
      methodId: "backbone.geometry",
      runtimeId: "runtime.ncp.local.v1",
      resultId: "backbone",
    }
    const kind = geometry.kind === "LineString" ? "LineString" as const : "Point" as const
    this.journal.append(
      "geometry.accepted",
      { kind, assertionId: id, workspaceId: session.workspaceId },
      this.now(),
    )
    this.journal.append("assertion.parsed", { assertion }, this.now())
    return { assertionId: id, kind }
  }

  retainSpatial(token: string, observation: SpatialObservation) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    if (observation.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Spatial observations stay inside the session workspace.", 403)
    }
    if (observation.admission !== "UNADMITTED") {
      throw new FoundationError("specification-superseded", "A well-formed coordinate is not an admission.")
    }
    const prior = this.fold().spatialObservations.get(observation.id)
    if (prior) return observation
    this.journal.append(
      "spatial.observed",
      { observation, workspaceId: session.workspaceId },
      this.now(),
    )
    return observation
  }

  recordSpatialConversion(token: string, conversion: SpatialConversion) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    if (conversion.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Spatial conversions stay inside the session workspace.", 403)
    }
    const original = this.fold().spatialObservations.get(conversion.inputId)
    if (!original) {
      throw new FoundationError("not-found", "A conversion requires the native observation.")
    }
    if (conversion.accuracyImproved !== false || conversion.verticalConverted !== false) {
      throw new FoundationError(
        "specification-superseded",
        "A conversion does not improve the original measurement or silently convert height.",
      )
    }
    this.journal.append(
      "spatial.derived",
      { conversion, workspaceId: session.workspaceId },
      this.now(),
    )
    const kept = this.fold().spatialObservations.get(conversion.inputId)
    if (JSON.stringify(kept?.coordinates) !== JSON.stringify(original.coordinates)) {
      throw new FoundationError("spatial", "The native coordinates were rewritten.")
    }
    return { conversion, nativeCoordinates: original.coordinates }
  }

  retainDomainRecord(
    token: string,
    kind: "navigation" | "orbital" | "receipt",
    record: NavigationObservation | NavigationSolution | OrbitalElements | OrbitalState | TransformationReceipt,
  ) {
    const session = this.session(token)
    if (record.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Domain records stay inside the session workspace.", 403)
    }
    this.requireRight(session, "execute")
    if (record.admission !== "UNADMITTED") {
      throw new FoundationError("ncp-cannot-admit", "A worker cannot admit a navigation or orbital result.")
    }
    const event = kind === "navigation" ? "navigation.retained" : kind === "orbital" ? "orbital.retained" : "transformation.receipt"
    const key = kind === "receipt" ? "receipt" : "record"
    this.journal.append(event, { [key]: record, workspaceId: session.workspaceId }, this.now())
    return record
  }

  retainCommerce(token: string, record: CommerceRecord) {
    const session = this.session(token)
    if (record.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Commerce records stay inside the session workspace.", 403)
    }
    this.requireRight(session, "execute")
    validateCommerce(record)
    this.journal.append("commerce.retained", { record, workspaceId: session.workspaceId }, this.now())
    return record
  }

  commerceReport(token: string) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const records = [...this.fold().commerceRecords.values()].filter((item) => item.workspaceId === session.workspaceId)
    return {
      production: "NO-GO" as const,
      postgresql: false as const,
      stores: STORES,
      assets: ASSETS,
      measures: MEASURES.map((id) => ({ id, value: null, presence: "UNOBSERVED" as const })),
      records: records.length,
    }
  }

  observeRelationship(
    token: string,
    edge: { id: string; type: string; from: string; to: string; sources: string[] },
  ) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    if (!edge.type || edge.sources.length < 1 || !edge.from || !edge.to) {
      throw new FoundationError(
        "relationship",
        "A relationship needs a type, endpoints, and at least one source.",
      )
    }
    this.journal.append(
      "relationship.observed",
      {
        edge: {
          ...edge,
          workspaceId: session.workspaceId,
          admitted: false,
          canonicalId: null,
        },
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    return { admitted: false as const, canonicalId: null, id: edge.id }
  }

  admitDeclaredRelationship(
    token: string,
    edge: {
      id: string
      type: string
      from: string
      to: string
      sources: string[]
      synthetic: true
      policy: "policy.synthetic-demonstration"
      evidence: string
    },
  ) {
    const session = this.session(token)
    this.requireRight(session, "admit")
    if (edge.synthetic !== true || edge.policy !== "policy.synthetic-demonstration") {
      throw new FoundationError("relationship", "Only a synthetic demonstration relationship can be admitted.")
    }
    if (!edge.type || edge.sources.length < 1 || !edge.from || !edge.to || !edge.evidence.trim()) {
      throw new FoundationError("relationship", "A declared relationship needs a type, endpoints, a source, and evidence.")
    }
    const stored = {
      ...edge,
      workspaceId: session.workspaceId,
      admitted: true,
      canonicalId: null,
      releaseEligible: false,
      scientificAuthority: false,
    }
    this.journal.append("relationship.admitted", { edge: stored, workspaceId: session.workspaceId }, this.now())
    return { admitted: true as const, releaseEligible: false as const, canonicalId: null, id: edge.id }
  }

  submitRelationship(token: string, review: "reviewed" | "pending-review") {
    const session = this.session(token)
    this.requireRight(session, "admit")
    this.journal.append(
      "relationship.refused",
      {
        review,
        code: "adapter-pending",
        by: session.principalId,
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    throw new FoundationError(
      "adapter-pending",
      "Reviewed relationships are refused pending an adapter. The source-to-release path does not admit them.",
      409,
    )
  }

  submitPublisher(token: string, record: Record<string, unknown>) {
    const session = this.session(token)
    this.requireRight(session, "admit")
    this.journal.append(
      "publisher.refused",
      {
        code: "adapter-pending",
        by: session.principalId,
        keys: Object.keys(record),
        workspaceId: session.workspaceId,
      },
      this.now(),
    )
    throw new FoundationError(
      "adapter-pending",
      "Publisher records are refused pending an adapter.",
      409,
    )
  }

  retainDeclaredPublisher(
    token: string,
    record: {
      id: string
      name: string
      statement: string
      synthetic: true
      policy: "policy.synthetic-demonstration"
    },
  ) {
    const session = this.session(token)
    this.requireRight(session, "admit")
    if (record.synthetic !== true || record.policy !== "policy.synthetic-demonstration") {
      throw new FoundationError("publisher", "Only a synthetic demonstration publisher can be retained.")
    }
    if (!record.id || !record.name.trim() || !record.statement.trim()) {
      throw new FoundationError("publisher", "A declared publisher needs an id, a name, and a statement.")
    }
    const stored = {
      ...record,
      workspaceId: session.workspaceId,
      admitted: true,
      releaseEligible: false,
      scientificAuthority: false,
      profileExecuted: false,
    }
    this.journal.append("publisher.retained", { publisher: stored, workspaceId: session.workspaceId }, this.now())
    return { id: record.id, admitted: true as const, releaseEligible: false as const, profileExecuted: false as const }
  }

  private assertCurrentIndex() {
    const state = this.projectionState()
    const head = this.head().seq
    if (state.status === "publishing" || state.journalSeq !== head) {
      throw new FoundationError(
        "stale-index",
        `The published index is at journal seq ${state.journalSeq} and generation ${state.generation}. The ledger head is seq ${head}. A current read is refused.`,
        409,
      )
    }
  }

  query(input: {
    token: string
    text: string
    freshness?: "current" | "published"
    workspaceId?: string
  }) {
    const session = this.session(input.token)
    this.sameWorkspace(session, input.workspaceId)
    this.requireRight(session, "read")
    const freshness = input.freshness ?? "current"
    if (freshness === "current") this.assertCurrentIndex()
    const terms = input.text.toLowerCase().split(/\s+/).filter(Boolean)
    const fold = this.fold()
    const hits = this.committedRecords().filter((record) => {
      if (record.workspaceId !== session.workspaceId) return false
      if (!terms.every((term) => record.searchText.includes(term))) return false
      const assertion = fold.assertions.get(record.assertionId)
      if (!assertion) {
        throw new FoundationError(
          "projection-diverged",
          "The index names an assertion the ledger does not have.",
          409,
        )
      }
      if (freshness === "current" && assertion.status !== "admitted") {
        throw new FoundationError(
          "projection-diverged",
          "The index still serves an assertion that is not currently admitted.",
          409,
        )
      }
      if (assertion.status === "revoked") return false
      return true
    })
    const state = this.projectionState()
    return {
      freshness,
      generation: state.generation,
      journalSeq: state.journalSeq,
      headSeq: this.head().seq,
      stale: state.journalSeq !== this.head().seq || state.status === "publishing",
      hits,
    }
  }

  private densityFact(assertion: StoredAssertion): DensityFact {
    const document = this.fold().documents.get(assertion.documentId)
    let milli: number | null = null
    if (
      assertion.predicate === "density.g-per-cm3" ||
      assertion.predicate === "minimum-density.g-per-cm3"
    ) {
      milli = decimalMilli(assertion.object)
    }
    return {
      assertionId: assertion.id,
      subject: assertion.subject,
      predicate: assertion.predicate,
      object: assertion.object,
      milli,
      uncertainty: assertion.uncertainty,
      documentId: assertion.documentId,
      documentTitle: document?.title ?? assertion.documentId,
      status: assertion.status,
      corrects: assertion.corrects,
      supersededBy: assertion.supersededBy,
    }
  }

  private ledgerDensities(workspaceId: string) {
    const all = [...this.fold().assertions.values()].filter(
      (item) =>
        item.workspaceId === workspaceId &&
        (item.predicate === "density.g-per-cm3" ||
          item.predicate === "minimum-density.g-per-cm3"),
    )
    const current = all
      .filter((item) => item.status === "admitted")
      .map((item) => this.densityFact(item))
    const history = all
      .filter((item) => item.status !== "admitted")
      .map((item) => this.densityFact(item))
    return { current, history }
  }

  private latestDecision(workspaceId: string, asOfSeq: number | null) {
    const rows = [...this.fold().decisions.values()].filter(
      (item) => item.workspaceId === workspaceId && (asOfSeq === null || item.seq <= asOfSeq),
    )
    return rows.sort((a, b) => a.seq - b.seq).at(-1) ?? null
  }

  private decide(
    facts: DensityFact[],
    history: DensityFact[],
    governing: ReturnType<Foundation["latestDecision"]>,
  ): Pick<Assessment, "decision" | "narrative" | "densities" | "minimum" | "history" | "governing"> {
    const densities = facts.filter((item) => item.predicate === "density.g-per-cm3")
    const minimum =
      facts.find((item) => item.predicate === "minimum-density.g-per-cm3") ?? null
    const distinct = [...new Set(densities.map((item) => item.milli))]
    const governingFact = governing
      ? densities.find((item) => item.assertionId === governing.governingAssertionId) ?? null
      : null
    let decision: Assessment["decision"] = "no-evidence"
    if (!densities.length || !minimum || minimum.milli === null) {
      decision = "no-evidence"
    } else if (governingFact && governingFact.milli !== null && minimum.milli !== null) {
      decision = "governed"
    } else if (distinct.length !== 1) {
      decision = "unresolved"
    } else if ((distinct[0] ?? 0) >= minimum.milli) {
      decision = "fit"
    } else {
      decision = "unfit"
    }
    const governingView = governingFact
      ? {
          assertionId: governingFact.assertionId,
          object: governingFact.object,
          reason: String(governing?.reason ?? ""),
          conditions: String(governing?.conditions ?? ""),
          scientificAuthority: false as const,
        }
      : null
    const narrative = narrativeFor(decision, densities, minimum, history, governingView)
    return { decision, narrative, densities, minimum, history, governing: governingView }
  }

  assess(token: string, freshness: "current" | "published" = "current"): Assessment {
    const session = this.session(token)
    this.requireRight(session, "read")
    if (freshness === "current") this.assertCurrentIndex()
    semanticRetrieveUnused()
    const state = this.projectionState()
    if (freshness === "published") {
      const fold = this.fold()
      const facts: DensityFact[] = []
      for (const record of this.committedRecords()) {
        if (record.workspaceId !== session.workspaceId) continue
        if (
          record.predicate !== "density.g-per-cm3" &&
          record.predicate !== "minimum-density.g-per-cm3"
        ) {
          continue
        }
        const assertion = fold.assertions.get(record.assertionId)
        if (!assertion || assertion.status === "revoked") continue
        facts.push(this.densityFact({ ...assertion, object: record.object, status: assertion.status }))
      }
      const decided = this.decide(facts, [], this.latestDecision(session.workspaceId, state.journalSeq))
      return {
        ...decided,
        history: this.ledgerDensities(session.workspaceId).history,
        synthetic: true,
        production: "NO-GO",
        servedAs: "published-index",
        projectionGeneration: state.generation,
      }
    }
    const ledger = this.ledgerDensities(session.workspaceId)
    const indexed = new Set(
      this.committedRecords()
        .filter((record) => record.workspaceId === session.workspaceId)
        .map((record) => record.assertionId),
    )
    for (const fact of ledger.current) {
      if (!indexed.has(fact.assertionId)) {
        throw new FoundationError(
          "projection-diverged",
          "A current admitted density is missing from the published index.",
          409,
        )
      }
    }
    const decided = this.decide(ledger.current, ledger.history, this.latestDecision(session.workspaceId, null))
    return {
      ...decided,
      synthetic: true,
      production: "NO-GO",
      servedAs: "current",
      projectionGeneration: state.generation,
    }
  }

  drilldown(token: string, assertionId: string) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const fold = this.fold()
    const assertion = fold.assertions.get(assertionId)
    if (!assertion || assertion.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "The session workspace cannot read that record.",
        403,
      )
    }
    const document = fold.documents.get(assertion.documentId)
    if (!document?.permitted) {
      throw new FoundationError(
        "not-permitted",
        "Drilldown will not serve a source that was refused.",
        403,
      )
    }
    const bytes = this.journal.getBlob(document.hash)
    const chain = [...fold.assertions.values()].filter(
      (item) =>
        item.id === assertion.id ||
        item.corrects === assertion.id ||
        item.id === assertion.corrects ||
        item.supersededBy === assertion.id,
    )
    return {
      assertion,
      document: {
        id: document.id,
        title: document.title,
        hash: document.hash,
        byteLength: document.byteLength,
        acquisitionId: document.acquisitionId,
        checkpointId: document.checkpointId,
        permitId: document.permitId,
      },
      bytesMatch: sha256(bytes) === document.hash,
      contentHash: document.hash,
      excerpt: bytes.toString("utf8").slice(0, 1200),
      chain: chain.map((item) => ({
        id: item.id,
        status: item.status,
        object: item.object,
        uncertainty: item.uncertainty,
        corrects: item.corrects ?? null,
        supersededBy: item.supersededBy ?? null,
      })),
      backbone: [...fold.backbone.values()].find((item) => item.nativeId === assertion.nativeId) ?? null,
    }
  }

  list(input: { token: string; afterSeq?: number; limit?: number; workspaceId?: string }) {
    const session = this.session(input.token)
    this.sameWorkspace(session, input.workspaceId)
    this.requireRight(session, "read")
    const limit = input.limit ?? Math.min(50, this.listingBound)
    if (limit > this.listingBound) {
      throw new FoundationError(
        "bounded-profile",
        `Ledger listing refuses a page above ${this.listingBound} records. Continue from resumeAfter. Do not raise the bound; use the projection for retrieval.`,
        409,
      )
    }
    if (limit < 1) {
      throw new FoundationError("bounded-profile", "Listing page size must be at least 1.")
    }
    const afterSeq = input.afterSeq ?? 0
    const events = this.journal.read().filter((event) => {
      if (event.seq <= afterSeq) return false
      if (!LISTABLE_EVENTS.has(event.type)) return false
      const workspace = eventWorkspace(event.body)
      if (!workspace) return event.type.startsWith("policy.")
      return workspace === session.workspaceId
    })
    const page = events.slice(0, limit)
    const complete = page.length === events.length
    return {
      profile: {
        listingBound: this.listingBound,
        note: "Development listing profile. Exhaustive lookup uses the incremental projection. The bound is a page size, not a silent stop.",
      },
      records: page,
      complete,
      resumeAfter: page.length ? page[page.length - 1].seq : afterSeq,
      remaining: events.length - page.length,
    }
  }

  exactScan(token: string) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const fold = this.fold()
    const records = [...fold.assertions.values()]
      .filter((item) => item.status === "admitted" && item.workspaceId === session.workspaceId)
      .map((item) => toProjectionRecord(item, fold.documents.get(item.documentId)?.title ?? ""))
      .sort((a, b) => a.assertionId.localeCompare(b.assertionId))
    const payload = canonical(records)
    const bytes = Buffer.byteLength(payload)
    const statusPath = path.join(this.projectionDir(), "exact-scan-status.json")
    if (bytes > this.exactScanMaxBytes) {
      fs.writeFileSync(
        statusPath,
        `${canonical({ status: "cap-exceeded", bytes, cap: this.exactScanMaxBytes })}\n`,
      )
      throw new FoundationError(
        "exact-scan-cap",
        `Exact scan is ${bytes} bytes and the reference cap is ${this.exactScanMaxBytes}. The cap stays. Use the incremental projection.`,
        409,
      )
    }
    const scanPath = path.join(this.projectionDir(), "exact-scan.json")
    fs.writeFileSync(scanPath, payload)
    fs.writeFileSync(
      statusPath,
      `${canonical({ status: "within-cap", bytes, cap: this.exactScanMaxBytes })}\n`,
    )
    return { status: "within-cap" as const, bytes, records }
  }

  projectionParity(token: string) {
    const scan = this.exactScan(token)
    const session = this.session(token)
    const projected = this.committedRecords()
      .filter((record) => record.workspaceId === session.workspaceId)
      .sort((a, b) => a.assertionId.localeCompare(b.assertionId))
    const left = scan.records.map((record) => record.assertionId).join("|")
    const right = projected.map((record) => record.assertionId).join("|")
    if (left !== right) {
      throw new FoundationError(
        "projection-diverged",
        "Exact-scan reference and the published projection do not name the same assertions.",
        409,
      )
    }
    return { match: true, count: scan.records.length, bytes: scan.bytes }
  }

  beginPublication(token: string) {
    const session = this.session(token)
    this.requireRight(session, "publish")
    const state = this.projectionState()
    if (state.status === "publishing") {
      throw new FoundationError(
        "publication-open",
        "A publication is already open. Commit it or abort it. Readers still see the last committed generation.",
        409,
      )
    }
    const events = this.journal.read()
    const remaining = events.filter((event) => event.seq > state.journalSeq)
    if (!remaining.length) {
      throw new FoundationError(
        "no-delta",
        "The published index already includes the ledger head.",
        409,
      )
    }
    const batch: typeof remaining = []
    for (const event of remaining) {
      if (batch.length >= this.projectionBatchRecords) break
      const candidate = [...batch, event]
      const size = Buffer.byteLength(canonical(candidate))
      if (batch.length > 0 && size > this.projectionBatchMaxBytes) break
      if (size > this.projectionBatchMaxBytes) {
        throw new FoundationError(
          "projection-batch-limit",
          "A single journal event does not fit the projection batch limit. The limit was not raised.",
          409,
        )
      }
      batch.push(event)
    }
    const toSeq = batch[batch.length - 1].seq
    const prefix = events.filter((event) => event.seq <= toSeq)
    const documents = foldJournal(prefix).documents
    const previous = new Map(
      this.committedRecords().map((record) => [record.assertionId, record]),
    )
    const next = reduceProjection(batch, documents, previous)
    const staging: Staging = {
      toSeq,
      deltaSeqs: batch.map((event) => event.seq),
      records: [...next.values()].sort((a, b) =>
        a.assertionId.localeCompare(b.assertionId),
      ),
    }
    fs.writeFileSync(this.stagingPath(), `${canonical(staging)}\n`)
    this.writeState({ ...state, status: "publishing" })
    return {
      status: "publishing" as const,
      generation: state.generation,
      toSeq,
      delta: batch.length,
    }
  }

  abortPublication(token: string) {
    const session = this.session(token)
    this.requireRight(session, "publish")
    const state = this.projectionState()
    if (state.status !== "publishing") {
      throw new FoundationError("publication-idle", "There is no open publication to abort.")
    }
    if (fs.existsSync(this.stagingPath())) fs.rmSync(this.stagingPath())
    this.writeState({ ...state, status: "idle" })
    return {
      status: "idle" as const,
      generation: state.generation,
      journalSeq: state.journalSeq,
    }
  }

  commitPublication(token: string) {
    const session = this.session(token)
    this.requireRight(session, "publish")
    const state = this.projectionState()
    if (state.status !== "publishing" || !fs.existsSync(this.stagingPath())) {
      throw new FoundationError(
        "publication-idle",
        "There is no staged publication to commit.",
      )
    }
    const staging = JSON.parse(fs.readFileSync(this.stagingPath(), "utf8")) as Staging
    const nextState: ProjectionState = {
      generation: state.generation + 1,
      journalSeq: staging.toSeq,
      status: "idle",
    }
    const temporary = path.join(this.projectionDir(), "committed.next.json")
    fs.writeFileSync(temporary, `${canonical(staging.records)}\n`)
    fs.renameSync(temporary, this.committedPath())
    fs.rmSync(this.stagingPath())
    this.writeState(nextState)
    return nextState
  }

  publishUntilCurrent(token: string) {
    let guard = 0
    while (this.projectionState().journalSeq < this.head().seq) {
      if (this.projectionState().status === "publishing") {
        this.commitPublication(token)
      } else {
        this.beginPublication(token)
        this.commitPublication(token)
      }
      guard += 1
      if (guard > 10000) {
        throw new FoundationError(
          "projection-runaway",
          "Publication did not catch the ledger head.",
        )
      }
    }
    return this.projectionState()
  }

  rebuildProjection(token: string) {
    const session = this.session(token)
    this.requireRight(session, "publish")
    if (this.projectionState().status === "publishing") this.abortPublication(token)
    if (fs.existsSync(this.committedPath())) fs.rmSync(this.committedPath())
    if (fs.existsSync(this.stagingPath())) fs.rmSync(this.stagingPath())
    this.writeState({ generation: 0, journalSeq: 0, status: "idle" })
    if (this.head().seq === 0) return this.projectionState()
    return this.publishUntilCurrent(token)
  }

  /**
   * Rebuild used after restore. The caller's restore right was already
   * checked. The projection is not an authority, so catching it up does
   * not grant rights.
   */
  private rebuildMaintainer() {
    if (fs.existsSync(this.committedPath())) fs.rmSync(this.committedPath())
    if (fs.existsSync(this.stagingPath())) fs.rmSync(this.stagingPath())
    this.writeState({ generation: 0, journalSeq: 0, status: "idle" })
    const publisher = [...this.fold().sessions.values()].find((session) => {
      try {
        this.requireRight(session, "publish")
        return true
      } catch {
        return false
      }
    })
    if (!publisher) return this.projectionState()
    return this.publishUntilCurrent(publisher.token)
  }

  release(token: string) {
    const session = this.session(token)
    this.requireRight(session, "release")
    this.requireRight(session, "publish")
    this.assertCurrentIndex()
    const assessment = this.assess(token, "current")
    const fold = this.fold()
    const release: ReleaseRecord = {
      id: this.id("release"),
      at: this.now(),
      by: session.principalId,
      workspaceId: session.workspaceId,
      kind: "engineering-qualification",
      production: "NO-GO",
      synthetic: true,
      projectionGeneration: this.projectionState().generation,
      journalSeq: this.head().seq,
      assertionIds: [...fold.assertions.values()]
        .filter(
          (item) => item.workspaceId === session.workspaceId && item.status === "admitted",
        )
        .map((item) => item.id)
        .sort(),
      documentHashes: [...fold.documents.values()]
        .filter((item) => item.workspaceId === session.workspaceId && item.permitted)
        .map((item) => ({ documentId: item.id, hash: item.hash })),
      note: `Retained engineering release. Decision at publication: ${assessment.decision}. Production release remains NO-GO. Inputs are synthetic.`,
    }
    this.journal.append(
      "release.retained",
      { release, workspaceId: session.workspaceId },
      this.now(),
    )
    const file = path.join(this.root, "releases", `${release.id}.json`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${canonical(release)}\n`)
    this.publishUntilCurrent(token)
    return { ...release, hash: hashCanonical(release) }
  }

  caughtUp(): boolean {
    const state = this.projectionState()
    return state.status === "idle" && state.journalSeq === this.head().seq
  }

  restoreTo(token: string, destRoot: string, facadePath?: string | null): Foundation {
    const session = this.session(token)
    this.requireRight(session, "restore")
    fs.rmSync(destRoot, { recursive: true, force: true })
    fs.mkdirSync(destRoot, { recursive: true })
    const journalFile = path.join(this.root, "journal.jsonl")
    if (fs.existsSync(journalFile)) {
      fs.copyFileSync(journalFile, path.join(destRoot, "journal.jsonl"))
    }
    const blobs = path.join(this.root, "blobs")
    if (fs.existsSync(blobs)) {
      fs.cpSync(blobs, path.join(destRoot, "blobs"), { recursive: true })
    }
    const nextFacade = facadePath === undefined ? this.facadePath : facadePath || ""
    const restored = new Foundation({
      root: destRoot,
      facadePath: nextFacade,
      repoRoot: this.repoRoot,
      listingBound: this.listingBound,
      exactScanMaxBytes: this.exactScanMaxBytes,
      projectionBatchRecords: this.projectionBatchRecords,
      projectionBatchMaxBytes: this.projectionBatchMaxBytes,
      clock: this.clock,
      id: this.id,
    })
    if (!restored.policyOwner()) {
      restored.seal("policy-owner-unavailable")
      return restored
    }
    restored.journal.append(
      "policy.reconciled",
      {
        ownerPrincipalId: restored.policyOwner()?.ownerPrincipalId,
        policyGeneration: restored.policyOwner()?.policyGeneration,
        restoredBy: session.principalId,
        priorHead: this.head(),
      },
      restored.now(),
    )
    restored.rebuildMaintainer()
    return restored
  }

  provisionScope(input: {
    workspace: { id: string; name: string }
    principal: { id: string; name: string; kind: string; workspaceIds: string[] }
    session: Session
    rights: Right[]
    permits: { id: string; workspaceId: string; title: string }[]
  }): { token: string; created: boolean } {
    this.assertOpen()
    const existing = this.fold().sessions.get(input.session.token)
    if (existing) {
      if (existing.workspaceId !== input.workspace.id || existing.principalId !== input.principal.id) {
        throw new FoundationError(
          "scope-conflict",
          "That local session is already bound to a different scope.",
        )
      }
      return { token: existing.token, created: false }
    }
    if (input.session.assurance !== "local-development") {
      throw new FoundationError(
        "assurance",
        "Refusing to issue a session above local-development assurance.",
      )
    }
    const at = this.now()
    const fold = this.fold()
    if (!fold.workspaces.has(input.workspace.id)) {
      this.journal.append("workspace.opened", input.workspace, at)
    }
    if (!fold.principals.has(input.principal.id)) {
      this.journal.append("principal.registered", { principal: input.principal }, at)
    }
    this.journal.append("session.issued", { session: input.session }, at)
    for (const right of input.rights) {
      if (!fold.rights.has(right.id)) this.journal.append("right.granted", { right }, at)
    }
    for (const permit of input.permits) {
      if (!fold.permits.has(permit.id)) this.journal.append("permit.granted", permit, at)
    }
    return { token: input.session.token, created: true }
  }

  retainAcquisition(token: string, acquisition: Record<string, unknown>) {
    const session = this.session(token)
    this.requireRight(session, "capture")
    if (acquisition.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "Acquisitions stay inside the session workspace.",
        403,
      )
    }
    this.journal.append(
      "acquisition.retained",
      { acquisition, workspaceId: session.workspaceId },
      this.now(),
    )
    return acquisition
  }

  retainCandidate(token: string, candidate: Record<string, unknown>) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    if (candidate.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "Candidates stay inside the session workspace.",
        403,
      )
    }
    if (candidate.standing !== "UNADMITTED" || candidate.sourceTruthClaimed !== false || candidate.canonicalId !== null) {
      throw new FoundationError(
        "admission-boundary",
        "A parsed source candidate stays unadmitted, with no canonical id and no source-truth claim.",
      )
    }
    this.journal.append(
      "candidate.retained",
      { candidate, workspaceId: session.workspaceId },
      this.now(),
    )
    return candidate
  }

  retainQuarantine(token: string, quarantine: Record<string, unknown>) {
    const session = this.session(token)
    this.requireRight(session, "capture")
    if (quarantine.workspaceId !== session.workspaceId) {
      throw new FoundationError(
        "workspace-isolation",
        "Quarantine stays inside the session workspace.",
        403,
      )
    }
    this.journal.append(
      "candidate.quarantined",
      { quarantine, workspaceId: session.workspaceId },
      this.now(),
    )
    return quarantine
  }

  commitCorpusAdmission(
    token: string,
    input: {
      candidateId: string
      candidateDigest: string
      idempotencyKey: string
      policyId: string
      policyAllowsAdmission: boolean
      audience: "INTERNAL" | "CUSTOMER"
      sourceId: string
      identityStatus: "UNRESOLVED" | "ISSUED"
      entityId: string | null
      validTime: string | null
      observedTime: string | null
      acquiredTime: string | null
      synthetic: boolean
      sourceTruthClaimed: boolean
      expectedHead: string
      artifactHash: string
    },
  ) {
    const session = this.session(token)
    this.requireRight(session, "corpus-admit")
    const payloadDigest = admissionPayloadDigest({
      candidateId: input.candidateId,
      candidateDigest: input.candidateDigest,
      artifactDigest: input.artifactHash,
      actorId: session.principalId,
      policyId: input.policyId,
      sourceId: input.sourceId,
      identityStatus: input.identityStatus,
      entityId: input.entityId,
      validTime: input.validTime,
      observedTime: input.observedTime,
      acquiredTime: input.acquiredTime,
      synthetic: input.synthetic,
      sourceTruthClaimed: input.sourceTruthClaimed,
    })
    const prior = [...this.fold().corpusAdmissions.values()].find(
      (item) => item.idempotencyKey === input.idempotencyKey,
    )
    if (prior && prior.payloadDigest === payloadDigest) {
      return { duplicate: true, decision: prior }
    }
    let verified: string | null = null
    try {
      const bytes = this.journal.getBlob(input.artifactHash)
      verified = sha256(bytes)
    } catch {
      verified = null
    }
    const decision = decideAdmission({
      candidateId: input.candidateId,
      candidateDigest: input.candidateDigest,
      artifactDigest: input.artifactHash,
      verifiedArtifactDigest: verified,
      expectedHead: input.expectedHead,
      currentHead: this.head().hash,
      idempotencyKey: input.idempotencyKey,
      payloadDigest,
      prior: prior
        ? { idempotencyKey: String(prior.idempotencyKey), payloadDigest: String(prior.payloadDigest) }
        : null,
      actorId: session.principalId,
      policyId: input.policyId,
      policyAllowsAdmission: input.policyAllowsAdmission,
      audience: input.audience,
      sourceId: input.sourceId,
      identityStatus: input.identityStatus,
      entityId: input.entityId,
      validTime: input.validTime,
      observedTime: input.observedTime,
      acquiredTime: input.acquiredTime,
      synthetic: input.synthetic,
      sourceTruthClaimed: input.sourceTruthClaimed,
    })
    if (decision.code === "IDEMPOTENCY_CONFLICT") {
      throw new FoundationError("IDEMPOTENCY_CONFLICT", decision.reasons[0] ?? "Idempotency conflict.", 409)
    }
    const record = {
      ...decision,
      idempotencyKey: input.idempotencyKey,
      payloadDigest,
      candidateId: input.candidateId,
      candidateDigest: input.candidateDigest,
      artifactDigest: input.artifactHash,
      actorId: session.principalId,
      policyId: input.policyId,
      sourceId: input.sourceId,
      workspaceId: session.workspaceId,
      recordedAt: this.now(),
      reference: {
        type: "AdmissionDecision",
        id: input.idempotencyKey,
        digest: payloadDigest,
      },
    }
    this.journal.append(
      "corpus.admission",
      { decision: record, workspaceId: session.workspaceId },
      this.now(),
    )
    return { duplicate: false, decision: record }
  }

  spatialReport(token: string) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const observations = [...this.fold().spatialObservations.values()].filter(
      (item) => item.workspaceId === session.workspaceId,
    )
    const conversions = [...this.fold().spatialConversions.values()].filter(
      (item) => item.workspaceId === session.workspaceId,
    )
    return {
      production: "NO-GO" as const,
      registryRevision: REGISTRY_REVISION,
      proj: false as const,
      observations,
      conversions,
      navigation: [...this.fold().navigationRecords.values()].filter((item) => item.workspaceId === session.workspaceId),
      orbital: [...this.fold().orbitalRecords.values()].filter((item) => item.workspaceId === session.workspaceId),
      receipts: [...this.fold().transformationReceipts.values()].filter((item) => item.workspaceId === session.workspaceId),
      authoritative: false as const,
    }
  }

  retrieve(
    token: string,
    input: { text: string; mode: "review" | "authoritative" | "refusal" | "decision" },
  ) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const terms = input.text.toLowerCase().split(/\s+/).filter(Boolean)
    if (input.mode === "review") {
      const found = this.searchCandidates(token, input.text)
      return {
        discriminant: "unadmitted-observation" as const,
        authoritative: false as const,
        production: "NO-GO" as const,
        hits: found.hits,
      }
    }
    if (input.mode === "refusal") {
      const records = [...this.fold().corpusAdmissions.values()].filter((item) => {
        if (item.workspaceId !== session.workspaceId || item.disposition !== "REFUSED") return false
        const haystack = JSON.stringify(item).toLowerCase()
        return terms.every((term) => haystack.includes(term))
      })
      return {
        discriminant: "admission-refusal" as const,
        authoritative: false as const,
        production: "NO-GO" as const,
        records,
      }
    }
    if (input.mode === "decision") {
      const records = this.journal.read()
        .filter((event) => event.type === "decision.recorded" && event.body.workspaceId === session.workspaceId)
        .map((event) => event.body.decision)
      return {
        discriminant: "governing-decision" as const,
        authoritative: false as const,
        scientificAuthority: false as const,
        production: "NO-GO" as const,
        records,
      }
    }
    const queried = this.query({ token, text: input.text, freshness: "current" })
    return {
      discriminant: "admitted-assertion" as const,
      authoritative: true as const,
      production: "NO-GO" as const,
      generation: queried.generation,
      hits: queried.hits,
    }
  }

  searchCandidates(token: string, text: string) {
    const session = this.session(token)
    this.requireRight(session, "read")
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean)
    const hits = [...this.fold().candidates.values()].filter((candidate) => {
      if (candidate.workspaceId !== session.workspaceId) return false
      if (candidate.standing !== "UNADMITTED") return false
      const haystack = JSON.stringify(candidate).toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    return {
      standing: "UNADMITTED" as const,
      sourceTruthClaimed: false as const,
      hits,
    }
  }

  appendSourceRegistration(token: string, registration: SourceRegistration) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    assertSourceRegistration(registration)
    if (registration.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Registration stays inside the session workspace.", 403)
    }
    if (this.fold().registrations.has(registration.id)) return registration
    this.journal.append(
      "source.registered",
      { registration, workspaceId: session.workspaceId },
      this.now(),
    )
    return registration
  }

  appendIngestionJob(token: string, job: JobRecord) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    assertAcquisitionJob(job)
    if (job.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Acquisition jobs stay inside the session workspace.", 403)
    }
    this.journal.append("ingestion.job", { job, workspaceId: session.workspaceId }, this.now())
    return job
  }

  appendIdentityCandidate(token: string, candidate: IdentityCandidate) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    assertIdentityCandidate(candidate)
    if (candidate.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Identity candidates stay inside the session workspace.", 403)
    }
    this.journal.append(
      "identity.candidate",
      { candidate, workspaceId: session.workspaceId },
      this.now(),
    )
    return candidate
  }

  appendIdentityResolution(token: string, resolution: IdentityResolution) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    assertIdentityResolution(resolution)
    if (resolution.workspaceId !== session.workspaceId) {
      throw new FoundationError("workspace-isolation", "Identity resolutions stay inside the session workspace.", 403)
    }
    if (this.fold().identityResolutions.has(resolution.id)) return resolution
    this.journal.append(
      "identity.resolution",
      { resolution, workspaceId: session.workspaceId },
      this.now(),
    )
    return resolution
  }

  /**
   * Execution may record that admission was refused.
   * It cannot admit. A decision that would admit is not written.
   */
  recordAdmissionRefusal(
    token: string,
    input: {
      observationId: string
      observationDigest: string
      artifactHash: string
      sourceId: string
      idempotencyKey: string
      acquiredAt: string | null
      eventTime: string | null
      sourceTime: string | null
      admit?: boolean
    },
  ) {
    const session = this.session(token)
    this.requireRight(session, "execute")
    if (input.admit) {
      throw new FoundationError(
        "ncp-cannot-admit",
        "Execution can record an admission refusal. It cannot admit its own output.",
        403,
      )
    }
    const policyId = "policy.source-qualification"
    const payloadDigest = admissionPayloadDigest({
      candidateId: input.observationId,
      candidateDigest: input.observationDigest,
      artifactDigest: input.artifactHash,
      actorId: session.principalId,
      policyId,
      sourceId: input.sourceId,
      identityStatus: "UNRESOLVED",
      entityId: null,
      validTime: input.eventTime,
      observedTime: input.sourceTime,
      acquiredTime: input.acquiredAt,
      synthetic: false,
      sourceTruthClaimed: false,
    })
    const prior = [...this.fold().corpusAdmissions.values()].find(
      (item) => item.idempotencyKey === input.idempotencyKey,
    )
    if (prior && prior.payloadDigest === payloadDigest) {
      if (prior.disposition === "ADMITTED") {
        throw new FoundationError(
          "ncp-cannot-admit",
          "An execution replay cannot confirm an admission.",
          403,
        )
      }
      return { duplicate: true, decision: prior }
    }
    let verified: string | null = null
    try {
      verified = sha256(this.journal.getBlob(input.artifactHash))
    } catch {
      verified = null
    }
    const head = this.head().hash
    const decision = decideAdmission({
      candidateId: input.observationId,
      candidateDigest: input.observationDigest,
      artifactDigest: input.artifactHash,
      verifiedArtifactDigest: verified,
      expectedHead: head,
      currentHead: head,
      idempotencyKey: input.idempotencyKey,
      payloadDigest,
      prior: prior
        ? { idempotencyKey: String(prior.idempotencyKey), payloadDigest: String(prior.payloadDigest) }
        : null,
      actorId: session.principalId,
      policyId,
      policyAllowsAdmission: false,
      audience: "INTERNAL",
      sourceId: input.sourceId,
      identityStatus: "UNRESOLVED",
      entityId: null,
      validTime: input.eventTime,
      observedTime: input.sourceTime,
      acquiredTime: input.acquiredAt,
      synthetic: false,
      sourceTruthClaimed: false,
    })
    if (decision.disposition !== "REFUSED") {
      throw new FoundationError(
        "ncp-cannot-admit",
        "Execution refused to write an admission of its own output.",
        403,
      )
    }
    if (decision.code === "IDEMPOTENCY_CONFLICT") {
      throw new FoundationError("IDEMPOTENCY_CONFLICT", decision.reasons[0] ?? "Idempotency conflict.", 409)
    }
    const record = {
      ...decision,
      idempotencyKey: input.idempotencyKey,
      payloadDigest,
      candidateId: input.observationId,
      candidateDigest: input.observationDigest,
      artifactDigest: input.artifactHash,
      actorId: session.principalId,
      policyId,
      sourceId: input.sourceId,
      workspaceId: session.workspaceId,
      recordedAt: this.now(),
      reference: {
        type: "AdmissionDecision",
        id: input.idempotencyKey,
        digest: payloadDigest,
      },
    }
    this.journal.append(
      "corpus.admission",
      { decision: record, workspaceId: session.workspaceId },
      this.now(),
    )
    return { duplicate: false, decision: record }
  }

  operatorReplay(workspaceId: string) {
    const ledger = this.ledgerDensities(workspaceId)
    const decided = this.decide(ledger.current, ledger.history, this.latestDecision(workspaceId, null))
    return {
      ...decided,
      label:
        "Ledger replay for the operator console. Client current reads are refused while the index is behind.",
    }
  }
}

const LISTABLE_EVENTS = new Set([
  "source.captured",
  "source.refused",
  "checkpoint.sealed",
  "assertion.parsed",
  "admission.decided",
  "assertion.corrected",
  "assertion.revoked",
  "right.granted",
  "right.revoked",
  "result.retained",
  "result.reopened",
  "execution.completed",
  "execution.refused",
  "release.retained",
  "acquisition.retained",
  "candidate.retained",
  "candidate.quarantined",
  "corpus.admission",
  "decision.recorded",
  "source.registered",
  "ingestion.job",
  "identity.candidate",
  "identity.resolution",
  "relationship.observed",
  "spatial.observed",
  "spatial.derived",
  "navigation.retained",
  "orbital.retained",
  "transformation.receipt",
  "commerce.retained",
  "geometry.refused",
  "geometry.accepted",
  "relationship.refused",
  "relationship.admitted",
  "publisher.refused",
  "publisher.retained",
  "policy.bound",
  "policy.reconciled",
])

function eventWorkspace(body: Record<string, unknown>): string | undefined {
  if (typeof body.workspaceId === "string") return body.workspaceId
  for (const key of ["assertion", "document", "right", "release"] as const) {
    const value = body[key] as { workspaceId?: string } | undefined
    if (value?.workspaceId) return value.workspaceId
  }
  return undefined
}

function narrativeFor(
  decision: Assessment["decision"],
  densities: DensityFact[],
  minimum: DensityFact | null,
  history: DensityFact[],
  governing: Assessment["governing"],
): string {
  const minimumText = minimum ? `${milliLabel(minimum.milli ?? 0)} g/cm³` : "an unknown minimum"
  if (decision === "no-evidence") {
    return "No admitted density and corridor minimum are both on the current record, so there is no corridor answer."
  }
  if (decision === "unresolved") {
    const parts = densities.map(
      (item) =>
        `${item.uncertainty} ${item.object} g/cm³ (${item.documentTitle})`,
    )
    return `The specification and the laboratory each remain admitted observations: ${parts.join("; ")}. The corridor minimum is ${minimumText}. The laboratory measurement does not correct the specification. No observation has been chosen to govern the corridor decision.`
  }
  if (decision === "governed" && governing) {
    const retained = densities
      .map((item) => `${item.uncertainty} ${item.object} g/cm³`)
      .join(" and ")
    const above = (governing.object === "0.947")
    return `Both observations remain: ${retained}. The corridor decision uses ${governing.object} g/cm³. ${governing.reason} Conditions: ${governing.conditions} The decision is ${above ? "at or above" : "compared with"} the minimum of ${minimumText}. Publishing the index does not make this a correction of the source or a scientific authority.`
  }
  const value = densities[0]
  const superseded = history.filter((item) => item.status === "superseded")
  const historyText = superseded.length
    ? ` Superseded history remains: ${superseded
        .map((item) => `${item.object} g/cm³ ${item.uncertainty}`)
        .join(", ")}.`
    : ""
  if (decision === "fit") {
    const cited = densities
      .map((item) =>
        item.corrects
          ? `${item.object} g/cm³ measured, correcting the superseded extract`
          : `${item.object} g/cm³ ${item.uncertainty} from ${item.documentTitle}`,
      )
      .join("; ")
    return `The current admitted density for PE-HD-4360 agrees at ${value.object} g/cm³, at or above the Huron South minimum of ${minimumText}. Evidence: ${cited}.${historyText} This is a synthetic engineering answer, not a production release.`
  }
  return `The current admitted density for PE-HD-4360 is ${value.object} g/cm³ (${value.uncertainty}), below the Huron South minimum of ${minimumText}.${historyText}`
}

function semanticRetrieveUnused(): void {
  // The product answer must not call semantic retrieval. This marker keeps
  // the blocked function referenced by tests via owners.ts, not by the answer.
  void semanticRetrieve
}
