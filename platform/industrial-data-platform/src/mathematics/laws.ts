/**
 * Laws the implementation demonstrates.
 * A row here is a claim the test suite checks, not a description of an unbuilt framework.
 */

export const TRANSFORMATION_LAWS = [
  {
    id: "specification-subordinate",
    section: "contract",
    statement: "A specification may select a declared arrow. It cannot admit, authorize, zero-fill, merge on a name, fetch a blocked source, or preserve a property the arrow does not preserve.",
  },
  {
    id: "declaration-required",
    section: "contract",
    statement: "A transformation without a domain, result type, provenance, preserved property, or failure condition is refused.",
  },
  {
    id: "evidence-identity",
    section: "invariants",
    statement: "Retaining bytes preserves their digest. Parsing cites that digest and does not recover dropped fields.",
  },
  {
    id: "observation-decision-split",
    section: "invariants",
    statement: "An observation stays unadmitted. A refusal is a different record and claims no scientific authority.",
  },
  {
    id: "execution-cannot-admit",
    section: "invariants",
    statement: "The qualification operator can record a refusal and cannot admit its own output.",
  },
  {
    id: "workspace-boundary",
    section: "invariants",
    statement: "A current read does not cross a workspace boundary.",
  },
  {
    id: "index-does-not-promote",
    section: "invariants",
    statement: "An index view of an unadmitted observation stays non-authoritative.",
  },
  {
    id: "retry-budget",
    section: "progress",
    statement: "Acquisition failure decreases a retry rank and stops at exhaustion. The rank does not increase.",
  },
  {
    id: "conditional-progress",
    section: "progress",
    statement: "Eligible retained bytes reach a published unadmitted result. A machine that stays ready does not.",
  },
  {
    id: "batch-invariance",
    section: "groups",
    statement: "Reordering an unordered batch preserves its semantic digest.",
  },
  {
    id: "rename-equivariance",
    section: "groups",
    statement: "Renaming internal graph ids leaves labeled connectivity unchanged and moves id queries with the ids.",
  },
  {
    id: "ordered-meaning",
    section: "groups",
    statement: "Reversing a route or reordering causal events changes meaning. Those orders are not unordered batches.",
  },
  {
    id: "group-versus-lossy",
    section: "groups",
    statement: "A permutation is invertible. Lossy parsing and deduplication are not group actions.",
  },
  {
    id: "composition-boundary",
    section: "categories",
    statement: "Arrows compose when structural boundaries match and the next precondition holds. A shared property label is not required. A shared-invariant demand is a separate refusal.",
  },
  {
    id: "identity-associativity",
    section: "categories",
    statement: "Identity and associativity hold for the declared text arrows.",
  },
  {
    id: "rename-encoding-commutes",
    section: "categories",
    statement: "Field rename commutes with canonical encoding for the tested records. That is one commuting diagram, not a functor between categories.",
  },
  {
    id: "graph-versus-dag",
    section: "graphs",
    statement: "A relationship multigraph may cycle. Evidence derivation stays a DAG.",
  },
  {
    id: "orders-distinct",
    section: "graphs",
    statement: "Dependency, causal order, evidence inclusion, and authorization stay distinct. More evidence does not grant permission, confidence, or a new decision.",
  },
  {
    id: "geometry-structures",
    section: "geometry",
    statement: "Topology, affine structure, metric structure, and geodetic position allow different operations. None is promoted into another.",
  },
  {
    id: "missing-coordinate",
    section: "geometry",
    statement: "A missing coordinate stays unavailable. It is not stored or projected as zero.",
  },
  {
    id: "spatial-frames",
    section: "geometry",
    statement: "WGS 84 is an interchange reference, not the only datum. Native coordinates stay on the ledger. Analytical and display coordinates are derived. A missing realization, epoch, or grid stays unavailable.",
  },
  {
    id: "projection-distorts",
    section: "geometry",
    statement: "Web Mercator declares that it does not preserve ground distance or area. Map distance is a different quantity.",
  },
] as const
