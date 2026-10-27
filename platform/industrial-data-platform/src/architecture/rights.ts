import { INVENTORY } from "../platform/inventory"

export type Operation = "INGEST" | "DERIVE" | "RETRIEVE" | "REDISTRIBUTE" | "ADMIT" | "MODEL_TRAINING" | "TRADING"
export type Audience = "INTERNAL" | "CUSTOMER"
export type UseDecision = "ALLOWED" | "APPROVAL_REQUIRED" | "DENIED"

export type UseResult = {
  decision: UseDecision
  reasons: string[]
}

/**
 * Assumption: an attribution license does not open a customer feed.
 * This profile has no delivery contract, so customer audience stays denied.
 */
export function evaluateUse(sourceId: string, operation: Operation, audience: Audience): UseResult {
  if (operation === "ADMIT") {
    return {
      decision: "DENIED",
      reasons: ["The admission authority is absent. A local fixture admit is a different act."],
    }
  }
  if (operation === "MODEL_TRAINING" || operation === "TRADING") {
    return { decision: "DENIED", reasons: [`${operation} is outside this mandate.`] }
  }
  if (audience === "CUSTOMER" || operation === "REDISTRIBUTE") {
    return {
      decision: "DENIED",
      reasons: ["No customer delivery contract exists. Attribution does not open redistribution."],
    }
  }
  const source = INVENTORY.find((item) => item.id === sourceId)
  if (!source) {
    return { decision: "DENIED", reasons: [`${sourceId} is not in the tracked inventory.`] }
  }
  if (source.status === "blocked") {
    return { decision: "DENIED", reasons: [source.blocker ?? "Blocked."] }
  }
  if (operation === "INGEST" || operation === "DERIVE" || operation === "RETRIEVE") {
    return {
      decision: "ALLOWED",
      reasons: [
        "Bounded internal qualification only.",
        "This is not a production connection.",
        source.redistribution === "NOT_GRANTED"
          ? "Redistribution is not granted."
          : "Redistribution still requires attribution and a delivery contract that is not present.",
      ],
    }
  }
  return { decision: "DENIED", reasons: ["The operation is not in the closed set."] }
}
