import { FoundationError, hashCanonical } from "../foundation/canonical"
import { corroborate, type TimeScaleName } from "../platform/data-stamp"

/**
 * An observation keeps what was seen. A later estimate is a new record.
 */

export type Presence = "present" | "missing" | "partial" | "conflict"

export const OBSERVATION_CONTRACT_VERSION = "decision.observation.v2" as const

export type ObservationCoverage = {
  status: "complete" | "partial" | "unknown"
  observed: string[]
  missing: string[]
  note: string | null
}

export type ObservationInterval = {
  start: string
  end: string
  scale: TimeScaleName
}

export type ObservationProducer = {
  tool: string
  version: string
  library: string | null
  libraryVersion: string | null
}

export type Observation = {
  contract: "decision.observation"
  contractVersion: typeof OBSERVATION_CONTRACT_VERSION
  id: string
  subject: string
  predicate: string
  value: number | string | null
  presence: Presence
  unit: string | null
  acquisitionId: string
  distributors: string[]
  digest: string | null
  observationTime: string | null
  observationScale: TimeScaleName | null
  observationInterval: ObservationInterval | null
  receiptTime: string | null
  frame: string | null
  uncertainty: string | null
  coverage: ObservationCoverage
  conflictsWith: string[]
  sourceKind: string | null
  sourceIds: string[]
  producer: ObservationProducer | null
  review: "unreviewed"
  kind: "observation" | "estimate"
  derivedFrom: string | null
  assumptions: string[]
}

type ObservationInput = Omit<
  Observation,
  | "contract"
  | "contractVersion"
  | "kind"
  | "derivedFrom"
  | "assumptions"
  | "review"
  | "observationInterval"
  | "coverage"
  | "conflictsWith"
  | "sourceKind"
  | "sourceIds"
  | "producer"
> & {
  assumptions?: string[]
  observationInterval?: ObservationInterval | null
  coverage?: ObservationCoverage
  conflictsWith?: string[]
  sourceKind?: string | null
  sourceIds?: string[]
  producer?: ObservationProducer | null
}

export function observe(input: ObservationInput): Observation {
  if (!input.id || !input.subject || !input.predicate || !input.acquisitionId || input.distributors.length === 0) {
    throw new FoundationError("observation", "An observation needs identity, subject, predicate, acquisition, and a distributor.")
  }
  if (input.presence === "missing" && input.value != null) {
    throw new FoundationError("observation", "A missing field has no value. Absence is not zero.")
  }
  if (input.presence === "present" && input.value == null) {
    throw new FoundationError("observation", "A present field needs its value.")
  }
  if (typeof input.value === "number" && !Number.isFinite(input.value)) {
    throw new FoundationError("observation", "A numeric observation must be finite.")
  }
  if (input.digest != null && !/^[a-f0-9]{64}$/i.test(input.digest)) {
    throw new FoundationError("observation", "An observation digest is a SHA-256 hex string or explicitly missing.")
  }
  if ((input.observationTime == null) !== (input.observationScale == null)) {
    throw new FoundationError("observation", "An observation point keeps both its time and time scale, or neither.")
  }
  const observationInterval = input.observationInterval ?? null
  if (observationInterval) {
    const start = Date.parse(observationInterval.start)
    const end = Date.parse(observationInterval.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
      throw new FoundationError("observation", "An observation interval needs ordered, parseable bounds.")
    }
  }
  if (input.presence === "partial" && !input.coverage) {
    throw new FoundationError("observation", "A partial observation declares what was observed and what is missing.")
  }
  const coverage = input.coverage ?? defaultCoverage(input.presence)
  if (coverage.status === "partial" && coverage.missing.length === 0) {
    throw new FoundationError("observation", "Partial coverage names at least one missing region, field, or interval.")
  }
  if (coverage.status === "complete" && coverage.missing.length > 0) {
    throw new FoundationError("observation", "Complete coverage cannot also declare missing coverage.")
  }
  const conflictsWith = [...new Set(input.conflictsWith ?? [])]
  if (input.presence === "conflict" && conflictsWith.length === 0) {
    throw new FoundationError("observation", "A conflicting observation links the observations it conflicts with.")
  }
  if (conflictsWith.includes(input.id)) {
    throw new FoundationError("observation", "An observation cannot conflict with itself.")
  }
  return {
    ...input,
    contract: "decision.observation",
    contractVersion: OBSERVATION_CONTRACT_VERSION,
    observationInterval,
    coverage,
    conflictsWith,
    sourceKind: input.sourceKind ?? null,
    sourceIds: [...new Set(input.sourceIds ?? [])],
    producer: input.producer ?? null,
    assumptions: input.assumptions ?? [],
    review: "unreviewed",
    kind: "observation",
    derivedFrom: null,
  }
}

export function deriveEstimate(source: Observation, input: { id: string; value: number | string | null; assumptions: string[]; uncertainty: string | null }): Observation {
  if (input.assumptions.length === 0) {
    throw new FoundationError("observation", "A derived estimate names its assumptions.")
  }
  return {
    ...source,
    id: input.id,
    value: input.value,
    digest: hashCanonical({
      sourceId: source.id,
      sourceDigest: source.digest,
      estimateId: input.id,
      value: input.value,
      assumptions: input.assumptions,
      uncertainty: input.uncertainty,
    }),
    presence: input.value == null ? "missing" : "present",
    uncertainty: input.uncertainty,
    kind: "estimate",
    derivedFrom: source.id,
    sourceIds: [...new Set([source.id, ...source.sourceIds])],
    producer: {
      tool: "decision.derive-estimate",
      version: "1",
      library: null,
      libraryVersion: null,
    },
    assumptions: input.assumptions,
    review: "unreviewed",
  }
}

function defaultCoverage(presence: Presence): ObservationCoverage {
  if (presence === "missing") {
    return { status: "unknown", observed: [], missing: ["value"], note: "The value was not observed." }
  }
  return { status: "complete", observed: ["declared-value"], missing: [], note: null }
}

export function independentCount(groups: { acquisitionId: string; distributors: string[] }[]): { count: number; mirrored: string[] } {
  const mirrored: string[] = []
  let count = 0
  for (const group of groups) {
    const check = corroborate({ sensorId: "decision", acquisitionId: group.acquisitionId, distributors: group.distributors })
    if (check.independent) count += 1
    else {
      count += 1
      mirrored.push(group.acquisitionId)
    }
  }
  return { count, mirrored }
}
