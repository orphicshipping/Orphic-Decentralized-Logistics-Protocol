import Link from "next/link"

import {
  COMMERCIAL_FORMATS,
  DESIGN_DECISIONS,
  OFFERINGS,
  OWNERS,
  REFUSED_TEMPLATE_CLAIMS,
  TEMPLATE_INSPECTION,
} from "@/presentation/offering"
import { customerProjection, quoteFormat } from "@/presentation/review"
import { OfferingNav } from "@/components/offering-nav"

export const dynamic = "force-dynamic"

export default function OfferingPage() {
  const families = ["logistics-services", "industrial-intelligence", "data-products"] as const
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Presentation scaffold</p>
        <h1 className="font-heading text-3xl tracking-tight">Briefs, withheld until evidence</h1>
        <p className="text-sm">
          Industrial Intelligence and Data Products sit beside Logistics Services. Nothing on this desk is for sale.
          Production release stays NO-GO. Template purchase, the public brand, and the public domain are unverified, so this desk uses its own words and no borrowed imagery.
        </p>
      </header>
      <OfferingNav current="map" />
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">What the linked pages were</h2>
        <p>
          Services, Industries, Case Studies, and Insights are collection slots. Platform, Network, and Track are static pages.
          Cards here are text. The timeline has no events. API and access labels open Contact. Login and document labels open Platform.
          That is a presentation scaffold. It is not WLS tracking, authentication, an API, or document custody.
        </p>
        <ul className="grid gap-1">
          {REFUSED_TEMPLATE_CLAIMS.map((claim) => (
            <li key={claim} className="border px-2 py-1 font-mono text-xs">{claim} · withheld</li>
          ))}
        </ul>
        <p className="text-muted-foreground text-xs">
          Collections {TEMPLATE_INSPECTION.collections.join(", ")}. Static pages {TEMPLATE_INSPECTION.staticPages.join(", ")}.
        </p>
      </section>
      <section className="grid gap-2">
        <h2 className="font-medium">Decisions the review enforces</h2>
        <p className="text-sm">
          The review runs on every brief. Publishing, a verified badge, a live badge, and a price are refused while evidence and rights are open.
          Login, tracking, documents, and API access stay gated. Those gates are the implementation. They do not create a portal.
        </p>
        <ul className="grid gap-2">
          {DESIGN_DECISIONS.map((item) => (
            <li key={item.id} className="border px-3 py-2 text-sm">
              <p className="font-medium">{item.decision}</p>
              <p className="mt-1">{item.requirement}</p>
              <p className="text-muted-foreground mt-1 text-xs">Enforced by the offering review.</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="grid gap-3">
        <h2 className="font-medium">Offering map</h2>
        {families.map((family) => (
          <div key={family} className="grid gap-2">
            <h3 className="text-sm font-medium capitalize">{family.replaceAll("-", " ")}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {OFFERINGS.filter((item) => item.family === family).map((item) => {
                const projection = customerProjection(item)
                return (
                  <li key={item.id} className="border px-3 py-2 text-sm">
                    <h4 className="font-medium">{projection.title}</h4>
                    <p className="mt-1">{projection.decisionSupported}</p>
                    <p className="text-muted-foreground mt-2 text-xs">
                      Published: {projection.published ? "yes" : "no"}. Quality {projection.quality}. Freshness {projection.freshness}.
                    </p>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
        <Link href="/offering/services" className="text-sm underline">Read the evidence each brief still needs</Link>
      </section>
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">Offer structures</h2>
        <ul className="grid gap-1">
          {COMMERCIAL_FORMATS.map((item) => {
            const quote = quoteFormat(item.id, null)
            return (
              <li key={item.id} className="border px-2 py-1">{item.title} · {quote.code} · payment {quote.paymentAuthorized ? "authorized" : "not authorized"}</li>
            )
          })}
        </ul>
        <p>
          Acquisition is {OWNERS.acquisition}. Admission is {OWNERS.admission}. Execution is {OWNERS.execution}. Presentation would be {OWNERS.presentation}.
          This page publishes no reviewed projection.
        </p>
      </section>
    </main>
  )
}
