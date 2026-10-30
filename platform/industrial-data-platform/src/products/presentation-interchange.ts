import { FoundationError } from "../foundation/canonical"

/** A retained operational view package. Makie and JETLS are not executed. */
export function assessPresentationInterchange(input: {
  tenantId: string
  recipientId: string
  purpose: string
  producerId: string
  schemaId: string
  schemaDigest: string
  frame: string
  units: string
  time: string
  artifactDigest: string
  revision: number
  supersedes: number | null
  correction: { correctsRevision: number; reason: string } | null
  requestMakie: boolean
  requestJetls: boolean
}) {
  const keys = ["tenantId", "recipientId", "purpose", "producerId", "schemaId", "schemaDigest", "frame", "units", "time", "artifactDigest", "revision", "supersedes", "correction", "requestMakie", "requestJetls"]
  if (Object.keys(input).length !== keys.length || keys.some(key => !(key in input))) fail("A view package must carry its exact identity fields.")
  for (const value of [input.tenantId, input.recipientId, input.purpose, input.producerId, input.schemaId, input.frame, input.units]) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/.test(value)) fail("View identity fields must be bounded labels.")
  }
  if (input.producerId === input.recipientId) fail("The view producer and recipient are different roles.")
  if (![input.schemaDigest, input.artifactDigest].every(value => /^[a-f0-9]{64}$/.test(value))) fail("View schema and artifact identities must be SHA-256 digests.")
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input.time) || new Date(input.time).toISOString() !== input.time) fail("View time must be a canonical UTC instant.")
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) fail("A view revision must be a positive integer.")
  if (input.supersedes !== null && (!Number.isSafeInteger(input.supersedes) || input.supersedes !== input.revision - 1)) fail("A view may supersede only the immediately previous revision.")
  if (input.correction !== null) {
    if (input.supersedes === null || input.correction.correctsRevision !== input.supersedes || !/^[A-Za-z0-9][A-Za-z0-9_.: -]{0,160}$/.test(input.correction.reason)) {
      fail("A view correction must name the immediately previous revision and a bounded reason.")
    }
  }
  return {
    contract: "presentation.operational-view.v1" as const,
    tenantId: input.tenantId,
    recipientId: input.recipientId,
    purpose: input.purpose,
    producerId: input.producerId,
    schemaId: input.schemaId,
    schemaDigest: input.schemaDigest,
    frame: input.frame,
    units: input.units,
    time: input.time,
    artifactDigest: input.artifactDigest,
    revision: input.revision,
    supersedes: input.supersedes,
    correction: input.correction === null ? null : { ...input.correction },
    status: "REVIEWABLE_VIEW_PACKAGE" as const,
    makieRendered: false as const,
    jetlsDiagnostics: false as const,
    untrustedCodeExecuted: false as const,
    renderReason: input.requestMakie || input.requestJetls ? "PINNED_MAKIE_JETLS_ENVIRONMENT_ABSENT" as const : null,
    admission: "UNADMITTED" as const,
  }
}

function fail(message: string): never { throw new FoundationError("presentation-interchange", message, 409) }
