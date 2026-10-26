import { CAPABILITIES, FIXTURE, REPOSITORY_MAP } from "@/architecture/construction"
import { TRANSFORMATION_LAWS } from "@/mathematics/laws"
import { CONTRACT_ORDER, SHARED_BOUNDARIES } from "@/platform/contracts"
import { catalogueCoverage } from "@/platform/coverage"

export const dynamic = "force-dynamic"

export default function ConstructionPage() {
  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Construction map</p>
        <h1 className="font-heading text-3xl tracking-tight">The portfolio is the milestone</h1>
        <p className="max-w-3xl text-sm">
          {FIXTURE.id} is a {FIXTURE.role}. It is not the {FIXTURE.not}. Production release stays NO-GO while independent platform work continues.
          Order {CONTRACT_ORDER}. A catalogue row is not a connector, and a replay is not production qualification.
        </p>
      </header>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Transformation laws</h2>
        <p className="max-w-3xl text-sm">
          The declared arrows outrank a source or fixture specification. A specification may select an arrow. It does not get to change what that arrow preserves or refuses.
        </p>
        {TRANSFORMATION_LAWS.map((law) => (
          <article key={law.id} className="border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-mono text-xs">{law.id}</h3>
              <span className="text-muted-foreground font-mono text-[11px]">{law.section}</span>
            </div>
            <p className="mt-1">{law.statement}</p>
          </article>
        ))}
      </section>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Shared boundaries</h2>
        {SHARED_BOUNDARIES.map((boundary) => (
          <article key={boundary.id} className="border px-3 py-2 text-sm">
            <h3 className="font-mono text-xs">{boundary.id}</h3>
            <p className="mt-1">{boundary.rule}</p>
          </article>
        ))}
      </section>
      <div className="overflow-x-auto border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted">
            <tr>
              <th className="px-2 py-2">Source</th>
              <th className="px-2 py-2">Standing</th>
              <th className="px-2 py-2">Method</th>
              <th className="px-2 py-2">Format</th>
              <th className="px-2 py-2">Refresh</th>
              <th className="px-2 py-2">Blocker or acceptance</th>
            </tr>
          </thead>
          <tbody>
            {catalogueCoverage("ws-source-qualification").map((row) => (
              <tr key={row.sourceId} className="border-t align-top">
                <td className="px-2 py-2 font-mono text-xs">{row.sourceId}</td>
                <td className="px-2 py-2">{row.standing}</td>
                <td className="px-2 py-2">{row.acquisitionMethod}</td>
                <td className="px-2 py-2">{row.format}</td>
                <td className="px-2 py-2">{row.refresh}</td>
                <td className="px-2 py-2">{row.blocker ?? row.acceptance}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Repositories</h2>
        {REPOSITORY_MAP.map((repo) => (
          <article key={repo.name} className="border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium">{repo.name}</h3>
              <span className="font-mono text-[11px]">{repo.disposition}</span>
            </div>
            <p className="text-muted-foreground mt-1 font-mono text-[11px]">{repo.reference}</p>
            <p className="mt-1">{repo.note}</p>
          </article>
        ))}
      </section>
      <div className="overflow-x-auto border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted">
            <tr>
              <th className="px-2 py-2">Capability</th>
              <th className="px-2 py-2">Owner</th>
              <th className="px-2 py-2">State</th>
              <th className="px-2 py-2">Missing</th>
              <th className="px-2 py-2">Acceptance</th>
            </tr>
          </thead>
          <tbody>
            {CAPABILITIES.map((capability) => (
              <tr key={capability.id} className="border-t align-top">
                <td className="px-2 py-2 font-mono text-xs">{capability.id}</td>
                <td className="px-2 py-2">{capability.owner}</td>
                <td className="px-2 py-2">{capability.implementation}</td>
                <td className="px-2 py-2">{capability.missing}</td>
                <td className="px-2 py-2">{capability.acceptance}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}
