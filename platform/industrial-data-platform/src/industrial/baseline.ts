import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

import { CAPABILITIES, FIXTURE, REPOSITORY_MAP } from "../architecture/construction"
import { loadSpatialPins, verifyArtifactDirectory } from "../platform/spatial-artifacts"
import { readSpatialBuild } from "../platform/spatial-build"
import { wlsCrosswalk } from "./crosswalk"

/**
 * Order 01. The cited report and this tree are different revisions.
 * Huron South is a regression row. It is not platform acceptance.
 */

export const ORDER = "CL-20261025-INDUSTRIAL-07"
export const REPORTED_REVISION = "70a1f1c44c7f3ada51a841d2bf518ec6f16d6182"

export type CapabilityStanding = "implemented" | "partial" | "absent" | "blocked"

const STANDING: Record<string, CapabilityStanding> = {
  present: "implemented",
  bounded: "partial",
  missing: "absent",
  blocked: "blocked",
}

export function capabilityPaths(where: string): string[] {
  return where.split(" and ").map((item) => item.trim()).filter(Boolean)
}

export function reconcileCapabilities(repoRoot: string) {
  return CAPABILITIES.map((capability) => {
    const paths = capabilityPaths(capability.where)
    const missing = paths.filter((relative) => !fs.existsSync(path.join(repoRoot, relative)))
    const standing = missing.length ? "absent" : STANDING[capability.implementation] ?? "absent"
    return {
      id: capability.id,
      owner: capability.owner,
      standing,
      implementation: capability.implementation,
      files: paths,
      missingFiles: missing,
      origin: capability.origin,
    }
  })
}

export function readTreeRevision(repoRoot: string): { revision: string | null; dirty: boolean | null } {
  try {
    const revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    const dirty = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim().length > 0
    return { revision, dirty }
  } catch {
    return { revision: null, dirty: null }
  }
}

export function reportedRevisionIsAncestor(repoRoot: string): boolean | null {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", REPORTED_REVISION, "HEAD"], { cwd: repoRoot, stdio: "ignore" })
    return true
  } catch (error) {
    const status = typeof error === "object" && error && "status" in error ? error.status : null
    if (status === 1 || status === 128) return false
    return null
  }
}

const HANDOFF_SCRIPT = "tools/fetch_spatial_dependencies.py"
const COMMITTED_COPIES = ["tai-utc.dat", "usno-leap-second-announcement.html"]

export function artifactHandoff(repoRoot: string) {
  const pins = loadSpatialPins(path.join(repoRoot, HANDOFF_SCRIPT))
  const committedPins = pins.filter((pin) => COMMITTED_COPIES.includes(pin.file))
  const committed = verifyArtifactDirectory(path.join(repoRoot, "evidence/spatial-pins"), committedPins)
  const cacheDir = path.join(repoRoot, "artifacts/spatial-dependencies")
  const cache = fs.existsSync(cacheDir) ? verifyArtifactDirectory(cacheDir, pins) : []
  const presentMismatch = [...committed, ...cache].filter((item) => item.present && !item.matches)
  return {
    contract: "spatial.artifact-handoff.v1" as const,
    script: HANDOFF_SCRIPT,
    destination: "artifacts/spatial-dependencies",
    citedPackSize: 15,
    pinsInTree: pins.length,
    unsuppliedPins: 15 - pins.length,
    installed: false as const,
    transformationsImplemented: false as const,
    committed,
    cache,
    cacheVerified: cache.length === pins.length && cache.every((item) => item.matches),
    presentMismatch: presentMismatch.map((item) => item.file),
    sofaInstalled: false as const,
    localBuild: (() => {
      const built = readSpatialBuild(repoRoot)
      return built
        ? { proj: built.proj.version, sofa: built.sofa.version, qualified: false as const, nationalDatumExecuted: false as const }
        : null
    })(),
  }
}

export function engineeringBaseline(repoRoot: string) {
  const tree = readTreeRevision(repoRoot)
  const capabilities = reconcileCapabilities(repoRoot)
  return {
    contract: "engineering.baseline.v1" as const,
    order: ORDER,
    reportedRevision: REPORTED_REVISION,
    reportedRevisionIsAncestor: reportedRevisionIsAncestor(repoRoot),
    treeRevision: tree.revision,
    workingTreeDirty: tree.dirty,
    hostedDeployment: null,
    workbench: { kind: "local-next" as const, port: 4317 },
    production: "NO-GO" as const,
    huronSouth: { ...FIXTURE, platformAcceptance: false as const },
    repositoryPriority:
      "The work order says to preserve a NET-then-four-Link priority. This tree has no NET checkout. The four sibling repositories stay not-integrated and were not reordered.",
    siblings: REPOSITORY_MAP.filter((item) => item.disposition === "not-integrated").map((item) => item.name),
    capabilities,
    evidence: {
      localTests: { status: "separate" as const, command: "npm test", hosted: false as const },
      hostedCi: { status: "not-observed-by-this-process" as const, workflow: ".github/workflows/ci.yml" },
      liveAcquisition: { status: "earlier-bounded-passes" as const, continuous: false as const },
      productionQualification: { status: "NO-GO" as const },
    },
    artifacts: artifactHandoff(repoRoot),
    crosswalk: wlsCrosswalk(repoRoot),
    node: process.version,
  }
}
