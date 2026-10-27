import { observe } from "./observation"
import { money, type OpportunityInput } from "./opportunity"
import { relate } from "./relate"

/** Operator-entered illustration. These rates are not a retained market extract. */

export const COPPER_CANDIDATE: OpportunityInput = {
  buy: money(8700, "USD/t"),
  sell: money(9000, "USD/t"),
  capacity: null,
  timing: null,
  terms: null,
  costs: [{ name: "ocean freight", amount: null, unit: "USD/t" }],
  acquisitions: [{ acquisitionId: "illustrated-spread", distributors: ["desk", "mirror"] }],
}

export const COPPER_READY: OpportunityInput = {
  buy: money(8700, "USD/t"),
  sell: money(9000, "USD/t"),
  capacity: "one lot named by the operator",
  timing: "laycan stated by the operator",
  terms: "operator-accepted scope, no redistribution of source fields",
  costs: [
    { name: "ocean freight", amount: 180, unit: "USD/t" },
    { name: "handling", amount: 40, unit: "USD/t" },
  ],
  acquisitions: [{ acquisitionId: "illustrated-spread", distributors: ["desk"] }],
}

export function copperObservations() {
  const freight = observe({
    id: "obs-freight",
    subject: "ocean freight",
    predicate: "quoted",
    value: 180,
    presence: "present",
    unit: "USD/t",
    acquisitionId: "illustrated-freight",
    distributors: ["desk"],
    digest: null,
    observationTime: null,
    observationScale: null,
    receiptTime: "2026-10-24T22:00:00.000Z",
    frame: null,
    uncertainty: "operator-entered illustration",
    assumptions: [],
  })
  return [freight]
}

export function copperFlow() {
  return relate({
    id: "flow-mine-plant",
    kind: "physical-flow",
    from: "mine gate",
    to: "plant",
    sourceIds: ["illustrated-scope"],
  })
}
