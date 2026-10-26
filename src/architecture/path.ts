export type PathStageId =
  | "source"
  | "acquisition"
  | "normalization"
  | "candidate-build"
  | "inspection"
  | "admission"
  | "notation"
  | "release"

export type StageState =
  | "QUALIFIED_SLICE"
  | "CAPTURED"
  | "PARSED"
  | "BUILT_UNADMITTED"
  | "INSPECTABLE"
  | "ABSENT"
  | "REFUSED"
  | "NOT_REACHED"
  | "DESIGN_FAILURE"

export type PathStage = {
  id: PathStageId
  state: StageState
  because: string
}

export type PathObservation = {
  portfolioCandidates: number
  portfolioAdmitted: number
  localFixtureAdmitted: number
}

export type PathReport = {
  stages: PathStage[]
  stoppedAt: "admission"
  production: "NO-GO"
  localFixtureAdmitted: number
}

/**
 * Walks the production path from observed ledger counts.
 * Assumption: a candidate count above zero means a bounded capture and parse
 * already happened. It does not mean the inventory is connected.
 */
export function walkPath(observation: PathObservation): PathReport {
  const hasSlice = observation.portfolioCandidates > 0
  const designFailure = observation.portfolioAdmitted > 0
  const stages: PathStage[] = [
    {
      id: "source",
      state: hasSlice ? "QUALIFIED_SLICE" : "NOT_REACHED",
      because: hasSlice
        ? "At least one eligible source retained a bounded slice. Blocked sources remain in the denominator."
        : "No portfolio candidate is on the ledger.",
    },
    {
      id: "acquisition",
      state: hasSlice ? "CAPTURED" : "NOT_REACHED",
      because: hasSlice ? "Original bytes are content-addressed. sourceTruthClaimed is false." : "Nothing has been captured.",
    },
    {
      id: "normalization",
      state: hasSlice ? "PARSED" : "NOT_REACHED",
      because: hasSlice ? "Source-specific fields were kept on unadmitted candidates." : "Nothing has been parsed.",
    },
    {
      id: "candidate-build",
      state: designFailure ? "DESIGN_FAILURE" : hasSlice ? "BUILT_UNADMITTED" : "NOT_REACHED",
      because: designFailure
        ? "A portfolio record was admitted. That collapses the missing authority into the ledger."
        : hasSlice
          ? "Candidates are inspectable and unadmitted."
          : "No candidate build exists.",
    },
    {
      id: "inspection",
      state: hasSlice ? "INSPECTABLE" : "NOT_REACHED",
      because: hasSlice ? "Retrieval returns the candidate with standing UNADMITTED." : "There is nothing to inspect.",
    },
    {
      id: "admission",
      state: designFailure ? "DESIGN_FAILURE" : "REFUSED",
      because: designFailure
        ? "A portfolio assertion was admitted outside the corpus admission receipt."
        : "The state fabric owns the contract and the ledger is the only writer. Qualification candidates are refused. No corpus receipt on this path is a release.",
    },
    {
      id: "notation",
      state: "NOT_REACHED",
      because: "The notation kernel is absent. A notation:// id is only a display mapping on an admission receipt, and it does not replace the ledger reference.",
    },
    {
      id: "release",
      state: "NOT_REACHED",
      because: "Release eligibility is false on every admission receipt. Production remains NO-GO.",
    },
  ]
  return {
    stages,
    stoppedAt: "admission",
    production: "NO-GO",
    localFixtureAdmitted: observation.localFixtureAdmitted,
  }
}
