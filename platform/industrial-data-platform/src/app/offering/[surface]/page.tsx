import Link from "next/link"
import { notFound } from "next/navigation"

import { OfferingNav } from "@/components/offering-nav"
import {
  CASE_STUDIES,
  COMMERCIAL_FORMATS,
  INDUSTRIES,
  INSIGHTS,
  MIRROR_CORROBORATION,
  OFFERINGS,
  PUBLIC_STAMPS,
  isSurface,
  presentationRoute,
  type Surface,
} from "@/presentation/offering"
import { customerProjection, fileCollection, quoteFormat, requestOperation } from "@/presentation/review"
import { MovementDesk } from "@/components/movement-desk"
import { exposureReport } from "@/products/exposure"
import { evidenceFindings, evidenceTimeline } from "@/products/findings"
import { draftMovement, WORKED_MULTIMODAL } from "@/products/movement"
import { exportLineage } from "@/products/dossier"

export const dynamic = "force-dynamic"

export function generateStaticParams() {
  return [
    { surface: "services" },
    { surface: "industries" },
    { surface: "case-studies" },
    { surface: "insights" },
    { surface: "platform" },
    { surface: "network" },
    { surface: "track" },
    { surface: "contact" },
  ]
}

export default async function OfferingSurfacePage({ params }: { params: Promise<{ surface: string }> }) {
  const { surface } = await params
  if (!isSurface(surface)) notFound()
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <OfferingNav current={surface} />
      <SurfaceBody surface={surface} />
    </main>
  )
}

function SurfaceBody({ surface }: { surface: Surface }) {
  if (surface === "services") {
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Services</h1>
          <p className="text-sm">Eight briefs. The review has run. None is published. A catalogue row is not a sale.</p>
        </header>
        <ul className="grid gap-3">
          {OFFERINGS.map((item) => {
            const projection = customerProjection(item)
            return (
              <li key={item.id} className="border px-3 py-3 text-sm">
                <h2 className="font-medium">{projection.title}</h2>
                <p className="mt-1">{projection.decisionSupported}</p>
                <p className="mt-2">{projection.deliverable}</p>
                <p className="mt-2 font-medium">Evidence still missing</p>
                <ul className="mt-1 list-disc pl-5">
                  {projection.missingEvidence.map((need) => (
                    <li key={need}>{need}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs">{projection.technicalDetail}</p>
                <p className="text-muted-foreground mt-2 text-xs">
                  Published: {projection.published ? "yes" : "no"}. Quality: {projection.quality}. Freshness: {projection.freshness}. Uncertainty: {projection.uncertainty}. Review: {projection.reasons.join(", ")}.
                </p>
              </li>
            )
          })}
        </ul>
        <p className="text-sm">
          Structures on the table: {COMMERCIAL_FORMATS.map((item) => `${item.title} (${quoteFormat(item.id, null).code})`).join("; ")}. A supplied price is refused.
        </p>
        <section className="grid gap-2 text-sm">
          <h2 className="font-medium">Lineage of the retained sources</h2>
          <ul className="grid gap-1">
            {exportLineage(process.cwd()).map((row) => (
              <li key={row.sourceId} className="border px-2 py-1 font-mono text-xs">
                {row.sourceId} · {row.observations} observations · {row.bytes} bytes · {row.redistribution} · {row.digest}
              </li>
            ))}
          </ul>
        </section>
      </>
    )
  }
  if (surface === "industries") {
    const exposure = exposureReport(process.cwd())
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Industries</h1>
          <p className="text-sm">
            {exposure.length} coverage themes from retained sources. Filing a customer industry returns {fileCollection({ collection: "industries", recordId: null, reviewed: false }).code}. {INDUSTRIES.length} customer industries are on file.
          </p>
        </header>
        <ul className="grid gap-3">
          {exposure.map((theme) => (
            <li key={theme.id} className="border px-3 py-3 text-sm">
              <h2 className="font-medium">{theme.title}</h2>
              <p className="mt-1">{theme.commodity}. {theme.concentration}. {theme.observations} observations. Admission {theme.admission.join(", ") || "none"}.</p>
              <p className="mt-1">{theme.doesNotSay}</p>
              <p className="text-muted-foreground mt-2 font-mono text-xs">{theme.digests.join(" ")}</p>
              {theme.gaps.length > 0 && <p className="mt-2">Gaps still blocked: {theme.gaps.map((gap) => gap.id).join(", ")}.</p>}
            </li>
          ))}
        </ul>
      </>
    )
  }
  if (surface === "case-studies") {
    return (
      <Collection
        title="Case studies"
        count={CASE_STUDIES.length}
        empty={`There is no customer book. Filing a case study returns ${fileCollection({ collection: "case-studies", recordId: null, reviewed: false }).code}.`}
      />
    )
  }
  if (surface === "insights") {
    const findings = evidenceFindings(process.cwd())
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Insights</h1>
          <p className="text-sm">
            Computed from the qualification matrix. {INSIGHTS.length} commentary articles are published. Filing without review returns {fileCollection({ collection: "insights", recordId: null, reviewed: false }).code}.
          </p>
        </header>
        <ul className="grid gap-2 text-sm">
          <li className="border px-3 py-2">{findings.retained} of {findings.sources} sources are retained. {findings.blocked} are blocked. {findings.unadmitted} retained sources are unadmitted.</li>
          <li className="border px-3 py-2">{findings.observations} observations are in the retained extracts. Redistribution is not granted for {findings.redistributionNotGranted.join(", ")}.</li>
          <li className="border px-3 py-2">Every exposure theme is {findings.singleSourceThemes.length === 4 ? "single-source" : "mixed"}. A second distributor of the same series would not be independent confirmation.</li>
        </ul>
      </>
    )
  }
  if (surface === "platform") {
    const login = presentationRoute("login")
    const documents = presentationRoute("documents")
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Platform</h1>
          <p className="text-sm">
            Login and document labels route here. This page does not sign anyone in and does not hold documents.
            Production identity, custody, and admission remain open, so there is no secure portal.
          </p>
        </header>
        <p className="text-sm">Login route {login.href}, result {requestOperation("login").code}. Document route {documents.href}, result {requestOperation("documents").code}. Neither is allowed.</p>
        <StampList />
      </>
    )
  }
  if (surface === "network") {
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Network</h1>
          <p className="text-sm">
            No network size, transit time, or performance figure is stated. Insurance and customs are not offerings on this desk.
          </p>
        </header>
        <section className="grid gap-2 text-sm">
          <h2 className="font-medium">Source events</h2>
          <ul className="grid gap-1">
            {evidenceTimeline(process.cwd()).map((event) => (
              <li key={`${event.sourceId}-${event.at}`} className="border px-2 py-1">
                <span className="font-mono text-xs">{event.at} {event.scale}</span>
                <span className="mt-1 block">{event.statement}</span>
              </li>
            ))}
          </ul>
        </section>
        <StampList />
      </>
    )
  }
  if (surface === "track") {
    return (
      <>
        <header className="grid gap-2">
          <h1 className="font-heading text-3xl tracking-tight">Track</h1>
          <p className="text-sm">
            Draft a scope from stops and modes. A status is stored only with a receipt stamp, and no operator is booked. The production tracking operation returns {requestOperation("track").code}.
          </p>
        </header>
        <MovementDesk initial={draftMovement(WORKED_MULTIMODAL)} />
      </>
    )
  }
  const api = presentationRoute("api")
  const access = presentationRoute("access")
  return (
    <>
      <header className="grid gap-2">
        <h1 className="font-heading text-3xl tracking-tight">Contact</h1>
        <p className="text-sm">
          API and access labels route here. This page does not call a service, accept credentials, or take payment.
          An enquiry is not recorded.
        </p>
      </header>
      <p className="text-sm">API route {api.href}, result {requestOperation("api").code}. Access route {access.href}, result {requestOperation("access").code}. Payment returns {requestOperation("payment").code}.</p>
      <p className="text-sm">
        <Link href="/offering/services" className="underline">The service briefs</Link> list the evidence still required.
      </p>
    </>
  )
}

function Collection({ title, count, empty }: { title: string; count: number; empty: string }) {
  return (
    <>
      <header className="grid gap-2">
        <h1 className="font-heading text-3xl tracking-tight">{title}</h1>
        <p className="text-sm">{count} records.</p>
      </header>
      <p className="border px-3 py-3 text-sm">{empty}</p>
    </>
  )
}

function StampList() {
  return (
    <section className="grid gap-2 text-sm">
      <h2 className="font-medium">Provenance</h2>
      <ul className="grid gap-1">
        {PUBLIC_STAMPS.map((stamp) => (
          <li key={stamp.role} className="border px-2 py-1 font-mono text-xs">{stamp.role} · {stamp.presence}</li>
        ))}
      </ul>
      <p>{MIRROR_CORROBORATION.reason}</p>
    </section>
  )
}
