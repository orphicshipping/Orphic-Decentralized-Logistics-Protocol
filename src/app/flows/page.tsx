import { FlowDesk } from "@/components/flow-desk"
import { openingChain } from "@/flow/chain"
import { GEOAI_PIN, reviewChainClaims } from "@/geoai/claim-gate"
import { comparable } from "@/flow/hypothesis"
import { assignFacility } from "@/flow/spine"

export const dynamic = "force-dynamic"

export default function FlowsPage() {
  const chain = openingChain()
  const current = chain.versions[0]
  const otherLane = { ...current.lane, id: "lane-box", offerUnit: "USD/container" }
  const comparison = comparable(current.lane, otherLane)
  const region = assignFacility(current.flow.origin, "place-plant")
  const stops = reviewChainClaims(chain)
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Intelligence, planning, operations</p>
        <h1 className="font-heading text-3xl tracking-tight">From a procurement signal to a forwarding offer</h1>
        <p className="text-sm">
          An illustrated award and a facility update become an inferred flow from a supply region to an inland plant.
          The region is not assigned to a facility. A terminal restriction and a weather forecast exclude one route.
          The alternative offer expires 27 Oct 2026, 8:00 PM ET. Expected contribution stays unknown while handling is missing.
          This is not a discovered customer order. Production release stays NO-GO.
        </p>
      </header>
      <section className="grid gap-1 border px-3 py-2 text-sm">
        <p>Identity of the producer stays unresolved. A per-tonne offer and a per-container offer are not comparable: {comparison.reason}.</p>
        <p>Origin grain {current.flow.origin.grain}. Facility assignment: {region.reason}.</p>
        <p>Relationship {current.relations[0]?.type} is {current.relations[0]?.status}. Event time of the award is {current.observations[0]?.eventTime}; the desk could know it at {current.observations[0]?.knowledgeTime}.</p>
        <p>
          Claim stops follow the method in {GEOAI_PIN.repository} at {GEOAI_PIN.commit.slice(0, 12)}. The skills are not installed.
          Their published behavior gate is {GEOAI_PIN.behavior.casesMeetingEveryCriterion} cases and {GEOAI_PIN.behavior.criticalFailures} critical failures, against 85% and 2%. That gate is open, and those figures are not this desk&apos;s qualification.
        </p>
        <ul className="grid gap-1">
          {stops.map((item) => (
            <li key={item.skill}>{item.skill}: {item.reason}</li>
          ))}
        </ul>
      </section>
      <FlowDesk initial={chain} />
    </main>
  )
}
