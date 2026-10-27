import assert from "node:assert/strict"
import test from "node:test"

import { addMoney, money, subtractMoney } from "../src/logistics/money"
import { blankCharges, planEnquiry, WORKED_ENQUIRY } from "../src/logistics/workflow"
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
  assert.equal(reconciled.margins.realized.amount.amount, "600")
  assert.equal(reconciled.booking.completedShipment, false)
})

test("money keeps precision and refuses a silent currency mix", () => {
  assert.equal(addMoney(money("10.5", "USD"), money("0.25", "USD")).amount, "10.75")
  assert.equal(subtractMoney(money("2400", "USD"), money("1800", "USD")).amount, "600")
  assert.equal(subtractMoney(money("2400", "USD"), money(null, "USD")).presence, "missing")
  assert.throws(() => addMoney(money("1", "USD"), money("1", "EUR")), (error: unknown) => isFoundationError(error) && error.code === "money")
})
