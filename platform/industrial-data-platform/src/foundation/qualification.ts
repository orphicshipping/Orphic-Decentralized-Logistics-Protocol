import fs from "node:fs"
import path from "node:path"

import { FoundationError, isFoundationError, sha256, type Clock } from "./canonical"
import { Foundation, type Assessment } from "./foundation"
import type { Gate, Pillar } from "./handoff"
import { reviewOwnerFiles, semanticRetrieve } from "./owners"
import type { Assertion, Right, Session } from "./types"

export const PROFILE_CLOCK_ISO = "2026-10-24T22:00:00.000Z"

export const profileClock: Clock = () => new Date(PROFILE_CLOCK_ISO)

export const LOCAL = {
  workspace: "ws-huron-south",
  other: "ws-other",
  ada: "principal.ada.okonkwo",
  ben: "principal.ben.cho",
  cleo: "principal.cleo.march",
  ncp: "principal.ncp.local",
  expired: "principal.reader.expired",
  prior: "principal.reader.prior-policy",
  owner: "principal.policy-owner",
  tokens: {
    ada: "local.ada",
    ben: "local.ben",
    cleo: "local.cleo",
    ncp: "local.ncp",
    expired: "local.expired",
    prior: "local.prior-policy",
  },
  rights: {
    ben: "right.ben.read",
    expired: "right.expired.read",
    prior: "right.prior.read",
  },
  permits: {
    spec: "permit.spec",
    corridor: "permit.corridor",
    lab: "permit.lab",
    procurement: "permit.procurement",
  },
  documents: {
    spec: "src-spec-pehd-4360",
    corridor: "src-corridor-huron-south",
    lab: "src-lab-density-nw-4360-2401",
    procurement: "src-procurement-erie-municipal",
    brochure: "src-brochure-unpermitted",
  },
} as const

const FILES = {
  [LOCAL.documents.spec]: {
    file: "src-spec-pehd-4360.txt",
    permit: LOCAL.permits.spec,
    title: "Northwater Polymers grade specification PE-HD-4360",
  },
  [LOCAL.documents.corridor]: {
    file: "src-corridor-huron-south.txt",
    permit: LOCAL.permits.corridor,
    title: "Huron South corridor material requirement",
  },
  [LOCAL.documents.lab]: {
    file: "src-lab-density-nw-4360-2401.txt",
    permit: LOCAL.permits.lab,
    title: "Northwater lot NW-4360-2401 density observation",
  },
  [LOCAL.documents.procurement]: {
    file: "src-procurement-erie-municipal.txt",
    permit: LOCAL.permits.procurement,
    title: "Erie Municipal Water procurement request",
  },
} as const

function session(
  token: string,
  principalId: string,
  principalName: string,
  workspaceId: string,
): Session {
  return {
    token,
    principalId,
    principalName,
    workspaceId,
    issuedAt: "2026-02-01T00:00:00.000Z",
    expiresAt: "2027-12-31T00:00:00.000Z",
    assurance: "local-development",
  }
}

function right(
  id: string,
  principalId: string,
  workspaceId: string,
  action: string,
  policyGeneration: number,
  expiresAt: string,
): Right {
  return {
    id,
    principalId,
    workspaceId,
    action,
    policyGeneration,
    grantedAt: "2026-02-01T00:00:00.000Z",
    expiresAt,
  }
}

export function bootstrapHuron(fx: Foundation) {
  const long = "2027-12-31T00:00:00.000Z"
  const adaActions = [
    "capture",
    "execute",
    "admit",
    "correct",
    "read",
    "revoke",
    "release",
    "publish",
    "restore",
  ]
  fx.bootstrap({
    workspaces: [
      { id: LOCAL.workspace, name: "Huron South materials qualification" },
      { id: LOCAL.other, name: "Unrelated municipal workspace" },
    ],
    principals: [
      {
        id: LOCAL.owner,
        name: "Current policy owner",
        kind: "policy-owner",
        workspaceIds: [LOCAL.workspace],
      },
      {
        id: LOCAL.ada,
        name: "Ada Okonkwo",
        kind: "human",
        workspaceIds: [LOCAL.workspace],
      },
      {
        id: LOCAL.ben,
        name: "Ben Cho",
        kind: "human",
        workspaceIds: [LOCAL.workspace],
      },
      {
        id: LOCAL.cleo,
        name: "Cleo March",
        kind: "human",
        workspaceIds: [LOCAL.other],
      },
      {
        id: LOCAL.ncp,
        name: "NCP local runtime",
        kind: "service",
        workspaceIds: [LOCAL.workspace],
      },
      {
        id: LOCAL.expired,
        name: "Expired reader",
        kind: "human",
        workspaceIds: [LOCAL.workspace],
      },
      {
        id: LOCAL.prior,
        name: "Prior-policy reader",
        kind: "human",
        workspaceIds: [LOCAL.workspace],
      },
    ],
    sessions: [
      session(LOCAL.tokens.ada, LOCAL.ada, "Ada Okonkwo", LOCAL.workspace),
      session(LOCAL.tokens.ben, LOCAL.ben, "Ben Cho", LOCAL.workspace),
      session(LOCAL.tokens.cleo, LOCAL.cleo, "Cleo March", LOCAL.other),
      session(LOCAL.tokens.ncp, LOCAL.ncp, "NCP local runtime", LOCAL.workspace),
      session(LOCAL.tokens.expired, LOCAL.expired, "Expired reader", LOCAL.workspace),
      session(LOCAL.tokens.prior, LOCAL.prior, "Prior-policy reader", LOCAL.workspace),
    ],
    rights: [
      ...adaActions.map((action) =>
        right(`right.ada.${action}`, LOCAL.ada, LOCAL.workspace, action, 3, long),
      ),
      right(LOCAL.rights.ben, LOCAL.ben, LOCAL.workspace, "read", 3, long),
      right("right.cleo.read", LOCAL.cleo, LOCAL.other, "read", 3, long),
      right("right.ncp.execute", LOCAL.ncp, LOCAL.workspace, "execute", 3, long),
      right(
        LOCAL.rights.expired,
        LOCAL.expired,
        LOCAL.workspace,
        "read",
        3,
        "2026-01-15T00:00:00.000Z",
      ),
      right(LOCAL.rights.prior, LOCAL.prior, LOCAL.workspace, "read", 2, long),
    ],
    permits: [
      { id: LOCAL.permits.spec, workspaceId: LOCAL.workspace, title: "Mill specification permit" },
      { id: LOCAL.permits.corridor, workspaceId: LOCAL.workspace, title: "Corridor requirement permit" },
      { id: LOCAL.permits.lab, workspaceId: LOCAL.workspace, title: "Laboratory observation permit" },
      { id: LOCAL.permits.procurement, workspaceId: LOCAL.workspace, title: "Procurement request permit" },
    ],
  })
}

export function preparePolyethylene(fx: Foundation, repoRoot = fx.repoRoot) {
  bootstrapHuron(fx)
  const captured: { documentId: string; hash: string; checkpointId: string }[] = []
  for (const [documentId, spec] of Object.entries(FILES)) {
    const bytes = fs.readFileSync(
      path.join(repoRoot, "fixtures/protected", spec.file),
    )
    const result = fx.intake({
      token: LOCAL.tokens.ada,
      documentId,
      title: spec.title,
      bytes,
      mediaType: "text/plain",
      acquisitionId: `acq-${documentId}`,
      permitId: spec.permit,
    })
    if (result.hash !== sha256(bytes)) {
      throw new FoundationError("hash-mismatch", "Retained bytes do not match the fixture.")
    }
    captured.push(result)
  }
  const brochure = fs.readFileSync(
    path.join(repoRoot, "fixtures/protected/src-brochure-unpermitted.txt"),
  )
  let refused = false
  try {
    fx.intake({
      token: LOCAL.tokens.ada,
      documentId: LOCAL.documents.brochure,
      title: "Northwater marketing brochure",
      bytes: brochure,
      mediaType: "text/plain",
      acquisitionId: "acq-brochure",
      permitId: "permit.missing",
    })
  } catch (error) {
    if (!(error instanceof FoundationError) || error.code !== "not-permitted") throw error
    refused = true
  }
  if (!refused) {
    throw new FoundationError("not-permitted", "The unpermitted brochure was captured as evidence.")
  }
  const parsed: string[] = []
  for (const item of captured) {
    const execution = fx.execute({
      token: LOCAL.tokens.ncp,
      profileId: "profile.pinned-spec-extract",
      documentId: item.documentId,
    })
    parsed.push(...execution.assertionIds)
  }
  const sample = parsed[0]
  if (!sample) throw new FoundationError("extract", "The pinned method emitted no assertions.")
  try {
    fx.admit(LOCAL.tokens.ncp, sample)
    throw new FoundationError("authority", "NCP was allowed to admit its own output.")
  } catch (error) {
    if (!(error instanceof FoundationError) || error.code !== "forbidden") throw error
  }
  for (const assertionId of parsed) fx.admit(LOCAL.tokens.ada, assertionId)
  fx.publishUntilCurrent(LOCAL.tokens.ada)
  const assessment = fx.assess(LOCAL.tokens.ada, "current")
  if (assessment.decision !== "unresolved") {
    throw new FoundationError(
      "qualification",
      `Expected an unresolved density conflict before correction, got ${assessment.decision}.`,
    )
  }
  return { captured, parsed, assessment }
}

export type Stage = {
  id: string
  ok: boolean
  detail: Record<string, unknown>
}

function codeOf(error: unknown): string {
  if (isFoundationError(error)) return error.code
  if (error instanceof Error) return error.name
  return "unknown"
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function runTwoClientReview(fx: Foundation): Record<string, unknown> {
  const bytes = Buffer.from(
    "title: Review fixture\ngrade: REVIEW\npolymer: polyethylene\n",
    "utf8",
  )
  const intake = fx.intake({
    token: LOCAL.tokens.ada,
    documentId: "src-review-fixture",
    title: "Review fixture",
    bytes,
    mediaType: "text/plain",
    acquisitionId: "acq-review",
    permitId: LOCAL.permits.spec,
  })
  const alpha: Assertion = {
    id: "asrt-review-alpha",
    workspaceId: LOCAL.workspace,
    documentId: intake.documentId,
    documentHash: intake.hash,
    subject: "review:alpha",
    predicate: "marker",
    object: "alpha",
    uncertainty: "asserted",
    scope: "review",
    nativeId: "asrt-review-alpha",
    provenance: "two-client",
    validAt: fx.now(),
    methodId: "method.polyethylene.field-extract.v1",
    runtimeId: "runtime.ncp.local.v1",
    resultId: "result-review",
  }
  fx.recordParsed(LOCAL.tokens.ncp, alpha)
  fx.admit(LOCAL.tokens.ada, alpha.id)
  const first = fx.publishUntilCurrent(LOCAL.tokens.ada)
  const adaFirst = fx.query({ token: LOCAL.tokens.ada, text: "alpha" })
  const benFirst = fx.query({ token: LOCAL.tokens.ben, text: "alpha" })
  if (adaFirst.generation !== benFirst.generation || adaFirst.hits.length !== 1) {
    throw new FoundationError("two-client", "Both clients did not see the same published generation.")
  }
  const beta: Assertion = { ...alpha, id: "asrt-review-beta", nativeId: "asrt-review-beta", object: "beta" }
  fx.recordParsed(LOCAL.tokens.ncp, beta)
  fx.admit(LOCAL.tokens.ada, beta.id)
  const opened = fx.beginPublication(LOCAL.tokens.ada)
  let benCurrent = "served"
  try {
    fx.query({ token: LOCAL.tokens.ben, text: "beta", freshness: "current" })
  } catch (error) {
    benCurrent = codeOf(error)
  }
  const benPublished = fx.query({
    token: LOCAL.tokens.ben,
    text: "beta",
    freshness: "published",
  })
  const aborted = fx.abortPublication(LOCAL.tokens.ada)
  const committed = fx.publishUntilCurrent(LOCAL.tokens.ada)
  const adaAfter = fx.query({ token: LOCAL.tokens.ada, text: "beta" })
  const benAfter = fx.query({ token: LOCAL.tokens.ben, text: "beta" })
  fx.revokeRight(LOCAL.tokens.ada, LOCAL.rights.ben)
  let benRevoked = "served"
  try {
    fx.query({ token: LOCAL.tokens.ben, text: "beta" })
  } catch (error) {
    benRevoked = codeOf(error)
  }
  const retained = [...fx.fold().assertions.values()].some(
    (item) => item.id === beta.id && item.status === "admitted",
  )
  fx.publishUntilCurrent(LOCAL.tokens.ada)
  const adaStill = fx.query({ token: LOCAL.tokens.ada, text: "beta" })
  let benAfterRevoke = "served"
  try {
    fx.query({ token: LOCAL.tokens.ben, text: "beta" })
  } catch (error) {
    benAfterRevoke = codeOf(error)
  }
  if (benCurrent !== "stale-index") {
    throw new FoundationError("two-client", "The reader received a current view during open publication.")
  }
  if (benPublished.hits.length !== 0) {
    throw new FoundationError("two-client", "The published generation leaked the uncommitted assertion.")
  }
  if (aborted.generation !== first.generation) {
    throw new FoundationError("two-client", "Aborting publication moved the committed generation.")
  }
  if (adaAfter.generation !== benAfter.generation || benAfter.hits.length !== 1) {
    throw new FoundationError("two-client", "Clients diverged after the publication committed.")
  }
  if (benRevoked !== "forbidden" || benAfterRevoke !== "forbidden" || adaStill.hits.length !== 1 || !retained) {
    throw new FoundationError(
      "two-client",
      `Revocation did not close only the reader's access (${benRevoked}, ${benAfterRevoke}).`,
    )
  }
  return {
    openedStatus: opened.status,
    abortedGeneration: aborted.generation,
    committedGeneration: committed.generation,
    benDuringPublish: benCurrent,
    benAfterRevocation: benRevoked,
  }
}

export function runEngineeringQualification(options: {
  repoRoot: string
  workRoot: string
  clock?: Clock
}): { stages: Stage[]; production: "NO-GO" } {
  const stages: Stage[] = []
  const clock = options.clock ?? profileClock
  fs.rmSync(options.workRoot, { recursive: true, force: true })
  const ownersBefore = reviewOwnerFiles(options.repoRoot).map((item) => ({ ...item }))
  const ownerBytesBefore = ownersBefore.map((item) =>
    fs.readFileSync(path.join(options.repoRoot, item.path)),
  )
  const run = (id: string, fn: () => Record<string, unknown>) => {
    try {
      stages.push({ id, ok: true, detail: fn() })
    } catch (error) {
      stages.push({
        id,
        ok: false,
        detail: { code: codeOf(error), message: messageOf(error) },
      })
      throw error
    }
  }
  try {
    const fx = new Foundation({
      root: path.join(options.workRoot, "ledger"),
      facadePath: path.join(options.repoRoot, "governance/policy-owner.json"),
      repoRoot: options.repoRoot,
      clock,
      id: (() => {
        let n = 0
        return (prefix: string) => `${prefix}_q_${(n += 1).toString(36)}`
      })(),
    })
    run("permitted-source-bytes", () => {
      const prepared = preparePolyethylene(fx, options.repoRoot)
      return {
        documents: prepared.captured.length,
        hashes: prepared.captured.map((item) => item.hash),
        checkpoints: prepared.captured.map((item) => item.checkpointId),
      }
    })
    run("unpermitted-source-refused", () => {
      const document = fx.fold().documents.get(LOCAL.documents.brochure)
      const cited = [...fx.fold().assertions.values()].some(
        (item) => item.documentId === LOCAL.documents.brochure,
      )
      if (!document || document.permitted || cited) {
        throw new FoundationError(
          "not-permitted",
          "The brochure is still reachable as admitted evidence.",
        )
      }
      const bytes = fx.journal.getBlob(document.hash)
      if (sha256(bytes) !== document.hash) {
        throw new FoundationError("hash-mismatch", "Quarantine bytes do not match the refusal hash.")
      }
      return { documentId: document.id, hash: document.hash, admitted: false }
    })
    run("parsed-assertions", () => {
      const parsed = [...fx.fold().assertions.values()]
      const fromNcp = parsed.every((item) => item.methodId === "method.polyethylene.field-extract.v1")
      if (!fromNcp || parsed.some((item) => item.status === "parsed")) {
        throw new FoundationError("extract", "Parsed assertions were not retained under the pinned method.")
      }
      return { count: parsed.length }
    })
    run("ledger-admission", () => {
      const admitted = [...fx.fold().assertions.values()].filter((item) => item.status === "admitted")
      if (!admitted.length) {
        throw new FoundationError("qualification", "Nothing was admitted.")
      }
      if (admitted.some((item) => item.uncertainty === ("unknown" as Assertion["uncertainty"]))) {
        throw new FoundationError("uncertainty-required", "Unknown uncertainty was admitted.")
      }
      return { admitted: admitted.length }
    })
    run("indexed-query", () => {
      const ada = fx.query({ token: LOCAL.tokens.ada, text: "PE-HD-4360 density" })
      const ben = fx.query({ token: LOCAL.tokens.ben, text: "PE-HD-4360 density" })
      const cleo = fx.query({ token: LOCAL.tokens.cleo, text: "PE-HD-4360 density" })
      if (!ada.hits.length || ada.generation !== ben.generation) {
        throw new FoundationError("query", "The workspace clients do not share the published answer.")
      }
      if (cleo.hits.length) {
        throw new FoundationError("workspace-isolation", "Another workspace received Huron South hits.")
      }
      const assessment = fx.assess(LOCAL.tokens.ben, "current")
      if (assessment.decision !== "unresolved") {
        throw new FoundationError("qualification", "The indexed answer resolved the conflict on its own.")
      }
      return { generation: ada.generation, hits: ada.hits.length, decision: assessment.decision }
    })
    run("evidence-drilldown", () => {
      const density = [...fx.fold().assertions.values()].find(
        (item) => item.predicate === "density.g-per-cm3" && item.object === "0.939",
      )
      if (!density) throw new FoundationError("drilldown", "The extracted density is missing.")
      const detail = fx.drilldown(LOCAL.tokens.ada, density.id)
      if (!detail.bytesMatch || !detail.excerpt.includes("0.939")) {
        throw new FoundationError("drilldown", "Drilldown does not reach the retained source bytes.")
      }
      let cleo = "served"
      try {
        fx.drilldown(LOCAL.tokens.cleo, density.id)
      } catch (error) {
        cleo = codeOf(error)
      }
      if (cleo !== "workspace-isolation") {
        throw new FoundationError("workspace-isolation", "Cross-workspace drilldown was served.")
      }
      return { assertionId: density.id, hash: detail.contentHash, cleo }
    })
    run("adapter-boundaries", () => {
      let line = ""
      let relationship = ""
      let publisher = ""
      try {
        fx.submitGeometry(LOCAL.tokens.ada, { kind: "LineString", coordinates: [] })
      } catch (error) {
        line = codeOf(error)
      }
      try {
        fx.submitRelationship(LOCAL.tokens.ada, "pending-review")
      } catch (error) {
        relationship = codeOf(error)
      }
      try {
        fx.submitPublisher(LOCAL.tokens.ada, { publisher: "example" })
      } catch (error) {
        publisher = codeOf(error)
      }
      const point = fx.submitGeometry(LOCAL.tokens.ada, {
        kind: "Point",
        coordinates: [-82.4, 42.97],
        structure: "schematic",
        axisOrder: "lon,lat",
        uncertainty: "Schematic fixture coordinate for the corridor. Not a survey.",
      })
      fx.admit(LOCAL.tokens.ada, point.assertionId)
      if (line !== "specification-superseded" || relationship !== "adapter-pending" || publisher !== "adapter-pending") {
        throw new FoundationError("adapter-pending", "An unfinished adapter accepted a record.")
      }
      return { line, relationship, publisher, point: point.kind }
    })
    run("governing-decision", () => {
      const extracted = [...fx.fold().assertions.values()].find(
        (item) => item.predicate === "density.g-per-cm3" && item.object === "0.939" && item.status === "admitted",
      )
      const measured = [...fx.fold().assertions.values()].find(
        (item) => item.predicate === "density.g-per-cm3" && item.object === "0.947" && item.status === "admitted",
      )
      if (!extracted || !measured) {
        throw new FoundationError("decision", "Both density observations must still be admitted.")
      }
      let extraction = "corrected"
      try {
        fx.correctExtraction(LOCAL.tokens.ada, extracted.id)
      } catch (error) {
        extraction = codeOf(error)
      }
      if (extraction !== "source-agrees") {
        throw new FoundationError("source-agrees", "The extract matches the specification bytes and must not be corrected by the laboratory.")
      }
      const recorded = fx.recordGoverningDecision(LOCAL.tokens.ada)
      if (fx.fold().assertions.get(extracted.id)?.status !== "admitted") {
        throw new FoundationError("decision", "The specification observation was withdrawn.")
      }
      if (recorded.scientificAuthority !== false) {
        throw new FoundationError("decision", "A corridor decision must not claim scientific authority.")
      }
      fx.publishUntilCurrent(LOCAL.tokens.ada)
      const assessment = fx.assess(LOCAL.tokens.ada, "current")
      if (assessment.decision !== "governed" || assessment.governing?.scientificAuthority !== false) {
        throw new FoundationError("decision", "The published answer did not keep the decision separate from the observations.")
      }
      if (!assessment.narrative.includes("0.939") || !assessment.narrative.includes("0.947")) {
        throw new FoundationError("decision", "The answer dropped one of the observations.")
      }
      return { governing: recorded.governingAssertionId, retained: extracted.id, decision: assessment.decision }
    })
    run("index-parity-and-rebuild", () => {
      const before = fx.projectionParity(LOCAL.tokens.ada)
      const rebuilt = fx.rebuildProjection(LOCAL.tokens.ada)
      const after = fx.projectionParity(LOCAL.tokens.ada)
      if (!before.match || !after.match || rebuilt.journalSeq !== fx.head().seq) {
        throw new FoundationError("projection-diverged", "Rebuild did not match the exact-scan reference.")
      }
      return { count: after.count, generation: rebuilt.generation }
    })
    run("interrupted-publication", () => {
      const generation = fx.projectionState().generation
      const marker: Assertion = {
        id: "asrt-interrupt-marker",
        workspaceId: LOCAL.workspace,
        documentId: LOCAL.documents.spec,
        documentHash: fx.fold().documents.get(LOCAL.documents.spec)?.hash ?? "",
        subject: "review:interrupt",
        predicate: "marker",
        object: "uncommitted",
        uncertainty: "asserted",
        scope: "review",
        nativeId: "asrt-interrupt-marker",
        provenance: "interrupt",
        validAt: fx.now(),
        methodId: "method.polyethylene.field-extract.v1",
        runtimeId: "runtime.ncp.local.v1",
        resultId: "result-interrupt",
      }
      fx.recordParsed(LOCAL.tokens.ncp, marker)
      fx.admit(LOCAL.tokens.ada, marker.id)
      fx.beginPublication(LOCAL.tokens.ada)
      let current = "served"
      try {
        fx.assess(LOCAL.tokens.ben, "current")
      } catch (error) {
        current = codeOf(error)
      }
      const published = fx.query({
        token: LOCAL.tokens.ben,
        text: "uncommitted",
        freshness: "published",
      })
      const aborted = fx.abortPublication(LOCAL.tokens.ada)
      fx.publishUntilCurrent(LOCAL.tokens.ada)
      if (current !== "stale-index" || published.hits.length !== 0) {
        throw new FoundationError("stale-index", "An interrupted publication was served as current.")
      }
      if (aborted.generation !== generation) {
        throw new FoundationError("stale-index", "Abort changed the committed generation.")
      }
      return { current, abortedGeneration: aborted.generation }
    })
    run("revocation", () => {
      fx.revokeRight(LOCAL.tokens.ada, LOCAL.rights.ben)
      let ben = "served"
      try {
        fx.query({ token: LOCAL.tokens.ben, text: "PE-HD-4360" })
      } catch (error) {
        ben = codeOf(error)
      }
      const stillThere = [...fx.fold().assertions.values()].some(
        (item) => item.object === "0.947" && item.status === "admitted",
      )
      fx.publishUntilCurrent(LOCAL.tokens.ada)
      const ada = fx.query({ token: LOCAL.tokens.ada, text: "0.947" })
      let benAfter = "served"
      try {
        fx.query({ token: LOCAL.tokens.ben, text: "PE-HD-4360" })
      } catch (error) {
        benAfter = codeOf(error)
      }
      if (ben !== "forbidden" || benAfter !== "forbidden" || !ada.hits.length || !stillThere) {
        throw new FoundationError(
          "forbidden",
          `Revocation either leaked access or erased the ledger (${ben}, ${benAfter}).`,
        )
      }
      return { ben, benAfter, retained: stillThere }
    })
    run("retained-release", () => {
      const release = fx.release(LOCAL.tokens.ada)
      if (release.kind !== "engineering-qualification" || release.production !== "NO-GO" || !release.synthetic) {
        throw new FoundationError("production-nogo", "Release crossed into a production claim.")
      }
      const file = fs.readFileSync(
        path.join(fx.root, "releases", `${release.id}.json`),
        "utf8",
      )
      if (!file.includes(release.id)) {
        throw new FoundationError("release", "The release file was not retained.")
      }
      return { id: release.id, hash: release.hash, production: release.production }
    })
    run("restore", () => {
      const restored = fx.restoreTo(
        LOCAL.tokens.ada,
        path.join(options.workRoot, "restored"),
      )
      const ada = restored.query({ token: LOCAL.tokens.ada, text: "0.947" })
      let expired = "served"
      let prior = "served"
      let ben = "served"
      try {
        restored.query({ token: LOCAL.tokens.expired, text: "0.947" })
      } catch (error) {
        expired = codeOf(error)
      }
      try {
        restored.query({ token: LOCAL.tokens.prior, text: "0.947" })
      } catch (error) {
        prior = codeOf(error)
      }
      try {
        restored.query({ token: LOCAL.tokens.ben, text: "0.947" })
      } catch (error) {
        ben = codeOf(error)
      }
      const sealed = fx.restoreTo(
        LOCAL.tokens.ada,
        path.join(options.workRoot, "sealed"),
        null,
      )
      let sealedAda = "served"
      try {
        sealed.query({ token: LOCAL.tokens.ada, text: "0.947" })
      } catch (error) {
        sealedAda = codeOf(error)
      }
      if (!ada.hits.length || expired !== "forbidden" || prior !== "forbidden" || ben !== "forbidden") {
        throw new FoundationError("restore", "Restore reopened access that the current policy does not grant.")
      }
      if (!sealed.sealStatus().sealed || sealedAda !== "policy-owner-unavailable") {
        throw new FoundationError(
          "policy-owner-unavailable",
          "A restore without the policy owner did not stay sealed.",
        )
      }
      if (restored.policyOwner()?.ownerPrincipalId !== LOCAL.owner) {
        throw new FoundationError("policy-owner-unavailable", "The facade did not supply the current policy owner.")
      }
      return { expired, prior, ben, sealedAda, owner: restored.policyOwner()?.ownerPrincipalId }
    })
    run("two-client-review", () => {
      const review = new Foundation({
        root: path.join(options.workRoot, "two-client"),
        facadePath: path.join(options.repoRoot, "governance/policy-owner.json"),
        repoRoot: options.repoRoot,
        clock,
        id: (() => {
          let n = 0
          return (prefix: string) => `${prefix}_c_${(n += 1).toString(36)}`
        })(),
      })
      bootstrapHuron(review)
      return runTwoClientReview(review)
    })
    run("owner-holds", () => {
      const after = reviewOwnerFiles(options.repoRoot)
      const bytesAfter = after.map((item) => fs.readFileSync(path.join(options.repoRoot, item.path)))
      const unchanged = ownerBytesBefore.every((bytes, index) => bytes.equals(bytesAfter[index]))
      if (!unchanged || after.some((item) => item.pinRefreshed || item.pinMatchesBody || !item.hold)) {
        throw new FoundationError("hold", "An approval pin was refreshed or a hold was lifted.")
      }
      let semantic = "served"
      try {
        semanticRetrieve()
      } catch (error) {
        semantic = codeOf(error)
      }
      if (semantic !== "hold") {
        throw new FoundationError("hold", "Semantic retrieval ran on the product path.")
      }
      return { files: after.length, unchanged, semantic }
    })
  } catch {
    return { stages, production: "NO-GO" }
  }
  return { stages, production: "NO-GO" }
}

export type ClientPane = {
  key: string
  name: string
  workspaceId: string
  token: string
  current: Assessment | null
  published: Assessment | null
  error: { code: string; message: string } | null
}

function pane(fx: Foundation, key: string, name: string, workspaceId: string, token: string): ClientPane {
  const result: ClientPane = {
    key,
    name,
    workspaceId,
    token,
    current: null,
    published: null,
    error: null,
  }
  try {
    result.published = fx.assess(token, "published")
  } catch (error) {
    result.error = { code: codeOf(error), message: messageOf(error) }
  }
  try {
    result.current = fx.assess(token, "current")
  } catch (error) {
    const next = { code: codeOf(error), message: messageOf(error) }
    result.error = result.error ?? next
    if (next.code === "stale-index" || next.code === "forbidden" || next.code === "unauthenticated") {
      result.error = next
    }
  }
  return result
}

export function deskView(fx: Foundation, extras?: {
  gates?: Gate[]
  seams?: { count: number; resolved: number }
  pillars?: Pillar[]
  protectedInputCount?: number
  evidenceAgrees?: boolean
}) {
  const fold = fx.fold()
  const state = fx.projectionState()
  const point = [...fold.assertions.values()].find(
    (item) => item.workspaceId === LOCAL.workspace && item.geometry?.kind === "Point" && item.status === "admitted",
  )
  return {
    assurance: "local-development" as const,
    production: "NO-GO" as const,
    synthetic: true as const,
    profileClock: PROFILE_CLOCK_ISO,
    question:
      "Does admitted evidence support PE-HD-4360 for the Huron South water-transmission corridor, and which source bytes is that answer accountable to?",
    caughtUp: fx.caughtUp(),
    projection: {
      generation: state.generation,
      journalSeq: state.journalSeq,
      headSeq: fx.head().seq,
      status: state.status,
      stale: !fx.caughtUp(),
    },
    operator: fx.operatorReplay(LOCAL.workspace),
    clients: {
      ada: pane(fx, "ada", "Ada Okonkwo", LOCAL.workspace, LOCAL.tokens.ada),
      ben: pane(fx, "ben", "Ben Cho", LOCAL.workspace, LOCAL.tokens.ben),
      cleo: pane(fx, "cleo", "Cleo March", LOCAL.other, LOCAL.tokens.cleo),
    },
    sources: [...fold.documents.values()].map((document) => ({
      id: document.id,
      title: document.title,
      permitted: document.permitted,
      hash: document.hash,
      byteLength: document.byteLength,
      workspaceId: document.workspaceId,
      checkpointId: document.checkpointId,
    })),
    assertions: [...fold.assertions.values()]
      .filter((item) => item.workspaceId === LOCAL.workspace)
      .map((item) => ({
        id: item.id,
        subject: item.subject,
        predicate: item.predicate,
        object: item.object,
        uncertainty: item.uncertainty,
        status: item.status,
        documentId: item.documentId,
        documentTitle: fold.documents.get(item.documentId)?.title ?? item.documentId,
        corrects: item.corrects ?? null,
        supersededBy: item.supersededBy ?? null,
      }))
      .sort((a, b) => a.predicate.localeCompare(b.predicate) || a.object.localeCompare(b.object)),
    point: (() => {
      const geometry = point?.geometry?.kind === "Point" ? point.geometry : undefined
      if (!geometry || !point) return null
      if (geometry.axisOrder === "lon,lat") {
        return {
          lon: geometry.coordinates[0],
          lat: geometry.coordinates[1],
          label: point.object,
          geodetic: geometry.geodetic,
          role: geometry.role,
        }
      }
      if (geometry.axisOrder === "lat,lon") {
        return {
          lon: geometry.coordinates[1],
          lat: geometry.coordinates[0],
          label: point.object,
          geodetic: geometry.geodetic,
          role: geometry.role,
        }
      }
      return null
    })(),
    holds: reviewOwnerFiles(fx.repoRoot),
    releases: [...fold.releases.values()],
    results: [...fold.results.values()].map((result) => ({
      resultId: result.resultId,
      attemptId: result.attemptId,
      documentId: result.documentId,
      outputHash: result.outputHash,
    })),
    gates: extras?.gates ?? [],
    seams: extras?.seams ?? { count: 0, resolved: 0 },
    pillars: extras?.pillars ?? [],
    protectedInputCount: extras?.protectedInputCount ?? 0,
    evidenceAgrees: extras?.evidenceAgrees ?? false,
    rightBen: LOCAL.rights.ben,
  }
}
