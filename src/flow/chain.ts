import { FoundationError } from "../foundation/canonical"
import { marginViews } from "../logistics/margin"
import { money } from "../logistics/money"
import { blankCharges } from "../logistics/workflow"
import { hypothesize, type FlowHypothesis, type LaneWindow } from "./hypothesis"
import { entity, relate, type Entity, type SpineRelation } from "./spine"

/**
 * Intelligence, planning, and operations on one chain.
 * A new observation revises the current view and leaves the earlier decision in place.
 */

export type TimedObservation = {
  id: string
  subjectId: string
  property: string
  value: string | null
  unit: string | null
  presence: "present" | "missing"
  eventTime: string | null
  knowledgeTime: string
  sourceId: string
  digest: string | null
  uncertainty: string | null
  state: "reported" | "observed" | "estimated" | "predicted" | "synthetic" | "superseded" | "refused"
  review: "unreviewed"
}

export type RouteOption = {
  id: string
  label: string
  excluded: boolean
  reason: string | null
  observationIds: string[]
}

export type OpportunitySnapshot = {
  id: string
  version: number
  knowledgeTime: string
  market: string
  demandStatus: "inferred" | "confirmed"
  why: string
  whyNow: string
  firm: string[]
  uncertain: string[]
  expires: string | null
  contribution: string | null
  missingCosts: string[]
  whatChangesMargin: string
  nextAction: string
  routes: RouteOption[]
  production: "NO-GO"
  booking: "dry-run"
}

export type ChainVersion = {
  version: number
  knowledgeTime: string
  observations: TimedObservation[]
  entities: Entity[]
  relations: SpineRelation[]
  flow: FlowHypothesis
  lane: LaneWindow
  routes: RouteOption[]
  opportunity: OpportunitySnapshot
  invalidated: string[]
}

export type Chain = {
  versions: ChainVersion[]
  duplicate: boolean
}

export function openingChain(): Chain {
  return { versions: [buildVersion(1, OPENING, [])], duplicate: false }
}

export function applyEvidence(chain: Chain, observation: TimedObservation): Chain {
  const current = chain.versions[chain.versions.length - 1]
  const already = current.observations.some((item) => item.id === observation.id && item.digest === observation.digest && item.knowledgeTime === observation.knowledgeTime)
  if (already) return { versions: chain.versions, duplicate: true }
  const observations = current.observations.map((item) => item.id === observation.id ? { ...item, state: "superseded" as const } : item).concat(observation)
  const invalidated = observation.state === "refused" ? [current.flow.id, current.opportunity.id] : []
  const next = buildVersion(current.version + 1, observations, invalidated, observation.knowledgeTime)
  return { versions: [...chain.versions, next], duplicate: false }
}

const OPENING: TimedObservation[] = [
  {
    id: "obs-award",
    subjectId: "place-plant",
    property: "procurement-award",
    value: "materials requirement indicated",
    unit: null,
    presence: "present",
    eventTime: "2026-10-20",
    knowledgeTime: "2026-10-24T22:00:00.000Z",
    sourceId: "illustrated-award",
    digest: null,
    uncertainty: "a tender is not an order",
    state: "synthetic",
    review: "unreviewed",
  },
  {
    id: "obs-activity",
    subjectId: "place-plant",
    property: "facility-activity",
    value: "outbound pressure indicated",
    unit: null,
    presence: "present",
    eventTime: "2026-10-22",
    knowledgeTime: "2026-10-24T22:00:00.000Z",
    sourceId: "illustrated-activity",
    digest: null,
    uncertainty: "activity is not measured output",
    state: "synthetic",
    review: "unreviewed",
  },
  {
    id: "obs-terminal",
    subjectId: "place-terminal",
    property: "access",
    value: "restricted",
    unit: null,
    presence: "present",
    eventTime: "2026-10-24",
    knowledgeTime: "2026-10-24T22:00:00.000Z",
    sourceId: "illustrated-terminal",
    digest: null,
    uncertainty: "reported restriction",
    state: "reported",
    review: "unreviewed",
  },
  {
    id: "obs-weather",
    subjectId: "place-terminal",
    property: "weather",
    value: "constraint forecast",
    unit: null,
    presence: "present",
    eventTime: null,
    knowledgeTime: "2026-10-24T22:00:00.000Z",
    sourceId: "illustrated-weather",
    digest: null,
    uncertainty: "forecast horizon, not an observation of the voyage",
    state: "predicted",
    review: "unreviewed",
  },
]

export const LATER_REOPENING: TimedObservation = {
  id: "obs-terminal-later",
  subjectId: "place-terminal",
  property: "access",
  value: "reopened",
  unit: null,
  presence: "present",
  eventTime: "2026-10-25",
  knowledgeTime: "2026-10-25T18:00:00.000Z",
  sourceId: "illustrated-terminal",
  digest: "later",
  uncertainty: "later report, not available to the earlier decision",
  state: "reported",
  review: "unreviewed",
}

function buildVersion(version: number, observations: TimedObservation[], invalidated: string[], knowledgeTime = "2026-10-24T22:00:00.000Z"): ChainVersion {
  const entities = [
    entity({ id: "party-producer", kind: "party", label: "illustrated producer", grain: null }),
    entity({ id: "place-plant", kind: "place", label: "inland plant", grain: "facility" }),
    entity({ id: "place-terminal", kind: "place", label: "coastal terminal", grain: "facility" }),
    entity({ id: "region-supply", kind: "place", label: "supply region", grain: "region" }),
    entity({ id: "good-copper", kind: "good", label: "copper intermediates", grain: null }),
  ]
  const relations = [
    relate({ id: "rel-supply", type: "supplies", status: "inferred", from: "region-supply", to: "place-plant", validFrom: null, validTo: null, sourceIds: ["obs-award"] }),
    relate({ id: "rel-connect", type: "connects", status: "reported", from: "region-supply", to: "place-terminal", validFrom: null, validTo: null, sourceIds: ["obs-activity"] }),
  ]
  const flow = hypothesize({
    id: "flow-copper-1",
    material: "copper intermediates",
    origin: { id: "region-supply", grain: "region" },
    destinations: [{ id: "place-plant", grain: "facility" }],
    quantityLow: null,
    quantityHigh: null,
    unit: null,
    windowFrom: "2026-11-01",
    windowTo: "2026-11-15",
    equipment: null,
    status: invalidated.includes("flow-copper-1") ? "reported" : "inferred",
    support: ["obs-award", "obs-activity"],
    assumptions: ["A procurement award indicates a possible future input. It is not a shipment order."],
    uncertainty: "quantity unknown",
  })
  if (invalidated.includes("flow-copper-1")) flow.status = "reported"
  const restricted = observations.some((item) => item.id === "obs-terminal" && item.state !== "superseded" && item.value === "restricted")
  const reopened = observations.some((item) => item.property === "access" && item.value === "reopened" && item.knowledgeTime > "2026-10-24T22:00:00.000Z")
  const routes: RouteOption[] = [
    { id: "route-direct", label: "via coastal terminal", excluded: restricted && !reopened, reason: restricted && !reopened ? "terminal restriction and weather forecast" : null, observationIds: ["obs-terminal", "obs-weather"] },
    { id: "route-alternative", label: "alternative corridor", excluded: false, reason: null, observationIds: ["obs-activity"] },
  ]
  const lane: LaneWindow = {
    id: "lane-november",
    originGrain: "region",
    destinationGrain: "facility",
    mode: "sea",
    equipment: null,
    cargoConstraint: "copper intermediates",
    windowFrom: "2026-11-01",
    windowTo: "2026-11-15",
    offerUnit: "USD/t",
    capacity: "available",
    offerExpires: "2026-10-28T00:00:00.000Z",
  }
  const charges = blankCharges("USD")
  const margins = marginViews({
    sell: money("2400", "USD"),
    knownAtQuote: charges,
    forecast: charges,
    actual: charges,
    assumptions: ["Sell 2400 USD and freight 1800 USD are operator-entered illustrations, not a discovered trade."],
    accountingDefinition: null,
    reconciled: false,
  })
  const opportunity: OpportunitySnapshot = {
    id: "opp-copper-forward",
    version,
    knowledgeTime,
    market: "illustrated inland plant",
    demandStatus: "inferred",
    why: "A procurement award and a facility update suggest copper intermediates may need to move from a supply region.",
    whyNow: lane.offerExpires ? `An offered alternative expires ${lane.offerExpires}. The direct terminal path is ${routes[0].excluded ? "excluded" : "open"} on this version.` : "No expiry is recorded.",
    firm: [],
    uncertain: ["quantity", "terminal access", "handling cost", "capacity confirmation"],
    expires: lane.offerExpires,
    contribution: margins.expected.amount.amount,
    missingCosts: margins.expected.missing,
    whatChangesMargin: "A present terminal-handling amount, or an explicit exclusion, changes the expected contribution. Freight alone does not.",
    nextAction: "Request a firm offer. Do not book. Execution is not authorized.",
    routes,
    production: "NO-GO",
    booking: "dry-run",
  }
  return { version, knowledgeTime, observations, entities, relations, flow, lane, routes, opportunity, invalidated }
}

export function decisionAt(chain: Chain, version: number): OpportunitySnapshot {
  const found = chain.versions.find((item) => item.version === version)
  if (!found) throw new FoundationError("flow", "That decision version is not retained.")
  return found.opportunity
}
