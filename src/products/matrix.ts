import fs from "node:fs"
import path from "node:path"

export type MatrixRun = {
  id: string
  eligible: boolean
  acquisition: string
  parsing: string
  retention: string
  admission: string
  redistribution: string
  contentDigest: string | null
  byteLength: number | null
  candidateCount: number
  capturedAt: string | null
  note: string
  blocker: string | null
}

export function loadMatrix(repoRoot: string): MatrixRun[] {
  const file = path.join(repoRoot, "evidence/ingestion-matrix.json")
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { runs?: MatrixRun[] }
  return parsed.runs ?? []
}

export function retainedRuns(repoRoot: string): MatrixRun[] {
  return loadMatrix(repoRoot).filter((run) => run.retention === "retained" && run.contentDigest)
}
