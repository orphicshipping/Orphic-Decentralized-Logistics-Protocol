import { FoundationError } from "../foundation/canonical"
import { exact, identities, identity, instant, integer, list, object, unique } from "./economic-contract"
import { assessShipmentException, requireExactShipmentSources, shipmentAssessmentBase, shipmentAssessmentReceipt, type ShipmentExceptionRequest } from "./shipment-exception"

export const SHIPMENT_EXCEPTION_EVALUATION_TRANSFORMATIONS = {
  "logistics.shipment-exception-evaluation": { version: "logistics.shipment-exception-evaluation.v1", entrypoint: "src/logistics/shipment-exception-evaluation.ts", inputSchema: "logistics.shipment-exception-evaluation.request.v1", outputSchema: "logistics.shipment-exception-evaluation.receipt.v1" },
} as const

export type ShipmentExceptionEvaluationRequest = {
  contract: "logistics.shipment-exception-evaluation.request.v1"; tenantId: string; operationId: string; asOf: string; inputObservationIds: string[]
  data: { labelSetId: string; labelSetVersion: string; labelingMethod: "INDEPENDENT_SUPPLIED_LABELS"; cases: {
    id: string; request: ShipmentExceptionRequest; label: "EXCEPTION" | "NO_EXCEPTION" | null; labelReceivedAt: string | null; labelObservationIds: string[]
    reviewDurationMs: number | null; resolutionDurationMs: number | null; latencyMs: number | null
  }[] }
}

/** Recompute predictions from frozen requests, then compare with separately
 * supplied retained labels. Label independence is a declared experimental
 * boundary, not established by a different observation ID or by this metric. */
export function evaluateShipmentExceptions(value: unknown) {
  const base = shipmentAssessmentBase(value, "logistics.shipment-exception-evaluation.request.v1"), data = base.data
  exact(data, ["labelSetId", "labelSetVersion", "labelingMethod", "cases"])
  const labelSetId = identity(data.labelSetId), labelSetVersion = identity(data.labelSetVersion)
  if (data.labelingMethod !== "INDEPENDENT_SUPPLIED_LABELS") refuse("Explicit independent supplied label methodology required.")
  const union = new Set<string>(), assessedSources = new Set<string>(), labelSources = new Set<string>()
  const duration = (v: unknown) => v === null ? null : integer(v, 0, 31_536_000_000)
  const cases = list(data.cases, 1, 32).map(value => {
    const row = object(value)
    exact(row, ["id", "request", "label", "labelReceivedAt", "labelObservationIds", "reviewDurationMs", "resolutionDurationMs", "latencyMs"])
    const id = identity(row.id)
    if (row.label !== null && row.label !== "EXCEPTION" && row.label !== "NO_EXCEPTION") refuse("Unknown outcome label.")
    const labelReceivedAt = row.labelReceivedAt === null ? null : instant(row.labelReceivedAt)
    const suppliedWorkload = { reviewDurationMs: duration(row.reviewDurationMs), resolutionDurationMs: duration(row.resolutionDurationMs), latencyMs: duration(row.latencyMs) }
    const labelObservationIds = identities(row.labelObservationIds, row.label !== null || Object.values(suppliedWorkload).some(v => v !== null) ? 1 : 0, 16).sort()
    const assessment = assessShipmentException(row.request)
    if (assessment.tenantId !== base.tenantId || assessment.asOf > base.asOf) refuse("Nested assessment must bind the evaluation tenant and precede its cutoff.")
    assessment.sourceObservationIds.forEach(ref => { union.add(ref); assessedSources.add(ref) })
    labelObservationIds.forEach(ref => { union.add(ref); labelSources.add(ref) })
    const recordKnown = labelReceivedAt !== null && labelReceivedAt <= base.asOf
    const labelKnown = row.label !== null && recordKnown
    const prediction = assessment.result.category === "OBSERVED_EXCEPTION" ? "EXCEPTION" : assessment.result.category === "NO_EXCEPTION_IN_SUPPLIED_EVIDENCE" ? "NO_EXCEPTION" : "ABSTAIN"
    return { id, assessmentDigest: assessment.assessmentDigest, assessmentContentDigest: assessment.contentDigest, assessmentInputDigest: assessment.inputDigest, assessmentCategory: assessment.result.category,
      prediction, suppliedLabel: row.label, label: labelKnown ? row.label : null, labelReceivedAt, labelObservationIds, labelKnown,
      suppliedWorkload, reviewDurationMs: recordKnown ? suppliedWorkload.reviewDurationMs : null,
      resolutionDurationMs: recordKnown ? suppliedWorkload.resolutionDurationMs : null, latencyMs: recordKnown ? suppliedWorkload.latencyMs : null,
      reviewRequested: assessment.result.recommendation !== "NO_AUTOMATED_ACTION" }
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  unique(cases.map(c => c.id))
  unique(cases.map(c => c.assessmentInputDigest))
  requireExactShipmentSources(base.inputObservationIds, union)
  if ([...labelSources].some(ref => assessedSources.has(ref))) refuse("Evaluation labels cannot reuse any prediction input observation identity.")
  const count = (predicate: (c: typeof cases[number]) => boolean) => cases.filter(predicate).length
  const confusion = {
    truePositive: count(c => c.label === "EXCEPTION" && c.prediction === "EXCEPTION"),
    falsePositive: count(c => c.label === "NO_EXCEPTION" && c.prediction === "EXCEPTION"),
    trueNegative: count(c => c.label === "NO_EXCEPTION" && c.prediction === "NO_EXCEPTION"),
    falseNegative: count(c => c.label === "EXCEPTION" && c.prediction === "NO_EXCEPTION"),
  }
  const knownLabelCases = count(c => c.labelKnown), determinateKnownLabelCases = count(c => c.labelKnown && c.prediction !== "ABSTAIN")
  const result = { labelSetId, labelSetVersion, labelingMethod: "INDEPENDENT_SUPPLIED_LABELS", cases, totalCases: cases.length,
    knownLabelCases, unknownLabelCases: cases.length - knownLabelCases, determinateKnownLabelCases,
    abstentionCases: count(c => c.prediction === "ABSTAIN"), abstentionsWithKnownException: count(c => c.prediction === "ABSTAIN" && c.label === "EXCEPTION"),
    abstentionsWithKnownNoException: count(c => c.prediction === "ABSTAIN" && c.label === "NO_EXCEPTION"), reviewRequestedCases: count(c => c.reviewRequested), confusion,
    falseAlertRate: rate(confusion.falsePositive, confusion.truePositive + confusion.falsePositive),
    missedExceptionRateAmongDeterminate: rate(confusion.falseNegative, confusion.truePositive + confusion.falseNegative),
    classificationErrorAmongDeterminate: rate(confusion.falsePositive + confusion.falseNegative, determinateKnownLabelCases),
    reviewDurationMs: summarize(cases.map(c => c.reviewDurationMs)), resolutionDurationMs: summarize(cases.map(c => c.resolutionDurationMs)), latencyMs: summarize(cases.map(c => c.latencyMs)),
    percentileMethod: "NEAREST_RANK_P95_MEDIAN_MIDPOINT", empiricalAcceptanceEstablished: false, labelIndependenceEstablished: false, acceptanceThreshold: null,
  }
  return shipmentAssessmentReceipt("logistics.shipment-exception-evaluation.receipt.v1", base, value, result,
    result.unknownLabelCases > 0 || result.abstentionCases > 0 || cases.some(c => c.reviewDurationMs === null || c.resolutionDurationMs === null || c.latencyMs === null), {})
}

function rate(numerator: number, denominator: number) { return { numerator, denominator, value: denominator === 0 ? null : numerator / denominator } }
function summarize(values: (number | null)[]) {
  const observed = values.filter((v): v is number => v !== null).sort((a, b) => a - b), n = observed.length
  return { observedCount: n, unknownCount: values.length - n, minimum: n ? observed[0]! : null,
    median: n ? n % 2 ? observed[(n - 1) / 2]! : (observed[n / 2 - 1]! + observed[n / 2]!) / 2 : null,
    p95: n ? observed[Math.ceil(n * 0.95) - 1]! : null, maximum: n ? observed[n - 1]! : null, total: n ? observed.reduce((a, b) => a + b, 0) : null }
}
function refuse(message: string): never { throw new FoundationError("shipment-exception-evaluation-invalid", message) }
