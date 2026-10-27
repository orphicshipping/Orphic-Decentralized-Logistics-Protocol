import { sha256 } from "../foundation/canonical"
import { corroborate, dataStamp, type DataStamp } from "../platform/data-stamp"
import { COMMERCIAL_FORMATS, OFFERINGS, type OfferingFamily } from "./offering"

/**
 * The offering instructions run here.
 * A brief is customer-facing. Module names stay in the technical detail.
 * Activation publishes nothing until evidence, rights, quality, and a reviewer all pass.
 */

export const BRIEFS: Record<string, { decisionSupported: string; technicalDetail: string }> = {
  "logistics-movement": {
    decisionSupported: "Whether a specified consignment can move under the stated constraints, and what status is actually known.",
    technicalDetail: "A status update would be a WLS projection of a Ledger record. NCP can execute a method. It cannot admit the update.",
  },
  "commodity-exposure": {
    decisionSupported: "Which facilities, suppliers, and regions a material depends on, for a named classification and vintage.",
    technicalDetail: "Intake retains the source bytes. Ledger holds the record. Delivery of a field is a separate rights decision from keeping it on file.",
  },
  "extraction-production": {
    decisionSupported: "What was reported as capacity, what was measured as output, and which constraints are only estimated.",
    technicalDetail: "Intake keeps reported capacity and measured output as distinct Ledger records. A public figure is a reviewed projection, not the source file.",
  },
  "corridor-disruption": {
    decisionSupported: "Which mode-specific constraints and dated events change a route, and which statements are predictions.",
    technicalDetail: "Event time is a data stamp. A prediction carries its calibration. WLS does not turn that projection into a booking.",
  },
  "bespoke-engineering": {
    decisionSupported: "Which sources answer the client's question, and the lineage of the dataset that was delivered.",
    technicalDetail: "Intake acquires. Ledger retains. A scheduled export is delivery, not admission and not a right to redistribute.",
  },
  "geospatial-evidence": {
    decisionSupported: "Which frame, epoch, and uncertainty a geometry or time observation supports.",
    technicalDetail: "Ledger retains the observation. A WLS map is not a survey certificate. Qualified analysis names the transformation, the control, and the validation.",
  },
  "research-support": {
    decisionSupported: "What the sources support through a stated cutoff, which assumptions were used, and what was not answered.",
    technicalDetail: "The dossier is a bounded engagement. Its limitations stay on the record. Publication still requires Ledger admission of the underlying items.",
  },
  "private-access": {
    decisionSupported: "Which contracted version a holder is entitled to receive, and how fresh that version is.",
    technicalDetail: "NCP does not admit an entitlement. Ledger would record the grant after a reviewed policy. Production authentication remains an acceptance gate, not a page label.",
  },
}

export type RightState = "unresolved" | "refused" | "allowed"

export type ActivationPacket = {
  records: { requirement: string; bytes: Buffer }[]
  rights: { delivery: RightState; redistribution: RightState; commercialUse: RightState }
  quality: {
    kind: "unreviewed" | "estimate" | "prediction" | "incomplete" | "measured"
    scope: string | null
    uncertainty: string | null
    stamps: DataStamp[]
  }
  verifiedBadge: boolean
  liveBadge: boolean
  price: number | null
  distributors: string[]
  claimsIndependentConfirmation: boolean
  reviewer: string | null
  appointedBy: "worker" | "policy-code" | "authorized-reviewer" | null
}

export type Activation = {
  offeringId: string
  activated: boolean
  published: boolean
  missingEvidence: string[]
  reasons: string[]
}

const DIGEST = /^[0-9a-f]{64}$/

export function emptyPacket(offering: OfferingFamily): ActivationPacket {
  void offering
  return {
    records: [],
    rights: { delivery: "unresolved", redistribution: "unresolved", commercialUse: "refused" },
    quality: {
      kind: "unreviewed",
      scope: null,
      uncertainty: null,
      stamps: dataStamp({}),
    },
    verifiedBadge: false,
    liveBadge: false,
    price: null,
    distributors: [],
    claimsIndependentConfirmation: false,
    reviewer: null,
    appointedBy: null,
  }
}

export function activateOffering(offering: OfferingFamily, packet: ActivationPacket): Activation {
  const reasons: string[] = []
  if (packet.verifiedBadge || packet.liveBadge) reasons.push("blanket-badge")
  if (packet.price !== null) reasons.push("price-refused")
  if (!packet.reviewer || packet.appointedBy !== "authorized-reviewer") reasons.push("reviewer-absent")
  const mirror = corroborate({
    sensorId: offering.id,
    acquisitionId: "activation",
    distributors: packet.distributors.length ? packet.distributors : ["unspecified"],
  })
  if (packet.claimsIndependentConfirmation && !mirror.independent) reasons.push("mirror-not-corroboration")
  if (packet.quality.kind === "unreviewed" || !packet.quality.scope || !packet.quality.uncertainty) reasons.push("quality-unstated")
  if (packet.quality.stamps.every((stamp) => stamp.presence !== "present")) reasons.push("freshness-unknown")
  for (const key of ["delivery", "redistribution", "commercialUse"] as const) {
    if (packet.rights[key] === "unresolved") reasons.push(`${key}-unreviewed`)
    if (packet.rights[key] === "refused") reasons.push(`${key}-refused`)
  }
  const supplied = new Set(
    packet.records
      .filter((record) => record.bytes.byteLength > 0 && DIGEST.test(sha256(record.bytes)))
      .map((record) => record.requirement),
  )
  const missingEvidence = offering.evidence.filter((requirement) => !supplied.has(requirement))
  if (missingEvidence.length) reasons.push("evidence-absent")
  const activated = reasons.length === 0
  return { offeringId: offering.id, activated, published: activated, missingEvidence, reasons }
}

export function reviewCatalog(): Activation[] {
  return OFFERINGS.map((offering) => activateOffering(offering, emptyPacket(offering)))
}

export function customerProjection(offering: OfferingFamily) {
  const brief = BRIEFS[offering.id]
  if (!brief) throw new Error(`No customer brief for ${offering.id}.`)
  const review = activateOffering(offering, emptyPacket(offering))
  return {
    id: offering.id,
    family: offering.family,
    title: offering.title,
    problem: offering.problem,
    decisionSupported: brief.decisionSupported,
    deliverable: offering.deliverable,
    technicalDetail: brief.technicalDetail,
    quality: "unreviewed" as const,
    freshness: "unknown" as const,
    uncertainty: "not stated" as const,
    published: review.published,
    missingEvidence: review.missingEvidence,
    reasons: review.reasons,
  }
}

export function quoteFormat(formatId: (typeof COMMERCIAL_FORMATS)[number]["id"], price: number | null) {
  const format = COMMERCIAL_FORMATS.find((item) => item.id === formatId)
  if (!format) return { accepted: false as const, code: "unknown-format", paymentAuthorized: false as const }
  if (price !== null) return { accepted: false as const, code: "price-refused", paymentAuthorized: false as const }
  return { accepted: true as const, code: "structure-only", title: format.title, price: null, paymentAuthorized: false as const }
}

export function fileCollection(input: {
  collection: "industries" | "case-studies" | "insights" | "timeline"
  recordId: string | null
  reviewed: boolean
}): { filed: false; stored: false; code: string } {
  if (!input.recordId || !input.reviewed) {
    return { filed: false, stored: false, code: input.collection === "case-studies" ? "no-customer-book" : "record-unreviewed" }
  }
  return { filed: false, stored: false, code: "accepted-input-not-published" }
}

export function requestOperation(kind: "login" | "documents" | "api" | "access" | "track" | "payment"): {
  allowed: false
  code: "acceptance-evidence-absent"
} {
  void kind
  return { allowed: false, code: "acceptance-evidence-absent" }
}
