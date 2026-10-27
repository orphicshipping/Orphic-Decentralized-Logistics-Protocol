import type { Part } from "@/architecture/map"

const tone: Record<Part["standing"], string> = {
  PRESENT: "border-primary/40",
  BOUNDED: "border-foreground/20",
  FIXTURE: "border-foreground/15",
  CONTRACT: "border-foreground/15",
  DOCTRINE: "border-foreground/15",
  ABSENT: "border-destructive/50 bg-destructive/5",
}

export function PartList({ parts }: { parts: Part[] }) {
  return (
    <div className="grid gap-2">
      {parts.map((part) => (
        <article key={part.id} className={`border px-3 py-2 ${tone[part.standing]}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-medium">{part.title}</h2>
            <span className="font-mono text-[11px]">{part.standing}</span>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">{part.mustNot}</p>
        </article>
      ))}
    </div>
  )
}
