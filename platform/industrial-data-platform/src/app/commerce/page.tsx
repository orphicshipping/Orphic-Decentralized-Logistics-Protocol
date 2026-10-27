import { ASSETS, MEASURES, STORES } from "@/commerce/validate"
import { harborWindowCase } from "@/commerce/case"

export const dynamic = "force-dynamic"

const JOBS = [
  ["Evidence store", "Immutable original records. This is the ledger already in use."],
  ["Operational database", "Quotes, tenders, bookings, and invoices. PostgreSQL is a proposal and is not installed."],
  ["Temporal relationship graph", "Facilities, goods, and dependencies, with when they were valid and when they were learned. Inferred stays inferred."],
  ["Analytical history", "Event tables and snapshots for investigation. Not a second system of record."],
  ["Decision registry", "What was estimated, from which evidence, what was chosen, and what was later observed."],
] as const

export default function CommercePage() {
  const illustration = harborWindowCase("illustration")
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Commerce knowledge</p>
        <h1 className="font-heading text-3xl tracking-tight">Joined history, not a copied directory</h1>
        <p className="text-sm">
          Collection is the input. The product is decision-ready history: who needs what moved, which assets can move it, what disrupts that, and what the decision cost. Production release stays NO-GO. This desk does not hold a customer book. The invoice margin below is stated price minus stated cost, and the held-out comparison is computed on fixture rows. The reported measures stay unobserved.
        </p>
      </header>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Five responsibilities</h2>
        {JOBS.map(([title, text]) => (
          <article key={title} className="border px-3 py-2 text-sm">
            <h3 className="font-medium">{title}</h3>
            <p className="mt-1">{text}</p>
          </article>
        ))}
      </section>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Eight assets</h2>
        <ul className="grid gap-1 text-sm">
          {ASSETS.map((asset) => (
            <li key={asset} className="border px-2 py-1 font-mono text-xs">{asset}</li>
          ))}
        </ul>
        <p className="text-sm">Stores in the contract: {STORES.join(", ")}.</p>
      </section>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Synthetic receiving-window illustration</h2>
        <p className="text-sm">
          A delayed ocean leg, an unknown temperature constraint, a vessel that exists but is not bookable space, a quote with a price and no margin, an invoice whose margin is 12000 minus 9000, and an air alternative that was not chosen. That alternative has no outcome. Waiting is not treated as the cause of the miss. The held-out row records a computed win on fixture ids that are not the training ids. None of these rows are retained history.
        </p>
        <ul className="grid gap-1 text-sm">
          {illustration.map((row) => (
            <li key={row.id} className="border px-2 py-1 font-mono text-xs">{row.asset} · {row.id}</li>
          ))}
        </ul>
      </section>
      <section className="grid gap-2">
        <h2 className="text-sm font-medium">Measures</h2>
        <ul className="grid gap-1 text-sm">
          {MEASURES.map((measure) => (
            <li key={measure} className="border px-2 py-1 font-mono text-xs">{measure} · unobserved</li>
          ))}
        </ul>
      </section>
    </main>
  )
}
