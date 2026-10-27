import { ORDER } from "./baseline"

/**
 * Order 05 design. The authoritative PostgreSQL migration is not installed.
 * The journal remains the only writer until a reconciled cutover. A separate
 * PostgreSQL compute plane may coordinate unadmitted work without becoming an
 * evidence authority.
 */

export const STORAGE_DESIGN = {
  contract: "industrial.storage-design.v1" as const,
  order: ORDER,
  stage: "05" as const,
  status: "designed" as const,
  implemented: false as const,
  postgresqlInstalled: false as const,
  postgisInstalled: false as const,
  authoritativeUntilCutover: "append-only-journal" as const,
  secondAuthoritativeJournal: false as const,
  projectionsAreAuthorities: false as const,
  protocol: [
    "retain-and-verify-blob",
    "commit-reference-and-outbox",
    "acknowledge-after-durable-boundary",
    "publish-idempotently",
  ] as const,
  failures: [
    {
      id: "orphaned-blob",
      detection: "A staged blob has no committed reference after the durable boundary.",
      repair: "Quarantine the blob. Do not invent a reference.",
      tested: false,
    },
    {
      id: "missing-blob",
      detection: "A committed reference names a digest that the blob store cannot return.",
      repair: "Mark the reference unrestorable. Do not substitute other bytes.",
      tested: false,
    },
    {
      id: "failed-publication",
      detection: "The outbox row remains unpublished after acknowledgment.",
      repair: "Retry publication from the outbox. Do not append a second observation.",
      tested: false,
    },
    {
      id: "lost-acknowledgment",
      detection: "The caller retries an idempotency key whose commit already exists.",
      repair: "Return the original commit. Do not commit again.",
      tested: false,
    },
  ] as const,
  migration: {
    source: "existing-journal" as const,
    applied: false as const,
    reconciliation: "count-hash-relationship" as const,
    reversibleCutover: "designed-not-executed" as const,
  },
  journalProtocol: {
    module: "src/foundation/blob-protocol.ts" as const,
    executed: true as const,
    postgresql: false as const,
  },
  computePlane: {
    module: "src/scaling/postgres.ts" as const,
    schema: "scale_runtime" as const,
    version: "0006" as const,
    status: "implemented-rehearsal" as const,
    postgresqlWhenConfigured: true as const,
    authoritative: false as const,
    outputAdmission: "UNADMITTED" as const,
    journalCutover: false as const,
  },
} as const

export function assertStorageDesign() {
  if (STORAGE_DESIGN.implemented || STORAGE_DESIGN.postgresqlInstalled || STORAGE_DESIGN.migration.applied) {
    throw new Error("The storage design is not an installed database.")
  }
  if (STORAGE_DESIGN.secondAuthoritativeJournal || STORAGE_DESIGN.projectionsAreAuthorities) {
    throw new Error("Migration does not add a second authority.")
  }
  if (STORAGE_DESIGN.computePlane.authoritative || STORAGE_DESIGN.computePlane.journalCutover || STORAGE_DESIGN.computePlane.outputAdmission !== "UNADMITTED") {
    throw new Error("The compute plane may coordinate work but cannot become an evidence authority.")
  }
  if (STORAGE_DESIGN.protocol.length !== 4 || STORAGE_DESIGN.failures.some((item) => item.tested || !item.detection || !item.repair)) {
    throw new Error("Each blob failure needs a detection and a repair, and none is tested yet.")
  }
}
