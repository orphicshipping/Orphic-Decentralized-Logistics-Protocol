/**
 * System model derived from the firm mandate and the bound doctrine.
 * This module is what the portfolio page and the ingestion gate read.
 * It is not a second ledger.
 */
export const SYSTEM = {
  mission:
    "Turn permitted heterogeneous source material into provenance-bearing corpora for brokers, asset and portfolio managers, and insurance and financing firms.",
  products: [
    { id: "caravan", covers: "logistics, freight, cargo, and supply-chain movement" },
    { id: "tradewind", covers: "markets, instruments, pricing, and risk" },
    { id: "landshark", covers: "parcels, zoning, entitlements, and development state" },
  ],
  terminal: "NotationsOS is the internal instrument. It is not a fourth product and it is not sold.",
  production: "NO-GO" as const,
  lifecycle: [
    "acquisition",
    "extraction",
    "normalization",
    "identity",
    "ontology",
    "computation",
    "storage",
    "indexing",
    "verification",
    "release",
    "correction",
    "recall",
  ],
  owners: {
    evidence: "ledger journal and content-addressed blobs",
    admission: "explicit ledger admission, separate from capture and from NCP",
    execution: "NCP, which cannot admit",
    retrieval: "rebuildable projection and candidate index",
    policy: "facade outside the snapshot",
    delivery: "empty delivery ledger",
  },
  states: {
    evidence: "Append-only bytes of what a source returned. sourceTruthClaimed is false.",
    canonical: "Admitted under a schema. A candidate is not canonical. Kernel corpus admission is not this ledger's local admit.",
    inquiry: "Drafts and unadmitted candidates. Allowed to be wrong.",
  },
  contradictions: [
    "The storage note selects PostgreSQL in another repository. This workspace has no PostgreSQL dependency. Evidence stays in the local content-addressed journal until that store and its admission gate are both present.",
    "The cross-repository audit did not qualify the sibling kernel HEAD as a dependency. Local references stay {id, digest} and unadmitted.",
    "The polyethylene desk is one synthetic application. It is not the source inventory and it does not organize the platform.",
    "A public HTTP 200 is not a redistribution right and not a production connection.",
  ],
  missingDecisions: [
    "SEC EDGAR requester contact. None will be invented.",
    "FMCSA Company Census redistribution license. It stays unresolved.",
    "Production identity and remote custody.",
    "Which immutable kernel commit, if any, a later reference bridge may pin.",
  ],
  acceptance: [
    "Every tracked source appears in the denominator, including blocked and deferred rows.",
    "An eligible source retains original bytes, a content hash, a capture time, and source-scoped candidates that stay unadmitted.",
    "A repeat of the same bytes is EXISTING. Changed bytes are a new observation, not a silent overwrite and not an automatic correction.",
    "Malformed input is quarantined. The transport is not called for a blocked source.",
    "Retrieval of a candidate says UNADMITTED and does not cross a workspace boundary.",
    "Production release remains NO-GO.",
  ],
} as const

export const FIXED_HOSTS = [
  "data.transportation.gov",
  "www.eia.gov",
  "thedocs.worldbank.org",
  "publicreporting.cftc.gov",
] as const
