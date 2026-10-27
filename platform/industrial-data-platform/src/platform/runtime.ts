import { FoundationError, hashCanonical, isFoundationError, sha256 } from "../foundation/canonical"
import type { Foundation } from "../foundation/foundation"
import { parseSource, type ParsedRecord } from "./adapters"
import { checkObservation, obligationsRefuse, spatialApplicabilityObligation } from "../mathematics/obligations"
import { coverageMap } from "./coverage"
import {
  CONTRACT_VERSION,
  DEFAULT_PARSER_VERSION,
  DEFAULT_SCHEMA_VERSION,
  assertNormalizedObservation,
  clockFrom,
  permittedUse,
  sourceRegistration,
  unavailableClock,
  type ClockValue,
  type JobRecord,
  type NormalizedObservation,
} from "./contracts"
import { decideIdentity, observationLabel } from "./identity"
import { sourcePolicy } from "./source-policy"
import { INVENTORY, sourceById, type TrackedSource } from "./inventory"
import { PORTFOLIO, provisionPortfolio, type Transport } from "./pipeline"

const TERMINAL = new Set<JobRecord["state"]>([
  "published",
  "cancelled",
  "quarantined",
  "blocked",
  "budget-exhausted",
])

export type RuntimeOptions = {
  parserVersion?: string
  schemaVersion?: string
  mode?: "replay" | "live"
  maxConcurrent?: number
  retryBudget?: number
  leaseMs?: number
  afterRetain?: () => void
  failPublication?: () => void
}

function isTerminal(job: JobRecord): boolean {
  if (TERMINAL.has(job.state)) return true
  return job.state === "failed" && job.failureClass === "parse-failed"
}

function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9:_-]/g, "-")
}

export class AcquisitionRuntime {
  private readonly parserVersion: string
  private readonly schemaVersion: string
  private readonly mode: "replay" | "live"
  private readonly maxConcurrent: number
  private readonly retryBudget: number
  private readonly leaseMs: number
  private afterRetain: (() => void) | undefined
  private failPublication: (() => void) | undefined

  constructor(
    private readonly fx: Foundation,
    private readonly transport: Transport,
    options: RuntimeOptions = {},
  ) {
    this.parserVersion = options.parserVersion ?? DEFAULT_PARSER_VERSION
    this.schemaVersion = options.schemaVersion ?? DEFAULT_SCHEMA_VERSION
    this.mode = options.mode ?? "replay"
    this.maxConcurrent = options.maxConcurrent ?? 2
    this.retryBudget = options.retryBudget ?? 2
    this.leaseMs = options.leaseMs ?? 30_000
    this.afterRetain = options.afterRetain
    this.failPublication = options.failPublication
  }

  jobs(): JobRecord[] {
    return [...this.fx.fold().jobs.values()].map((job) => job as unknown as JobRecord)
  }

  lease(sourceId: string, workerId: string): JobRecord {
    provisionPortfolio(this.fx)
    const source = sourceById(sourceId)
    this.register(source)
    if (source.status !== "eligible") return this.blocked(source)
    const open = this.openJob(source.id)
    if (open && this.leaseHeldByOther(open, workerId)) {
      throw new FoundationError(
        "rate-limit",
        `One open acquisition is already leased for ${source.id}.`,
        429,
      )
    }
    const renewing = Boolean(open && open.workerId === workerId && this.leaseActive(open))
    if (!renewing && this.activeLeases() >= this.maxConcurrent) {
      throw new FoundationError(
        "backpressure",
        "Acquisition concurrency is at the bound. The new job was not started.",
        429,
      )
    }
    const job = open ?? this.fresh(source)
    return this.persist({
      ...job,
      state: "leased",
      workerId,
      leaseUntil: this.leaseDeadline(),
      note: `Leased by ${workerId}.`,
    })
  }

  cancel(sourceId: string, workerId: string): JobRecord {
    const job = this.openJob(sourceId)
    if (!job) throw new FoundationError("not-found", "No open acquisition job for that source.")
    if (this.leaseHeldByOther(job, workerId)) {
      throw new FoundationError("rate-limit", "Another worker holds the lease.", 429)
    }
    return this.persist({
      ...job,
      cancelRequested: true,
      state: job.checkpoint ? job.state : "cancelled",
      workerId: null,
      leaseUntil: null,
      outcome: job.checkpoint ? job.outcome : "FAILED",
      note: job.checkpoint
        ? "Cancellation requested after the bytes were retained."
        : "Cancelled before acquisition.",
    })
  }

  async runSource(sourceId: string, workerId: string): Promise<JobRecord> {
    provisionPortfolio(this.fx)
    const source = sourceById(sourceId)
    const policy = sourcePolicy(source)
    if (policy.grantsPermission || policy.reviewer !== null || policy.actions.commercialUse !== "refused") {
      throw new FoundationError("policy", "A generated source-policy draft cannot grant permission or appoint its reviewer.")
    }
    this.register(source)
    if (source.status !== "eligible") return this.blocked(source)
    const exhausted = this.jobs().find(
      (job) =>
        job.sourceId === source.id &&
        job.state === "budget-exhausted" &&
        job.parserVersion === this.parserVersion &&
        job.schemaVersion === this.schemaVersion,
    )
    if (exhausted) return exhausted

    let job = this.openJob(source.id)
    if (job && this.leaseHeldByOther(job, workerId)) {
      throw new FoundationError(
        "rate-limit",
        `One open acquisition is already leased for ${source.id}.`,
        429,
      )
    }
    if (!job && this.activeLeases() >= this.maxConcurrent) {
      throw new FoundationError(
        "backpressure",
        "Acquisition concurrency is at the bound. The new job was not started.",
        429,
      )
    }
    job = this.persist({
      ...(job ?? this.fresh(source)),
      state: "leased",
      workerId,
      leaseUntil: this.leaseDeadline(),
    })
    if (job.cancelRequested) {
      return this.persist({
        ...job,
        state: "cancelled",
        workerId: null,
        leaseUntil: null,
        outcome: "FAILED",
        note: "Cancelled before a new acquisition step.",
      })
    }
    if (!job.checkpoint) {
      job = await this.acquire(job, source, workerId)
      if (isTerminal(job)) return job
    }
    const hook = this.afterRetain
    this.afterRetain = undefined
    hook?.()
    job = this.reread(job)
    if (job.cancelRequested) {
      return this.persist({
        ...job,
        state: "cancelled",
        workerId: null,
        leaseUntil: null,
        outcome: "PENDING",
        note: "Cancelled after the bytes were retained. Those bytes stay. No observation was parsed from this attempt.",
      })
    }
    return this.finish(job, source)
  }

  async runPortfolio(workerId: string) {
    provisionPortfolio(this.fx)
    const jobs: JobRecord[] = []
    for (const source of INVENTORY) {
      jobs.push(await this.runSource(source.id, workerId))
    }
    this.fx.publishUntilCurrent(PORTFOLIO.token)
    return {
      production: "NO-GO" as const,
      qualified: false as const,
      jobs,
      coverage: coverageMap(PORTFOLIO.workspace, jobs),
    }
  }

  refuseMerge(leftObservationId: string, rightObservationId: string, basis: "name" | "source-key") {
    provisionPortfolio(this.fx)
    const fold = this.fx.fold()
    const left = [...fold.identityCandidates.values()].find((item) => item.observationId === leftObservationId)
    const right = [...fold.identityCandidates.values()].find((item) => item.observationId === rightObservationId)
    if (!left || !right) {
      throw new FoundationError("not-found", "Both identity candidates must already be retained.")
    }
    const decision = decideIdentity({
      basis,
      workspaceId: PORTFOLIO.workspace,
      sourceId: String(left.sourceId),
      left: {
        id: String(left.id),
        observationId: String(left.observationId),
        contentDigest: String(left.contentDigest),
        recordKey: String(left.recordKey),
        label: typeof left.label === "string" ? left.label : null,
      },
      right: {
        id: String(right.id),
        observationId: String(right.observationId),
        contentDigest: String(right.contentDigest),
        recordKey: String(right.recordKey),
        label: typeof right.label === "string" ? right.label : null,
      },
    })
    return this.fx.appendIdentityResolution(PORTFOLIO.token, decision)
  }

  private async acquire(job: JobRecord, source: TrackedSource, workerId: string): Promise<JobRecord> {
    let current = job
    while (current.attempt < current.retryBudget) {
      current = this.persist({
        ...current,
        state: "acquiring",
        workerId,
        leaseUntil: this.leaseDeadline(),
      })
      try {
        const fetched = await this.transport(source.id)
        const artifactHash = sha256(fetched.body)
        const contentDigest = `sha256:${artifactHash}`
        const duplicate = this.jobs().find(
          (item) =>
            item.jobId !== current.jobId &&
            item.state === "published" &&
            item.sourceId === source.id &&
            item.contentDigest === contentDigest &&
            item.parserVersion === current.parserVersion &&
            item.schemaVersion === current.schemaVersion,
        )
        if (duplicate) {
          return this.commitPublished({
            ...current,
            state: "published",
            contentDigest,
            artifactHash,
            duplicateOf: duplicate.jobId,
            candidateIds: [...duplicate.candidateIds],
            admissionDisposition: duplicate.admissionDisposition,
            outcome: duplicate.outcome,
            coverage: this.mode === "live" ? "live-demonstrated" : "replay-demonstrated",
            publication: duplicate.publication,
            retrieval: duplicate.retrieval,
            workerId: null,
            leaseUntil: null,
            acquiredAt: duplicate.acquiredAt,
            checkpoint: duplicate.checkpoint,
            note: "Duplicate replay. Earlier observations were kept and were not written again.",
          })
        }
        const priorQuarantine = [...this.fx.fold().quarantines.values()].find(
          (item) => item.sourceId === source.id && item.contentHash === contentDigest,
        )
        if (priorQuarantine) {
          return this.persist({
            ...current,
            state: "quarantined",
            failureClass: "parse-failed",
            contentDigest,
            artifactHash,
            outcome: "QUARANTINED",
            coverage: "implemented",
            workerId: null,
            leaseUntil: null,
            note: "The same bytes were already quarantined. No second quarantine record was written.",
          })
        }
        const retained = this.retainBytes(source, fetched.body, artifactHash, fetched.lastModified)
        return this.persist({
          ...current,
          state: "retained",
          contentDigest,
          artifactHash,
          acquiredAt: retained.acquiredAt,
          sourceTime: retained.sourceTime,
          checkpoint: {
            stage: "retained",
            contentDigest,
            artifactHash,
            documentId: retained.documentId,
            byteLength: fetched.body.byteLength,
          },
          lineage: [
            {
              transform: "retain-bytes",
              version: "ledger.blob.v1",
              inputDigest: contentDigest,
              outputDigest: contentDigest,
            },
          ],
          note: "Bytes retained. Parsing has not run on this attempt.",
        })
      } catch (error) {
        const attempt = current.attempt + 1
        const exhausted = attempt >= current.retryBudget
        current = this.persist({
          ...current,
          attempt,
          state: exhausted ? "budget-exhausted" : "failed",
          failureClass: "acquisition-failed",
          workerId: null,
          leaseUntil: null,
          outcome: "FAILED",
          coverage: "implemented",
          note: error instanceof Error ? error.message : "Acquisition failed.",
        })
        if (exhausted) return current
      }
    }
    return current
  }

  private finish(job: JobRecord, source: TrackedSource): JobRecord {
    const checkpoint = job.checkpoint
    if (!checkpoint) {
      throw new FoundationError("contract", "Parsing requires a retained-byte checkpoint.")
    }
    let current = this.persist({ ...job, state: "parsing", leaseUntil: this.leaseDeadline() })
    let parsed
    try {
      parsed = parseSource(source, this.fx.journal.getBlob(checkpoint.artifactHash))
    } catch (error) {
      if (!isFoundationError(error) || error.code !== "quarantine") {
        return this.persist({
          ...current,
          state: "failed",
          failureClass: "parse-failed",
          workerId: null,
          leaseUntil: null,
          outcome: "FAILED",
          note: error instanceof Error ? error.message : "Parsing failed.",
        })
      }
      const quarantineId = `quar-${source.id}-${checkpoint.artifactHash.slice(0, 12)}`
      if (!this.fx.fold().quarantines.has(quarantineId)) {
        this.fx.retainQuarantine(PORTFOLIO.token, {
          id: quarantineId,
          workspaceId: PORTFOLIO.workspace,
          sourceId: source.id,
          documentId: checkpoint.documentId,
          contentHash: checkpoint.contentDigest,
          reason: error.message,
          parserVersion: current.parserVersion,
          schemaVersion: current.schemaVersion,
        })
      }
      return this.persist({
        ...current,
        state: "quarantined",
        failureClass: "parse-failed",
        workerId: null,
        leaseUntil: null,
        outcome: "QUARANTINED",
        coverage: "implemented",
        note: error.message,
      })
    }

    current = this.persist({ ...current, state: "admitting" })
    const candidateIds: string[] = []
    const obligationLog = [...current.obligations]
    for (const record of parsed.records) {
      const observation = this.observation(current, source, record, parsed.attribution)
      const obligations = checkObservation(observation)
      if (obligationsRefuse(obligations)) {
        const quarantineId = `quar-${source.id}-${checkpoint.artifactHash.slice(0, 12)}-obligation`
        if (!this.fx.fold().quarantines.has(quarantineId)) {
          this.fx.retainQuarantine(PORTFOLIO.token, {
            id: quarantineId,
            workspaceId: PORTFOLIO.workspace,
            sourceId: source.id,
            documentId: checkpoint.documentId,
            contentHash: checkpoint.contentDigest,
            reason: obligations.find((item) => item.status === "refused")?.detail ?? "An obligation failed.",
            parserVersion: current.parserVersion,
            schemaVersion: current.schemaVersion,
          })
        }
        return this.persist({
          ...current,
          state: "quarantined",
          failureClass: "parse-failed",
          workerId: null,
          leaseUntil: null,
          outcome: "QUARANTINED",
          coverage: "implemented",
          obligations,
          note: "An observation failed an executable obligation. It was not published.",
        })
      }
      assertNormalizedObservation(observation)
      obligationLog.push(...obligations)
      current = { ...current, obligations: obligationLog }
      if (!this.fx.fold().candidates.has(observation.id)) {
        this.fx.retainCandidate(PORTFOLIO.token, observation as unknown as Record<string, unknown>)
      }
      candidateIds.push(observation.id)
      this.retainIdentity(observation)
      this.fx.recordAdmissionRefusal(PORTFOLIO.token, {
        observationId: observation.id,
        observationDigest: observationDigestHex(observation),
        artifactHash: observation.artifactHash,
        sourceId: observation.sourceId,
        idempotencyKey: `refuse-${observation.id}`,
        acquiredAt: observation.acquiredAt,
        eventTime: observation.eventTime.value,
        sourceTime: observation.sourceTime.value,
      })
    }
    obligationLog.push(spatialApplicabilityObligation(source.id))
    current = { ...current, obligations: obligationLog }
    this.recordKeyConflicts(source.id)
    const eventTime = jobEventTime(parsed.records)
    current = this.persist({
      ...current,
      state: "publishing",
      candidateIds,
      eventTime,
      outcome: parsed.outcome === "NOT_RETURNED" ? "NOT_RETURNED" : "PARSED",
      admissionDisposition: parsed.records.length ? "REFUSED" : "NOT_RUN",
      note: parsed.note,
    })
    try {
      this.publish()
    } catch (error) {
      return this.persist({
        ...current,
        state: "failed",
        failureClass: "publication-failed",
        workerId: null,
        leaseUntil: null,
        publication: null,
        retrieval: null,
        outcome: current.outcome,
        note: error instanceof Error ? error.message : "Publication failed.",
      })
    }
    const visible = this.fx.searchCandidates(PORTFOLIO.token, source.id)
    const visibleIds = new Set(visible.hits.map((hit) => String(hit.id)))
    const indexed = candidateIds.every((id) => visibleIds.has(id))
    if (!indexed) {
      return this.persist({
        ...current,
        state: "failed",
        failureClass: "publication-failed",
        workerId: null,
        leaseUntil: null,
        note: "Authorized retrieval did not return every observation for this source.",
      })
    }
    return this.commitPublished({
      ...current,
      state: "published",
      workerId: null,
      leaseUntil: null,
      coverage: this.mode === "live" ? "live-demonstrated" : "replay-demonstrated",
      retrieval: {
        authorized: true,
        hitCount: candidateIds.length,
        indexAuthority: false,
      },
      scientificAuthority: false,
      note: parsed.records.length
        ? `${parsed.attribution} ${parsed.note}`
        : parsed.note,
    })
  }

  private commitPublished(job: JobRecord): JobRecord {
    this.fx.publishUntilCurrent(PORTFOLIO.token)
    const published = {
      ...job,
      publication: {
        generation: this.fx.projectionState().generation + 1,
        journalSeq: this.fx.head().seq + 1,
        authority: false as const,
        rebuildable: true as const,
      },
    }
    const stored = this.persist(published)
    this.fx.publishUntilCurrent(PORTFOLIO.token)
    return stored
  }

  private publish() {
    if (this.failPublication) {
      const hook = this.failPublication
      this.failPublication = undefined
      this.fx.beginPublication(PORTFOLIO.token)
      hook()
    }
    this.fx.publishUntilCurrent(PORTFOLIO.token)
  }

  private observation(
    job: JobRecord,
    source: TrackedSource,
    record: ParsedRecord,
    attribution: string,
  ): NormalizedObservation {
    const artifactHash = job.artifactHash
    const contentDigest = job.contentDigest
    const acquiredAt = job.acquiredAt
    if (!artifactHash || !contentDigest || !acquiredAt || !job.checkpoint) {
      throw new FoundationError("contract", "Observation is missing its retained input.")
    }
    const eventTime = clockFrom(record.clocks.validTime, record.clocks.validTimeNote)
    const sourceTime = record.clocks.providerTime
      ? clockFrom(record.clocks.providerTime, "Provider time carried on the parsed record.")
      : job.sourceTime
    const notes: string[] = []
    let kind: NormalizedObservation["uncertainty"]["kind"] = "extracted"
    for (const [name, field] of Object.entries(record.native)) {
      if (field.presence === "MISSING_MARKER") {
        kind = "missing"
        notes.push(`${name} is a missing marker, not a zero.`)
      } else if (field.unit === "UNRESOLVED") {
        if (kind !== "missing") kind = "unresolved"
        notes.push(`${name} unit is UNRESOLVED.`)
      } else if (field.presence === "OMITTED" || field.presence === "EXPLICIT_NULL") {
        notes.push(`${name} is ${field.presence}.`)
      }
    }
    const validity = eventTime.presence === "PRESENT"
      ? "POINT"
      : eventTime.presence === "UNOBSERVED"
        ? "UNOBSERVED"
        : "UNAVAILABLE"
    const observationDigest = hashCanonical({
      sourceId: source.id,
      recordKey: record.recordKey,
      native: record.native,
      eventTime,
      sourceTime,
      parserVersion: job.parserVersion,
      schemaVersion: job.schemaVersion,
      contentDigest,
    })
    const id = `obs-${sanitize(job.parserVersion)}-${sanitize(job.schemaVersion)}-${artifactHash.slice(0, 12)}-${sanitize(record.recordKey)}`
    return {
      contract: "observation.normalized",
      contractVersion: CONTRACT_VERSION,
      id,
      workspaceId: PORTFOLIO.workspace,
      sourceId: source.id,
      acquisitionId: `acquisition-${source.id}-${artifactHash.slice(0, 12)}`,
      documentId: job.checkpoint.documentId,
      documentHash: artifactHash,
      contentDigest,
      artifactHash,
      acquiredAt,
      sourceTime,
      eventTime,
      temporal: {
        validFrom: eventTime.presence === "PRESENT" ? eventTime.value : null,
        validTo: null,
        validity,
      },
      spatial: {
        geometry: null,
        coordinateReference: null,
        presence: "UNAVAILABLE",
        note: "This retained slice has no coordinates and no coordinate reference.",
      },
      parserVersion: job.parserVersion,
      schemaVersion: job.schemaVersion,
      permittedUse: permittedUse(source),
      lineage: [
        {
          transform: "retain-bytes",
          version: "ledger.blob.v1",
          inputDigest: contentDigest,
          outputDigest: contentDigest,
        },
        {
          transform: "parse",
          version: job.parserVersion,
          inputDigest: contentDigest,
          outputDigest: `sha256:${observationDigest}`,
        },
      ],
      standing: "UNADMITTED",
      sourceTruthClaimed: false,
      canonicalId: null,
      identity: "UNRESOLVED",
      recordKey: record.recordKey,
      native: record.native,
      uncertainty: { kind, notes },
      attribution,
      scientificAuthority: false,
    }
  }

  private retainIdentity(observation: NormalizedObservation) {
    const id = `ident-${observation.id}`
    if (this.fx.fold().identityCandidates.has(id)) return
    const label = observationLabel(observation.native)
    this.fx.appendIdentityCandidate(PORTFOLIO.token, {
      contract: "identity.candidate",
      contractVersion: CONTRACT_VERSION,
      id,
      workspaceId: observation.workspaceId,
      sourceId: observation.sourceId,
      observationId: observation.id,
      contentDigest: observation.contentDigest,
      recordKey: observation.recordKey,
      label: label.label,
      labelPresence: label.labelPresence,
      status: "UNRESOLVED",
      canonicalId: null,
      parserVersion: observation.parserVersion,
      schemaVersion: observation.schemaVersion,
      permittedUse: observation.permittedUse,
      lineage: observation.lineage,
      scientificAuthority: false,
    })
  }

  private recordKeyConflicts(sourceId: string) {
    const candidates = [...this.fx.fold().identityCandidates.values()].filter(
      (item) => item.sourceId === sourceId && item.parserVersion === this.parserVersion,
    )
    for (let i = 0; i < candidates.length; i += 1) {
      for (let j = i + 1; j < candidates.length; j += 1) {
        const left = candidates[i]
        const right = candidates[j]
        if (!left || !right) continue
        if (left.recordKey !== right.recordKey || left.contentDigest === right.contentDigest) continue
        const decision = decideIdentity({
          basis: "source-key",
          workspaceId: PORTFOLIO.workspace,
          sourceId,
          left: {
            id: String(left.id),
            observationId: String(left.observationId),
            contentDigest: String(left.contentDigest),
            recordKey: String(left.recordKey),
            label: typeof left.label === "string" ? left.label : null,
          },
          right: {
            id: String(right.id),
            observationId: String(right.observationId),
            contentDigest: String(right.contentDigest),
            recordKey: String(right.recordKey),
            label: typeof right.label === "string" ? right.label : null,
          },
        })
        if (!this.fx.fold().identityResolutions.has(decision.id)) {
          this.fx.appendIdentityResolution(PORTFOLIO.token, decision)
        }
      }
    }
  }

  private retainBytes(
    source: TrackedSource,
    bytes: Buffer,
    artifactHash: string,
    lastModified: string | null,
  ) {
    const documentId = `src-${source.id}-${artifactHash.slice(0, 12)}`
    const existing = this.fx.fold().documents.get(documentId)
    let acquiredAt = this.fx.now()
    if (!existing) {
      const intake = this.fx.intake({
        token: PORTFOLIO.token,
        documentId,
        title: source.id,
        bytes,
        mediaType: source.format,
        acquisitionId: `acq-${source.id}-${artifactHash.slice(0, 12)}`,
        permitId: `permit.source.${source.id}`,
      })
      if (intake.hash !== artifactHash) {
        throw new FoundationError("contract", "Retained bytes do not match the acquisition digest.")
      }
    } else if (existing.hash !== artifactHash) {
      throw new FoundationError("contract", "A document id already points at different bytes.")
    } else {
      acquiredAt = existing.capturedAt
    }
    const acquisitionId = `acquisition-${source.id}-${artifactHash.slice(0, 12)}`
    if (!this.fx.fold().acquisitions.has(acquisitionId)) {
      const earlier = [...this.fx.fold().acquisitions.values()].filter((item) => item.sourceId === source.id)
      this.fx.retainAcquisition(PORTFOLIO.token, {
        id: acquisitionId,
        workspaceId: PORTFOLIO.workspace,
        sourceId: source.id,
        documentId,
        contentHash: `sha256:${artifactHash}`,
        capturedAt: acquiredAt,
        priorAcquisitionId: earlier.length ? String(earlier[earlier.length - 1]?.id) : null,
        relation: earlier.length ? "CHANGED_OBSERVATION" : "INITIAL",
        parserVersion: this.parserVersion,
        schemaVersion: this.schemaVersion,
        sourceTruthClaimed: false,
        providerLastModified: lastModified,
      })
    }
    return {
      documentId,
      acquiredAt,
      sourceTime: clockFrom(
        lastModified,
        lastModified
          ? "Provider Last-Modified on the fetch. This is not the event time."
          : "No provider time was supplied with these bytes.",
      ),
    }
  }

  private register(source: TrackedSource) {
    const registration = sourceRegistration(source, PORTFOLIO.workspace)
    if (this.fx.fold().registrations.has(registration.id)) return
    this.fx.appendSourceRegistration(PORTFOLIO.token, registration)
  }

  private blocked(source: TrackedSource): JobRecord {
    const existing = this.jobs().find(
      (job) => job.sourceId === source.id && job.state === "blocked" && job.parserVersion === this.parserVersion,
    )
    if (existing) return existing
    return this.persist({
      ...this.fresh(source),
      state: "blocked",
      outcome: "BLOCKED",
      coverage: "catalogued",
      failureClass: null,
      workerId: null,
      leaseUntil: null,
      note: source.blocker ?? "Blocked.",
    })
  }

  private fresh(source: TrackedSource): JobRecord {
    const serial = this.jobs().filter((job) => job.sourceId === source.id).length + 1
    const use = permittedUse(source)
    return {
      contract: "acquisition.job",
      contractVersion: CONTRACT_VERSION,
      jobId: `job-${source.id}-${sanitize(this.parserVersion)}-${sanitize(this.schemaVersion)}-${serial}`,
      sourceId: source.id,
      workspaceId: PORTFOLIO.workspace,
      state: "scheduled",
      failureClass: null,
      admissionDisposition: null,
      mode: this.mode,
      parserVersion: this.parserVersion,
      schemaVersion: this.schemaVersion,
      workerId: null,
      leaseUntil: null,
      attempt: 0,
      retryBudget: this.retryBudget,
      cancelRequested: false,
      checkpoint: null,
      contentDigest: null,
      artifactHash: null,
      acquiredAt: null,
      sourceTime: unavailableClock("Acquisition has not retained a provider time."),
      eventTime: unavailableClock("Event time stays on the observations after parsing."),
      idempotencyKey: `${PORTFOLIO.workspace}:${source.id}:${this.parserVersion}:${this.schemaVersion}:${serial}`,
      permittedUse: use,
      lineage: [],
      candidateIds: [],
      duplicateOf: null,
      outcome: "PENDING",
      coverage: source.status === "eligible" ? "implemented" : "catalogued",
      publication: null,
      retrieval: null,
      scientificAuthority: false,
      note: "Scheduled.",
      progress: {
        attemptRank: this.retryBudget,
        acquisition: "pending",
        publication: "pending",
        retrieval: "pending",
      },
      obligations: [],
    }
  }

  private persist(job: JobRecord): JobRecord {
    const next = { ...job, progress: progressOf(job), obligations: job.obligations ?? [] }
    this.fx.appendIngestionJob(PORTFOLIO.token, next)
    return next
  }

  private openJob(sourceId: string): JobRecord | undefined {
    return this.jobs().find(
      (job) =>
        job.sourceId === sourceId &&
        job.parserVersion === this.parserVersion &&
        job.schemaVersion === this.schemaVersion &&
        !isTerminal(job),
    )
  }

  private reread(job: JobRecord): JobRecord {
    return (this.fx.fold().jobs.get(job.jobId) as unknown as JobRecord | undefined) ?? job
  }

  private nowMs(): number {
    return Date.parse(this.fx.now())
  }

  private leaseDeadline(): string {
    return new Date(this.nowMs() + this.leaseMs).toISOString()
  }

  private leaseActive(job: JobRecord): boolean {
    return Boolean(job.workerId && job.leaseUntil && Date.parse(job.leaseUntil) > this.nowMs() && !isTerminal(job))
  }

  private leaseHeldByOther(job: JobRecord, workerId: string): boolean {
    return Boolean(job.workerId && job.workerId !== workerId && this.leaseActive(job))
  }

  private activeLeases(): number {
    return this.jobs().filter((job) => this.leaseActive(job)).length
  }
}

function progressOf(job: JobRecord): JobRecord["progress"] {
  const attemptRank = Math.max(0, job.retryBudget - job.attempt)
  const acquisition =
    job.state === "blocked"
      ? "blocked"
      : job.state === "budget-exhausted"
        ? "exhausted"
        : job.state === "cancelled"
          ? "cancelled"
          : job.checkpoint
            ? "retained"
            : "pending"
  const publication =
    job.state === "published" ? "committed" : job.failureClass === "publication-failed" ? "failed" : "pending"
  const retrieval =
    job.state === "published" && job.retrieval
      ? "completed"
      : job.failureClass === "publication-failed" && job.note.includes("retrieval")
        ? "failed"
        : "pending"
  return { attemptRank, acquisition, publication, retrieval }
}

function observationDigestHex(observation: NormalizedObservation): string {
  const step = observation.lineage.find((item) => item.transform === "parse")
  return step ? step.outputDigest.replace(/^sha256:/, "") : hashCanonical(observation.recordKey)
}

function jobEventTime(records: ParsedRecord[]): ClockValue {
  if (records.length === 1) {
    return clockFrom(records[0]?.clocks.validTime ?? null, records[0]?.clocks.validTimeNote ?? "Event time unavailable.")
  }
  return unavailableClock("Event times stay on the observations. They are not collapsed onto the job.")
}
