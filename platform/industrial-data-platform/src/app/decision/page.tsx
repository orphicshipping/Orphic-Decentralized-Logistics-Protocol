import Link from "next/link"

import { DecisionDesk } from "@/components/decision-desk"
import { COPPER_CANDIDATE, copperFlow } from "@/decision/example"
import { placeContext } from "@/decision/place"
import { useAs } from "@/decision/relate"
import { openCase } from "@/decision/workflow"
import { exposureReport } from "@/products/exposure"

export const dynamic = "force-dynamic"

export default function DecisionPage() {
  const decision = openCase("copper-worked", COPPER_CANDIDATE)
  const copper = exposureReport(process.cwd()).find((theme) => theme.id === "crude-copper-price")
  const place = placeContext({ name: "load port", lon: null, lat: null, frame: null, uncertainty: null, freshness: copper?.runs[0]?.capturedAt ?? null })
  const flow = copperFlow()
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Operating decision</p>
        <h1 className="font-heading text-3xl tracking-tight">A spread is not a booking</h1>
        <p className="text-sm">
          Compare buy and sell only after capacity, timing, terms, and the named costs are on the record.
          A mirrored figure does not add a source. An estimate stays beside its observation. This desk is a local demonstration. Production release stays NO-GO, and nothing here is admitted.
        </p>
      </header>
      <section className="grid gap-1 border px-3 py-2 text-sm">
        <p>Worked copper candidate: spread {decision.opportunity.spread} {decision.opportunity.unit}, margin {decision.opportunity.margin ?? "unknown"}, stage {decision.opportunity.stage}.</p>
        <p>Open gates: {decision.opportunity.reasons.join(", ")}.</p>
        <p>Retained price context is {copper?.title ?? "absent"} with {copper?.observations ?? 0} benchmark observations, digest {copper?.digests[0] ?? "none"}. That benchmark is not this freight spread.</p>
        <p>Place {place.name}: coordinates {place.coordinates ? "supplied" : "absent"}, certificate {String(place.geodeticCertificate)}. Flow {useAs(flow, "physical-flow").from} to {flow.to} is a physical flow, not a permission.</p>
        <p><Link className="underline" href="/offering/track">Movement scope</Link> remains a separate desk.</p>
      </section>
      <DecisionDesk />
    </main>
  )
}
