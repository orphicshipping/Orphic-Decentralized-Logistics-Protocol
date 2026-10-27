import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { FoundationError, isFoundationError } from "../src/foundation/canonical"
import { handleRequest } from "../src/foundation/http"
import type { Foundation } from "../src/foundation/foundation"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { assertNormalizedObservation } from "../src/platform/contracts"
import { PORTFOLIO } from "../src/platform/pipeline"
import { AcquisitionRuntime } from "../src/platform/runtime"
import type { Fetched } from "../src/platform/transport"
import { UNINTEGRATED, wlsHandoff } from "../src/platform/wls"
import { censusJson, fixtureBodies } from "./source-fixtures"
import { foundation, repoRoot } from "./support"

function tempFoundation(clock?: () => Date) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ingestion-"))
  return foundation(root, clock ? { clock } : {})
}

function replayTransport(bodies: Map<string, Buffer>, calls: string[] = []) {
  const transport = async (sourceId: string): Promise<Fetched> => {
    calls.push(sourceId)
    const body = bodies.get(sourceId)
    if (!body) throw new Error(`blocked or unknown source was fetched: ${sourceId}`)
    return { body, contentType: "application/octet-stream", lastModified: null, status: 200 }
  }
  return { transport, calls }
}

function grant(fx: Foundation, action: string) {
  fx.journal.append(
    "right.granted",
    {
      right: {
        id: `right.portfolio.${action}`,
        principalId: PORTFOLIO.principal,
        workspaceId: PORTFOLIO.workspace,
        action,
        policyGeneration: 3,
        grantedAt: "2026-02-01T00:00:00.000Z",
        expiresAt: "2027-12-31T00:00:00.000Z",
      },
    },
    fx.now(),
  )
}

test("authorized families replay end to end and blocked families are not fetched", async () => {
  const fx = tempFoundation()
  preparePolyethylene(fx, repoRoot)
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const runtime = new AcquisitionRuntime(fx, transport)
  const report = await runtime.runPortfolio("worker-a")
  assert.equal(report.production, "NO-GO")
  assert.equal(report.qualified, false)
  assert.deepEqual([...new Set(calls)].sort(), [
    "cftc-cot",
    "eia-weekly-diesel",
    "fmcsa-company-census",
    "wb-pink-sheet",
  ])
  assert.equal(report.coverage.filter((row) => row.standing === "replay-demonstrated").length, 4)
  assert.equal(report.coverage.filter((row) => row.standing === "catalogued").length, 19)
  assert.equal(report.coverage.some((row) => row.qualified !== false), false)
  for (const id of ["sec-edgar", "samsara-vehicle-gps", "yahoo-hg", "fmcsa-qcmobile"]) {
    assert.equal(calls.includes(id), false)
    const row = report.coverage.find((item) => item.sourceId === id)
    assert.equal(row?.standing, "catalogued")
    assert.equal(row?.jobState, "blocked")
    assert.ok(row?.blocker)
  }
  const observations = [...fx.fold().candidates.values()].filter((item) => item.contract === "observation.normalized")
  assert.equal(observations.length, 1 + 3 + 64 + 2)
  assert.equal(observations.every((item) => item.standing === "UNADMITTED" && item.sourceTruthClaimed === false && item.canonicalId === null), true)
  assert.equal(observations.every((item) => item.scientificAuthority === false && item.identity === "UNRESOLVED"), true)
  assert.equal([...fx.fold().assertions.values()].some((item) => item.workspaceId === PORTFOLIO.workspace), false)
  const admissions = [...fx.fold().corpusAdmissions.values()]
  assert.equal(admissions.length, observations.length)
  assert.equal(admissions.every((item) => item.disposition === "REFUSED" && item.releaseEligible === false), true)
  const census = observations.find((item) => item.sourceId === "fmcsa-company-census")
  assert.match(JSON.stringify(census?.uncertainty), /UNRESOLVED/)
  assert.equal((census?.spatial as { presence?: string }).presence, "UNAVAILABLE")
  const diesel = observations.find((item) => item.recordKey === "eia:nus-diesel:2026-08-17")
  assert.equal((diesel?.native as { price: { unit: string } }).price.unit, "USD per gallon")
  const missing = observations.find((item) => item.recordKey === "wb:copper:2024-01")
  assert.equal((missing?.uncertainty as { kind: string }).kind, "missing")
  assert.equal(observations.some((item) => String(item.recordKey).includes("2026-09")), false)
  assert.equal(observations.filter((item) => item.sourceId === "cftc-cot").length, 2)
  assert.equal(fx.searchCandidates(LOCAL.tokens.cleo, "80806").hits.length, 0)
  assert.equal(fx.searchCandidates(PORTFOLIO.token, "80806").hits.length, 1)
  const handoff = wlsHandoff(fx, PORTFOLIO.token)
  assert.equal(handoff.production, "NO-GO")
  assert.equal(handoff.scientificAuthority, false)
  assert.equal(handoff.indexAuthority, false)
  assert.equal(handoff.unintegrated.length, UNINTEGRATED.length)
  assert.deepEqual(handoff.unintegrated.map((item) => item.status), ["unintegrated", "unintegrated", "unintegrated", "unintegrated"])
  assert.equal(handoff.observations.length, observations.length)
  assert.equal(handoff.admissions.every((item) => item.disposition === "REFUSED"), true)
  for (const id of ["fmcsa-company-census", "eia-weekly-diesel", "wb-pink-sheet", "cftc-cot"]) {
    const job = report.jobs.find((item) => item.sourceId === id)
    assert.equal(job?.state, "published")
    assert.equal(job?.progress.publication, "committed")
    assert.equal(job?.progress.retrieval, "completed")
    assert.equal(job?.progress.acquisition, "retained")
    assert.equal(job?.obligations.some((item) => item.status === "refused"), false)
    assert.equal(job?.obligations.some((item) => item.id === "obligation.unadmitted.v1" && item.status === "checked"), true)
  }
  const review = fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "review" })
  assert.equal(review.discriminant, "unadmitted-observation")
  assert.equal(review.authoritative, false)
  assert.equal(review.hits.length, 1)
  const authoritative = fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "authoritative" })
  assert.equal(authoritative.discriminant, "admitted-assertion")
  assert.equal(authoritative.authoritative, true)
  assert.equal(authoritative.hits.length, 0)
  const refusals = fx.retrieve(PORTFOLIO.token, { text: "fmcsa-company-census", mode: "refusal" })
  assert.equal(refusals.discriminant, "admission-refusal")
  assert.ok(refusals.records.length >= 1)
  const api = await handleRequest(
    new Request("http://desk.local/api/retrieve", {
      method: "POST",
      headers: { authorization: `Bearer ${PORTFOLIO.token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "80806", mode: "authoritative" }),
    }),
    ["retrieve"],
    { foundation: () => fx },
  )
  assert.equal(api.status, 200)
  const apiBody = (await api.json()) as { discriminant: string; hits: unknown[] }
  assert.equal(apiBody.discriminant, "admitted-assertion")
  assert.equal(apiBody.hits.length, 0)
  fx.journal.append(
    "right.granted",
    {
      right: {
        id: "right.portfolio.marker",
        principalId: PORTFOLIO.principal,
        workspaceId: PORTFOLIO.workspace,
        action: "marker",
        policyGeneration: 3,
        grantedAt: "2026-02-01T00:00:00.000Z",
        expiresAt: "2027-12-31T00:00:00.000Z",
      },
    },
    fx.now(),
  )
  fx.beginPublication(PORTFOLIO.token)
  assert.throws(
    () => fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "authoritative" }),
    (error: unknown) => isFoundationError(error) && error.code === "stale-index",
  )
  const reviewAgain = fx.retrieve(PORTFOLIO.token, { text: "80806", mode: "review" })
  const outsider = fx.retrieve(LOCAL.tokens.cleo, { text: "80806", mode: "review" })
  assert.equal(reviewAgain.discriminant === "unadmitted-observation" ? reviewAgain.hits.length : -1, 1)
  assert.equal(outsider.discriminant === "unadmitted-observation" ? outsider.hits.length : -1, 0)
})

test("duplicate replay, a new parser, and a schema change do not overwrite observations", async () => {
  const fx = tempFoundation()
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const first = new AcquisitionRuntime(fx, transport, { parserVersion: "parser.portfolio.v1" })
  const original = await first.runSource("fmcsa-company-census", "worker-a")
  assert.equal(original.state, "published")
  assert.equal(original.coverage, "replay-demonstrated")
  const again = await first.runSource("fmcsa-company-census", "worker-a")
  assert.equal(again.duplicateOf, original.jobId)
  assert.equal(fx.fold().candidates.size, 1)
  const nextParser = new AcquisitionRuntime(fx, transport, { parserVersion: "parser.portfolio.v2" })
  await nextParser.runSource("fmcsa-company-census", "worker-a")
  const nextSchema = new AcquisitionRuntime(fx, transport, { schemaVersion: "schema.observation.v2" })
  await nextSchema.runSource("fmcsa-company-census", "worker-a")
  assert.equal(fx.fold().candidates.size, 3)
  assert.equal([...fx.fold().candidates.values()].filter((item) => item.parserVersion === "parser.portfolio.v1" && item.schemaVersion === "schema.observation.v1").length, 1)
  assert.equal(calls.length, 4)
})

test("restart after retention does not fetch again", async () => {
  const fx = tempFoundation()
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const runtime = new AcquisitionRuntime(fx, transport, {
    afterRetain() {
      throw new Error("interrupt")
    },
  })
  await assert.rejects(() => runtime.runSource("eia-weekly-diesel", "worker-a"), /interrupt/)
  assert.equal(calls.length, 1)
  assert.equal(fx.fold().candidates.size, 0)
  assert.equal(fx.journal.read().some((event) => event.type === "source.captured"), true)
  const resumed = await runtime.runSource("eia-weekly-diesel", "worker-a")
  assert.equal(resumed.state, "published")
  assert.equal(calls.length, 1)
  assert.equal(fx.fold().candidates.size, 3)
})

test("a new process resumes a retained checkpoint from the journal", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ingestion-restart-"))
  const fx = foundation(root)
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const first = new AcquisitionRuntime(fx, transport, {
    afterRetain() {
      throw new Error("interrupt")
    },
  })
  await assert.rejects(() => first.runSource("cftc-cot", "worker-a"), /interrupt/)
  const reopened = new AcquisitionRuntime(foundation(root), transport)
  const job = await reopened.runSource("cftc-cot", "worker-a")
  assert.equal(job.state, "published")
  assert.equal(calls.length, 1)
  assert.equal(job.progress.acquisition, "retained")
  assert.equal(job.progress.publication, "committed")
  assert.equal(job.progress.retrieval, "completed")
  assert.equal(job.candidateIds.length, 2)
})

test("retry budget exhaustion stops the transport", async () => {
  const fx = tempFoundation()
  let calls = 0
  const runtime = new AcquisitionRuntime(
    fx,
    async () => {
      calls += 1
      throw new Error("source unavailable")
    },
    { retryBudget: 2 },
  )
  const exhausted = await runtime.runSource("cftc-cot", "worker-a")
  assert.equal(exhausted.state, "budget-exhausted")
  assert.equal(exhausted.failureClass, "acquisition-failed")
  assert.equal(calls, 2)
  const again = await runtime.runSource("cftc-cot", "worker-a")
  assert.equal(again.state, "budget-exhausted")
  assert.equal(calls, 2)
  assert.equal(fx.fold().candidates.size, 0)
})

test("malformed bytes are quarantined and an empty census is not a carrier denial", async () => {
  const fx = tempFoundation()
  const bad = new AcquisitionRuntime(fx, async () => ({
    body: Buffer.from("not-json", "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  const quarantined = await bad.runSource("fmcsa-company-census", "worker-a")
  assert.equal(quarantined.state, "quarantined")
  assert.equal(quarantined.failureClass, "parse-failed")
  assert.equal(fx.fold().candidates.size, 0)
  assert.equal(fx.fold().quarantines.size, 1)
  const emptyFx = tempFoundation()
  const empty = new AcquisitionRuntime(emptyFx, async () => ({
    body: Buffer.from("[]", "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  const result = await empty.runSource("fmcsa-company-census", "worker-a")
  assert.equal(result.state, "published")
  assert.equal(result.outcome, "NOT_RETURNED")
  assert.equal(result.candidateIds.length, 0)
  assert.match(result.note, /does not exist/)
})

test("conflicting observations stay separate", async () => {
  const fx = tempFoundation()
  let name = "J B HUNT TRANSPORT INC"
  const runtime = new AcquisitionRuntime(fx, async () => ({
    body: Buffer.from(censusJson(name), "utf8"),
    contentType: "application/json",
    lastModified: null,
    status: 200,
  }))
  await runtime.runSource("fmcsa-company-census", "worker-a")
  name = "OTHER NAME"
  await runtime.runSource("fmcsa-company-census", "worker-a")
  assert.equal(fx.fold().candidates.size, 2)
  assert.equal(fx.searchCandidates(PORTFOLIO.token, "80806").hits.length, 2)
  const resolutions = [...fx.fold().identityResolutions.values()]
  assert.equal(resolutions.length, 1)
  assert.equal(resolutions[0]?.decision, "REFUSED")
  assert.equal(resolutions[0]?.canonicalId, null)
  const refusal = runtime.refuseMerge(
    String([...fx.fold().identityCandidates.values()][0]?.observationId),
    String([...fx.fold().identityCandidates.values()][1]?.observationId),
    "name",
  )
  assert.equal(refusal.decision, "REFUSED")
  assert.equal(refusal.canonicalId, null)
  assert.equal([...fx.fold().identityCandidates.values()].every((item) => item.status === "UNRESOLVED" && item.canonicalId === null), true)
})

test("publication failure resumes without another fetch", async () => {
  const fx = tempFoundation()
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const failing = new AcquisitionRuntime(fx, transport, {
    failPublication() {
      throw new FoundationError("publication-failed", "The staged index was not committed.")
    },
  })
  const failed = await failing.runSource("cftc-cot", "worker-a")
  assert.equal(failed.state, "failed")
  assert.equal(failed.failureClass, "publication-failed")
  assert.equal(fx.fold().candidates.size, 2)
  const resumed = await new AcquisitionRuntime(fx, transport).runSource("cftc-cot", "worker-a")
  assert.equal(resumed.state, "published")
  assert.equal(calls.length, 1)
  assert.equal(fx.projectionState().status, "idle")
  assert.equal(fx.projectionState().journalSeq, fx.head().seq)
})

test("leases, cancellation, backpressure and expiry are enforced", async () => {
  let now = Date.parse("2026-10-24T22:00:00.000Z")
  const fx = tempFoundation(() => new Date(now))
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const runtime = new AcquisitionRuntime(fx, transport, { maxConcurrent: 2, leaseMs: 1000 })
  runtime.lease("fmcsa-company-census", "worker-a")
  runtime.lease("eia-weekly-diesel", "worker-b")
  assert.throws(
    () => runtime.lease("cftc-cot", "worker-c"),
    (error: unknown) => isFoundationError(error) && error.code === "backpressure",
  )
  assert.throws(
    () => runtime.lease("fmcsa-company-census", "worker-b"),
    (error: unknown) => isFoundationError(error) && error.code === "rate-limit",
  )
  const cancelled = runtime.cancel("eia-weekly-diesel", "worker-b")
  assert.equal(cancelled.state, "cancelled")
  now += 1001
  const taken = await runtime.runSource("fmcsa-company-census", "worker-b")
  assert.equal(taken.state, "published")
  assert.equal(calls.includes("eia-weekly-diesel"), false)
  assert.equal(calls.filter((id) => id === "fmcsa-company-census").length, 1)
})

test("cancellation after retention keeps the bytes and skips parsing", async () => {
  const fx = tempFoundation()
  const bodies = fixtureBodies()
  const { transport, calls } = replayTransport(bodies)
  const runtime = new AcquisitionRuntime(fx, transport, {
    afterRetain() {
      runtime.cancel("wb-pink-sheet", "worker-a")
    },
  })
  const job = await runtime.runSource("wb-pink-sheet", "worker-a")
  assert.equal(job.state, "cancelled")
  assert.equal(calls.length, 1)
  assert.equal(fx.fold().candidates.size, 0)
  assert.equal(fx.fold().documents.size, 1)
})

test("execution cannot admit, and rebuild, revocation and restore keep the boundary", async () => {
  const fx = tempFoundation()
  const bodies = fixtureBodies()
  const { transport } = replayTransport(bodies)
  const runtime = new AcquisitionRuntime(fx, transport)
  await runtime.runSource("fmcsa-company-census", "worker-a")
  const observation = [...fx.fold().candidates.values()][0]
  assert.ok(observation)
  assert.throws(
    () => assertNormalizedObservation({ ...observation, sourceTruthClaimed: true } as never),
    (error: unknown) => isFoundationError(error) && error.code === "contract",
  )
  assert.throws(
    () =>
      fx.recordAdmissionRefusal(PORTFOLIO.token, {
        observationId: "obs-forbid",
        observationDigest: "digest",
        artifactHash: "abc",
        sourceId: "fmcsa-company-census",
        idempotencyKey: "refuse-forbid",
        acquiredAt: fx.now(),
        eventTime: null,
        sourceTime: null,
        admit: true,
      }),
    (error: unknown) => isFoundationError(error) && error.code === "ncp-cannot-admit",
  )
  assert.throws(
    () =>
      fx.commitCorpusAdmission(PORTFOLIO.token, {
        candidateId: "obs-forbid",
        candidateDigest: "digest",
        idempotencyKey: "nope",
        policyId: "policy.synthetic-demonstration",
        policyAllowsAdmission: true,
        audience: "INTERNAL",
        sourceId: "fmcsa-company-census",
        identityStatus: "ISSUED",
        entityId: "entity-1",
        validTime: fx.now(),
        observedTime: fx.now(),
        acquiredTime: fx.now(),
        synthetic: true,
        sourceTruthClaimed: false,
        expectedHead: fx.head().hash,
        artifactHash: "abc",
      }),
    (error: unknown) => isFoundationError(error) && error.code === "forbidden",
  )
  fx.rebuildProjection(PORTFOLIO.token)
  assert.equal(fx.projectionState().journalSeq, fx.head().seq)
  assert.equal(fx.searchCandidates(PORTFOLIO.token, "80806").hits.length, 1)
  grant(fx, "restore")
  const restored = fx.restoreTo(PORTFOLIO.token, fs.mkdtempSync(path.join(os.tmpdir(), "restore-")))
  assert.equal(restored.searchCandidates(PORTFOLIO.token, "80806").hits.length, 1)
  assert.equal(restored.fold().corpusAdmissions.size, 1)
  const sealed = fx.restoreTo(PORTFOLIO.token, fs.mkdtempSync(path.join(os.tmpdir(), "sealed-")), null)
  assert.equal(sealed.sealStatus().sealed, true)
  assert.throws(
    () => sealed.searchCandidates(PORTFOLIO.token, "80806"),
    (error: unknown) => isFoundationError(error) && error.code === "policy-owner-unavailable",
  )
  grant(fx, "revoke")
  fx.revokeRight(PORTFOLIO.token, "right.portfolio.read")
  assert.throws(
    () => fx.searchCandidates(PORTFOLIO.token, "80806"),
    (error: unknown) => isFoundationError(error) && error.code === "forbidden",
  )
})
