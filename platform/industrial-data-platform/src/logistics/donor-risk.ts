import { FoundationError, hashCanonical } from "../foundation/canonical"

/** Deterministic, advisory risk projection. It cannot approve or execute a purchase. */
export const SUPPLY_CHAIN_RISK_REQUEST = "logistics.supply-chain-risk.request.v1" as const
export const SUPPLY_CHAIN_RISK_CONTRACT = "logistics.supply-chain-risk.v1" as const

export const RISK_METRIC_NAMES = ["inventoryUnits", "demandUnitsPerDay", "leadTimeDays", "transitDelayDays", "supplierReliabilityRatio"] as const
export type RiskMetricName = typeof RISK_METRIC_NAMES[number]
export type RiskStanding = "LOW" | "WATCH" | "HIGH" | "UNKNOWN"
export interface RiskMetric {
  lower: number
  upper: number
  unit: string
  observedAt: string
  sourceObservationIds: string[]
  partial: boolean
  conflictsWith: string[]
}
export interface SupplyChainRiskRequest {
  contract: typeof SUPPLY_CHAIN_RISK_REQUEST
  tenantId: string
  assessmentId: string
  asOf: string
  quantityUnit: string
  inputObservationIds: string[]
  metrics: Partial<Record<RiskMetricName, RiskMetric>>
  policy: {
    maxEvidenceAgeHours: number
    warningBufferDays: number
    criticalBufferDays: number
    supplierReliabilityMinimum: number
  }
}
export interface RiskInterval { lower: number; upper: number; unit: "day" }
export interface RiskReason {
  code: "buffer-critical" | "buffer-warning" | "buffer-clear" | "supplier-below-minimum" | "supplier-interval-straddles-minimum" | "supplier-meets-minimum" | "evidence-incomplete" | "demand-includes-zero"
  dimension: "replenishment" | "supplier" | "evidence"
  sourceObservationIds: string[]
  explanation: string
}
export interface SupplyChainRiskAssessment {
  contract: typeof SUPPLY_CHAIN_RISK_CONTRACT
  tenantId: string
  assessmentId: string
  asOf: string
  standing: "UNADMITTED"
  authoritative: false
  executionAllowed: false
  humanApprovalRequired: true
  inputObservationIds: string[]
  sourceObservationIds: string[]
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  requestDigest: string
  policy: SupplyChainRiskRequest["policy"]
  evidence: {
    complete: boolean
    missing: RiskMetricName[]
    partial: RiskMetricName[]
    stale: RiskMetricName[]
    conflicting: RiskMetricName[]
  }
  stockCoverDays: RiskInterval | null
  replenishmentDays: RiskInterval | null
  bufferDays: RiskInterval | null
  dimensions: { replenishment: RiskStanding; supplier: RiskStanding }
  riskLevel: RiskStanding
  reasons: RiskReason[]
  evidenceNeeds: { metric: RiskMetricName; reason: "missing" | "partial" | "stale" | "conflicting" | "positive-demand-required" }[]
  operatorRecommendations: ("resolve-evidence" | "review-replenishment-options" | "review-supplier-options" | "monitor")[]
  limitations: string[]
  contentDigest: string
}

function fail(message: string): never { throw new FoundationError("supply-chain-risk-invalid", message) }
function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(`${label} must be a plain object.`)
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.getOwnPropertySymbols(value).length || Object.values(descriptors).some((item) => !Object.hasOwn(item, "value"))) fail(`${label} cannot contain symbols or accessors.`)
  return value as Record<string, unknown>
}
function exact(value: Record<string, unknown>, keys: readonly string[], label: string, optional = false) {
  if (Object.keys(value).some((key) => !keys.includes(key)) || (!optional && keys.some((key) => !Object.hasOwn(value, key)))) fail(`${label} has unexpected or missing fields.`)
}
function identifier(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) fail(`${label} must be a bounded identifier.`)
}
function time(value: unknown, label: string): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) fail(`${label} must be an ISO UTC timestamp with milliseconds.`)
  const ms = Date.parse(value)
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) fail(`${label} is invalid.`)
  return ms
}
function finite(value: unknown, label: string, max = 1e12): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) fail(`${label} must be finite, nonnegative and at most ${max}.`)
}
function ids(value: unknown, label: string, minimum = 0): asserts value is string[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > 64) fail(`${label} must contain ${minimum}–64 observation IDs.`)
  for (const id of value) identifier(id, label)
  if (new Set(value).size !== value.length) fail(`${label} contains duplicate IDs.`)
}

export function validateSupplyChainRiskRequest(value: unknown): asserts value is SupplyChainRiskRequest {
  const input = record(value, "request")
  exact(input, ["contract", "tenantId", "assessmentId", "asOf", "quantityUnit", "inputObservationIds", "metrics", "policy"], "request")
  if (input.contract !== SUPPLY_CHAIN_RISK_REQUEST) fail("Unsupported risk request contract.")
  identifier(input.tenantId, "tenantId")
  identifier(input.assessmentId, "assessmentId")
  if (typeof input.quantityUnit !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,31}$/.test(input.quantityUnit)) fail("quantityUnit must be a bounded unit label.")
  const asOf = time(input.asOf, "asOf")
  ids(input.inputObservationIds, "inputObservationIds", 1)
  const policy = record(input.policy, "policy")
  exact(policy, ["maxEvidenceAgeHours", "warningBufferDays", "criticalBufferDays", "supplierReliabilityMinimum"], "policy")
  finite(policy.maxEvidenceAgeHours, "maxEvidenceAgeHours", 8760)
  finite(policy.warningBufferDays, "warningBufferDays", 3650)
  finite(policy.criticalBufferDays, "criticalBufferDays", 3650)
  finite(policy.supplierReliabilityMinimum, "supplierReliabilityMinimum", 1)
  if (policy.maxEvidenceAgeHours === 0 || policy.warningBufferDays < policy.criticalBufferDays) fail("Evidence age must be positive; warning buffer cannot be below critical buffer.")
  const metrics = record(input.metrics, "metrics")
  exact(metrics, RISK_METRIC_NAMES, "metrics", true)
  const referenced = new Set<string>()
  for (const [name, candidate] of Object.entries(metrics)) {
    const metric = record(candidate, `metrics.${name}`)
    exact(metric, ["lower", "upper", "unit", "observedAt", "sourceObservationIds", "partial", "conflictsWith"], name)
    finite(metric.lower, `${name}.lower`, name === "supplierReliabilityRatio" ? 1 : 1e12)
    finite(metric.upper, `${name}.upper`, name === "supplierReliabilityRatio" ? 1 : 1e12)
    if (metric.lower > metric.upper) fail(`${name} interval is reversed.`)
    const unit = name === "inventoryUnits" ? input.quantityUnit : name === "demandUnitsPerDay" ? `${input.quantityUnit}/day` : name === "supplierReliabilityRatio" ? "ratio" : "day"
    if (metric.unit !== unit) fail(`${name} has incompatible units.`)
    if (time(metric.observedAt, `${name}.observedAt`) > asOf) fail(`${name} was observed after asOf.`)
    if (typeof metric.partial !== "boolean") fail(`${name}.partial must be boolean.`)
    ids(metric.sourceObservationIds, `${name}.sourceObservationIds`, 1)
    ids(metric.conflictsWith, `${name}.conflictsWith`)
    const sources = metric.sourceObservationIds
    if (metric.conflictsWith.some((id) => sources.includes(id))) fail(`${name} cannot conflict with its own source.`)
    for (const id of [...metric.sourceObservationIds, ...metric.conflictsWith]) referenced.add(id)
  }
  if (referenced.size !== input.inputObservationIds.length || input.inputObservationIds.some((id) => !referenced.has(id))) fail("Every referenced source and conflict must exactly match inputObservationIds.")
}

export function assessSupplyChainRisk(request: SupplyChainRiskRequest): SupplyChainRiskAssessment {
  validateSupplyChainRiskRequest(request)
  const { metrics, policy } = request
  const sourceObservationIds = [...request.inputObservationIds].sort()
  const evidence: SupplyChainRiskAssessment["evidence"] = { complete: false, missing: [], partial: [], stale: [], conflicting: [] }
  const evidenceNeeds: SupplyChainRiskAssessment["evidenceNeeds"] = []
  for (const name of RISK_METRIC_NAMES) {
    const metric = metrics[name]
    if (!metric) evidence.missing.push(name)
    else {
      if (metric.partial) evidence.partial.push(name)
      if (Date.parse(request.asOf) - Date.parse(metric.observedAt) > policy.maxEvidenceAgeHours * 3_600_000) evidence.stale.push(name)
      if (metric.conflictsWith.length) evidence.conflicting.push(name)
    }
  }
  for (const status of ["missing", "partial", "stale", "conflicting"] as const) {
    for (const metric of evidence[status]) evidenceNeeds.push({ metric, reason: status })
  }
  evidence.complete = evidenceNeeds.length === 0
  const usable = (name: RiskMetricName) => metrics[name] && !evidence.stale.includes(name) && !evidence.conflicting.includes(name)
  const complete = (names: RiskMetricName[]) => names.every((name) => usable(name) && !evidence.partial.includes(name))
  const lineage = (names: RiskMetricName[]) => [...new Set(names.flatMap((name) => metrics[name]?.sourceObservationIds ?? []))].sort()
  const reasons: RiskReason[] = []
  let stockCoverDays: RiskInterval | null = null
  let replenishmentDays: RiskInterval | null = null
  let bufferDays: RiskInterval | null = null
  const inventory = metrics.inventoryUnits
  const demand = metrics.demandUnitsPerDay
  const lead = metrics.leadTimeDays
  const delay = metrics.transitDelayDays
  if (usable("inventoryUnits") && usable("demandUnitsPerDay") && inventory && demand) {
    if (demand.lower > 0) {
      stockCoverDays = { lower: inventory.lower / demand.upper, upper: inventory.upper / demand.lower, unit: "day" }
      if (!Number.isFinite(stockCoverDays.lower) || !Number.isFinite(stockCoverDays.upper)) fail("Stock-cover calculation overflowed.")
    } else {
      reasons.push({ code: "demand-includes-zero", dimension: "replenishment", sourceObservationIds: lineage(["demandUnitsPerDay"]), explanation: "Demand includes zero; a finite upper stock-cover bound cannot be inferred." })
      evidenceNeeds.push({ metric: "demandUnitsPerDay", reason: "positive-demand-required" })
      evidence.complete = false
    }
  }
  if (usable("leadTimeDays") && usable("transitDelayDays") && lead && delay) replenishmentDays = { lower: lead.lower + delay.lower, upper: lead.upper + delay.upper, unit: "day" }
  let replenishment: RiskStanding = "UNKNOWN"
  if (stockCoverDays && replenishmentDays) {
    bufferDays = { lower: stockCoverDays.lower - replenishmentDays.upper, upper: stockCoverDays.upper - replenishmentDays.lower, unit: "day" }
    const sources = lineage(["inventoryUnits", "demandUnitsPerDay", "leadTimeDays", "transitDelayDays"])
    if (bufferDays.upper < policy.criticalBufferDays) {
      const supportComplete = complete(["inventoryUnits", "demandUnitsPerDay", "leadTimeDays", "transitDelayDays"])
      replenishment = supportComplete ? "HIGH" : "WATCH"
      reasons.push({ code: "buffer-critical", dimension: "replenishment", sourceObservationIds: sources, explanation: `The observed upper buffer bound ${bufferDays.upper} day is below the critical threshold ${policy.criticalBufferDays} day.${supportComplete ? "" : " Partial support cannot establish a complete-population shortage; operator review is required."}` })
    } else if (bufferDays.lower < policy.warningBufferDays) {
      replenishment = "WATCH"
      reasons.push({ code: "buffer-warning", dimension: "replenishment", sourceObservationIds: sources, explanation: `The lower buffer bound ${bufferDays.lower} day is below the warning threshold ${policy.warningBufferDays} day.` })
    } else if (complete(["inventoryUnits", "demandUnitsPerDay", "leadTimeDays", "transitDelayDays"])) {
      replenishment = "LOW"
      reasons.push({ code: "buffer-clear", dimension: "replenishment", sourceObservationIds: sources, explanation: `The lower buffer bound ${bufferDays.lower} day meets the warning threshold ${policy.warningBufferDays} day.` })
    }
  }
  let supplier: RiskStanding = "UNKNOWN"
  const reliability = metrics.supplierReliabilityRatio
  if (usable("supplierReliabilityRatio") && reliability) {
    const sources = lineage(["supplierReliabilityRatio"])
    if (reliability.upper < policy.supplierReliabilityMinimum) {
      const supportComplete = complete(["supplierReliabilityRatio"])
      supplier = supportComplete ? "HIGH" : "WATCH"
      reasons.push({ code: "supplier-below-minimum", dimension: "supplier", sourceObservationIds: sources, explanation: `Observed upper supplier reliability bound ${reliability.upper} is below the required ratio ${policy.supplierReliabilityMinimum}.${supportComplete ? "" : " Partial support requires operator review."}` })
    } else if (reliability.lower < policy.supplierReliabilityMinimum) {
      supplier = "WATCH"
      reasons.push({ code: "supplier-interval-straddles-minimum", dimension: "supplier", sourceObservationIds: sources, explanation: `Supplier reliability interval straddles the required ratio ${policy.supplierReliabilityMinimum}.` })
    } else if (complete(["supplierReliabilityRatio"])) {
      supplier = "LOW"
      reasons.push({ code: "supplier-meets-minimum", dimension: "supplier", sourceObservationIds: sources, explanation: `Lower supplier reliability bound ${reliability.lower} meets the required ratio ${policy.supplierReliabilityMinimum}.` })
    }
  }
  if (!evidence.complete) reasons.push({ code: "evidence-incomplete", dimension: "evidence", sourceObservationIds, explanation: "Missing, partial, stale, conflicting or zero-demand evidence prevents an all-clear assessment; sources remain unchanged." })
  const riskLevel: RiskStanding = replenishment === "HIGH" || supplier === "HIGH" ? "HIGH" : !evidence.complete || replenishment === "UNKNOWN" || supplier === "UNKNOWN" ? "UNKNOWN" : replenishment === "WATCH" || supplier === "WATCH" ? "WATCH" : "LOW"
  const operatorRecommendations: SupplyChainRiskAssessment["operatorRecommendations"] = []
  if (!evidence.complete) operatorRecommendations.push("resolve-evidence")
  if (replenishment === "HIGH" || replenishment === "WATCH") operatorRecommendations.push("review-replenishment-options")
  if (supplier === "HIGH" || supplier === "WATCH") operatorRecommendations.push("review-supplier-options")
  if (!operatorRecommendations.length) operatorRecommendations.push("monitor")
  const assessment: Omit<SupplyChainRiskAssessment, "contentDigest"> = {
    contract: SUPPLY_CHAIN_RISK_CONTRACT, tenantId: request.tenantId, assessmentId: request.assessmentId, asOf: request.asOf,
    standing: "UNADMITTED", authoritative: false, executionAllowed: false, humanApprovalRequired: true,
    inputObservationIds: sourceObservationIds, sourceObservationIds, sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, requestDigest: hashCanonical(request), policy: { ...policy },
    evidence, stockCoverDays, replenishmentDays, bufferDays, dimensions: { replenishment, supplier }, riskLevel,
    reasons, evidenceNeeds, operatorRecommendations,
    limitations: ["Interval bounds are scenario support, not calibrated probabilities.", "No inbound quantities, replenishment split, demand trend or nonlinear demand response is inferred.", "This projection approves no quote, procurement, booking, dispatch or physical action."],
  }
  return { ...assessment, contentDigest: hashCanonical(assessment) }
}
