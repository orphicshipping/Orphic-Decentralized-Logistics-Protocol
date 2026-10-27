import Link from "next/link"

import { standingCounts } from "@/architecture/map"
import { CYCLE, PRODUCTS, RULES } from "@/architecture/vocabulary"

export const dynamic = "force-dynamic"

export default function OverviewPage() {
  const counts = standingCounts()
  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">One platform · three products</p>
        <h1 className="font-heading text-3xl tracking-tight">The cycle is the system</h1>
        <p className="max-w-3xl text-sm">
          NotationsOS acquires permitted material, preserves the bytes, compiles candidates, and stops at admission.
          Caravan, Tradewind, and Landshark are product lines over that cycle. A source capture and a materials desk are instances, not the architecture.
          The decision desk compares a freight spread and will not book it until capacity, timing, terms, and costs are present.
        </p>
      </header>
      <ol className="grid gap-2 sm:grid-cols-3">
        {CYCLE.map((stage, index) => (
          <li key={stage} className="border px-3 py-2 text-sm">
            <span className="text-muted-foreground font-mono text-[11px]">{index + 1}</span>
            <span className="block font-medium">{stage}</span>
          </li>
        ))}
      </ol>
      <section className="border-destructive/50 bg-destructive/5 border px-3 py-3">
        <h2 className="font-medium">Admission stops the path</h2>
        <p className="mt-1 text-sm">
          The state fabric owns the admission contract. The ledger is the only writer of the receipt. Qualification candidates are refused. A local admit inside the materials instance is not corpus admission, and an admission receipt is not a release.
        </p>
        <Link href="/path" className="mt-2 inline-block text-sm underline">
          Walk the path
        </Link>
      </section>
      <section className="grid gap-2 sm:grid-cols-3">
        {PRODUCTS.map((product) => (
          <article key={product.id} className="border px-3 py-2">
            <h2 className="font-medium capitalize">{product.id}</h2>
            <p className="text-muted-foreground text-sm">{product.covers}</p>
          </article>
        ))}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium">Standing of the map in this workspace</h2>
        <ul className="flex flex-wrap gap-2 text-sm">
          {Object.entries(counts).map(([standing, count]) => (
            <li key={standing} className="border px-2 py-1 font-mono text-xs">
              {standing} {count}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground mt-2 text-sm">{RULES.length} doctrine rules apply to every layer. Empty parts stay on the map.</p>
      </section>
    </main>
  )
}
