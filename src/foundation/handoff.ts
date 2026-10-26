import fs from "node:fs"
import path from "node:path"

import { LIMITS, canonical, hashCanonical, sha256 } from "./canonical"
import {
  DIVERGED_OWNER_FILES,
  MATCHING_OWNER_FILES,
  ownerBodyHash,
  readOwner,
  reviewOwnerFiles,
  semanticRetrieve,
} from "./owners"

export type Gate = {
  id: string
  audience: "milestone" | "production"
  met: boolean
  detail: string
}

export type Pillar = {
  id: string
  name: string
  responsibility: string
  owner: string
  inputs: string[]
  outputs: string[]
  failures: string[]
  limits: string[]
  acceptanceEvidence: string[]
  status: "exercised" | "held" | "open"
}

const GOVERNANCE = [
  "governance/GOV-001-custody.md",
  "governance/GOV-002-execution-authority.md",
  "governance/GOV-003-uncertainty-and-fail-closed.md",
  "governance/GOV-004-projections.md",
  "governance/GOV-005-identity-and-restore.md",
  "governance/GOV-006-production-release.md",
  "governance/GOV-007-correction-and-revocation.md",
  "governance/GOV-008-adapter-holds.md",
  "governance/GOV-009-evidence-count.md",
]

export function listProtectedInputs(repoRoot: string) {
  const dir = path.join(repoRoot, "fixtures/protected")
  const names = fs
    .readdirSync(dir)
    .filter((name) => !name.startsWith("."))
    .sort()
  return names.map((name) => {
    const bytes = fs.readFileSync(path.join(dir, name))
    return {
      id: name.replace(/\.[^.]+$/, ""),
      path: `fixtures/protected/${name}`,
      sha256: sha256(bytes),
      bytes: bytes.byteLength,
    }
  })
}

export function evidenceBundle(repoRoot: string) {
  const inputs = listProtectedInputs(repoRoot)
  const report = {
    title: "Huron South engineering qualification report",
    protectedInputCount: inputs.length,
    protectedInputs: inputs,
    discrepancy: {
      historicalReportCount: 13,
      historicalClosingCount: 12,
      resolvedCount: inputs.length,
      resolution:
        "The report and the closing manifest share one enumerator: fixtures/protected. fixtures/unprotected/draft-note.txt is deliberately outside that set so a directory-wide count cannot recreate the 13-versus-12 discrepancy.",
    },
    production: "NO-GO" as const,
    privateBaseImageIncluded: false,
  }
  const closing = {
    inputs,
    count: inputs.length,
    production: "NO-GO" as const,
  }
  return { report, closing }
}

export function loadPillars(repoRoot: string): Pillar[] {
  const file = path.join(repoRoot, "governance/pillars.json")
  return JSON.parse(fs.readFileSync(file, "utf8")) as Pillar[]
}

export function validatePillars(pillars: Pillar[]): string[] {
  const problems: string[] = []
  if (pillars.length !== 16) problems.push(`Expected 16 pillars, found ${pillars.length}.`)
  const ids = new Set<string>()
  const evidence = new Set<string>()
  for (const pillar of pillars) {
    if (ids.has(pillar.id)) problems.push(`Duplicate pillar ${pillar.id}.`)
    ids.add(pillar.id)
    for (const field of ["inputs", "outputs", "failures", "limits", "acceptanceEvidence"] as const) {
      if (!pillar[field]?.length) problems.push(`${pillar.id} is missing ${field}.`)
    }
    if (!pillar.owner || !pillar.responsibility) {
      problems.push(`${pillar.id} is missing an owner or responsibility.`)
    }
    for (const item of pillar.acceptanceEvidence) {
      if (evidence.has(item)) problems.push(`Repeated acceptance evidence: ${item}`)
      evidence.add(item)
    }
    if (pillar.acceptanceEvidence.some((item) => /tests pass|acceptance criteria met/i.test(item))) {
      problems.push(`${pillar.id} still uses a generic acceptance check.`)
    }
  }
  return problems
}

export function sealOwnerPins(repoRoot: string) {
  for (const relativePath of MATCHING_OWNER_FILES) {
    const owner = readOwner(repoRoot, relativePath)
    owner.approvalPin.hash = ownerBodyHash(owner)
    owner.approvalPin.pinnedAt = "2026-10-01T00:00:00.000Z"
    fs.writeFileSync(
      path.join(repoRoot, relativePath),
      `${JSON.stringify(owner, null, 2)}\n`,
    )
  }
  for (const relativePath of DIVERGED_OWNER_FILES) {
    const owner = readOwner(repoRoot, relativePath)
    const bodyHash = ownerBodyHash(owner)
    const prior = sha256(`prior-approved-body\n${relativePath}`)
    if (prior === bodyHash) {
      throw new Error(`Refusing to pin ${relativePath}: prior body collides with the current body.`)
    }
    owner.approvalPin.hash = prior
    owner.approvalPin.pinnedAt = "2026-09-01T00:00:00.000Z"
    fs.writeFileSync(
      path.join(repoRoot, relativePath),
      `${JSON.stringify(owner, null, 2)}\n`,
    )
  }
}

export function writeHandoffEvidence(repoRoot: string) {
  sealOwnerPins(repoRoot)
  const { report, closing } = evidenceBundle(repoRoot)
  const evidenceDir = path.join(repoRoot, "evidence")
  fs.mkdirSync(evidenceDir, { recursive: true })
  fs.writeFileSync(
    path.join(evidenceDir, "qualification-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  )
  fs.writeFileSync(
    path.join(evidenceDir, "closing-manifest.json"),
    `${JSON.stringify(closing, null, 2)}\n`,
  )
  const registry = JSON.parse(
    fs.readFileSync(path.join(evidenceDir, "provider-registry.json"), "utf8"),
  ) as { providers: { id: string; existingSeam: string }[] }
  const seams = registry.providers.map((provider) => {
    const file = path.join(repoRoot, provider.existingSeam)
    const bytes = fs.readFileSync(file)
    return {
      id: provider.id,
      existingSeam: provider.existingSeam,
      sha256: sha256(bytes),
      bytes: bytes.byteLength,
    }
  })
  fs.writeFileSync(
    path.join(evidenceDir, "seam-hashes.json"),
    `${JSON.stringify({ seams }, null, 2)}\n`,
  )
  const review = reviewOwnerFiles(repoRoot)
  fs.writeFileSync(
    path.join(evidenceDir, "owner-review.json"),
    `${JSON.stringify(
      {
        reviewedAt: "2026-10-24T22:00:00.000Z",
        pinRefresh: "not-performed",
        files: review,
      },
      null,
      2,
    )}\n`,
  )
  const baseline = {
    profile: "local-retained-files",
    nodeMajor: 22,
    privateBaseImage: null,
    privateBaseImageIncluded: false,
    closingManifestHash: hashCanonical(closing),
    reproduction:
      "npm ci && npm test reproduces the engineering qualification on this source tree. It does not rebuild the private base image, which is not in the delivery.",
  }
  fs.writeFileSync(
    path.join(evidenceDir, "baseline.json"),
    `${JSON.stringify(baseline, null, 2)}\n`,
  )
  return { report, closing, seams, review, baseline }
}

export function inspectHandoff(repoRoot: string): { ok: boolean; problems: string[] } {
  const problems: string[] = []
  const registryPath = path.join(repoRoot, "evidence/provider-registry.json")
  if (!fs.existsSync(registryPath)) {
    problems.push("evidence/provider-registry.json is missing.")
    return { ok: false, problems }
  }
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8")) as {
    providers: { id: string; existingSeam: string }[]
  }
  if (registry.providers.length !== 12) {
    problems.push(`Expected 12 provider seams, found ${registry.providers.length}.`)
  }
  const recordedSeams = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "evidence/seam-hashes.json"), "utf8"),
  ) as { seams: { id: string; existingSeam: string; sha256: string }[] }
  for (const provider of registry.providers) {
    const target = path.join(repoRoot, provider.existingSeam)
    if (!fs.existsSync(target)) {
      problems.push(`${provider.id} existingSeam is absent: ${provider.existingSeam}`)
      continue
    }
    const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as { id?: string }
    if (parsed.id !== provider.id) {
      problems.push(`${provider.existingSeam} does not identify ${provider.id}.`)
    }
    const live = sha256(fs.readFileSync(target))
    const recorded = recordedSeams.seams.find((item) => item.id === provider.id)
    if (!recorded || recorded.sha256 !== live) {
      problems.push(`${provider.id} seam hash does not match evidence/seam-hashes.json.`)
    }
  }
  for (const relativePath of GOVERNANCE) {
    if (!fs.existsSync(path.join(repoRoot, relativePath))) {
      problems.push(`Governing document is absent: ${relativePath}`)
    }
  }
  const index = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "governance/index.json"), "utf8"),
  ) as { documents: string[] }
  for (const relativePath of index.documents) {
    if (!fs.existsSync(path.join(repoRoot, relativePath))) {
      problems.push(`governance/index.json points at a missing file: ${relativePath}`)
    }
  }
  const live = evidenceBundle(repoRoot)
  if (live.report.protectedInputCount !== 12 || live.closing.count !== 12) {
    problems.push(
      `Protected input count is ${live.report.protectedInputCount} in the report and ${live.closing.count} in the closing manifest.`,
    )
  }
  if (live.report.protectedInputCount !== live.closing.count) {
    problems.push("The report and the closing manifest disagree.")
  }
  const draft = path.join(repoRoot, "fixtures/unprotected/draft-note.txt")
  if (!fs.existsSync(draft)) {
    problems.push("The unprotected draft note is missing, so the 13-versus-12 trap is no longer explicit.")
  }
  if (live.report.protectedInputs.some((item) => item.path.includes("unprotected"))) {
    problems.push("An unprotected file was counted as a protected input.")
  }
  const committedReport = fs.readFileSync(
    path.join(repoRoot, "evidence/qualification-report.json"),
    "utf8",
  )
  const committedClosing = fs.readFileSync(
    path.join(repoRoot, "evidence/closing-manifest.json"),
    "utf8",
  )
  if (canonical(JSON.parse(committedReport)) !== canonical(live.report)) {
    problems.push("Committed qualification report does not match the live enumerator.")
  }
  if (canonical(JSON.parse(committedClosing)) !== canonical(live.closing)) {
    problems.push("Committed closing manifest does not match the live enumerator.")
  }
  const baseline = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "evidence/baseline.json"), "utf8"),
  ) as { privateBaseImageIncluded?: boolean; closingManifestHash?: string }
  if (baseline.privateBaseImageIncluded !== false) {
    problems.push("Baseline claims the private base image is included.")
  }
  if (baseline.closingManifestHash !== hashCanonical(live.closing)) {
    problems.push("Baseline does not pin the closing manifest hash.")
  }
  const review = reviewOwnerFiles(repoRoot)
  if (review.length !== 4 || review.some((item) => !item.hold || item.pinRefreshed || item.pinMatchesBody)) {
    problems.push("Owner review refreshed a pin or lifted a hold.")
  }
  const committedReview = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "evidence/owner-review.json"), "utf8"),
  ) as { pinRefresh?: string; files?: { path: string; pinHash: string }[] }
  if (committedReview.pinRefresh !== "not-performed") {
    problems.push("owner-review.json records a pin refresh.")
  }
  problems.push(...validatePillars(loadPillars(repoRoot)))
  try {
    semanticRetrieve()
    problems.push("Semantic retrieval returned a result.")
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : ""
    if (code !== "hold") problems.push("Semantic retrieval failed with an unexpected code.")
  }
  return { ok: problems.length === 0, problems }
}

export function evaluateGates(repoRoot: string): { production: "NO-GO"; gates: Gate[] } {
  const inspection = inspectHandoff(repoRoot)
  const review = reviewOwnerFiles(repoRoot)
  const facade = fs.existsSync(path.join(repoRoot, "governance/policy-owner.json"))
  const gates: Gate[] = [
    {
      id: "handoff.seams",
      audience: "milestone",
      met: !inspection.problems.some((item) => item.includes("existingSeam") || item.includes("seam hash")),
      detail: "All 12 provider existingSeam targets resolve and match their recorded hashes.",
    },
    {
      id: "handoff.governance",
      audience: "milestone",
      met: !inspection.problems.some((item) => item.includes("Governing") || item.includes("governance/index")),
      detail: "Governing documents named by the index are in the tree.",
    },
    {
      id: "handoff.evidence-count",
      audience: "milestone",
      met: !inspection.problems.some((item) => item.includes("Protected") || item.includes("disagree") || item.includes("enumerator")),
      detail: "Report and closing manifest both enumerate the same 12 protected inputs.",
    },
    {
      id: "handoff.owner-holds",
      audience: "milestone",
      met: review.length === 4 && review.every((item) => item.hold && !item.pinRefreshed),
      detail: "Four changed owner files were reviewed. Approval pins were not refreshed.",
    },
    {
      id: "limits.listing",
      audience: "milestone",
      met: LIMITS.listingBound === 10_000,
      detail: `Ledger listing page bound remains ${LIMITS.listingBound}. Retrieval beyond a page uses the projection.`,
    },
    {
      id: "limits.exact-scan",
      audience: "milestone",
      met: LIMITS.exactScanMaxBytes === 1_048_576,
      detail: "Exact scan remains the 1 MiB correctness reference and is not the industrial index.",
    },
    {
      id: "policy.facade",
      audience: "milestone",
      met: facade,
      detail: "The facade file supplies the current policy owner for restore reconciliation.",
    },
    {
      id: "identity.production",
      audience: "production",
      met: false,
      detail: "Sessions are local-development fixtures. They are not production identity or multi-user isolation.",
    },
    {
      id: "inputs.genuine",
      audience: "production",
      met: false,
      detail: "Product acceptance still requires genuine qualified inputs. This path uses synthetic fixtures.",
    },
    {
      id: "adapter.publisher",
      audience: "production",
      met: false,
      detail: "Publisher records are refused pending an adapter.",
    },
    {
      id: "adapter.non-point",
      audience: "production",
      met: false,
      detail: "A bare line is refused. A declared schematic or longitude/latitude line can be admitted. Cesium is not integrated.",
    },
    {
      id: "adapter.reviewed-relationship",
      audience: "production",
      met: false,
      detail: "Reviewed relationships are refused pending an adapter.",
    },
    {
      id: "custody.remote",
      audience: "production",
      met: false,
      detail: "Production PostgreSQL/PostGIS and remote custody are not this local retained-file profile.",
    },
    {
      id: "image.private-base",
      audience: "production",
      met: false,
      detail: "The private base image and cache are not in the delivery and are not claimed as reproduced.",
    },
    {
      id: "execution.blocked-profiles",
      audience: "production",
      met: false,
      detail: "Three execution profiles remain blocked. Holds were not lifted.",
    },
    {
      id: "release.production-authority",
      audience: "production",
      met: false,
      detail: "The only retained release kind is engineering-qualification. Production release is not implemented.",
    },
  ]
  return { production: "NO-GO", gates }
}
