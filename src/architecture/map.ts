import type { ActivityId, Fabric, Standing } from "./vocabulary"

export type Part = {
  id: string
  title: string
  fabric: Fabric
  activity: ActivityId
  standing: Standing
  mustNot: string
}

/**
 * The architecture map, scored for this workspace.
 * Assumption: "IMPLEMENTED" on the source map describes another repository.
 * A part is PRESENT here only when this workspace actually runs it.
 */
export const PARTS: Part[] = [
  { id: "firm-position", title: "Notation Systems and NotationsOS", fabric: "firm", activity: "platform", standing: "DOCTRINE", mustNot: "Must not become a fourth product or a universal database." },
  { id: "domain-products", title: "Domain products", fabric: "firm", activity: "platform", standing: "CONTRACT", mustNot: "Must not treat one material study as the definition of a product line." },
  { id: "usage-telemetry", title: "Usage as telemetry", fabric: "firm", activity: "platform", standing: "ABSENT", mustNot: "Must not invent bill lines or recipients." },
  { id: "serving-boundary", title: "Serving boundary and reasoner", fabric: "firm", activity: "platform", standing: "CONTRACT", mustNot: "Must not serve estates, and must not treat a generated sentence as a ledger projection." },
  { id: "customers", title: "Customers and channels", fabric: "firm", activity: "platform", standing: "DOCTRINE", mustNot: "Must not mark a customer delivery complete." },
  { id: "five-fabrics", title: "Five fabrics and the cycle", fabric: "doctrine", activity: "platform", standing: "DOCTRINE", mustNot: "Must not drop Act or Observe from the cycle because they are empty." },
  { id: "seven-rules", title: "Seven doctrine rules", fabric: "doctrine", activity: "platform", standing: "DOCTRINE", mustNot: "Must not let a passing test shrink a rule." },
  { id: "computation-carrier", title: "Computation carrier and congruence", fabric: "doctrine", activity: "platform", standing: "DOCTRINE", mustNot: "Must not substitute a proof for the record." },
  { id: "semantic-separations", title: "Semantic separations", fabric: "doctrine", activity: "platform", standing: "DOCTRINE", mustNot: "Must not collapse evidence into an assertion." },
  { id: "verification-tiers", title: "Verification tiers", fabric: "doctrine", activity: "platform", standing: "BOUNDED", mustNot: "Must not claim a signature, an independent recomputation, or a proof." },
  { id: "runtimes", title: "Runtimes", fabric: "runtime", activity: "platform", standing: "BOUNDED", mustNot: "Must not claim the Rust kernel or the pinned Python GAT engine." },
  { id: "storage", title: "Storage", fabric: "runtime", activity: "platform", standing: "BOUNDED", mustNot: "Must not describe the local journal as PostgreSQL, search, graph, vector, or PostGIS." },
  { id: "verification-harness", title: "Verification harness", fabric: "runtime", activity: "platform", standing: "BOUNDED", mustNot: "Must not treat node:test as Playwright, axe, or a production rail." },
  { id: "sibling-pins", title: "Sibling repositories and vendored contracts", fabric: "runtime", activity: "platform", standing: "ABSENT", mustNot: "Must not import an unpinned sibling checkout." },
  { id: "source-inventory", title: "Source inventory", fabric: "world", activity: "acquisition", standing: "PRESENT", mustNot: "Must not drop a blocked source from the denominator." },
  { id: "fmcsa-census", title: "FMCSA Company Census", fabric: "world", activity: "acquisition", standing: "BOUNDED", mustNot: "Must not call one census snapshot a connected feed or a redistribution right." },
  { id: "samsara-gps", title: "Samsara vehicle GPS", fabric: "world", activity: "acquisition", standing: "ABSENT", mustNot: "Must not call the provider without a fleet token and a retained authorization." },
  { id: "boreas", title: "Recorded dataset candidate", fabric: "world", activity: "acquisition", standing: "ABSENT", mustNot: "Must not import a dataset that is not in this workspace." },
  { id: "demonstration-corpus", title: "Demonstration instances", fabric: "world", activity: "acquisition", standing: "FIXTURE", mustNot: "Must not let the polyethylene desk or a synthetic carrier define the corpus." },
  { id: "source-rights", title: "Source rights and use evaluation", fabric: "acquisition", activity: "acquisition", standing: "PRESENT", mustNot: "Must not turn a public response into ALLOWED for redistribution." },
  { id: "evidence-capture", title: "Evidence capture and receipts", fabric: "acquisition", activity: "acquisition", standing: "PRESENT", mustNot: "Must not set sourceTruthClaimed." },
  { id: "capture-store", title: "Capture store and readback", fabric: "acquisition", activity: "acquisition", standing: "BOUNDED", mustNot: "Must not rewrite a retained byte." },
  { id: "sensor-families", title: "Sensor families and concept mapping", fabric: "acquisition", activity: "acquisition", standing: "CONTRACT", mustNot: "Must not fuse a detector label into a corpus concept." },
  { id: "acquisition-area", title: "Acquisition area", fabric: "acquisition", activity: "acquisition", standing: "PRESENT", mustNot: "Must not hide a failed or blocked source." },
  { id: "production-rail", title: "Local production rail", fabric: "corpus", activity: "corpus", standing: "BOUNDED", mustNot: "Must not skip from capture to release." },
  { id: "normalization", title: "Normalization adapters", fabric: "corpus", activity: "corpus", standing: "BOUNDED", mustNot: "Must not force every source into one commodity schema." },
  { id: "candidate-builds", title: "Candidate builds", fabric: "corpus", activity: "corpus", standing: "BOUNDED", mustNot: "Must not label an unadmitted build as a release." },
  { id: "corpus-model", title: "Corpus object model", fabric: "corpus", activity: "corpus", standing: "CONTRACT", mustNot: "Must not issue notation:// identity before admission." },
  { id: "correction", title: "Correction and recall", fabric: "corpus", activity: "corpus", standing: "BOUNDED", mustNot: "Must not report an undetermined impact as clean, or invent a delivery." },
  { id: "identity-join", title: "Identity core and cross-line join", fabric: "corpus", activity: "corpus", standing: "ABSENT", mustNot: "Must not treat a shared cell or a shared name as a resolution." },
  { id: "vessel-port", title: "Vessel state and the port set", fabric: "corpus", activity: "corpus", standing: "CONTRACT", mustNot: "Must not type a destination as an observation." },
  { id: "release-manifest", title: "Release manifest", fabric: "corpus", activity: "corpus", standing: "BOUNDED", mustNot: "Must not sign a manifest or open a production release." },
  { id: "information-products", title: "Information products", fabric: "corpus", activity: "corpus", standing: "CONTRACT", mustNot: "Must not count an instrument as a licensed package." },
  { id: "admission", title: "Admission authority", fabric: "state", activity: "corpus", standing: "BOUNDED", mustNot: "Must not accept a local fixture admit, a qualification candidate, or a customer delivery as corpus admission. The ledger is the only writer. Release stays a separate gate." },
  { id: "notation-kernel", title: "Notation state kernel", fabric: "state", activity: "notations", standing: "ABSENT", mustNot: "Must not store evidence bytes inside an authored note." },
  { id: "three-states", title: "Three states of information", fabric: "state", activity: "corpus", standing: "DOCTRINE", mustNot: "Must not promote inquiry without a validation receipt." },
  { id: "observation-replay", title: "Recorded observation replay", fabric: "compute", activity: "inquiry", standing: "CONTRACT", mustNot: "Must not place an observation the manifest cannot place." },
  { id: "registration", title: "Registration and access geometry", fabric: "compute", activity: "inquiry", standing: "ABSENT", mustNot: "Must not treat a synthetic preview as a survey." },
  { id: "spatial-inquiry", title: "Spatial inquiry", fabric: "compute", activity: "inquiry", standing: "ABSENT", mustNot: "Must not invent a passage." },
  { id: "clearance", title: "Clearance value of information", fabric: "compute", activity: "inquiry", standing: "ABSENT", mustNot: "Must not execute the action it prices." },
  { id: "scalar-benchmark", title: "Scalar Gaussian benchmark", fabric: "compute", activity: "inquiry", standing: "ABSENT", mustNot: "Must not let a model score its own reference channel." },
  { id: "gat", title: "GAT IFC audit", fabric: "compute", activity: "inquiry", standing: "ABSENT", mustNot: "Must not translate an audit into admission." },
  { id: "estimation", title: "Estimation and invariant scoring", fabric: "compute", activity: "inquiry", standing: "CONTRACT", mustNot: "Must not let a solver decide an identity." },
  { id: "model-roles", title: "Scientific model roles", fabric: "compute", activity: "inquiry", standing: "DOCTRINE", mustNot: "Must not let a prediction grant distribution rights." },
  { id: "projection-compiler", title: "Projection compiler", fabric: "projection", activity: "inquiry", standing: "BOUNDED", mustNot: "Must not mutate the journal it reads." },
  { id: "feed-api", title: "Corpus feed API", fabric: "projection", activity: "inquiry", standing: "ABSENT", mustNot: "Must not serve a fixture as a customer feed." },
  { id: "mcp", title: "MCP tools", fabric: "projection", activity: "inquiry", standing: "ABSENT", mustNot: "Must not add a tool that bypasses rights." },
  { id: "earth-twin", title: "Earth surface", fabric: "projection", activity: "inquiry", standing: "BOUNDED", mustNot: "Must not become a second system of record." },
  { id: "scene-tier", title: "Scene interchange", fabric: "projection", activity: "inquiry", standing: "CONTRACT", mustNot: "Must not adopt USD as the store." },
  { id: "ruling-projections", title: "Ruling projections", fabric: "projection", activity: "inquiry", standing: "ABSENT", mustNot: "Must not show a withheld record to the wrong audience." },
  { id: "app-shell", title: "App shell", fabric: "application", activity: "platform", standing: "PRESENT", mustNot: "Must not hide an empty fabric." },
  { id: "production-path", title: "Production path", fabric: "application", activity: "corpus", standing: "PRESENT", mustNot: "Must not mark a later stage reached while admission is absent." },
  { id: "candidates-rail", title: "Candidates rail", fabric: "application", activity: "acquisition", standing: "BOUNDED", mustNot: "Must not show a candidate as a fact." },
  { id: "notation-workspace", title: "Notation workspace", fabric: "application", activity: "notations", standing: "ABSENT", mustNot: "Must not author corpus state in the browser." },
  { id: "case-workbench", title: "Case workbench", fabric: "application", activity: "inquiry", standing: "ABSENT", mustNot: "Must not let a case ruling substitute for admission." },
  { id: "observation-surface", title: "Observation replay surface", fabric: "application", activity: "inquiry", standing: "ABSENT", mustNot: "Must not draw an unplaced observation." },
  { id: "inquiry-pages", title: "Inquiry instrument pages", fabric: "application", activity: "inquiry", standing: "ABSENT", mustNot: "Must not leave a synthetic preview unmarked." },
  { id: "corpus-pages", title: "Corpus pages", fabric: "application", activity: "corpus", standing: "BOUNDED", mustNot: "Must not present the operating model as a completed package." },
  { id: "spatial-key", title: "Spatial key and geometric verdict", fabric: "space", activity: "inquiry", standing: "ABSENT", mustNot: "Must not index a position finer than its stated uncertainty, or treat a shared cell as identity." },
  { id: "spatial-programme", title: "Spatial derivation programme", fabric: "space", activity: "inquiry", standing: "DOCTRINE", mustNot: "Must not start from imagery while the key and the rights are open." },
  { id: "stable", title: "Stable", fabric: "coordination", activity: "coordination", standing: "ABSENT", mustNot: "Must not treat a registered definition as a running worker." },
  { id: "board", title: "Board", fabric: "coordination", activity: "coordination", standing: "ABSENT", mustNot: "Must not let a message resolve an identity or admit a record." },
  { id: "coordination-ledger", title: "Coordination contract", fabric: "coordination", activity: "coordination", standing: "ABSENT", mustNot: "Must not authenticate a customer." },
]

export const ADMISSION_PART = PARTS.find((part) => part.id === "admission")!

export function partsFor(activity: ActivityId): Part[] {
  return PARTS.filter((part) => part.activity === activity)
}

export function standingCounts(): Record<Standing, number> {
  const counts: Record<Standing, number> = {
    PRESENT: 0,
    BOUNDED: 0,
    FIXTURE: 0,
    CONTRACT: 0,
    DOCTRINE: 0,
    ABSENT: 0,
  }
  for (const part of PARTS) counts[part.standing] += 1
  return counts
}
