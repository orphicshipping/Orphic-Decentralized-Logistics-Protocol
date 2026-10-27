import { dataStamp, corroborate } from "../platform/data-stamp"

/**
 * Public presentation scaffold.
 * Template imagery, rates, testimonials, and operational promises are not facts.
 * A catalogue row is not an offer that can be bought.
 */

export const PRESENTATION_CONTRACT = "presentation.scaffold.v1"

export const TEMPLATE_INSPECTION = {
  contract: PRESENTATION_CONTRACT,
  finding: "presentation-scaffold" as const,
  collections: ["services", "industries", "case-studies", "insights"] as const,
  staticPages: ["platform", "network", "track"] as const,
  cards: "text" as const,
  timeline: "awaiting-data-integration" as const,
  workingWlsTracking: false as const,
  authentication: false as const,
  publicApi: false as const,
  documentCustody: false as const,
  templateLicense: "unverified" as const,
  brandDomain: "unverified" as const,
  stockImagesUsed: false as const,
}

export const REFUSED_TEMPLATE_CLAIMS = [
  "rates",
  "testimonials",
  "network-performance-figures",
  "insurance-offerings",
  "customs-offerings",
  "security-certifications",
  "operational-promises",
] as const

export const DESIGN_DECISIONS = [
  {
    id: "full-scope",
    premise: "Full scope includes extraction, production, and multimodal movement.",
    requirement: "Do not reduce the company to a forwarding website.",
    decision: "Make Industrial Intelligence and Data Products first-class alongside Logistics Services.",
    implemented: true as const,
  },
  {
    id: "customer-result",
    premise: "Customers buy a result, not an internal toolchain.",
    requirement: "Explain decisions supported and deliverables.",
    decision: "Offer product and service briefs. Keep Intake, Ledger, NCP, and WLS names in the technical detail.",
    implemented: true as const,
  },
  {
    id: "shared-evidence",
    premise: "Different services share evidence and have different permissions.",
    requirement: "Common provenance, separate rights and execution authority.",
    decision: "Intake acquires, Ledger admits, NCP executes, and WLS would present. Publish only a reviewed public projection.",
    implemented: true as const,
  },
  {
    id: "source-rights",
    premise: "Source rights may allow internal qualification and prohibit redistribution.",
    requirement: "A public catalogue does not authorize sale of every retained field.",
    decision: "Apply a product-specific delivery, redistribution, and commercial-use review before activation.",
    implemented: true as const,
  },
  {
    id: "uncertainty",
    premise: "Some results are estimates, predictions, or incomplete.",
    requirement: "Honest scope, freshness, and uncertainty.",
    decision: "Show quality and provenance. Do not use a blanket verified or live badge.",
    implemented: true as const,
  },
  {
    id: "open-gates",
    premise: "Production identity, custody, and admission remain open.",
    requirement: "No implied secure portal or executable service.",
    decision: "Keep operational features gated until their acceptance evidence passes.",
    implemented: true as const,
  },
  {
    id: "freshness",
    premise: "Freshness and corroboration are priorities.",
    requirement: "Measure source age and dependencies.",
    decision: "Use the data-stamp roles. A mirrored satellite feed is not an independent observation.",
    implemented: true as const,
  },
] as const

export type OfferingFamily = {
  id: string
  family: "logistics-services" | "industrial-intelligence" | "data-products"
  title: string
  problem: string
  deliverable: string
  evidence: readonly string[]
  available: false
  quality: "unreviewed"
  freshness: "unknown"
  verifiedBadge: false
  liveBadge: false
  redistribution: "not-reviewed"
  commercialUse: "refused"
  price: null
}

export const OFFERINGS: readonly OfferingFamily[] = [
  {
    id: "logistics-movement",
    family: "logistics-services",
    title: "Logistics services",
    problem: "Moving a specified consignment under explicit constraints.",
    deliverable: "A reviewed enquiry, a quote or proposal, an accepted service scope, and genuine status updates.",
    evidence: [
      "Actual service arrangements",
      "Authority to perform the movement",
      "Named operator responsibilities",
      "Terms",
      "Integrations that exist in this system",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "commodity-exposure",
    family: "industrial-intelligence",
    title: "Commodity and resource exposure",
    problem: "Understanding dependencies and concentration.",
    deliverable: "A material, facility, supplier, and region exposure report or dataset.",
    evidence: [
      "Defined commodity classifications",
      "Source scope",
      "Time vintages",
      "Coverage",
      "Rights to deliver the fields",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "extraction-production",
    family: "industrial-intelligence",
    title: "Extraction and production intelligence",
    problem: "Understanding reported capacity, output, and constraints.",
    deliverable: "A facility or process profile, a change brief, or a monitored dataset.",
    evidence: [
      "Reported capacity kept separate from measured output",
      "Independent provenance",
      "Uncertainty",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "corridor-disruption",
    family: "industrial-intelligence",
    title: "Corridor and disruption intelligence",
    problem: "Understanding routing constraints and operational risk.",
    deliverable: "A corridor evidence pack, an exception brief, or a subscribed analytical update.",
    evidence: [
      "Mode-specific constraints",
      "Event times",
      "Source coverage",
      "Calibrated predictions where a prediction is offered",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "bespoke-engineering",
    family: "data-products",
    title: "Bespoke data engineering",
    problem: "Connecting heterogeneous evidence to a client's question.",
    deliverable: "A cleaned dataset, a governed entity mapping, a source-linked export, or a scheduled export.",
    evidence: [
      "Client scope",
      "Source rights",
      "Quality criteria",
      "Reproducible lineage",
      "A delivery path that has passed its own acceptance evidence",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "geospatial-evidence",
    family: "data-products",
    title: "Geospatial and measurement evidence",
    problem: "Establishing what geometry and time observations support.",
    deliverable: "A qualified analysis report with frame, epoch, and an uncertainty record.",
    evidence: [
      "Transformations that are approved for the frames in use",
      "Controls",
      "Validation",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "research-support",
    family: "industrial-intelligence",
    title: "Research and decision support",
    problem: "Investigating a nonstandard industrial question.",
    deliverable: "A bounded research engagement, a scenario analysis, or an evidence dossier.",
    evidence: [
      "Stated assumptions",
      "Source cutoff",
      "Limitations",
      "Review",
      "Named deliverables",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
  {
    id: "private-access",
    family: "data-products",
    title: "Private data access",
    problem: "Reusing a contracted data product.",
    deliverable: "An authenticated product download with version and freshness metadata.",
    evidence: [
      "Production authentication",
      "Entitlement",
      "Policy",
      "Retention",
      "Operational support evidence",
    ],
    available: false,
    quality: "unreviewed",
    freshness: "unknown",
    verifiedBadge: false,
    liveBadge: false,
    redistribution: "not-reviewed",
    commercialUse: "refused",
    price: null,
  },
]

export const COMMERCIAL_FORMATS = [
  { id: "scoped-project", title: "Scoped project", price: null, revenue: null, demandProven: false as const, paymentAuthorized: false as const },
  { id: "monitored-deliverable", title: "Recurring monitored deliverable", price: null, revenue: null, demandProven: false as const, paymentAuthorized: false as const },
  { id: "licensed-product", title: "Licensed data product", price: null, revenue: null, demandProven: false as const, paymentAuthorized: false as const },
] as const

export const INDUSTRIES: readonly never[] = []
export const CASE_STUDIES: readonly never[] = []
export const INSIGHTS: readonly never[] = []
export const TIMELINE: readonly never[] = []

export const OWNERS = {
  acquisition: "Intake",
  admission: "Ledger",
  execution: "NCP",
  presentation: "WLS",
} as const

export const PUBLIC_STAMPS = dataStamp({})

export const MIRROR_CORROBORATION = corroborate({
  sensorId: "cited-satellite-feed",
  acquisitionId: "same-acquisition",
  distributors: ["primary-distributor", "mirror"],
})

export function presentationRoute(label: "api" | "access" | "login" | "documents"): {
  href: "/offering/contact" | "/offering/platform"
  executes: false
  custody: false
} {
  if (label === "api" || label === "access") {
    return { href: "/offering/contact", executes: false, custody: false }
  }
  return { href: "/offering/platform", executes: false, custody: false }
}

export const SURFACES = [
  "services",
  "industries",
  "case-studies",
  "insights",
  "platform",
  "network",
  "track",
  "contact",
] as const

export type Surface = (typeof SURFACES)[number]

export function isSurface(value: string): value is Surface {
  return (SURFACES as readonly string[]).includes(value)
}

export function assertOfferingScaffold() {
  if (TEMPLATE_INSPECTION.workingWlsTracking || TEMPLATE_INSPECTION.authentication || TEMPLATE_INSPECTION.publicApi || TEMPLATE_INSPECTION.documentCustody) {
    throw new Error("The presentation scaffold is not tracking, authentication, an API, or document custody.")
  }
  if (TEMPLATE_INSPECTION.templateLicense !== "unverified" || TEMPLATE_INSPECTION.brandDomain !== "unverified") {
    throw new Error("Template ownership and the public brand are unverified.")
  }
  if (TEMPLATE_INSPECTION.stockImagesUsed || TEMPLATE_INSPECTION.timeline !== "awaiting-data-integration") {
    throw new Error("Template images are not used, and the timeline has no retained events.")
  }
  if (OFFERINGS.some((item) => item.available || item.verifiedBadge || item.liveBadge || item.price !== null || item.commercialUse !== "refused")) {
    throw new Error("No offering is activated, priced, or badged.")
  }
  if (DESIGN_DECISIONS.some((item) => item.implemented !== true)) {
    throw new Error("Each offering decision has to run in the review, not sit as a note.")
  }
  if (INDUSTRIES.length || CASE_STUDIES.length || INSIGHTS.length || TIMELINE.length) {
    throw new Error("Industries, case studies, insights, and the timeline stay empty until a reviewed record exists.")
  }
  if (COMMERCIAL_FORMATS.some((item) => item.price !== null || item.revenue !== null || item.demandProven || item.paymentAuthorized)) {
    throw new Error("A commercial format is a structure. It is not a price, revenue, demand claim, or permission to take payment.")
  }
  if (PUBLIC_STAMPS.some((stamp) => stamp.presence !== "unknown") || MIRROR_CORROBORATION.independent) {
    throw new Error("Public stamps are unknown, and a mirrored feed is not corroboration.")
  }
  if (new Set(OFFERINGS.map((item) => item.family)).size !== 3) {
    throw new Error("Logistics services, industrial intelligence, and data products are the three families.")
  }
}
