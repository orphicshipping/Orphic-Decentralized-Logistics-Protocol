import { FoundationError } from "../foundation/canonical"

export const COMMERCE_CONTRACT = "commerce.record.v1" as const

export const STORES = [
  "evidence",
  "operational",
  "relationship",
  "analytical",
  "decision",
] as const

export const ASSETS = [
  "demand-graph",
  "handling-constraints",
  "capacity-book",
  "interchange-performance",
  "shipment-economics",
  "disruption-recovery",
  "latent-state",
  "customer-memory",
] as const

export type Store = (typeof STORES)[number]
export type Asset = (typeof ASSETS)[number]

export type CommerceRecord = {
  contract: typeof COMMERCE_CONTRACT
  id: string
  workspaceId: string
  store: Store
  asset: Asset
  admission: "UNADMITTED"
  synthetic: boolean
  evidenceDigest: string | null
  body: Record<string, unknown>
}

const STORE_FOR: Record<Asset, Store> = {
  "demand-graph": "relationship",
  "handling-constraints": "evidence",
  "capacity-book": "operational",
  "interchange-performance": "analytical",
  "shipment-economics": "operational",
  "disruption-recovery": "analytical",
  "latent-state": "decision",
  "customer-memory": "operational",
}

export function validateCommerce(record: CommerceRecord): void {
  if (record.contract !== COMMERCE_CONTRACT || record.admission !== "UNADMITTED") {
    throw new FoundationError("commerce", "A commerce record stays unadmitted on this contract.")
  }
  if (STORE_FOR[record.asset] !== record.store) {
    throw new FoundationError("commerce", `${record.asset} belongs in the ${STORE_FOR[record.asset]} responsibility, not ${record.store}.`)
  }
  const body = record.body
  if (record.asset === "demand-graph") {
    if (body.standing !== "confirmed" && body.standing !== "inferred") {
      throw new FoundationError("commerce", "A dependency is confirmed or inferred.")
    }
    if (body.standing === "inferred" && body.usedAsConfirmed === true) {
      throw new FoundationError("commerce", "An inferred dependency is not a confirmed one.")
    }
  }
  if (record.asset === "handling-constraints") {
    const properties = body.properties as Record<string, { presence?: string; value?: unknown }> | undefined
    for (const [name, property] of Object.entries(properties ?? {})) {
      if (property.presence === "UNKNOWN" && property.value != null) {
        throw new FoundationError("commerce", `${name} is unknown. It is not given a value.`)
      }
    }
  }
  if (record.asset === "capacity-book") {
    if (body.existenceImpliesBookable === true) {
      throw new FoundationError("commerce", "An asset that exists is not bookable space.")
    }
    const state = body.state
    if (state !== "theoretical" && state !== "offered" && state !== "reserved" && state !== "delivered") {
      throw new FoundationError("commerce", "Capacity is theoretical, offered, reserved, or delivered.")
    }
  }
  if (record.asset === "interchange-performance") {
    if (body.scope === "universal") {
      throw new FoundationError("commerce", "Facility performance is not one universal average.")
    }
  }
  if (record.asset === "shipment-economics") {
    if (body.stage !== "invoiced" && body.realizedMargin != null) {
      throw new FoundationError("commerce", "Margin is realized only on an invoice. A quote is not earnings.")
    }
    if (body.stage === "invoiced" && body.realizedMargin != null) {
      const price = body.priceUsd
      const cost = body.costUsd
      if (typeof price !== "number" || typeof cost !== "number" || !Number.isFinite(price) || !Number.isFinite(cost)) {
        throw new FoundationError("commerce", "An invoiced margin is price minus cost. Both amounts must be stated.")
      }
      if (body.realizedMargin !== price - cost) {
        throw new FoundationError("commerce", "The margin does not equal the stated price minus the stated cost.")
      }
      if (body.observed === true) {
        throw new FoundationError("commerce", "A synthetic invoice is not an observed customer-book margin.")
      }
      if (body.marginIncludesOtherCosts === true) {
        throw new FoundationError("commerce", "Freight, handling, currency, claims and adjustments are not included in the stated price minus cost.")
      }
      for (const name of ["freight", "handling", "currency", "claims", "adjustments"] as const) {
        const component = body[name] as { presence?: string; value?: unknown } | undefined
        if (component?.presence === "UNKNOWN" && component.value != null) {
          throw new FoundationError("commerce", `${name} is unknown. It is not given a value.`)
        }
      }
    }
  }
  if (record.asset === "disruption-recovery") {
    const alternatives = (body.alternatives as { chosen?: boolean; outcome?: unknown }[]) ?? []
    for (const alternative of alternatives) {
      if (alternative.chosen === false && alternative.outcome != null) {
        throw new FoundationError("commerce", "An unchosen alternative has no observed outcome.")
      }
    }
    if (body.causalClaim === true) {
      throw new FoundationError("commerce", "Preceding an improvement does not establish that the intervention caused it.")
    }
  }
  if (record.asset === "latent-state") {
    if (body.uncertainty == null) {
      throw new FoundationError("commerce", "A hidden-state estimate must carry its uncertainty.")
    }
    if (body.beatsBaseline === true && body.heldOut !== true) {
      throw new FoundationError("commerce", "A model beats a baseline only on held-out decisions.")
    }
  }
  if (record.asset === "customer-memory") {
    const lateness = body.lateness as { presence?: string; cost?: unknown } | undefined
    if (lateness?.presence === "UNKNOWN" && lateness.cost != null) {
      throw new FoundationError("commerce", "The cost of lateness is unknown. It is not filled in.")
    }
  }
}

export const MEASURES = [
  "realized-margin-after-exceptions",
  "quote-conversion",
  "service-reliability",
  "repeat-business",
  "forecast-calibration",
] as const
