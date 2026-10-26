"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { applyEvidence, decisionAt, LATER_REOPENING, openingChain, type Chain } from "@/flow/chain"

export function FlowDesk({ initial }: { initial: Chain }) {
  const [chain, setChain] = useState(initial)
  const [notice, setNotice] = useState("Version 1 is what was known at 24 Oct 2026, 6:00 PM ET. The direct terminal path is excluded. The flow is inferred, not a shipment.")
  const current = chain.versions[chain.versions.length - 1]
  const first = decisionAt(chain, 1)

  return (
    <div className="grid gap-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => {
          const next = applyEvidence(chain, LATER_REOPENING)
          setChain(next)
          setNotice(next.duplicate ? "That report is already retained. It is not a second physical event." : "Version 2 records the later reopening. Version 1 still shows the exclusion that was known at decision time.")
        }}>Record the later terminal report</Button>
      </div>
      <p>{notice}</p>
      <section className="grid gap-2 border px-3 py-2">
        <h2 className="font-medium">Current view, version {current.version}</h2>
        <p>{current.opportunity.why}</p>
        <p>{current.opportunity.whyNow}</p>
        <p>Demand {current.flow.status}. Shipment requirement: {current.flow.shipmentRequirement ? "yes" : "no"}. Contribution {current.opportunity.contribution ?? "unknown"}.</p>
        <p>Firm inputs: {current.opportunity.firm.length ? current.opportunity.firm.join(", ") : "none"}. Uncertain: {current.opportunity.uncertain.join(", ")}.</p>
        <p>Next action: {current.opportunity.nextAction}</p>
        <ul className="grid gap-1">
          {current.routes.map((route) => (
            <li key={route.id}>{route.label}: {route.excluded ? `excluded, ${route.reason}` : "open"}</li>
          ))}
        </ul>
      </section>
      <section className="grid gap-1 border px-3 py-2">
        <h2 className="font-medium">Decision retained at version {first.version}</h2>
        <p>{first.whyNow}</p>
        <p>Knowledge time {first.knowledgeTime}. Direct route {first.routes[0]?.excluded ? "excluded" : "open"}.</p>
      </section>
    </div>
  )
}
