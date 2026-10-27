import { closureBrief } from "@/industrial/closure"
import { industrialReport } from "@/industrial/report"

export const dynamic = "force-dynamic"

export default function IndustrialPage() {
  const report = industrialReport(process.cwd())
  const closure = closureBrief(process.cwd())
  const partial = report.capabilities.filter((item) => item.standing === "partial").length
  const blocked = report.capabilities.filter((item) => item.standing === "blocked").length
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">CL-20261025-INDUSTRIAL-07 · orders 01–04</p>
        <h1 className="font-heading text-3xl tracking-tight">Full program, unresolved acceptance</h1>
        <p className="text-sm">
          Industrial grade is refused. {report.operating.unresolvedCriteria} acceptance criteria have no workload evidence.
          The release profile does not replace extraction, processing, production, inventory, consumption, or movement by land, air and sea.
          Production release stays NO-GO.
        </p>
      </header>
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">Baseline</h2>
        <p>Reported revision {report.baseline.reportedRevision}, an ancestor of this tree.</p>
        <p className="font-mono text-xs">Tree {report.baseline.treeRevision ?? "unavailable"} · node {report.baseline.node}</p>
        <p>
          Huron South is a {report.baseline.huronSouth.role}. Hosted deployment is absent.
          The workbench on this machine is local. Hosted CI is a workflow; this page does not treat an unobserved run as a pass.
        </p>
        <p>
          Spatial pins in the handoff: {report.artifacts.pinsInTree} of {report.artifacts.citedPackSize}. Cache verified: {report.artifacts.cacheVerified ? "yes" : "no"}.
          {report.artifacts.localBuild
            ? `Local build: PROJ ${report.artifacts.localBuild.proj} and SOFA ${report.artifacts.localBuild.sofa}. The build is not a qualified transformation.`
            : "The pinned sources are not built in this checkout."}
          {" "}WLS main {report.baseline.crosswalk.cited[1]?.revision} is cited and not checked out.
        </p>
      </section>
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">Map</h2>
        <p>{report.capabilities.length} capabilities. {partial} partial. {blocked} blocked. {report.operating.blockedSources} source families remain blocked, each with an acquisition owner and no fixture substitute.</p>
        <p>Engineering caps stay {report.operating.engineeringCaps.listingBound.toLocaleString()} listed records and {report.operating.engineeringCaps.exactScanMaxBytes.toLocaleString()} bytes for an exact scan. Those caps are not workload thresholds.</p>
        <p>Audit findings still open: {report.operating.vulnerabilities.map((item) => `${item.package} (${item.severity})`).join(", ")}. They are recorded, not waived.</p>
      </section>
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">Prepared, not built</h2>
        <p>Storage stage {report.storage.stage} is {report.storage.status}. The journal remains the writer. A PostgreSQL rehearsal is not a cutover.</p>
        <p>Authority stage {report.authority.stage} is {report.authority.status}. Assurance is {report.authority.assurance}. The proposer and the admission authority are different roles. Fixture tokens are refused by a production profile, and real-source admission stays refused.</p>
      </section>
      <section className="grid gap-2 text-sm">
        <h2 className="font-medium">Closure {closure.order}</h2>
        <p>
          Tree {closure.tree.revision ?? "unavailable"}. Production stays {closure.production}. Hosted CI has no observed run.
          Remote custody, the v8 grid, Kernel, and a reviewed real-source policy stay open.
        </p>
        <p>
          God&apos;s Eye View pin {closure.siblings.find((item) => item.name === "God's Eye View")?.pin} is not the Cesium engine.
          Ecosystem pin {closure.siblings.find((item) => item.name === "Ecosystem")?.pin} was inspected and its writes stay off.
        </p>
      </section>
    </main>
  )
}
