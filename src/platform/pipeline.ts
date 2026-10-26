import { FoundationError, hashCanonical, isFoundationError, sha256 } from "../foundation/canonical"
import type { Foundation } from "../foundation/foundation"
import type { Right, Session } from "../foundation/types"
import { parseSource } from "./adapters"
import { INVENTORY, eligibleSources, sourceById, type TrackedSource } from "./inventory"
import { fetchFixed, type Fetched } from "./transport"

export const PORTFOLIO = {
  workspace: "ws-source-qualification",
  principal: "principal.source-qualification",
  token: "local.source-qualification",
} as const

export type Transport = (sourceId: string) => Promise<Fetched>

export type SourceRun = {
  id: string
  programRank: number | null
  inProgramOf21: boolean
  catalogued: true
  eligible: boolean
  acquisition: "qualified" | "blocked" | "failed" | "existing" | "not-returned"
  parsing: "parsed" | "not-returned" | "quarantined" | "not-run"
  retention: "retained" | "existing" | "not-run"
  admission: "UNADMITTED" | "not-applicable"
  retrieval: "indexed" | "not-run"
  repeat: "not-checked" | "existing" | "changed-observation"
  connected: false
  production: "NO-GO"
  redistribution: TrackedSource["redistribution"]
  blocker: string | null
  contentDigest: string | null
  byteLength: number | null
  candidateCount: number
  capturedAt: string | null
  note: string
}

function permitId(sourceId: string): string {
  return `permit.source.${sourceId}`
}

function requestHash(source: TrackedSource): string {
  return hashCanonical({
    sourceId: source.id,
    endpoint: source.endpoint,
    slice: source.id,
  })
}

export function provisionPortfolio(fx: Foundation): { token: string } {
  const long = "2027-12-31T00:00:00.000Z"
  const session: Session = {
    token: PORTFOLIO.token,
    principalId: PORTFOLIO.principal,
    principalName: "Source qualification operator",
    workspaceId: PORTFOLIO.workspace,
    issuedAt: "2026-02-01T00:00:00.000Z",
    expiresAt: long,
    assurance: "local-development",
  }
  const actions = ["capture", "execute", "read", "publish"]
  const rights: Right[] = actions.map((action) => ({
    id: `right.portfolio.${action}`,
    principalId: PORTFOLIO.principal,
    workspaceId: PORTFOLIO.workspace,
    action,
    policyGeneration: 3,
    grantedAt: "2026-02-01T00:00:00.000Z",
    expiresAt: long,
  }))
  fx.provisionScope({
    workspace: { id: PORTFOLIO.workspace, name: "Internal source qualification" },
    principal: {
      id: PORTFOLIO.principal,
      name: "Source qualification operator",
      kind: "service",
      workspaceIds: [PORTFOLIO.workspace],
    },
    session,
    rights,
    permits: eligibleSources().map((source) => ({
      id: permitId(source.id),
      workspaceId: PORTFOLIO.workspace,
      title: `Internal qualification permit for ${source.id}`,
    })),
  })
  return { token: PORTFOLIO.token }
}

function priorCapture(fx: Foundation, sourceId: string, digest: string) {
  return [...fx.fold().acquisitions.values()].find(
    (item) => item.sourceId === sourceId && item.requestHash && item.contentHash === `sha256:${digest}`,
  )
}

export async function qualifySource(
  fx: Foundation,
  sourceId: string,
  transport: Transport = fetchFixed,
  options: { repeat?: boolean } = {},
): Promise<SourceRun> {
  const source = sourceById(sourceId)
  const base: SourceRun = {
    id: source.id,
    programRank: source.programRank,
    inProgramOf21: source.inProgramOf21,
    catalogued: true,
    eligible: source.status === "eligible",
    acquisition: "not-returned",
    parsing: "not-run",
    retention: "not-run",
    admission: source.status === "eligible" ? "UNADMITTED" : "not-applicable",
    retrieval: "not-run",
    repeat: "not-checked",
    connected: false,
    production: "NO-GO",
    redistribution: source.redistribution,
    blocker: source.blocker,
    contentDigest: null,
    byteLength: null,
    candidateCount: 0,
    capturedAt: null,
    note: source.blocker ?? "",
  }
  if (source.status !== "eligible") {
    return { ...base, acquisition: "blocked", note: source.blocker ?? "Blocked." }
  }
  const token = PORTFOLIO.token
  let fetched: Fetched
  try {
    fetched = await transport(source.id)
  } catch (error) {
    return {
      ...base,
      acquisition: "failed",
      note: error instanceof Error ? error.message : "Transport failed.",
    }
  }
  const digest = sha256(fetched.body)
  const existing = priorCapture(fx, source.id, digest)
  if (existing && !options.repeat) {
    const count = [...fx.fold().candidates.values()].filter((item) => item.acquisitionId === existing.id).length
    return {
      ...base,
      acquisition: "existing",
      parsing: count ? "parsed" : "not-returned",
      retention: "existing",
      retrieval: count ? "indexed" : "not-run",
      repeat: "existing",
      contentDigest: `sha256:${digest}`,
      byteLength: fetched.body.byteLength,
      candidateCount: count,
      capturedAt: String(existing.capturedAt ?? ""),
      note: "Identical bytes already retained. No new capture was written.",
    }
  }
  let parsed
  try {
    parsed = parseSource(source, fetched.body)
  } catch (error) {
    if (!isFoundationError(error) || error.code !== "quarantine") throw error
    const intake = fx.intake({
      token,
      documentId: `src-${source.id}-${digest.slice(0, 12)}`,
      title: source.id,
      bytes: fetched.body,
      mediaType: source.format,
      acquisitionId: `acq-${source.id}-${digest.slice(0, 12)}`,
      permitId: permitId(source.id),
    })
    fx.retainQuarantine(token, {
      id: `quar-${source.id}-${digest.slice(0, 12)}`,
      workspaceId: PORTFOLIO.workspace,
      sourceId: source.id,
      documentId: intake.documentId,
      contentHash: `sha256:${digest}`,
      reason: error.message,
    })
    return {
      ...base,
      acquisition: "qualified",
      parsing: "quarantined",
      retention: "retained",
      contentDigest: `sha256:${digest}`,
      byteLength: fetched.body.byteLength,
      capturedAt: fx.now(),
      note: error.message,
    }
  }
  const documentId = `src-${source.id}-${digest.slice(0, 12)}`
  let intake
  try {
    intake = fx.intake({
      token,
      documentId,
      title: source.id,
      bytes: fetched.body,
      mediaType: source.format,
      acquisitionId: `acq-${source.id}-${digest.slice(0, 12)}`,
      permitId: permitId(source.id),
    })
  } catch (error) {
    if (isFoundationError(error) && error.message.includes("already")) {
      throw error
    }
    throw error
  }
  const earlier = [...fx.fold().acquisitions.values()].filter((item) => item.sourceId === source.id)
  const acquisitionId = `acquisition-${source.id}-${digest.slice(0, 12)}`
  fx.retainAcquisition(token, {
    id: acquisitionId,
    workspaceId: PORTFOLIO.workspace,
    sourceId: source.id,
    requestHash: requestHash(source),
    documentId: intake.documentId,
    contentHash: `sha256:${digest}`,
    capturedAt: fx.now(),
    priorAcquisitionId: earlier.length ? String(earlier[earlier.length - 1].id) : null,
    relation: earlier.length ? "CHANGED_OBSERVATION" : "INITIAL",
    outcome: parsed.outcome === "NOT_RETURNED" ? "NOT_RETURNED" : "CAPTURED",
    redistribution: source.redistribution,
    license: source.license,
    sourceTruthClaimed: false,
    providerLastModified: fetched.lastModified,
  })
  for (const record of parsed.records) {
    fx.retainCandidate(token, {
      id: `cand-${digest.slice(0, 12)}-${record.recordKey.replace(/[^a-zA-Z0-9:_-]/g, "-")}`,
      workspaceId: PORTFOLIO.workspace,
      sourceId: source.id,
      acquisitionId,
      documentId: intake.documentId,
      documentHash: intake.hash,
      standing: "UNADMITTED",
      sourceTruthClaimed: false,
      canonicalId: null,
      identity: "UNRESOLVED",
      recordKey: record.recordKey,
      native: record.native,
      clocks: { ...record.clocks, capturedAt: fx.now() },
      attribution: parsed.attribution,
    })
  }
  const visible = fx.searchCandidates(token, source.id)
  const visibleIds = new Set(visible.hits.map((hit) => String(hit.id)))
  const indexed = parsed.records.every((record) =>
    visibleIds.has(`cand-${digest.slice(0, 12)}-${record.recordKey.replace(/[^a-zA-Z0-9:_-]/g, "-")}`),
  )
  return {
    ...base,
    acquisition: parsed.outcome === "NOT_RETURNED" ? "not-returned" : "qualified",
    parsing: parsed.outcome === "NOT_RETURNED" ? "not-returned" : "parsed",
    retention: "retained",
    retrieval: parsed.records.length === 0 || indexed ? "indexed" : "not-run",
    contentDigest: `sha256:${digest}`,
    byteLength: fetched.body.byteLength,
    candidateCount: parsed.records.length,
    capturedAt: fx.now(),
    note: `${parsed.attribution} ${parsed.note}`,
  }
}

export async function qualifyPortfolio(
  fx: Foundation,
  transport: Transport = fetchFixed,
): Promise<{ production: "NO-GO"; denominator: number; programOf21: number; runs: SourceRun[] }> {
  provisionPortfolio(fx)
  const runs: SourceRun[] = []
  for (const source of INVENTORY) {
    try {
      const first = await qualifySource(fx, source.id, transport)
      if (first.acquisition === "qualified" || first.acquisition === "not-returned") {
        const second = await qualifySource(fx, source.id, transport)
        first.repeat = second.acquisition === "existing" ? "existing" : second.repeat
        if (second.acquisition !== "existing") {
          first.note = `${first.note} Repeat did not return EXISTING (${second.acquisition}).`
        }
      }
      runs.push(first)
    } catch (error) {
      runs.push({
        id: source.id,
        programRank: source.programRank,
        inProgramOf21: source.inProgramOf21,
        catalogued: true,
        eligible: source.status === "eligible",
        acquisition: "failed",
        parsing: "not-run",
        retention: "not-run",
        admission: "not-applicable",
        retrieval: "not-run",
        repeat: "not-checked",
        connected: false,
        production: "NO-GO",
        redistribution: source.redistribution,
        blocker: error instanceof FoundationError ? error.message : source.blocker,
        contentDigest: null,
        byteLength: null,
        candidateCount: 0,
        capturedAt: null,
        note: error instanceof Error ? error.message : "Source run failed.",
      })
    }
  }
  const admittedFromPortfolio = [...fx.fold().assertions.values()].filter(
    (item) => item.workspaceId === PORTFOLIO.workspace && item.status === "admitted",
  )
  if (admittedFromPortfolio.length) {
    throw new FoundationError(
      "admission-boundary",
      "Source qualification admitted a candidate. Capture must not become a canonical fact on its own.",
    )
  }
  return {
    production: "NO-GO",
    denominator: INVENTORY.length,
    programOf21: INVENTORY.filter((source) => source.inProgramOf21).length,
    runs,
  }
}
