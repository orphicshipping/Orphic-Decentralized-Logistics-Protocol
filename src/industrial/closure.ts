import { readTreeRevision } from "./baseline"
import { REMOTE_CUSTODY_REQUEST } from "./custody-rehearsal"
import { PRODUCTION_IDP, REAL_SOURCE_REVIEW_PACKET } from "./production-boundary"
import { V8_GATE } from "./v8-gate"

export const CLOSURE_ORDER = "CL-20261025-2336-CLOSURE-09"

export const GOVERNING_ORDERS = [
  "CL-20261025-INDUSTRIAL-07",
  "CL-20261025-SPATIAL-06",
  "CL-20261025-ASSETS-08",
  CLOSURE_ORDER,
] as const

export const CI_SCOPE = {
  workflow: ".github/workflows/ci.yml",
  job: "check",
  on: ["push to main", "pull_request"],
  workflowDispatch: false as const,
  executes: ["tsc --noEmit", "node --import tsx --test tests/*.test.ts", "inspectHandoff", "next build"],
  omissions: [
    "No hosted run has been observed for this tree.",
    "Browser execution is not in the workflow.",
    "Remote custody is not in the workflow.",
    "A national datum operation is not in the workflow.",
  ],
  hostedRun: null,
  ncpPullRequest251Used: false as const,
  approval: {
    action: "Run .github/workflows/ci.yml to completion on an already authorized runner and return the run URL, attempt, and job result for the reviewed SHA.",
    resource: "The existing check job. No new secret and no untrusted pull-request secret.",
    data: "Source, lockfile, and test logs. The gitignored spatial cache and the local ledger are not required for the job to start.",
    cost: "Runner time already allowed for this repository. Do not add a paid runner or a new forge.",
    approval: "Whoever can execute the default-branch workflow. Opening a pull request is not authorized by this order.",
  },
} as const

export const COMPONENT_CROSSWALK = [
  {
    capability: "acquisition",
    owner: "Intake / daf",
    thisTree: "src/platform/runtime.ts",
    citedPath: "python/wls/source_transport.py",
    status: "reimplementation",
    competingAuthority: false,
  },
  {
    capability: "admission-and-retention",
    owner: "Ledger",
    thisTree: "src/foundation/foundation.ts",
    citedPath: "Ledger canonical journal, not this file",
    status: "reimplementation",
    competingAuthority: false,
    note: "This append-only journal is a local reimplementation. It does not become the WLS canonical record.",
  },
  {
    capability: "registered-operations",
    owner: "NCP / ciw",
    thisTree: "src/foundation/foundation.ts",
    citedPath: "python/wls/ncp.py",
    status: "reimplementation",
    competingAuthority: false,
  },
  {
    capability: "presentation",
    owner: "WLS",
    thisTree: "src/app",
    citedPath: "WLS projections",
    status: "not-integrated",
    competingAuthority: false,
  },
] as const

export const SIBLING_ROWS = [
  {
    name: "WLS",
    remote: "orphicsystems/OS-Geographic-Information-System",
    repositoryId: "1424870323",
    pin: "6bdc7e4e2d90c17ac34fea851eddef6f9ee7e816",
    checkedOut: false,
    integrated: false,
    label: "blocked on named external input/approval",
    reason: "Private repository. This workspace has no credential that can read it. The review pin was not changed.",
  },
  {
    name: "Kernel",
    remote: null,
    pin: "c6d693613478f32e0b0d7dafe918d8e51274ffcc",
    checkedOut: false,
    integrated: false,
    label: "blocked on named external input/approval",
    reason: "Canonical remote is unresolved. No substitute kernel was checked out.",
  },
  {
    name: "Ecosystem",
    remote: "cartesiangraphics/Notations-Ecosystem",
    repositoryId: "1355356065",
    pin: "256e603e18e031ac5e2e1bfaf926075a9b0b8c14",
    checkedOut: true,
    checkoutScope: "inspection directory outside this repository",
    integrated: false,
    writesEnabled: false,
    label: "blocked on named external input/approval",
    reason: "The pin was inspected. Its writes are not enabled, and it is not a second ledger.",
  },
  {
    name: "GAT",
    remote: "orphicsystems/Notations-Estimator-for-BIM",
    repositoryId: "1352920068",
    pin: "80272f94107cce4f70c81e57915800b04c5944a6",
    checkedOut: false,
    integrated: false,
    label: "blocked on named external input/approval",
    reason: "The pin is identified. This workspace could not authenticate to that private remote, so the tree was not checked out and gat/headless.py was not called.",
  },
  {
    name: "God's Eye View",
    remote: "cartesiangraphics/gods-eye-view",
    repositoryId: "1352850076",
    pin: "6d83bb6008738db2aa067284586be04ea0c5eabb",
    checkedOut: true,
    checkoutScope: "inspection directory outside this repository",
    integrated: false,
    cesiumEngine: false,
    cesiumInstalledHere: false,
    label: "blocked on named external input/approval",
    reason: "The pin is God's Eye View, not the Cesium engine. package.json names cesium ^1.124.0. That package was not installed, and the schematic map is not a geodetic result.",
  },
] as const

export function closureBrief(repoRoot: string) {
  const tree = readTreeRevision(repoRoot)
  return {
    order: CLOSURE_ORDER,
    production: "NO-GO" as const,
    tree,
    governingOrders: GOVERNING_ORDERS,
    ci: CI_SCOPE,
    crosswalk: COMPONENT_CROSSWALK,
    siblings: SIBLING_ROWS,
    remoteCustody: REMOTE_CUSTODY_REQUEST,
    identity: PRODUCTION_IDP,
    realSource: REAL_SOURCE_REVIEW_PACKET,
    v8: V8_GATE,
    labels: {
      migrationCode: "implemented and demonstrated or not-executed, depending on the local rehearsal",
      remoteCustody: "blocked on named external input/approval",
      realSourceAdmission: "blocked on named external input/approval",
      hostedCi: "blocked on named external input/approval",
      v8: "blocked on named external input/approval",
      kernel: "blocked on named external input/approval",
    },
  }
}
