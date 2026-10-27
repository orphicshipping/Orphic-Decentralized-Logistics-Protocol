"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { COPPER_CANDIDATE } from "@/decision/example"
import { deriveEstimate, observe } from "@/decision/observation"
import { money } from "@/decision/opportunity"
import { bookCase, exceptCase, monitorCase, openCase, quoteCase, reconcileCase, type DecisionCase } from "@/decision/workflow"

function amount(value: string): number | null {
  if (!value.trim()) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function DecisionDesk() {
  const [buy, setBuy] = useState(String(COPPER_CANDIDATE.buy.amount ?? ""))
  const [sell, setSell] = useState(String(COPPER_CANDIDATE.sell.amount ?? ""))
  const [unit, setUnit] = useState(COPPER_CANDIDATE.buy.unit ?? "USD/t")
  const [capacity, setCapacity] = useState("")
  const [timing, setTiming] = useState("")
  const [terms, setTerms] = useState("")
  const [freight, setFreight] = useState("")
  const [handling, setHandling] = useState("")
  const [decision, setDecision] = useState<DecisionCase>(() => openCase("copper-worked", COPPER_CANDIDATE, []))
  const [notice, setNotice] = useState("The 300 spread is a candidate. Freight, capacity, timing, and terms are open. The mirror is not a second source.")

  function assess() {
    const freightAmount = amount(freight)
    const handlingAmount = amount(handling)
    const next = openCase("copper-worked", {
      buy: money(amount(buy), unit),
      sell: money(amount(sell), unit),
      capacity: capacity.trim() || null,
      timing: timing.trim() || null,
      terms: terms.trim() || null,
      costs: (freight.trim() || handling.trim())
        ? [
            { name: "ocean freight", amount: freightAmount, unit },
            { name: "handling", amount: handlingAmount, unit },
          ]
        : [{ name: "ocean freight", amount: null, unit }],
      acquisitions: [{ acquisitionId: "illustrated-spread", distributors: ["desk", "mirror"] }],
    }, decision.observations)
    setDecision({ ...next, quoteId: null, bookingId: null, events: [], exceptions: [], reconciliation: null })
    setNotice(next.opportunity.executable ? "The gates are complete. The quote can be booked as a local demonstration. Production stays NO-GO." : `Still a candidate: ${next.opportunity.reasons.join(", ")}.`)
  }

  function run(action: () => DecisionCase, success: string) {
    try {
      setDecision(action())
      setNotice(success)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The step was refused.")
    }
  }

  return (
    <form className="grid gap-3 text-sm" onSubmit={(event) => { event.preventDefault(); assess() }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Buy" value={buy} onChange={setBuy} />
        <Field label="Sell" value={sell} onChange={setSell} />
        <Field label="Unit" value={unit} onChange={setUnit} />
        <Field label="Capacity" value={capacity} onChange={setCapacity} />
        <Field label="Timing" value={timing} onChange={setTiming} />
        <Field label="Terms" value={terms} onChange={setTerms} />
        <Field label="Ocean freight" value={freight} onChange={setFreight} />
        <Field label="Handling" value={handling} onChange={setHandling} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Assess the spread</Button>
        <Button type="button" variant="outline" onClick={() => run(() => quoteCase(decision), "Quote drafted. The spread is still not a booking.")}>Quote</Button>
        <Button type="button" variant="outline" onClick={() => run(() => bookCase(decision), "Booking recorded locally. It is unadmitted and production stays NO-GO.")}>Approve booking</Button>
        <Button type="button" variant="outline" onClick={() => run(() => monitorCase(decision, { status: "at load port", at: "2026-10-24T22:00:00.000Z", scale: "UTC" }), "Monitoring event kept with its receipt time.")}>Record position</Button>
        <Button type="button" variant="outline" onClick={() => {
          const source = observe({
            id: "obs-freight",
            subject: "ocean freight",
            predicate: "quoted",
            value: amount(freight) ?? 180,
            presence: "present",
            unit,
            acquisitionId: "illustrated-freight",
            distributors: ["desk"],
            digest: null,
            observationTime: null,
            observationScale: null,
            receiptTime: "2026-10-24T22:00:00.000Z",
            frame: null,
            uncertainty: "operator-entered",
          })
          const estimate = deriveEstimate(source, { id: "est-freight", value: source.value, assumptions: ["operator quote held beside the later invoice"], uncertainty: "illustration" })
          const withRows = { ...decision, observations: [source, estimate] }
          run(() => exceptCase(withRows, { observationId: source.id, note: "quoted freight and a later invoice are both kept" }), "Exception cites the freight observation. The estimate does not replace it.")
        }}>Raise exception</Button>
        <Button type="button" variant="outline" onClick={() => run(() => reconcileCase({ ...decision, observations: decision.observations }, { estimated: 180, observed: amount(freight) ?? 200, unit }), "Estimated and observed freight both remain. Variance is observed minus estimated.")}>Reconcile cost</Button>
      </div>
      <p>{notice}</p>
      <dl className="grid gap-1 border px-3 py-2">
        <div>Stage {decision.stage}. Spread {decision.opportunity.spread ?? "unknown"} {decision.opportunity.unit ?? ""}. Margin {decision.opportunity.margin ?? "unknown"}.</div>
        <div>Executable {decision.opportunity.executable ? "yes" : "no"}. Independent sources {decision.opportunity.independentSources}. Production {decision.production}. Admission {decision.admission}.</div>
        <div>Open: {decision.opportunity.reasons.join(", ") || "none"}.</div>
        {decision.quoteId && <div>Quote {decision.quoteId}.</div>}
        {decision.bookingId && <div>Booking {decision.bookingId}.</div>}
        {decision.events.map((event, index) => <div key={index}>{event.status} · {event.stamp.value} {event.stamp.scale}</div>)}
        {decision.reconciliation && <div>Estimated {decision.reconciliation.estimated}, observed {decision.reconciliation.observed}, variance {decision.reconciliation.variance} {decision.reconciliation.unit}.</div>}
      </dl>
    </form>
  )
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="grid gap-1">
      {label}
      <Input value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}
