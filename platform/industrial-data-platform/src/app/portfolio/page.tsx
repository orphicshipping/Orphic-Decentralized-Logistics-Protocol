import fs from "node:fs"
import path from "node:path"
import Link from "next/link"

import { PortfolioRunner } from "@/components/portfolio-runner"
import { INVENTORY } from "@/platform/inventory"
import { operatorReplaySchedule } from "@/platform/schedule"
import { SYSTEM } from "@/platform/system"

export const dynamic = "force-dynamic"

type Run = {
  id: string
  acquisition: string
  parsing: string
  retention: string
  admission: string
  retrieval: string
  repeat: string
  candidateCount: number
  contentDigest: string | null
  blocker: string | null
  note: string
  connected: boolean
}

export default function PortfolioPage() {
  const matrixPath = path.join(process.cwd(), "evidence/ingestion-matrix.json")
  const matrix = fs.existsSync(matrixPath)
    ? (JSON.parse(fs.readFileSync(matrixPath, "utf8")) as { runs?: Run[]; denominator?: number; production?: string })
    : null
  const runs = new Map((matrix?.runs ?? []).map((run) => [run.id, run]))
  const qualified = [...runs.values()].filter((run) => run.acquisition === "qualified" || run.acquisition === "existing")
  return (
    <main className="mx-auto grid max-w-6xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">NotationsOS · source portfolio</p>
        <h1 className="font-heading text-3xl tracking-tight">Tracked sources</h1>
        <p className="max-w-3xl text-sm">
          {SYSTEM.mission} Production release is {SYSTEM.production}. The polyethylene desk is one application of this ledger, not the inventory.
        </p>
        <p className="text-sm">
          <Link className="underline" href="/desk">Materials instance</Link>
          {" · "}
          Denominator {INVENTORY.length}, of which {INVENTORY.filter((source) => source.inProgramOf21).length} are the original program.
          {" "}
          {qualified.length} rows in the last capture matrix were fetched for internal qualification. That word is not production qualification, and that capture did not admit them. Connected production feeds: 0.
          {" "}
          {operatorReplaySchedule("ws-source-qualification").note}
        </p>
      </header>
      <PortfolioRunner />
      <section className="grid gap-2">
        {SYSTEM.contradictions.map((item) => (
          <p key={item} className="border px-3 py-2 text-sm">{item}</p>
        ))}
      </section>
      <div className="overflow-x-auto border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted">
            <tr>
              <th className="px-2 py-2">Source</th>
              <th className="px-2 py-2">Rank</th>
              <th className="px-2 py-2">Acquisition</th>
              <th className="px-2 py-2">Parsing</th>
              <th className="px-2 py-2">Admission</th>
              <th className="px-2 py-2">Repeat</th>
              <th className="px-2 py-2">Blocker or evidence</th>
            </tr>
          </thead>
          <tbody>
            {INVENTORY.map((source) => {
              const run = runs.get(source.id)
              return (
                <tr key={source.id} className="border-t align-top">
                  <td className="px-2 py-2 font-mono text-xs">{source.id}</td>
                  <td className="px-2 py-2">{source.programRank ?? "—"}</td>
                  <td className="px-2 py-2">{run?.acquisition ?? source.status}</td>
                  <td className="px-2 py-2">{run?.parsing ?? "not-run"}</td>
                  <td className="px-2 py-2">{run?.admission ?? "not-applicable"}</td>
                  <td className="px-2 py-2">{run?.repeat ?? "not-checked"}</td>
                  <td className="px-2 py-2">
                    {source.blocker ?? run?.note}
                    {run?.contentDigest && (
                      <span className="mt-1 block font-mono text-[11px]">
                        {run.candidateCount} unadmitted · {run.contentDigest.slice(0, 18)}… · connected {String(run.connected)}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </main>
  )
}
