import fs from "node:fs"
import path from "node:path"

/**
 * Cited trees. None of the WLS paths are checked out here.
 * A shared name is not integration.
 */

export const CITED_TREES = [
  {
    name: "reported-workbench",
    revision: "70a1f1c44c7f3ada51a841d2bf518ec6f16d6182",
    checkedOut: false,
    disposition: "ancestor-of-this-workbench",
  },
  {
    name: "World Logistics System",
    repository: "orphicsystems/OS-Geographic-Information-System",
    repositoryId: "1424870323",
    revision: "6bdc7e4e2d90c17ac34fea851eddef6f9ee7e816",
    checkedOut: false,
    disposition: "not-integrated",
  },
  {
    name: "WLS takeover snapshot",
    revision: "334c25ef563cf577d3cf3ecc3450e6df282ad2b4",
    checkedOut: false,
    disposition: "not-integrated",
  },
] as const

export const REUSE_CANDIDATES = [
  "python/wls/source_transport.py",
  "python/wls/source_normalizers.py",
  "python/wls/source_review.py",
  "tools/capture_source.py",
  "tools/prepare_source_review.py",
  "adapters/persistent-ledger.mjs",
  "adapters/ledger-owner.mjs",
  "services/pipeline",
  "tools/admit_capture.mjs",
  "tools/compose_evidence.mjs",
] as const

export function wlsCrosswalk(repoRoot: string) {
  const present = REUSE_CANDIDATES.filter((relative) => fs.existsSync(path.join(repoRoot, relative)))
  return {
    contract: "repository.crosswalk.v1" as const,
    cited: CITED_TREES,
    reuseCandidatesPresent: present,
    integrated: false as const,
    note: "This workbench is not WLS main. The cited modules were not copied. The local journal is not a second canonical authority.",
  }
}
