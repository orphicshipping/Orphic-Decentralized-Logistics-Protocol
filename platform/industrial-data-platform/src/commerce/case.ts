import { compareHeldOut } from "./held-out"
import type { CommerceRecord } from "./validate"
import { COMMERCE_CONTRACT } from "./validate"

/**
 * Synthetic cross-mode illustration. Not retained history and not a customer book.
 * A delayed ocean leg, a stated quote, an invoice whose margin is price minus cost,
 * and a held-out comparison that is computed rather than declared.
 */

const DIGEST = "sha256:" + "ab".repeat(32)

function record(
  id: string,
  workspaceId: string,
  store: CommerceRecord["store"],
  asset: CommerceRecord["asset"],
  body: Record<string, unknown>,
): CommerceRecord {
  return {
    contract: COMMERCE_CONTRACT,
    id,
    workspaceId,
    store,
    asset,
    admission: "UNADMITTED",
    synthetic: true,
    evidenceDigest: DIGEST,
    body,
  }
}

function heldOutBody(): Record<string, unknown> {
  const comparison = compareHeldOut({
    modelVersion: "fixture-model.v1",
    baselineVersion: "fixture-baseline.v0",
    training: [
      { id: "t1", actual: 10, model: 10, baseline: 8 },
      { id: "t2", actual: 12, model: 11, baseline: 9 },
    ],
    heldOut: [
      { id: "h1", actual: 9, model: 9, baseline: 6 },
      { id: "h2", actual: 11, model: 12, baseline: 7 },
    ],
  })
  return {
    state: "connection-risk",
    uncertainty: comparison.uncertainty,
    modelVersion: comparison.modelVersion,
    heldOut: comparison.heldOut,
    beatsBaseline: comparison.beatsBaseline,
    modelMae: comparison.modelMae,
    baselineMae: comparison.baselineMae,
    evidenceAt: "2026-10-18T12:00:00Z",
    syntheticComparison: true,
  }
}

export function harborWindowCase(workspaceId: string): CommerceRecord[] {
  return [
    record("demand-mill-resin", workspaceId, "relationship", "demand-graph", {
      from: "fixture-supplier",
      to: "fixture-mill",
      standing: "inferred",
      usedAsConfirmed: false,
      learnedAt: "2026-10-01",
      validDuring: "2026-10",
    }),
    record("goods-resin", workspaceId, "evidence", "handling-constraints", {
      commodity: "resin",
      properties: {
        mass: { presence: "PRESENT", value: "18000 kg" },
        temperature: { presence: "UNKNOWN", value: null },
        stackability: { presence: "UNKNOWN", value: null },
      },
    }),
    record("capacity-vessel", workspaceId, "operational", "capacity-book", {
      asset: "fixture-vessel",
      state: "theoretical",
      existenceImpliesBookable: false,
    }),
    record("capacity-offered", workspaceId, "operational", "capacity-book", {
      asset: "fixture-ocean-booking",
      state: "offered",
      existenceImpliesBookable: false,
      expires: "2026-10-20T18:00:00Z",
    }),
    record("dwell-terminal", workspaceId, "analytical", "interchange-performance", {
      facility: "fixture-terminal",
      scope: "facility-week-dry-cargo",
      dwellHours: { p50: 36, p90: 70 },
    }),
    record("quote-rejected", workspaceId, "operational", "shipment-economics", {
      stage: "rejected-quote",
      realizedMargin: null,
    }),
    record("quote-offered", workspaceId, "operational", "shipment-economics", {
      stage: "quote",
      priceUsd: 12000,
      realizedMargin: null,
      observed: false,
    }),
    record("invoice-resin", workspaceId, "operational", "shipment-economics", {
      stage: "invoiced",
      priceUsd: 12000,
      costUsd: 9000,
      realizedMargin: 12000 - 9000,
      observed: false,
      formula: "priceUsd - costUsd",
      marginIncludesOtherCosts: false,
      freight: { presence: "UNKNOWN", value: null },
      handling: { presence: "UNKNOWN", value: null },
      currency: { presence: "UNKNOWN", value: null },
      claims: { presence: "UNKNOWN", value: null },
      adjustments: { presence: "UNKNOWN", value: null },
    }),
    record("recovery-wait", workspaceId, "analytical", "disruption-recovery", {
      before: "ocean ETA after receiving window",
      alternatives: [
        { id: "wait", chosen: true, outcome: "missed-window" },
        { id: "partial-air", chosen: false, outcome: null },
      ],
      causalClaim: false,
    }),
    record("latent-readiness", workspaceId, "decision", "latent-state", {
      state: "connection-risk",
      uncertainty: "wide",
      modelVersion: "baseline.v0",
      heldOut: false,
      beatsBaseline: false,
      evidenceAt: "2026-10-18T12:00:00Z",
    }),
    record("latent-held-out", workspaceId, "decision", "latent-state", heldOutBody()),
    record("customer-window", workspaceId, "operational", "customer-memory", {
      receiving: "weekday window",
      substitution: { presence: "UNKNOWN", value: null },
      lateness: { presence: "UNKNOWN", cost: null },
    }),
  ]
}
