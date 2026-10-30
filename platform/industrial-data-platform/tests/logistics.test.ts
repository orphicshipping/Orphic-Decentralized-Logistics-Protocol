import assert from "node:assert/strict"
import test from "node:test"

import { addMoney, money, subtractMoney } from "../src/logistics/money"
import { blankCharges, planEnquiry, WORKED_ENQUIRY, type EnquiryActuals } from "../src/logistics/workflow"
import { isFoundationError } from "../src/foundation/canonical"

test("the worked enquiry keeps an incomplete all-in cost unknown and the booking a dry run", () => {
  const result = planEnquiry(WORKED_ENQUIRY)
  assert.equal(result.route.legs.map((leg) => leg.mode).join(","), "land,sea,land")
  assert.equal(result.route.scheduleConfirmed, false)
  assert.equal(result.margins.quoted.amount.presence, "missing")
  assert.equal(result.margins.quoted.amount.amount, null)
  assert.equal(result.margins.quoted.missing.includes("terminal-handling"), true)
  assert.equal(result.margins.quoted.missing.includes("taxes-duties:responsibility-unreviewed"), true)
  assert.equal(result.margins.accrued.missing.includes("accounting-definition"), true)
  assert.equal(result.margins.realized.missing.includes("reconciliation-open"), true)
  assert.equal(result.margins.cashSettlement, null)
  assert.equal(result.executable, false)
  assert.equal(result.booking.status, "dry-run")
  assert.equal(result.booking.completedShipment, false)
  assert.equal(result.approvals.find((item) => item.action === "book")?.approved, false)
  assert.equal(result.production, "NO-GO")
  assert.equal(result.ownership.secondJournal, false)
})

test("a complete company-cost basis yields a quoted margin and still does not complete the shipment", () => {
  const charges = blankCharges("USD").map((line) => {
    if (line.name === "taxes-duties") {
      return { ...line, responsibility: "customer" as const, recoverability: "pass-through" as const, presence: "present" as const, money: money("50", "USD") }
    }
    if (line.name === "freight") return line
    return { ...line, presence: "excluded" as const }
  })
  const result = planEnquiry({
    ...WORKED_ENQUIRY,
    charges,
    capacity: "confirmed",
    supplierConfirmation: "supplier-ref-illustration",
    accountingDefinition: null,
    reconciled: false,
  })
  assert.equal(result.margins.quoted.amount.amount, "600")
  assert.equal(result.margins.quoted.excludedPassThrough.includes("taxes-duties"), true)
  assert.equal(result.approvals.find((item) => item.action === "issue-quote")?.approved, true)
  assert.equal(result.executable, true)
  assert.equal(result.booking.completedShipment, false)
  assert.equal(result.booking.supplierConfirmation, "supplier-ref-illustration")
  assert.equal(result.booking.reason, "execution-not-authorized")
  const reconciled = planEnquiry({ ...WORKED_ENQUIRY, charges, capacity: "confirmed", reconciled: true, accountingDefinition: "definition-not-approved" })
  assert.equal(reconciled.margins.realized.amount.amount, null)
  assert.equal(reconciled.margins.realized.missing.includes("actuals-not-observed"), true)
  assert.equal(reconciled.margins.accrued.amount.amount, null)
  assert.equal(reconciled.booking.completedShipment, false)
})

function completedCharges(amount: string) {
  return blankCharges("USD").map(line => line.name === "freight"
    ? { ...line, money: money(amount, "USD"), evidence: "declared-carrier-invoice" }
    : { ...line, presence: "excluded" as const, evidence: "declared-final-charge-inventory" })
}
function observed<T>(value: T, ref: string) { return { presence: "observed" as const, value, sourceIds: [ref], uncertainty: null } }
function actuals(): EnquiryActuals {
  return { revenue: observed(money("2500", "USD"), "obs-actual-revenue"), charges: observed(completedCharges("2100"), "obs-actual-charges"), reconciliation: observed("reconciled" as const, "obs-reconciliation") }
}

test("explicit actual revenue and charges remain separate from quote and forecast, with their observation references retained", () => {
  const input = { ...WORKED_ENQUIRY, charges: completedCharges("1800"), actuals: actuals(), accountingDefinition: "declared-accrual-policy", reconciled: false }
  const before = structuredClone(input), result = planEnquiry(input)
  assert.equal(result.margins.quoted.amount.amount, "600")
  assert.equal(result.margins.expected.amount.amount, "600")
  assert.equal(result.margins.accrued.amount.amount, "400")
  assert.equal(result.margins.realized.amount.amount, "400")
  assert.deepEqual(result.actuals, input.actuals)
  assert.deepEqual(input, before)
  assert.equal(result.booking.status, "dry-run")
  assert.equal(result.booking.completedShipment, false)
  assert.equal(result.margins.cashSettlement, null)
  const changedQuote = planEnquiry({ ...input, sellAmount: "9000", charges: completedCharges("3") })
  assert.equal(changedQuote.margins.quoted.amount.amount, "8997")
  assert.equal(changedQuote.margins.realized.amount.amount, "400")
  if (result.actuals!.charges.presence === "observed") result.actuals!.charges.value[0]!.money.amount = "1"
  assert.deepEqual(input, before, "Returned actual basis must not alias the supplied observation claims.")
})

test("missing actual revenue, incomplete charge inventory and absent reconciliation stay missing even with the legacy flag", () => {
  const absent = { presence: "absent" as const, reason: "pending" as const, detail: "Awaiting actual evidence.", sourceIds: ["obs-pending-actuals"] }
  for (const field of ["revenue", "charges", "reconciliation"] as const) {
    const supplied = actuals(); supplied[field] = absent
    const result = planEnquiry({ ...WORKED_ENQUIRY, charges: completedCharges("1800"), actuals: supplied, reconciled: true, accountingDefinition: "declared-policy" })
    assert.equal(result.margins.realized.amount.amount, null)
    assert.ok(result.margins.realized.missing.length > 0)
  }
  const incomplete = actuals(); incomplete.charges = observed(completedCharges("2100").slice(0, 1), "obs-incomplete-invoice")
  const held = planEnquiry({ ...WORKED_ENQUIRY, actuals: incomplete, reconciled: true })
  assert.equal(held.margins.realized.amount.amount, null)
  assert.ok(held.margins.realized.missing.includes("terminal-handling"))
  const empty = actuals(); empty.charges = observed([], "obs-empty-invoice")
  assert.equal(planEnquiry({ ...WORKED_ENQUIRY, actuals: empty, reconciled: true }).margins.realized.amount.amount, null)
  const open = actuals(); open.reconciliation = observed("open", "obs-open-reconciliation")
  assert.equal(planEnquiry({ ...WORKED_ENQUIRY, actuals: open, reconciled: true }).margins.realized.amount.amount, null)
})

test("actual money preserves decimal precision, zero and currency boundaries while malformed evidence refuses", () => {
  const supplied = actuals(); supplied.revenue = observed(money("2100.0001", "USD"), "obs-actual-revenue")
  assert.equal(planEnquiry({ ...WORKED_ENQUIRY, actuals: supplied }).margins.realized.amount.amount, "0.0001")
  supplied.revenue = observed(money("2100", "USD"), "obs-actual-revenue")
  assert.equal(planEnquiry({ ...WORKED_ENQUIRY, actuals: supplied }).margins.realized.amount.amount, "0")
  supplied.revenue = observed(money("2500", "CAD"), "obs-actual-revenue")
  assert.throws(() => planEnquiry({ ...WORKED_ENQUIRY, actuals: supplied }), /currenc/i)
  const noRefs = actuals(); noRefs.revenue.sourceIds = []
  assert.throws(() => planEnquiry({ ...WORKED_ENQUIRY, actuals: noRefs }), /source/i)
  const duplicate = actuals()
  if (duplicate.charges.presence === "observed") duplicate.charges.value.push(duplicate.charges.value[0]!)
  assert.throws(() => planEnquiry({ ...WORKED_ENQUIRY, actuals: duplicate }), /charge|duplicate/i)
  const accessor = actuals(); let invoked = false
  Object.defineProperty(accessor, "revenue", { enumerable: true, get() { invoked = true; return observed(money("2500", "USD"), "obs-revenue") } })
  assert.throws(() => planEnquiry({ ...WORKED_ENQUIRY, actuals: accessor }), /accessor/i)
  assert.equal(invoked, false)
  const authority = { ...actuals(), executionAuthorized: true }
  assert.throws(() => planEnquiry({ ...WORKED_ENQUIRY, actuals: authority }), /schema/i)
})

test("money keeps precision and refuses a silent currency mix", () => {
  assert.equal(addMoney(money("10.5", "USD"), money("0.25", "USD")).amount, "10.75")
  assert.equal(subtractMoney(money("2400", "USD"), money("1800", "USD")).amount, "600")
  assert.equal(subtractMoney(money("2400", "USD"), money(null, "USD")).presence, "missing")
  assert.throws(() => addMoney(money("1", "USD"), money("1", "EUR")), (error: unknown) => isFoundationError(error) && error.code === "money")
})
