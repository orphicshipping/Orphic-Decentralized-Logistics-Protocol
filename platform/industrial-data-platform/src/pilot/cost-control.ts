import { FoundationError } from "../foundation/canonical"
import type { RegisteredTransformation, RuntimeKind } from "../scaling/contracts"

export type RuntimeRate = { cpuMicrousdPerSecond: number; memoryMicrousdPerGiBSecond: number; fixedMicrousd: number }

export const PILOT_RUNTIME_RATES: Record<RuntimeKind, RuntimeRate> = {
  node: { cpuMicrousdPerSecond: 18, memoryMicrousdPerGiBSecond: 3, fixedMicrousd: 2 },
  python: { cpuMicrousdPerSecond: 20, memoryMicrousdPerGiBSecond: 3, fixedMicrousd: 3 },
  rust: { cpuMicrousdPerSecond: 16, memoryMicrousdPerGiBSecond: 2, fixedMicrousd: 2 },
  julia: { cpuMicrousdPerSecond: 24, memoryMicrousdPerGiBSecond: 4, fixedMicrousd: 5 },
}

export function estimateMaximumCostMicrousd(spec: RegisteredTransformation, rate = PILOT_RUNTIME_RATES[spec.runtime]): number {
  const seconds = spec.resources.timeoutMs / 1000
  const cpu = (spec.resources.cpuMillis / 1000) * seconds * rate.cpuMicrousdPerSecond
  const memory = (spec.resources.memoryMiB / 1024) * seconds * rate.memoryMicrousdPerGiBSecond
  return Math.max(1, Math.ceil(rate.fixedMicrousd + cpu + memory))
}

export function authorizeEstimatedCost(input: { estimatedMicrousd: number; spentMicrousd: number; reservedMicrousd: number; monthlyLimitMicrousd: number }): void {
  for (const value of Object.values(input)) if (!Number.isInteger(value) || value < 0) throw new FoundationError("cost-control", "Cost controls require non-negative integer micro-USD values.")
  if (input.monthlyLimitMicrousd < 1 || input.spentMicrousd + input.reservedMicrousd + input.estimatedMicrousd > input.monthlyLimitMicrousd) {
    throw new FoundationError("cost-budget", "The tenant pilot budget cannot reserve this job.", 429)
  }
}
