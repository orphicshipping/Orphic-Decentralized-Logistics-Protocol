import { loadMatrix, type MatrixRun } from "./matrix"

/**
 * Commodity exposure from retained qualification runs.
 * One source is single-source coverage. A blocked sibling is a gap, not a zero.
 */

export type ExposureTheme = {
  id: string
  title: string
  commodity: string
  sourceIds: string[]
  gapIds: string[]
  doesNotSay: string
}

export const EXPOSURE_THEMES: readonly ExposureTheme[] = [
  {
    id: "motor-carrier",
    title: "Motor carrier identity",
    commodity: "road transport",
    sourceIds: ["fmcsa-company-census"],
    gapIds: ["fmcsa-qcmobile", "maritime-ais", "samsara-vehicle-gps"],
    doesNotSay: "Operating authority, insurance, and carrier history are not in the census extract.",
  },
  {
    id: "diesel",
    title: "On-highway diesel price",
    commodity: "diesel",
    sourceIds: ["eia-weekly-diesel"],
    gapIds: [],
    doesNotSay: "A national weekly series is not a lane rate and not a delivered-fuel contract.",
  },
  {
    id: "crude-copper-price",
    title: "Crude oil and copper prices",
    commodity: "crude oil and copper",
    sourceIds: ["wb-pink-sheet"],
    gapIds: ["lme-licensed", "cme-copper-stocks", "shfe-stocks"],
    doesNotSay: "A monthly benchmark is not a stock level, a premium, or an exchange position.",
  },
  {
    id: "copper-positioning",
    title: "COMEX copper positioning",
    commodity: "copper",
    sourceIds: ["cftc-cot"],
    gapIds: ["lme-licensed"],
    doesNotSay: "A commitments row is not a trader identity and not a price forecast.",
  },
]

export type ExposureRow = ExposureTheme & {
  runs: MatrixRun[]
  gaps: MatrixRun[]
  concentration: "single-source" | "multi-source" | "absent"
  redistribution: string[]
  admission: string[]
  observations: number
  digests: string[]
}

export function exposureReport(repoRoot: string): ExposureRow[] {
  const runs = loadMatrix(repoRoot)
  const byId = new Map(runs.map((run) => [run.id, run]))
  return EXPOSURE_THEMES.map((theme) => {
    const matched = theme.sourceIds.map((id) => byId.get(id)).filter((run): run is MatrixRun => Boolean(run && run.retention === "retained"))
    const gaps = theme.gapIds.map((id) => byId.get(id)).filter((run): run is MatrixRun => Boolean(run))
    return {
      ...theme,
      runs: matched,
      gaps,
      concentration: matched.length === 0 ? "absent" : matched.length === 1 ? "single-source" : "multi-source",
      redistribution: [...new Set(matched.map((run) => run.redistribution))],
      admission: [...new Set(matched.map((run) => run.admission))],
      observations: matched.reduce((total, run) => total + run.candidateCount, 0),
      digests: matched.map((run) => run.contentDigest).filter((digest): digest is string => Boolean(digest)),
    }
  })
}
