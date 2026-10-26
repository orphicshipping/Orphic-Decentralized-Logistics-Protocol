import { notFound } from "next/navigation"

import { partsFor } from "@/architecture/map"
import { ACTIVITIES, type ActivityId } from "@/architecture/vocabulary"
import { PartList } from "@/components/part-list"

export function generateStaticParams() {
  return ACTIVITIES.map((activity) => ({ activity: activity.id }))
}

export default async function AreaPage({ params }: { params: Promise<{ activity: string }> }) {
  const { activity } = await params
  const known = ACTIVITIES.find((item) => item.id === activity)
  if (!known) notFound()
  const parts = partsFor(known.id as ActivityId)
  return (
    <main className="mx-auto grid max-w-6xl gap-4 px-4 py-6">
      <header>
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">{parts.length} parts</p>
        <h1 className="font-heading text-3xl tracking-tight">{known.label}</h1>
      </header>
      <PartList parts={parts} />
    </main>
  )
}
