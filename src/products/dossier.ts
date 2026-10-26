import { DEFAULT_PARSER_VERSION } from "../platform/contracts"
import { loadMatrix, retainedRuns, type MatrixRun } from "./matrix"

export type Dossier = {
  question: string
  cutoff: string | null
  sources: MatrixRun[]
  missingSources: string[]
  assumptions: string[]
  limitations: string[]
  deliverable: string
  parser: typeof DEFAULT_PARSER_VERSION
  admission: "UNADMITTED"
}

export function compileDossier(repoRoot: string, question: string, sourceIds: string[]): Dossier {
  const runs = loadMatrix(repoRoot)
  const byId = new Map(runs.map((run) => [run.id, run]))
  const sources = sourceIds.map((id) => byId.get(id)).filter((run): run is MatrixRun => Boolean(run))
  const missingSources = sourceIds.filter((id) => !byId.has(id))
  const retained = sources.filter((run) => run.retention === "retained")
  const cutoff = retained
    .map((run) => run.capturedAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1) ?? null
  return {
    question,
    cutoff,
    sources,
    missingSources,
    assumptions: [
      "The qualification matrix is the retained record of what was captured.",
      "Unadmitted observations are not treated as established facts for sale.",
    ],
    limitations: [
      ...sources.filter((run) => run.admission === "UNADMITTED").map((run) => `${run.id} is retained and unadmitted.`),
      ...sources.filter((run) => run.blocker).map((run) => `${run.id}: ${run.blocker}`),
      ...sources.filter((run) => run.redistribution === "NOT_GRANTED").map((run) => `${run.id} redistribution is not granted.`),
      retained.length === 0 ? "No retained source was named." : `Coverage is ${retained.length} retained source${retained.length === 1 ? "" : "s"}.`,
    ],
    deliverable: "A bounded evidence dossier. It is not a forecast and not a service booking.",
    parser: DEFAULT_PARSER_VERSION,
    admission: "UNADMITTED",
  }
}

export function exportLineage(repoRoot: string) {
  return retainedRuns(repoRoot).map((run) => ({
    sourceId: run.id,
    digest: run.contentDigest,
    bytes: run.byteLength,
    observations: run.candidateCount,
    capturedAt: run.capturedAt,
    parser: DEFAULT_PARSER_VERSION,
    redistribution: run.redistribution,
    admission: run.admission,
  }))
}
