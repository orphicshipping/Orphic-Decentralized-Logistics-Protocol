import { assertAuthorityDesign, AUTHORITY_DESIGN } from "./authority-design"
import { engineeringBaseline } from "./baseline"
import { assertOperatingContract, operatingContract } from "./operating-contract"
import { assertStorageDesign, STORAGE_DESIGN } from "./storage-design"

export function industrialReport(repoRoot: string) {
  const baseline = engineeringBaseline(repoRoot)
  const operating = operatingContract()
  assertOperatingContract(operating)
  assertStorageDesign()
  assertAuthorityDesign()
  return {
    contract: "industrial.packet.v1" as const,
    order: baseline.order,
    production: "NO-GO" as const,
    industrialGrade: false as const,
    baseline: {
      reportedRevision: baseline.reportedRevision,
      reportedRevisionIsAncestor: baseline.reportedRevisionIsAncestor,
      treeRevision: baseline.treeRevision,
      workingTreeDirty: baseline.workingTreeDirty,
      hostedDeployment: baseline.hostedDeployment,
      huronSouth: baseline.huronSouth,
      repositoryPriority: baseline.repositoryPriority,
      evidence: baseline.evidence,
      crosswalk: baseline.crosswalk,
      node: baseline.node,
    },
    capabilities: baseline.capabilities,
    operating: {
      scope: operating.scope,
      engineeringCaps: operating.engineeringCaps,
      unresolvedCriteria: operating.criteria.length,
      releaseProfile: operating.releaseProfile,
      blockedSources: operating.blockedSources.length,
      failureCells: operating.failures.length,
      crossCutting: operating.crossCutting,
      vulnerabilities: operating.vulnerabilities,
      reason: operating.reason,
    },
    artifacts: baseline.artifacts,
    storage: STORAGE_DESIGN,
    authority: AUTHORITY_DESIGN,
  }
}
