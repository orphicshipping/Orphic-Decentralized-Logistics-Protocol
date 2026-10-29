import { getDesk } from "@/foundation/desk"
import { fixtureDeskEnabled } from "@/foundation/fixture-policy"
import { notFound } from "next/navigation"
import { isFoundationError } from "@/foundation/canonical"
import { PORTFOLIO } from "@/platform/pipeline"
import { spatialCoverage } from "@/platform/spatial-registry"

export const dynamic = "force-dynamic"

export default function RetrievePage() {
  if (!fixtureDeskEnabled()) notFound()
  const fx = getDesk()
  const session = [...fx.fold().sessions.values()].find((item) => item.token === PORTFOLIO.token)
  if (!session) {
    return (
      <main className="mx-auto grid max-w-3xl gap-3 px-4 py-6">
        <h1 className="font-heading text-3xl tracking-tight">Retrieval</h1>
        <p className="text-sm">The source-qualification session is not on this desk. Authoritative and review results are not invented for it.</p>
        <SpatialCoverage />
      </main>
    )
  }
  const review = safe(() => fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "review" }))
  const authoritative = safe(() => fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "authoritative" }))
  const refusal = safe(() => fx.retrieve(PORTFOLIO.token, { text: "fmcsa-company-census", mode: "refusal" }))
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Retrieval</p>
        <h1 className="font-heading text-3xl tracking-tight">Review is not authority</h1>
        <p className="text-sm">
          An authorized review can show an unadmitted observation. An authoritative query returns only currently admitted assertions. Publication does not change that. Production release stays NO-GO.
        </p>
      </header>
      <Result title="Review" body={review} />
      <Result title="Authoritative" body={authoritative} />
      <Result title="Admission refusal" body={refusal} />
      <SpatialCoverage />
    </main>
  )
}

function SpatialCoverage() {
  const rows = spatialCoverage()
  return (
    <section className="grid gap-2">
      <h2 className="text-sm font-medium">Spatial applicability</h2>
      <p className="text-sm">
        Native, transformed, display-only, local-unregistered, and schematic positions stay distinct. A source with no coordinates is not given a map pin. PROJ, SPICE, and SGP4 are not installed, so datum shifts, Earth-orientation conversions, and orbit propagation are refused. A map mark is not a navigation solution.
      </p>
      <ul className="grid gap-1 text-sm">
        {rows.filter((row) => row.spatial === "blocked-no-capture" || row.sourceId === "fmcsa-company-census" || row.sourceId === "eia-weekly-diesel" || row.sourceId === "wb-pink-sheet" || row.sourceId === "cftc-cot").map((row) => (
          <li key={row.sourceId} className="border px-2 py-1 font-mono text-xs">
            {row.sourceId} · {row.spatial}
          </li>
        ))}
      </ul>
    </section>
  )
}

function safe(read: () => unknown): { ok: true; value: unknown } | { ok: false; message: string } {
  try {
    return { ok: true, value: read() }
  } catch (error) {
    return { ok: false, message: isFoundationError(error) ? `${error.code}: ${error.message}` : "The read failed closed." }
  }
}

function Result({ title, body }: { title: string; body: { ok: true; value: unknown } | { ok: false; message: string } }) {
  const value = body.ok ? (body.value as { discriminant?: string; authoritative?: boolean; hits?: unknown[]; records?: unknown[] }) : null
  const count = value?.hits?.length ?? value?.records?.length ?? 0
  return (
    <article className="border px-3 py-3 text-sm">
      <h2 className="font-medium">{title}</h2>
      {body.ok ? (
        <p className="mt-1">
          {value?.discriminant} · authoritative {String(value?.authoritative)} · records {count}
        </p>
      ) : (
        <p className="mt-1">{body.message}</p>
      )}
    </article>
  )
}
