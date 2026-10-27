import { ACHT_RECORD, ACOR_RECORD, EPN_SSC_RECORD } from "../platform/recorded-observation"
import { E27_GZIP_SHA256 } from "../platform/ggto"
import { exposureReport } from "./exposure"
import { loadMatrix, retainedRuns } from "./matrix"

export type EvidenceEvent = {
  at: string
  scale: string
  sourceId: string
  statement: string
}

export function evidenceTimeline(repoRoot: string): EvidenceEvent[] {
  const captures = retainedRuns(repoRoot).flatMap((run) =>
    run.capturedAt
      ? [{
          at: run.capturedAt,
          scale: "UTC",
          sourceId: run.id,
          statement: `${run.candidateCount} observations retained, ${run.byteLength} bytes, ${run.contentDigest}.`,
        }]
      : [],
  )
  return [
    ...captures,
    {
      at: "2026-10-20T23:00:00",
      scale: "GPS",
      sourceId: "acht",
      statement: `ACHT compact RINEX, ${ACHT_RECORD.bytes} bytes, sha256 ${ACHT_RECORD.sha256}. Header position is not control.`,
    },
    {
      at: "2025-01-01T00:00:00",
      scale: "GPS",
      sourceId: "acor",
      statement: `ACOR compact RINEX, ${ACOR_RECORD.bytes} bytes, sha256 ${ACOR_RECORD.sha256}. DOMES 13434M001.`,
    },
    {
      at: "2020-01-01",
      scale: "epoch 2020.0",
      sourceId: "epn-ssc",
      statement: `EPN SSC ${EPN_SSC_RECORD.bytes} bytes in ${EPN_SSC_RECORD.frame}. Component sigmas are not a covariance.`,
    },
    {
      at: "2026-10-24",
      scale: "file day",
      sourceId: "e27",
      statement: `E27 GGTO archive sha256 ${E27_GZIP_SHA256}. Uncertainty and validity are absent, so it is not an operational correction.`,
    },
  ]
}

export function evidenceFindings(repoRoot: string) {
  const runs = loadMatrix(repoRoot)
  const retained = retainedRuns(repoRoot)
  const exposure = exposureReport(repoRoot)
  return {
    sources: runs.length,
    retained: retained.length,
    blocked: runs.filter((run) => run.acquisition === "blocked").length,
    unadmitted: retained.filter((run) => run.admission === "UNADMITTED").length,
    observations: retained.reduce((total, run) => total + run.candidateCount, 0),
    singleSourceThemes: exposure.filter((theme) => theme.concentration === "single-source").map((theme) => theme.id),
    redistributionNotGranted: retained.filter((run) => run.redistribution === "NOT_GRANTED").map((run) => run.id),
  }
}
