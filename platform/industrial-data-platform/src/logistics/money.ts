import { FoundationError } from "../foundation/canonical"

/**
 * Decimal money. Missing amounts stay missing. A different currency is not added.
 */

export type FxProvenance = { rate: string; asOf: string; source: string }

export type Money = {
  amount: string | null
  currency: string | null
  precision: 4
  fx: FxProvenance | null
  presence: "present" | "missing"
}

const SCALED = BigInt(10000)
const ZERO = BigInt(0)

export function money(amount: string | null, currency: string | null, fx: FxProvenance | null = null): Money {
  if (amount == null || amount.trim() === "" || !currency) {
    return { amount: null, currency, precision: 4, fx, presence: "missing" }
  }
  if (!/^-?\d+(\.\d{1,4})?$/.test(amount)) {
    throw new FoundationError("money", "An amount is a decimal with at most four places.")
  }
  return { amount: normalize(amount), currency, precision: 4, fx, presence: "present" }
}

export function addMoney(left: Money, right: Money): Money {
  if (left.presence !== "present" || right.presence !== "present" || left.amount == null || right.amount == null) {
    return money(null, left.currency ?? right.currency, null)
  }
  if (left.currency !== right.currency || left.fx || right.fx) {
    throw new FoundationError("money", "Amounts in different currencies need an FX provenance before they combine.")
  }
  return money(fromScaled(toScaled(left.amount) + toScaled(right.amount)), left.currency, null)
}

export function subtractMoney(left: Money, right: Money): Money {
  if (right.presence !== "present" || right.amount == null) return money(null, left.currency, null)
  const negative = right.amount.startsWith("-") ? right.amount.slice(1) : `-${right.amount}`
  return addMoney(left, money(negative, right.currency, right.fx))
}

function toScaled(amount: string): bigint {
  const negative = amount.startsWith("-")
  const [whole, fraction = ""] = amount.replace("-", "").split(".")
  const digits = BigInt(whole) * SCALED + BigInt(fraction.padEnd(4, "0"))
  return negative ? -digits : digits
}

function fromScaled(value: bigint): string {
  const negative = value < ZERO
  const absolute = negative ? -value : value
  const whole = absolute / SCALED
  const fraction = (absolute % SCALED).toString().padStart(4, "0").replace(/0+$/, "")
  return `${negative ? "-" : ""}${whole.toString()}${fraction ? `.${fraction}` : ""}`
}

function normalize(amount: string): string {
  return fromScaled(toScaled(amount))
}
