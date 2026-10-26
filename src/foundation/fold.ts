import type {
  Assertion,
  DocumentRecord,
  JournalEvent,
  Principal,
  ProjectionRecord,
  ReleaseRecord,
  ResultRecord,
  Right,
  Session,
  StoredAssertion,
} from "./types"

export type Fold = {
  workspaces: Map<string, { id: string; name: string }>
  principals: Map<string, Principal>
  sessions: Map<string, Session>
  rights: Map<string, Right>
  revokedRights: Map<string, { rightId: string; at: string; by: string }>
  permits: Map<string, { id: string; workspaceId: string; title: string }>
  documents: Map<string, DocumentRecord>
  assertions: Map<string, StoredAssertion>
  results: Map<string, ResultRecord>
  releases: Map<string, ReleaseRecord>
  backbone: Map<string, { backboneId: string; nativeId: string; workspaceId: string }>
  checkpoints: { checkpointId: string; documentId: string; hash: string; seq: number }[]
  acquisitions: Map<string, Record<string, unknown>>
  candidates: Map<string, Record<string, unknown>>
  quarantines: Map<string, Record<string, unknown>>
  corpusAdmissions: Map<string, Record<string, unknown>>
  decisions: Map<string, Record<string, unknown> & { seq: number }>
  registrations: Map<string, Record<string, unknown>>
  jobs: Map<string, Record<string, unknown>>
  identityCandidates: Map<string, Record<string, unknown>>
  identityResolutions: Map<string, Record<string, unknown>>
  relationships: Map<string, Record<string, unknown>>
  spatialObservations: Map<string, Record<string, unknown>>
  spatialConversions: Map<string, Record<string, unknown>>
  navigationRecords: Map<string, Record<string, unknown>>
  orbitalRecords: Map<string, Record<string, unknown>>
  transformationReceipts: Map<string, Record<string, unknown>>
  commerceRecords: Map<string, Record<string, unknown>>
  publishers: Map<string, Record<string, unknown>>
  head: { seq: number; hash: string }
}

export function emptyFold(): Fold {
  return {
    workspaces: new Map(),
    principals: new Map(),
    sessions: new Map(),
    rights: new Map(),
    revokedRights: new Map(),
    permits: new Map(),
    documents: new Map(),
    assertions: new Map(),
    results: new Map(),
    releases: new Map(),
    backbone: new Map(),
    checkpoints: [],
    acquisitions: new Map(),
    candidates: new Map(),
    quarantines: new Map(),
    corpusAdmissions: new Map(),
    decisions: new Map(),
    registrations: new Map(),
    jobs: new Map(),
    identityCandidates: new Map(),
    identityResolutions: new Map(),
    relationships: new Map(),
    spatialObservations: new Map(),
    spatialConversions: new Map(),
    navigationRecords: new Map(),
    orbitalRecords: new Map(),
    transformationReceipts: new Map(),
    commerceRecords: new Map(),
    publishers: new Map(),
    head: { seq: 0, hash: "" },
  }
}

function as<T>(value: unknown): T {
  return value as T
}

export function foldJournal(events: JournalEvent[]): Fold {
  const fold = emptyFold()
  for (const event of events) {
    const body = event.body
    switch (event.type) {
      case "workspace.opened": {
        const id = String(body.id)
        fold.workspaces.set(id, { id, name: String(body.name) })
        break
      }
      case "principal.registered": {
        const principal = as<Principal>(body.principal)
        fold.principals.set(principal.id, principal)
        break
      }
      case "session.issued": {
        const session = as<Session>(body.session)
        fold.sessions.set(session.token, session)
        break
      }
      case "right.granted": {
        const right = as<Right>(body.right)
        fold.rights.set(right.id, right)
        break
      }
      case "right.revoked": {
        fold.revokedRights.set(String(body.rightId), {
          rightId: String(body.rightId),
          at: String(body.at),
          by: String(body.by),
        })
        break
      }
      case "permit.granted": {
        const id = String(body.id)
        fold.permits.set(id, {
          id,
          workspaceId: String(body.workspaceId),
          title: String(body.title),
        })
        break
      }
      case "source.captured":
      case "source.refused": {
        const document = as<DocumentRecord>(body.document)
        fold.documents.set(document.id, document)
        break
      }
      case "checkpoint.sealed": {
        fold.checkpoints.push({
          checkpointId: String(body.checkpointId),
          documentId: String(body.documentId),
          hash: String(body.hash),
          seq: event.seq,
        })
        break
      }
      case "assertion.parsed": {
        const assertion = as<Assertion>(body.assertion)
        fold.assertions.set(assertion.id, { ...assertion, status: "parsed" })
        break
      }
      case "admission.decided": {
        const assertionId = String(body.assertionId)
        const current = fold.assertions.get(assertionId)
        if (!current) break
        const decision = String(body.decision)
        current.status = decision === "admit" ? "admitted" : "refused"
        current.decidedBy = String(body.by)
        current.decisionReason = String(body.reason ?? "")
        if (body.backboneId) {
          fold.backbone.set(String(body.backboneId), {
            backboneId: String(body.backboneId),
            nativeId: current.nativeId,
            workspaceId: current.workspaceId,
          })
        }
        break
      }
      case "assertion.corrected": {
        const assertion = as<Assertion>(body.assertion)
        const priorId = String(body.priorAssertionId)
        const prior = fold.assertions.get(priorId)
        if (prior) {
          prior.status = "superseded"
          prior.supersededBy = assertion.id
        }
        fold.assertions.set(assertion.id, {
          ...assertion,
          status: "admitted",
          corrects: priorId,
          decidedBy: String(body.by),
          decisionReason: String(body.reason),
        })
        if (body.backboneId) {
          fold.backbone.set(String(body.backboneId), {
            backboneId: String(body.backboneId),
            nativeId: assertion.nativeId,
            workspaceId: assertion.workspaceId,
          })
        }
        break
      }
      case "assertion.revoked": {
        const current = fold.assertions.get(String(body.assertionId))
        if (current) {
          current.status = "revoked"
          current.decidedBy = String(body.by)
          current.decisionReason = String(body.reason)
        }
        break
      }
      case "result.retained": {
        const result = as<ResultRecord>(body.result)
        fold.results.set(result.resultId, result)
        break
      }
      case "release.retained": {
        const release = as<ReleaseRecord>(body.release)
        fold.releases.set(release.id, release)
        break
      }
      case "acquisition.retained": {
        const acquisition = as<Record<string, unknown>>(body.acquisition)
        fold.acquisitions.set(String(acquisition.id), acquisition)
        break
      }
      case "candidate.retained": {
        const candidate = as<Record<string, unknown>>(body.candidate)
        fold.candidates.set(String(candidate.id), candidate)
        break
      }
      case "candidate.quarantined": {
        const quarantine = as<Record<string, unknown>>(body.quarantine)
        fold.quarantines.set(String(quarantine.id), quarantine)
        break
      }
      case "corpus.admission": {
        const decision = as<Record<string, unknown>>(body.decision)
        fold.corpusAdmissions.set(String(decision.idempotencyKey), decision)
        break
      }
      case "decision.recorded": {
        const decision = as<Record<string, unknown>>(body.decision)
        fold.decisions.set(String(decision.id), { ...decision, seq: event.seq })
        break
      }
      case "source.registered": {
        const registration = as<Record<string, unknown>>(body.registration)
        fold.registrations.set(String(registration.id), registration)
        break
      }
      case "ingestion.job": {
        const job = as<Record<string, unknown>>(body.job)
        fold.jobs.set(String(job.jobId), job)
        break
      }
      case "identity.candidate": {
        const candidate = as<Record<string, unknown>>(body.candidate)
        fold.identityCandidates.set(String(candidate.id), candidate)
        break
      }
      case "identity.resolution": {
        const resolution = as<Record<string, unknown>>(body.resolution)
        fold.identityResolutions.set(String(resolution.id), resolution)
        break
      }
      case "relationship.observed":
      case "relationship.admitted": {
        const edge = as<Record<string, unknown>>(body.edge)
        fold.relationships.set(String(edge.id), edge)
        break
      }
      case "publisher.retained": {
        const publisher = as<Record<string, unknown>>(body.publisher)
        fold.publishers.set(String(publisher.id), publisher)
        break
      }
      case "spatial.observed": {
        const observation = as<Record<string, unknown>>(body.observation)
        fold.spatialObservations.set(String(observation.id), observation)
        break
      }
      case "spatial.derived": {
        const conversion = as<Record<string, unknown>>(body.conversion)
        fold.spatialConversions.set(String(conversion.id), conversion)
        break
      }
      case "navigation.retained": {
        const record = as<Record<string, unknown>>(body.record)
        fold.navigationRecords.set(String(record.id), record)
        break
      }
      case "orbital.retained": {
        const record = as<Record<string, unknown>>(body.record)
        fold.orbitalRecords.set(String(record.id), record)
        break
      }
      case "transformation.receipt": {
        const receipt = as<Record<string, unknown>>(body.receipt)
        fold.transformationReceipts.set(String(receipt.id), receipt)
        break
      }
      case "commerce.retained": {
        const record = as<Record<string, unknown>>(body.record)
        fold.commerceRecords.set(String(record.id), record)
        break
      }
      default:
        break
    }
    fold.head = { seq: event.seq, hash: event.hash }
  }
  return fold
}

export function admittedAssertions(fold: Fold): StoredAssertion[] {
  return [...fold.assertions.values()].filter((item) => item.status === "admitted")
}

export function toProjectionRecord(
  assertion: StoredAssertion,
  title = "",
): ProjectionRecord {
  return {
    assertionId: assertion.id,
    workspaceId: assertion.workspaceId,
    subject: assertion.subject,
    predicate: assertion.predicate,
    object: assertion.object,
    uncertainty: assertion.uncertainty,
    documentId: assertion.documentId,
    documentHash: assertion.documentHash,
    searchText: [
      assertion.subject,
      assertion.predicate,
      assertion.object,
      assertion.uncertainty,
      assertion.scope,
      title,
      assertion.documentId,
    ]
      .join(" ")
      .toLowerCase(),
  }
}

/**
 * Incremental reducer. Independent of foldJournal so a parity test can
 * catch drift between the authoritative fold and the search projection.
 */
export function reduceProjection(
  events: JournalEvent[],
  documents: Map<string, DocumentRecord>,
  initial: Map<string, ProjectionRecord> = new Map(),
): Map<string, ProjectionRecord> {
  const map = new Map(initial)
  const titles = new Map<string, string>()
  for (const [id, document] of documents) titles.set(id, document.title)
  for (const event of events) {
    if (event.type === "source.captured" || event.type === "source.refused") {
      const document = event.body.document as DocumentRecord
      titles.set(document.id, document.title)
    }
    if (event.type === "admission.decided" && event.body.decision === "admit") {
      const assertionId = String(event.body.assertionId)
      const assertion = event.body.assertion as StoredAssertion | undefined
      if (!assertion) continue
      map.set(
        assertionId,
        toProjectionRecord(
          { ...assertion, status: "admitted" },
          titles.get(assertion.documentId) ?? "",
        ),
      )
    }
    if (event.type === "assertion.corrected") {
      const assertion = event.body.assertion as Assertion
      map.set(
        assertion.id,
        toProjectionRecord(
          { ...assertion, status: "admitted" },
          titles.get(assertion.documentId) ?? "",
        ),
      )
      map.delete(String(event.body.priorAssertionId))
    }
    if (event.type === "assertion.revoked") {
      map.delete(String(event.body.assertionId))
    }
    if (event.type === "admission.decided" && event.body.decision === "refuse") {
      map.delete(String(event.body.assertionId))
    }
  }
  return map
}
