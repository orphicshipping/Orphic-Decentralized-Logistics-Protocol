import { FoundationError, hashCanonical } from "../foundation/canonical"
import type { DataStamp, TimeScaleName } from "../platform/data-stamp"
import { dataStamp } from "../platform/data-stamp"
import { observe, type Observation, type ObservationCoverage, type ObservationInterval, type Presence } from "./observation"
import { assessOpportunity, type Opportunity, type OpportunityInput } from "./opportunity"

/**
 * Quote, book, monitor, except, and reconcile one decision.
 * Booking requires an executable opportunity. Reconciliation keeps both figures.
 */

export type Stage = "candidate" | "quoted" | "booked" | "monitoring" | "exception" | "reconciled"

export type DecisionConfidence = {
  basis: "operational-feedback.v1"
  basisObservationIds: string[]
  complete: number
  partial: number
  conflicting: number
  rating: "unrated" | "limited" | "supported" | "conflicted"
  authoritative: false
}

type DecisionStamp = { at: string; scale: TimeScaleName }

export type DecisionCase = {
  id: string
  stage: Stage
  opportunity: Opportunity
  input: OpportunityInput
  observations: Observation[]
  quoteId: string | null
  bookingId: string | null
  events: { status: string; stamp: DataStamp }[]
  exceptions: { observationId: string; note: string }[]
  reconciliation: { estimated: number; observed: number; unit: string; variance: number } | null
  confidence: DecisionConfidence
  production: "NO-GO"
  admission: "UNADMITTED"
}

export function openCase(id: string, input: OpportunityInput, observations: Observation[] = []): DecisionCase {
  return {
    id,
    stage: "candidate",
    opportunity: assessOpportunity(input),
    input,
    observations,
    quoteId: null,
    bookingId: null,
    events: [],
    exceptions: [],
    reconciliation: null,
    confidence: confidenceFrom(observations),
    production: "NO-GO",
    admission: "UNADMITTED",
  }
}

export function quoteCase(decision: DecisionCase, stamp?: DecisionStamp): DecisionCase {
  if (decision.stage !== "candidate") {
    throw new FoundationError("decision", "A quote is drafted from a candidate once. A later quote is a new decision version.")
  }
  if (decision.opportunity.spread == null) {
    throw new FoundationError("decision", "A quote needs a same-unit rate spread. The spread is still only a candidate.")
  }
  const quoteId = `${decision.id}-quote`
  const outcome = decisionOutcome(decision, {
    id: `${quoteId}-outcome`,
    predicate: "decision.quote.outcome",
    value: "drafted",
    sourceIds: decision.observations.map((item) => item.id),
    stamp,
  })
  return { ...decision, stage: "quoted", quoteId, observations: [...decision.observations, outcome] }
}

export function bookCase(decision: DecisionCase, stamp?: DecisionStamp): DecisionCase {
  if (decision.stage !== "quoted") {
    throw new FoundationError("decision", "Booking follows a quote.")
  }
  if (!decision.opportunity.executable) {
    throw new FoundationError("decision", `Booking is refused while ${decision.opportunity.reasons.join(", ")} remain open.`)
  }
  const bookingId = `${decision.id}-booking`
  const quoteOutcome = decision.observations.find((item) => item.id === `${decision.quoteId}-outcome`)
  if (!quoteOutcome) {
    throw new FoundationError("decision", "A booking cites the retained quote outcome observation.")
  }
  const outcome = decisionOutcome(decision, {
    id: `${bookingId}-outcome`,
    predicate: "decision.booking.outcome",
    value: "approved",
    sourceIds: [quoteOutcome.id],
    stamp,
  })
  return { ...decision, stage: "booked", bookingId, observations: [...decision.observations, outcome] }
}

export function recordOperationalOutcome(decision: DecisionCase, input: {
  id: string
  predicate: string
  value: number | string | null
  presence: Presence
  unit: string | null
  at: string
  scale: TimeScaleName
  uncertainty: string | null
  coverage: ObservationCoverage
  sourceIds: string[]
  conflictsWith?: string[]
  observationInterval?: ObservationInterval | null
}): DecisionCase {
  const known = new Set(decision.observations.map((item) => item.id))
  const conflictsWith = input.conflictsWith ?? []
  if (
    !input.id
    || known.has(input.id)
    || !input.predicate
    || input.sourceIds.length === 0
    || input.sourceIds.some((id) => !known.has(id))
    || conflictsWith.some((id) => !known.has(id))
  ) {
    throw new FoundationError("decision", "Operational feedback needs identity, a predicate, and retained source observations.")
  }
  const observation = observe({
    id: input.id,
    subject: decision.id,
    predicate: `decision.operational.${input.predicate}`,
    value: input.value,
    presence: input.presence,
    unit: input.unit,
    acquisitionId: `decision:${decision.id}`,
    distributors: ["decision-workflow"],
    digest: hashCanonical({
      decisionId: decision.id,
      id: input.id,
      predicate: input.predicate,
      value: input.value,
      presence: input.presence,
      unit: input.unit,
      at: input.at,
      scale: input.scale,
      uncertainty: input.uncertainty,
      coverage: input.coverage,
      sourceIds: input.sourceIds,
      conflictsWith,
      observationInterval: input.observationInterval ?? null,
    }),
    observationTime: input.at,
    observationScale: input.scale,
    observationInterval: input.observationInterval,
    receiptTime: input.at,
    frame: null,
    uncertainty: input.uncertainty,
    coverage: input.coverage,
    sourceKind: "operational-feedback",
    sourceIds: input.sourceIds,
    conflictsWith,
  })
  const observations = [...decision.observations, observation]
  return { ...decision, observations, confidence: confidenceFrom(observations) }
}

export function monitorCase(decision: DecisionCase, input: { status: string; at: string | null; scale: "UTC" | "GPS" | null }): DecisionCase {
  if (decision.stage !== "booked" && decision.stage !== "monitoring" && decision.stage !== "exception") {
    throw new FoundationError("decision", "Monitoring follows an approved booking.")
  }
  const stamps = dataStamp({ receipt: input.at && input.scale ? { value: input.at, scale: input.scale } : null })
  const stamp = stamps.find((item) => item.role === "receipt")
  if (!stamp || stamp.presence !== "present") {
    throw new FoundationError("decision", "A monitoring event needs a receipt time. A predicted now is not a position.")
  }
  return { ...decision, stage: "monitoring", events: [...decision.events, { status: input.status, stamp }] }
}

export function exceptCase(decision: DecisionCase, input: { observationId: string; note: string }): DecisionCase {
  const known = decision.observations.some((item) => item.id === input.observationId)
  if (!known) throw new FoundationError("decision", "An exception cites an observation already on the case.")
  return { ...decision, stage: "exception", exceptions: [...decision.exceptions, input] }
}

export function reconcileCase(decision: DecisionCase, input: { estimated: number; observed: number; unit: string }): DecisionCase {
  if (decision.opportunity.unit && input.unit !== decision.opportunity.unit) {
    throw new FoundationError("decision", "Reconciliation keeps the opportunity unit. A different unit needs a declared conversion.")
  }
  const estimated = decision.observations.find((item) => item.kind === "estimate")
  const observed = decision.observations.find((item) => item.id !== estimated?.id && item.kind === "observation")
  if (estimated && observed && estimated.value !== input.estimated) {
    throw new FoundationError("decision", "Reconciliation does not replace the stored estimate.")
  }
  return {
    ...decision,
    stage: "reconciled",
    reconciliation: { estimated: input.estimated, observed: input.observed, unit: input.unit, variance: input.observed - input.estimated },
  }
}

export function filterCase(decision: DecisionCase, predicate: (observation: Observation) => boolean): { authoritative: false; rows: Observation[] } {
  return { authoritative: false, rows: decision.observations.filter(predicate) }
}

function decisionOutcome(decision: DecisionCase, input: {
  id: string
  predicate: "decision.quote.outcome" | "decision.booking.outcome"
  value: "drafted" | "approved"
  sourceIds: string[]
  stamp?: DecisionStamp
}): Observation {
  return observe({
    id: input.id,
    subject: decision.id,
    predicate: input.predicate,
    value: input.value,
    presence: "present",
    unit: null,
    acquisitionId: `decision:${decision.id}`,
    distributors: ["decision-workflow"],
    digest: hashCanonical({
      decisionId: decision.id,
      id: input.id,
      predicate: input.predicate,
      value: input.value,
      at: input.stamp?.at ?? null,
      scale: input.stamp?.scale ?? null,
      sourceIds: input.sourceIds,
    }),
    observationTime: input.stamp?.at ?? null,
    observationScale: input.stamp?.scale ?? null,
    receiptTime: input.stamp?.at ?? null,
    frame: null,
    uncertainty: input.stamp ? "local-development decision outcome" : "decision time was not supplied",
    coverage: input.stamp
      ? { status: "complete", observed: [input.predicate, "decision-time"], missing: [], note: null }
      : { status: "partial", observed: [input.predicate], missing: ["decision-time"], note: "The local transition predates explicit decision stamps." },
    sourceKind: "decision-outcome",
    sourceIds: input.sourceIds,
  })
}

function confidenceFrom(observations: Observation[]): DecisionConfidence {
  const basis = observations.filter((item) => item.predicate.startsWith("decision.operational."))
  const complete = basis.filter((item) => item.coverage.status === "complete" && item.presence !== "conflict").length
  const partial = basis.filter((item) => item.coverage.status !== "complete" && item.presence !== "conflict").length
  const conflicting = basis.filter((item) => item.presence === "conflict" || item.conflictsWith.length > 0).length
  const rating = conflicting > 0 ? "conflicted" : complete >= 2 ? "supported" : basis.length > 0 ? "limited" : "unrated"
  return {
    basis: "operational-feedback.v1",
    basisObservationIds: basis.map((item) => item.id),
    complete,
    partial,
    conflicting,
    rating,
    authoritative: false,
  }
}
