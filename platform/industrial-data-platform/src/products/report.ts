import { compileDossier, exportLineage } from "./dossier"
import { exposureReport } from "./exposure"
import { evidenceFindings, evidenceTimeline } from "./findings"
import { draftMovement, WORKED_LAND_MOVEMENT, WORKED_MULTIMODAL } from "./movement"

export function productReport(repoRoot: string) {
  return {
    contract: "products.report.v1" as const,
    production: "NO-GO" as const,
    exposure: exposureReport(repoRoot),
    lineage: exportLineage(repoRoot),
    findings: evidenceFindings(repoRoot),
    timeline: evidenceTimeline(repoRoot),
    land: draftMovement(WORKED_LAND_MOVEMENT),
    multimodal: draftMovement(WORKED_MULTIMODAL),
    dossier: compileDossier(repoRoot, "What retained prices and carrier identity can be shown for a diesel move and a copper exposure?", [
      "eia-weekly-diesel",
      "wb-pink-sheet",
      "cftc-cot",
      "fmcsa-company-census",
    ]),
  }
}
