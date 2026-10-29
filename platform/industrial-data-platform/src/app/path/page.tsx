import { observePath } from "@/architecture/observe"
import { fixtureDeskEnabled } from "@/foundation/fixture-policy"
import { notFound } from "next/navigation"
import { walkPath } from "@/architecture/path"

export const dynamic = "force-dynamic"

export default function PathPage() {
  if (!fixtureDeskEnabled()) notFound()
  const observation = observePath()
  const report = walkPath(observation)
  return (
    <main className="mx-auto grid max-w-6xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Production path · {report.production}</p>
        <h1 className="font-heading text-3xl tracking-tight">Stops at admission</h1>
        <p className="max-w-3xl text-sm">
          {observation.portfolioCandidates} unadmitted portfolio candidates are on the ledger.
          {observation.localFixtureAdmitted} admitted assertions belong to the materials instance and are not corpus versions.
          The path stops at {report.stoppedAt}.
        </p>
      </header>
      <ol className="grid gap-2">
        {report.stages.map((stage, index) => (
          <li key={stage.id} className={`border px-3 py-2 ${stage.state === "ABSENT" || stage.state === "REFUSED" || stage.state === "DESIGN_FAILURE" ? "border-destructive/50 bg-destructive/5" : ""}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-medium">
                {index + 1}. {stage.id}
              </h2>
              <span className="font-mono text-[11px]">{stage.state}</span>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">{stage.because}</p>
          </li>
        ))}
      </ol>
    </main>
  )
}
