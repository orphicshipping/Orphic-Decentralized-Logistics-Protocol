"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { money } from "@/logistics/money"
import { planEnquiry, withCharge, WORKED_ENQUIRY, type Enquiry, type FreightWorkflow } from "@/logistics/workflow"

export function OperationsDesk() {
  const [sell, setSell] = useState(WORKED_ENQUIRY.sellAmount ?? "")
  const [freight, setFreight] = useState("1800")
  const [handling, setHandling] = useState("")
  const [taxesPassThrough, setTaxesPassThrough] = useState(false)
  const [capacityConfirmed, setCapacityConfirmed] = useState(false)
  const [supplierReference, setSupplierReference] = useState("")
  const [result, setResult] = useState<FreightWorkflow>(() => planEnquiry(WORKED_ENQUIRY))

  function enquiry(): Enquiry {
    let next: Enquiry = { ...WORKED_ENQUIRY, sellAmount: sell, charges: WORKED_ENQUIRY.charges.map((line) => ({ ...line })) }
    next = withCharge(next, "freight", { money: money(freight || null, "USD"), presence: freight ? "present" : "missing" })
    next = withCharge(next, "terminal-handling", handling
      ? { money: money(handling, "USD"), presence: "present", responsibility: "company", recoverability: "company-cost" }
      : { money: money(null, "USD"), presence: "missing" })
    for (const name of ["fuel", "security", "accessorial", "storage", "demurrage", "detention", "insurance", "cancellation", "claims", "fx", "financing"] as const) {
      next = withCharge(next, name, { presence: "excluded", money: money(null, "USD") })
    }
    next = taxesPassThrough
      ? withCharge(next, "taxes-duties", { responsibility: "customer", recoverability: "pass-through", presence: "present", money: money("50", "USD") })
      : withCharge(next, "taxes-duties", { responsibility: "unassigned", recoverability: "unreviewed", presence: "missing", money: money(null, "USD") })
    next.capacity = capacityConfirmed ? "confirmed" : "unknown"
    next.supplierConfirmation = supplierReference.trim() || null
    return next
  }

  return (
    <form className="grid gap-3 text-sm" onSubmit={(event) => { event.preventDefault(); setResult(planEnquiry(enquiry())) }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">Sell quote, USD<Input value={sell} onChange={(event) => setSell(event.target.value)} /></label>
        <label className="grid gap-1">Buy freight, USD<Input value={freight} onChange={(event) => setFreight(event.target.value)} /></label>
        <label className="grid gap-1">Terminal handling, USD. Blank means missing.<Input value={handling} onChange={(event) => setHandling(event.target.value)} /></label>
        <label className="grid gap-1">Supplier confirmation reference<Input value={supplierReference} onChange={(event) => setSupplierReference(event.target.value)} /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Plan the enquiry</Button>
        <Button type="button" variant={taxesPassThrough ? "default" : "outline"} onClick={() => setTaxesPassThrough((value) => !value)}>Taxes are a customer pass-through</Button>
        <Button type="button" variant={capacityConfirmed ? "default" : "outline"} onClick={() => setCapacityConfirmed((value) => !value)}>Capacity confirmed</Button>
      </div>
      <p>Planning marks unnamed company charges as excluded. A blank handling amount stays missing. Taxes stay unreviewed until marked as a customer pass-through.</p>
      <dl className="grid gap-1 border px-3 py-2">
        <div>Route {result.route.legs.map((leg) => leg.mode).join(" → ") || "incomplete"}. Schedule confirmed: no.</div>
        <div>Executable {result.executable ? "yes" : "no"}. Open: {result.reasons.join(", ") || "none"}.</div>
        <div>Quoted margin {show(result.margins.quoted)}. Missing {result.margins.quoted.missing.join(", ") || "none"}.</div>
        <div>Expected margin {show(result.margins.expected)}. Assumption: {result.margins.expected.assumptions.join(" ")}</div>
        <div>Accrued margin {show(result.margins.accrued)}. Realized margin {show(result.margins.realized)}. Cash settlement is separate and unset.</div>
        <div>Quote approval {result.approvals[0]?.approved ? "yes" : "no"}. Booking {result.booking.status}. Completed shipment: no. {result.booking.reason}.</div>
        {result.exception && <div>Exception: {result.exception.note}</div>}
      </dl>
    </form>
  )
}

function show(view: FreightWorkflow["margins"]["quoted"]): string {
  return view.amount.presence === "present" && view.amount.amount ? `${view.amount.amount} ${view.amount.currency}` : "unknown"
}
