import { FoundationError } from "../foundation/canonical"
import { assertAuthorityDesign, AUTHORITY_DESIGN } from "./authority-design"

const KINDS = ["HOSTED_CONTROLS", "COMMERCIAL_RIGHTS", "FIELD_OR_HARDWARE", "LIVE_ACTION"] as const
type ExternalKind = typeof KINDS[number]
const EVIDENCE = ["ABSENT", "FIXTURE", "DECLARED_EXTERNAL"] as const

/** Carry the external gate on the existing authority owner. A fixture cannot close it. */
export function assessExternalEvidence(input: {
  tenantId: string
  claims: readonly { kind: ExternalKind; evidence: typeof EVIDENCE[number]; reference: string | null }[]
}) {
  assertAuthorityDesign()
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(input.tenantId) || !Array.isArray(input.claims) || input.claims.length > KINDS.length) fail("External evidence requires a tenant and the bounded claim set.")
  if (input.claims.some(claim => !(KINDS as readonly string[]).includes(claim.kind) || !(EVIDENCE as readonly string[]).includes(claim.evidence))) fail("External evidence only accepts the declared kinds.")
  if (new Set(input.claims.map(claim => claim.kind)).size !== input.claims.length) fail("Each external kind is supplied once.")
  const claims = KINDS.map(kind => {
    const claim = input.claims.find(item => item.kind === kind)
    if (!claim) return { kind, status: "UNRESOLVED" as const, evidence: "ABSENT" as const, reference: null, reason: "CLAIM_ABSENT" as const }
    if (claim.evidence === "DECLARED_EXTERNAL" && (claim.reference === null || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,160}$/.test(claim.reference))) fail("A declared external reference must be a bounded label.")
    if (claim.evidence !== "DECLARED_EXTERNAL" && claim.reference !== null) fail("Only a declared external claim carries a reference.")
    return {
      kind,
      status: "UNRESOLVED" as const,
      evidence: claim.evidence,
      reference: claim.reference,
      reason: claim.evidence === "FIXTURE" ? "FIXTURE_CANNOT_CLOSE_EXTERNAL_EVIDENCE" as const : claim.evidence === "DECLARED_EXTERNAL" ? "EXTERNAL_AUTHORITY_NOT_VERIFIED_HERE" as const : "EVIDENCE_ABSENT" as const,
    }
  })
  return {
    contract: "industrial.external-evidence.v1" as const,
    tenantId: input.tenantId,
    claims,
    closedFromFixtures: false as const,
    productionAuthentication: AUTHORITY_DESIGN.productionAuthentication,
    implemented: AUTHORITY_DESIGN.implemented,
    assurance: AUTHORITY_DESIGN.assurance,
    physicalActionAuthorized: false as const,
    admission: "UNADMITTED" as const,
  }
}

function fail(message: string): never { throw new FoundationError("external-evidence", message, 409) }
