import type { CoverageStanding, JobRecord } from "./contracts"
import { sourceRegistration } from "./contracts"
import { INVENTORY, type TrackedSource } from "./inventory"

const RANK: Record<CoverageStanding, number> = {
  catalogued: 0,
  implemented: 1,
  "replay-demonstrated": 2,
  "live-demonstrated": 3,
  qualified: 4,
}

export type CoverageRow = Omit<ReturnType<typeof sourceRegistration>, "standing"> & {
  standing: CoverageStanding
  qualified: false
  jobState: string
  evidence: string | null
}

function bestStanding(source: TrackedSource, jobs: JobRecord[]): CoverageStanding {
  let standing: CoverageStanding = source.status === "eligible" ? "implemented" : "catalogued"
  for (const job of jobs) {
    if (job.state !== "published") continue
    const next = job.mode === "live" ? "live-demonstrated" : "replay-demonstrated"
    if (RANK[next] > RANK[standing]) standing = next
  }
  return standing
}

export function catalogueCoverage(workspaceId: string): CoverageRow[] {
  return INVENTORY.map((source) => ({
    ...sourceRegistration(source, workspaceId),
    jobState: "not-run",
    evidence: source.blocker,
  }))
}

export function coverageMap(workspaceId: string, jobs: JobRecord[]): CoverageRow[] {
  return INVENTORY.map((source) => {
    const related = jobs.filter((job) => job.sourceId === source.id && job.workspaceId === workspaceId)
    const registration = sourceRegistration(source, workspaceId)
    const standing = bestStanding(source, related)
    const latest = related.at(-1)
    return {
      ...registration,
      standing,
      qualified: false,
      jobState: latest?.state ?? "not-run",
      evidence: latest?.note ?? source.blocker,
    }
  })
}
