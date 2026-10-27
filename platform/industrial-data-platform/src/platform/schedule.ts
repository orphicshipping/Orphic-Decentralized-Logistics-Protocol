import { eligibleSources } from "./inventory"

/**
 * Operator replay for the four eligible families.
 * This is not a continuous feed and it does not admit a corpus.
 */

export function operatorReplaySchedule(workspaceId: string) {
  return {
    contract: "acquisition.schedule.v1" as const,
    workspaceId,
    continuous: false as const,
    mode: "operator-requested-replay" as const,
    admission: "REFUSED" as const,
    corpus: "unadmitted" as const,
    families: eligibleSources().map((source) => source.id),
    production: "NO-GO" as const,
    note: "The four eligible families run when an operator asks. Nothing here opens a feed or admits the observations.",
    providerQuota: null,
    quotaPresence: "unavailable" as const,
  }
}
