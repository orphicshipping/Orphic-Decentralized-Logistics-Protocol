import { FoundationError } from "../foundation/canonical"
import type { Foundation } from "../foundation/foundation"
import { CONTRACT_VERSION } from "./contracts"

/**
 * Read model over the same ledger, identity, policy and provenance.
 * Kernel, Ecosystem control plane, GAT and Cesium stay unintegrated.
 * This function does not write.
 */

export const UNINTEGRATED = [
  { name: "Notations Kernel", status: "unintegrated" },
  { name: "Notations-Ecosystem control-plane", status: "unintegrated" },
  { name: "GAT", status: "unintegrated" },
  { name: "Cesium globe", status: "unintegrated" },
] as const

export function wlsHandoff(fx: Foundation, token: string) {
  const journalBefore = fx.journal.read().length
  const head = fx.head().hash
  const found = fx.searchCandidates(token, "")
  const sessionWorkspace = found.hits[0]?.workspaceId
  const fold = fx.fold()
  const workspaceId = typeof sessionWorkspace === "string"
    ? sessionWorkspace
    : fx.identify(token).workspaceId
  if (fx.journal.read().length !== journalBefore || fx.head().hash !== head) {
    throw new FoundationError("wls-write", "The WLS handoff must not write the ledger.")
  }
  const inWorkspace = (record: Record<string, unknown>) => record.workspaceId === workspaceId
  return {
    contract: "wls.handoff",
    contractVersion: CONTRACT_VERSION,
    production: "NO-GO" as const,
    scientificAuthority: false as const,
    indexAuthority: false as const,
    ledgerHead: head,
    workspaceId,
    unintegrated: UNINTEGRATED,
    observations: found.hits.filter((hit) => hit.contract === "observation.normalized"),
    identities: [...fold.identityCandidates.values()].filter(inWorkspace),
    resolutions: [...fold.identityResolutions.values()].filter(inWorkspace),
    admissions: [...fold.corpusAdmissions.values()].filter(inWorkspace),
    jobs: [...fold.jobs.values()].filter(inWorkspace),
  }
}
