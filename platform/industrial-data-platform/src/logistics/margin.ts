import { addMoney, money, subtractMoney, type Money } from "./money"
import type { ChargeLine } from "./model"

/**
 * Four margin views. Invoice price minus one cost is not a realized margin.
 * A pass-through charge is not counted twice. An unknown company cost is not zero.
 */

export type MarginView = {
  name: "quoted" | "expected" | "accrued" | "realized"
  amount: Money
  missing: string[]
  assumptions: string[]
  included: string[]
  excludedPassThrough: string[]
}

export function companyCost(lines: ChargeLine[], currency: string): { total: Money; missing: string[]; included: string[]; passThrough: string[] } {
  const missing: string[] = []
  const included: string[] = []
  const passThrough: string[] = []
  let total: Money = { amount: "0", currency, precision: 4, fx: null, presence: "present" }
  let blocked = false
  for (const line of lines) {
    if (line.recoverability === "pass-through") {
      passThrough.push(line.name)
      continue
    }
    if (line.presence === "excluded") {
      included.push(`${line.name}:excluded`)
      continue
    }
    if (line.recoverability === "unreviewed" || line.responsibility === "unassigned") {
      missing.push(`${line.name}:responsibility-unreviewed`)
      blocked = true
      continue
    }
    if (line.responsibility !== "company" || line.recoverability !== "company-cost") continue
    if (line.presence !== "present" || line.money.presence !== "present") {
      missing.push(line.name)
      blocked = true
      continue
    }
    total = addMoney(total, line.money)
    included.push(line.name)
  }
  if (blocked) total = money(null, currency)
  return { total, missing, included, passThrough }
}

export function marginViews(input: {
  sell: Money
  knownAtQuote: ChargeLine[]
  forecast: ChargeLine[]
  actual: ChargeLine[]
  assumptions: string[]
  accountingDefinition: string | null
  reconciled: boolean
}): { quoted: MarginView; expected: MarginView; accrued: MarginView; realized: MarginView; cashSettlement: null } {
  const currency = input.sell.currency ?? "USD"
  const quotedCost = companyCost(input.knownAtQuote, currency)
  const forecastCost = companyCost(input.forecast, currency)
  const actualCost = companyCost(input.actual, currency)
  return {
    quoted: view("quoted", input.sell, quotedCost, input.assumptions),
    expected: view("expected", input.sell, forecastCost, input.assumptions),
    accrued: input.accountingDefinition
      ? view("accrued", input.sell, actualCost, [`accounting:${input.accountingDefinition}`])
      : { name: "accrued", amount: { amount: null, currency, precision: 4, fx: null, presence: "missing" }, missing: ["accounting-definition"], assumptions: [], included: [], excludedPassThrough: [] },
    realized: input.reconciled
      ? view("realized", input.sell, actualCost, ["finalized actuals"])
      : { name: "realized", amount: { amount: null, currency, precision: 4, fx: null, presence: "missing" }, missing: ["reconciliation-open"], assumptions: [], included: [], excludedPassThrough: actualCost.passThrough },
    cashSettlement: null,
  }
}

function view(name: MarginView["name"], sell: Money, cost: ReturnType<typeof companyCost>, assumptions: string[]): MarginView {
  return {
    name,
    amount: cost.missing.length ? { amount: null, currency: sell.currency, precision: 4, fx: null, presence: "missing" } : subtractMoney(sell, cost.total),
    missing: cost.missing,
    assumptions,
    included: cost.included,
    excludedPassThrough: cost.passThrough,
  }
}
