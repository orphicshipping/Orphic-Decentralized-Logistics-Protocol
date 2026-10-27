"use client"

import Link from "next/link"
import { useMemo, useState } from "react"

import { MapSurface } from "@/components/map-surface"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

type Fact = {
  assertionId: string
  object: string
  uncertainty: string
  documentTitle: string
  status: string
  predicate: string
}

type Assessment = {
  decision: "unresolved" | "governed" | "fit" | "unfit" | "no-evidence"
  narrative: string
  densities: Fact[]
  minimum: Fact | null
  history: Fact[]
  servedAs: string
  projectionGeneration: number
  production: "NO-GO"
}

type ClientPane = {
  key: string
  name: string
  workspaceId: string
  token: string
  current: Assessment | null
  published: Assessment | null
  error: { code: string; message: string } | null
}

type Gate = { id: string; audience: string; met: boolean; detail: string }

type Pillar = {
  id: string
  name: string
  responsibility: string
  owner: string
  status: string
  acceptanceEvidence: string[]
  limits: string[]
}

export type DeskData = {
  assurance: "local-development"
  production: "NO-GO"
  synthetic: true
  profileClock: string
  question: string
  caughtUp: boolean
  projection: {
    generation: number
    journalSeq: number
    headSeq: number
    status: string
    stale: boolean
  }
  operator: {
    decision: Assessment["decision"]
    narrative: string
    densities: Fact[]
    minimum: Fact | null
    history: Fact[]
    label: string
  }
  clients: { ada: ClientPane; ben: ClientPane; cleo: ClientPane }
  sources: {
    id: string
    title: string
    permitted: boolean
    hash: string
    byteLength: number
    checkpointId: string
  }[]
  assertions: {
    id: string
    subject: string
    predicate: string
    object: string
    uncertainty: string
    status: string
    documentTitle: string
    corrects: string | null
    supersededBy: string | null
  }[]
  point: { lon: number; lat: number; label: string } | null
  holds: { path: string; hold: boolean; pinRefreshed: boolean; pinHash: string; bodyHash: string }[]
  releases: { id: string; kind: string; production: string; note: string }[]
  results: { resultId: string; attemptId: string; documentId: string; outputHash: string }[]
  gates: Gate[]
  pillars: Pillar[]
  protectedInputCount: number
  evidenceAgrees: boolean
  rightBen: string
  inspectionOk: boolean
}

type Drill = {
  assertion: { id: string; object: string; uncertainty: string; status: string; provenance: string; nativeId: string }
  document: { id: string; title: string; hash: string; checkpointId: string; permitId: string | null }
  bytesMatch: boolean
  excerpt: string
  chain: { id: string; status: string; object: string; uncertainty: string; corrects: string | null }[]
  backbone: { backboneId: string; nativeId: string } | null
}

const decisionLabel: Record<Assessment["decision"], string> = {
  unresolved: "Two observations, no governing decision",
  governed: "Corridor decision uses the laboratory observation",
  fit: "Fits the corridor minimum",
  unfit: "Below the corridor minimum",
  "no-evidence": "No admitted evidence",
}

function short(value: string) {
  return value.length > 16 ? `${value.slice(0, 12)}…` : value
}

async function call(path: string, token: string, body?: Record<string, unknown>) {
  const response = await fetch(`/api/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = (await response.json()) as Record<string, unknown>
  if (!response.ok) {
    throw new Error(`${String(payload.error ?? response.status)}: ${String(payload.message ?? "Request failed")}`)
  }
  return payload
}

export function MaterialsDesk({ initial }: { initial: DeskData }) {
  const [view, setView] = useState(initial)
  const [pending, setPending] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [query, setQuery] = useState("PE-HD-4360 density")
  const [reader, setReader] = useState<"ada" | "ben" | "cleo">("ada")
  const [hits, setHits] = useState<{ assertionId: string; object: string; predicate: string; uncertainty: string }[] | null>(null)
  const [drill, setDrill] = useState<Drill | null>(null)
  const [trace, setTrace] = useState<{ id: string; ok: boolean }[] | null>(null)
  const ada = view.clients.ada.token

  const densities = useMemo(
    () => view.assertions.filter((item) => item.predicate === "density.g-per-cm3"),
    [view.assertions],
  )

  async function refresh() {
    const next = (await call("desk", ada)) as DeskData
    setView(next)
    return next
  }

  async function run(name: string, action: () => Promise<unknown>) {
    setPending(name)
    setNotice(null)
    try {
      await action()
      await refresh()
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The action failed closed.")
    } finally {
      setPending(null)
    }
  }

  const busy = pending !== null
  const shown = view.caughtUp ? view.clients.ada.current : null

  return (
    <div className="min-h-screen">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Ledger · local retained files · <Link className="underline" href="/portfolio">Source portfolio</Link></p>
            <h1 className="font-heading text-2xl tracking-tight">Huron South materials desk</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="destructive">Production NO-GO</Badge>
            <Badge variant="outline">Local development identity</Badge>
            <Badge variant="secondary">{view.evidenceAgrees ? "12 protected inputs agree" : "Evidence count open"}</Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-4 px-4 py-4">
        <Card>
          <CardHeader>
            <CardDescription>Synthetic engineering fixtures · profile clock 24 Oct 2026, 6:00 PM ET</CardDescription>
            <CardTitle className="font-heading text-xl leading-snug">{view.question}</CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground text-sm">
            NCP parsed the sources. Ada admits them. The specification and the laboratory stay separate observations. A corridor decision can choose one without correcting the other. Publishing the index does not make that choice scientific authority, and nothing on this desk is a production release.
          </CardContent>
        </Card>

        {notice && (
          <p className="border-destructive/40 bg-destructive/10 text-destructive border px-3 py-2 text-sm" role="alert">
            {notice}
          </p>
        )}

        {view.projection.stale && (
          <p className="border bg-card px-3 py-2 text-sm" role="status">
            The ledger head is seq {view.projection.headSeq}. The published index is generation {view.projection.generation} at seq {view.projection.journalSeq}
            {view.projection.status === "publishing" ? ", and a publication is open" : ""}. Current client reads are refused until that publication commits.
          </p>
        )}

        <Tabs defaultValue="answer">
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="answer">Answer</TabsTrigger>
            <TabsTrigger value="evidence">Evidence</TabsTrigger>
            <TabsTrigger value="review">Review</TabsTrigger>
            <TabsTrigger value="gates">Gates</TabsTrigger>
          </TabsList>

          <TabsContent value="answer" className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.8fr)]">
            <Card>
              <CardHeader>
                <CardDescription>{shown ? `Current generation ${shown.projectionGeneration}` : "Current read refused"}</CardDescription>
                <CardTitle className="font-heading text-lg">
                  {shown ? decisionLabel[shown.decision] : view.operator.decision === "unresolved" ? "Conflict is in the ledger" : decisionLabel[view.operator.decision]}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                <p>{shown ? shown.narrative : view.operator.narrative}</p>
                {!shown && <p className="text-muted-foreground">{view.operator.label}</p>}
                <div className="grid gap-2 sm:grid-cols-3">
                  {(shown?.densities ?? view.operator.densities).map((fact) => (
                    <button
                      key={fact.assertionId}
                      className="border bg-background px-3 py-2 text-left"
                      onClick={() => openDrill(fact.assertionId)}
                    >
                      <span className="text-muted-foreground block text-xs">{fact.uncertainty}</span>
                      <span className="font-heading text-2xl">{fact.object}</span>
                      <span className="block text-xs">g/cm³ · {fact.documentTitle}</span>
                    </button>
                  ))}
                  {(shown?.minimum ?? view.operator.minimum) && (
                    <div className="border bg-muted px-3 py-2">
                      <span className="text-muted-foreground block text-xs">corridor minimum</span>
                      <span className="font-heading text-2xl">{(shown?.minimum ?? view.operator.minimum)?.object}</span>
                      <span className="block text-xs">g/cm³ · Huron South</span>
                    </div>
                  )}
                </div>
                {view.operator.history.length > 0 && (
                  <p className="text-muted-foreground">
                    History retained:{" "}
                    {view.operator.history
                      .map((fact) => `${fact.object} g/cm³ ${fact.status}`)
                      .join("; ")}
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Operator actions</CardTitle>
                <CardDescription>Ada Okonkwo · Huron South workspace. These fixtures are not accounts.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2">
                <Button disabled={busy || view.operator.decision !== "unresolved"} onClick={() => run("correct", () => call("correct", ada, {}))}>
                  {pending === "correct" ? "Recording the decision…" : "Use the laboratory observation for the corridor decision"}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => run("publish", () => call("projection", ada, { op: "catchup" }))}>
                  {pending === "publish" ? "Publishing…" : "Publish the index"}
                </Button>
                <div className="grid grid-cols-3 gap-2">
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => run("begin", () => call("projection", ada, { op: "begin" }))}>
                    Stage
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => run("abort", () => call("projection", ada, { op: "abort" }))}>
                    Abort
                  </Button>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => run("commit", () => call("projection", ada, { op: "commit" }))}>
                    Commit
                  </Button>
                </div>
                <Button variant="outline" disabled={busy} onClick={() => run("rebuild", () => call("projection", ada, { op: "rebuild" }))}>
                  Rebuild projection from the journal
                </Button>
                <Button variant="destructive" disabled={busy} onClick={() => run("revoke", () => call("revoke-right", ada, { rightId: view.rightBen }))}>
                  Revoke Ben Cho&apos;s read right
                </Button>
                <Button variant="outline" disabled={busy || !view.caughtUp} onClick={() => run("release", () => call("release", ada, {}))}>
                  Retain an engineering release
                </Button>
                <Separator />
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    run("hold", () =>
                      call("execute", view.clients.ada.token, {
                        profileId: "profile.semantic-retrieval",
                        documentId: view.sources[0]?.id ?? "",
                      }),
                    )
                  }
                >
                  Try the blocked semantic profile
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => run("reset", () => call("reset", ada, {}))}>
                  Reset the local desk
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="evidence" className="grid gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Search the published index</CardTitle>
                <CardDescription>The index is replaceable. Authorization is still decided by the ledger.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search admitted evidence" />
                  <div className="flex gap-2">
                    {(["ada", "ben", "cleo"] as const).map((key) => (
                      <Button key={key} size="sm" variant={reader === key ? "default" : "outline"} onClick={() => setReader(key)}>
                        {view.clients[key].name.split(" ")[0]}
                      </Button>
                    ))}
                  </div>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      run("search", async () => {
                        const result = (await call("query", view.clients[reader].token, {
                          text: query,
                          freshness: "published",
                        })) as { hits: { assertionId: string; object: string; predicate: string; uncertainty: string }[] }
                        setHits(result.hits)
                      })
                    }
                  >
                    {pending === "search" ? "Searching…" : "Search"}
                  </Button>
                </div>
                {hits === null ? (
                  <p className="text-muted-foreground text-sm">No search yet. The corridor question is already assessed above.</p>
                ) : hits.length === 0 ? (
                  <p className="text-sm">No published hits in {view.clients[reader].name}&apos;s workspace.</p>
                ) : (
                  <ul className="grid gap-2">
                    {hits.map((hit) => (
                      <li key={hit.assertionId}>
                        <button className="border w-full px-3 py-2 text-left text-sm" onClick={() => openDrill(hit.assertionId)}>
                          <span className="font-mono text-xs">{hit.predicate}</span>
                          <span className="block">{hit.object}</span>
                          <span className="text-muted-foreground">{hit.uncertainty}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <Card>
                <CardHeader>
                  <CardTitle>Sources</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2">
                  {view.sources.map((source) => (
                    <div key={source.id} className="border px-3 py-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span>{source.title}</span>
                        <Badge variant={source.permitted ? "secondary" : "destructive"}>
                          {source.permitted ? "Permitted" : "Refused"}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground font-mono text-xs">
                        {short(source.hash)} · {source.byteLength} bytes · {source.checkpointId}
                      </p>
                    </div>
                  ))}
                </CardContent>
              </Card>
              {view.point ? <MapSurface lon={view.point.lon} lat={view.point.lat} label={view.point.label} /> : null}
            </div>

            <Card>
              <CardHeader>
                <CardTitle>Assertion ledger</CardTitle>
                <CardDescription>Superseded rows stay. Search does not treat them as the current head.</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Predicate</TableHead>
                      <TableHead>Value</TableHead>
                      <TableHead>Uncertainty</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {densities.concat(view.assertions.filter((item) => item.predicate !== "density.g-per-cm3")).map((row) => (
                      <TableRow key={row.id} className="cursor-pointer" onClick={() => openDrill(row.id)}>
                        <TableCell className="font-mono text-xs">{row.predicate}</TableCell>
                        <TableCell>{row.object}</TableCell>
                        <TableCell>{row.uncertainty}</TableCell>
                        <TableCell>{row.status}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="review" className="grid gap-4 lg:grid-cols-3">
            {(["ada", "ben", "cleo"] as const).map((key) => {
              const client = view.clients[key]
              return (
                <Card key={key}>
                  <CardHeader>
                    <CardTitle>{client.name}</CardTitle>
                    <CardDescription className="font-mono text-xs">{client.workspaceId}</CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-2 text-sm">
                    {client.error ? (
                      <p>
                        <Badge variant="destructive">{client.error.code}</Badge>
                        <span className="mt-2 block">{client.error.message}</span>
                      </p>
                    ) : (
                      <p>{client.current?.narrative ?? client.published?.narrative}</p>
                    )}
                    {client.published && client.error?.code === "stale-index" && (
                      <p className="text-muted-foreground">
                        Published generation {client.published.projectionGeneration} still says {client.published.decision}. That is not the current answer.
                      </p>
                    )}
                  </CardContent>
                </Card>
              )
            })}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle>Index</CardTitle>
                <CardDescription>
                  Generation {view.projection.generation} · journal {view.projection.journalSeq} / head {view.projection.headSeq} · {view.projection.status}
                </CardDescription>
              </CardHeader>
              <CardContent className="text-muted-foreground text-sm">
                Exact scan stays capped at 1 MiB and is the parity reference for corpora that fit. This desk searches the incremental projection. Semantic retrieval is not on this path.
                {view.results.at(-1) && (
                  <span className="mt-2 block font-mono text-xs">
                    Latest retained result {view.results.at(-1)?.resultId} · attempt {view.results.at(-1)?.attemptId}
                  </span>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="gates" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card>
              <CardHeader>
                <CardTitle>Production release</CardTitle>
                <CardDescription>NO-GO until the open gates are actually met. This review does not lift them.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2">
                {view.gates.map((gate) => (
                  <div key={gate.id} className="border px-3 py-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs">{gate.id}</span>
                      <Badge variant={gate.met ? "secondary" : "destructive"}>{gate.met ? "Met" : "Open"}</Badge>
                    </div>
                    <p className="text-muted-foreground mt-1">{gate.detail}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
            <div className="grid gap-4">
              <Card>
                <CardHeader>
                  <CardTitle>Owner holds</CardTitle>
                  <CardDescription>Four files changed after their pins. The pins were not refreshed.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2 text-sm">
                  {view.holds.map((hold) => (
                    <div key={hold.path} className="border px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs">{hold.path}</span>
                        <Badge variant="destructive">{hold.hold && !hold.pinRefreshed ? "Hold" : "Pin moved"}</Badge>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <CardTitle>Pillars</CardTitle>
                  <CardDescription>Responsibility boundaries. Not sixteen services.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-2">
                  {view.pillars.map((pillar) => (
                    <details key={pillar.id} className="border px-3 py-2 text-sm">
                      <summary className="cursor-pointer">
                        {pillar.name}{" "}
                        <span className="text-muted-foreground font-mono text-xs">{pillar.status}</span>
                      </summary>
                      <p className="mt-2">{pillar.responsibility}</p>
                      <p className="text-muted-foreground mt-1">{pillar.acceptanceEvidence[0]}</p>
                    </details>
                  ))}
                </CardContent>
              </Card>
              {view.releases.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle>Retained releases</CardTitle>
                  </CardHeader>
                  <CardContent className="grid gap-2 text-sm">
                    {view.releases.map((release) => (
                      <div key={release.id} className="border px-3 py-2">
                        <p className="font-mono text-xs">{release.id}</p>
                        <p>
                          {release.kind} · {release.production}
                        </p>
                        <p className="text-muted-foreground">{release.note}</p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run("qualification", async () => {
                    const result = (await call("qualification", ada, {})) as {
                      stages: { id: string; ok: boolean }[]
                      production: string
                    }
                    setTrace(result.stages)
                  })
                }
              >
                {pending === "qualification" ? "Running the path…" : "Run the engineering qualification trace"}
              </Button>
              {trace && (
                <ul className="grid gap-1 text-sm">
                  {trace.map((stage) => (
                    <li key={stage.id} className="flex items-center justify-between border px-2 py-1">
                      <span className="font-mono text-xs">{stage.id}</span>
                      <Badge variant={stage.ok ? "secondary" : "destructive"}>{stage.ok ? "Passed" : "Failed"}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </main>

      <Dialog open={drill !== null} onOpenChange={(open) => !open && setDrill(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-heading">Evidence drilldown</DialogTitle>
            <DialogDescription>
              {drill?.document.title} · bytes {drill?.bytesMatch ? "match the retained hash" : "do not match"}
            </DialogDescription>
          </DialogHeader>
          {drill && (
            <div className="grid max-h-[65vh] gap-3 overflow-auto text-sm">
              <p className="font-mono text-xs">
                {drill.document.hash}
                <br />
                checkpoint {drill.document.checkpointId} · permit {drill.document.permitId}
              </p>
              <p>
                {drill.assertion.object} · {drill.assertion.uncertainty} · {drill.assertion.status}
              </p>
              {drill.backbone && (
                <p className="text-muted-foreground font-mono text-xs">
                  native {drill.backbone.nativeId} · backbone {drill.backbone.backboneId}
                </p>
              )}
              <pre className="bg-muted overflow-auto p-3 font-mono text-xs whitespace-pre-wrap">{drill.excerpt}</pre>
              <ul className="grid gap-1">
                {drill.chain.map((item) => (
                  <li key={item.id} className="border px-2 py-1">
                    {item.object} · {item.uncertainty} · {item.status}
                    {item.corrects ? ` · corrects ${item.corrects}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )

  async function openDrill(assertionId: string) {
    setNotice(null)
    try {
      const detail = (await call("drilldown", ada, { assertionId })) as Drill
      setDrill(detail)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Drilldown failed closed.")
    }
  }
}
