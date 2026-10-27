import { getDesk } from "../foundation/desk"
import type { PathObservation } from "./path"
import { PORTFOLIO } from "../platform/pipeline"

export function observePath(): PathObservation {
  const fold = getDesk().fold()
  const portfolioCandidates = [...fold.candidates.values()].filter(
    (candidate) => candidate.workspaceId === PORTFOLIO.workspace && candidate.standing === "UNADMITTED",
  ).length
  const portfolioAdmitted = [...fold.assertions.values()].filter(
    (assertion) => assertion.workspaceId === PORTFOLIO.workspace && assertion.status === "admitted",
  ).length
  const localFixtureAdmitted = [...fold.assertions.values()].filter(
    (assertion) => assertion.workspaceId === "ws-huron-south" && assertion.status === "admitted",
  ).length
  return { portfolioCandidates, portfolioAdmitted, localFixtureAdmitted }
}
