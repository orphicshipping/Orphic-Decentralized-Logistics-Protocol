import { FoundationError, hashCanonical } from "../foundation/canonical"

export const RUN_STOP_REASONS = ["COMPLETED", "RUN_LIMIT_REACHED", "RUN_BUDGET_SPENT", "DEADLINE_REACHED", "FAILED"] as const
export type RunStopReason = (typeof RUN_STOP_REASONS)[number]

export function evaluateRunCompletion(input: {
  runId: string
  expectedConfigDigest: string
  actualConfig: unknown
  eligibleItems: number
  processedItems: number
  stopReason: RunStopReason
  startedAt: string
  stoppedAt: string
}) {
  if (!input.runId || !/^[a-f0-9]{64}$/i.test(input.expectedConfigDigest) || !Number.isSafeInteger(input.eligibleItems) || input.eligibleItems < 0 || !Number.isSafeInteger(input.processedItems) || input.processedItems < 0 || input.processedItems > input.eligibleItems || !RUN_STOP_REASONS.includes(input.stopReason) || !Number.isFinite(Date.parse(input.startedAt)) || !Number.isFinite(Date.parse(input.stoppedAt)) || Date.parse(input.stoppedAt) < Date.parse(input.startedAt)) {
    throw new FoundationError("run-completion", "A run completion receipt requires valid bounds, times, reason, and configuration binding.")
  }
  const actualConfigDigest = hashCanonical(input.actualConfig)
  const configMatched = actualConfigDigest.toLowerCase() === input.expectedConfigDigest.toLowerCase()
  const remainingItems = input.eligibleItems - input.processedItems
  const complete = input.stopReason === "COMPLETED" && remainingItems === 0 && configMatched
  const falseReadyReasons = [
    ...(input.stopReason !== "COMPLETED" ? [`stop:${input.stopReason}`] : []),
    ...(remainingItems > 0 ? [`remaining:${remainingItems}`] : []),
    ...(!configMatched ? ["configuration-digest-mismatch"] : []),
  ]
  const base = { contract: "acquisition.run-completion.v1" as const, ...input, actualConfigDigest, configMatched, remainingItems, readiness: complete ? "READY" as const : "NOT_READY" as const, falseReadyReasons }
  return { ...base, digest: hashCanonical(base) }
}
