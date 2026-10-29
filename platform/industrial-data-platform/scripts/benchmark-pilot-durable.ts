/** Bounded synthetic service workload. The queue, attempts, objects, processes,
 * API and publication belong to the existing application; this owns only its
 * disposable fixture and measurement. It neither admits results nor acts. */
import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { promisify } from "node:util"
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { capabilityDefinition, capabilityImplementation } from "../src/capabilities/catalog"
import { configuredCapabilityRuntimeCatalog } from "../src/capabilities/runtime-catalog"
import { documentedCapabilitySemantics } from "../src/capabilities/documented-profiles"
import { hashCanonical } from "../src/foundation/canonical"
import { Journal } from "../src/foundation/journal"
import { registerTransformation, type RegisteredTransformation, type RuntimeKind } from "../src/scaling/contracts"
import { retainedObservationReferences } from "../src/pilot/governed-compute"
import { shipmentExceptionFixture } from "../src/pilot/shipment-exception-rehearsal"
import { materialGenealogyFixture } from "../src/pilot/industrial-evidence-rehearsal"
import { calibratedWindowRehearsalCases } from "../src/pilot/calibrated-window-rehearsal"
import { POST as observationPost } from "../src/app/api/pilot/observations/route"
import { POST as computePost, GET as computeGet } from "../src/app/api/pilot/compute/route"
import { withProductFixture, verifyProductFixtureRemoved, type ProductFixture } from "../tests/product-test-fixture"
import { nativeCapabilityExample } from "../tests/fixtures/native-capability"
import { OwnedCommandRunner, OwnedCommandError } from "../../../scripts/local-stack-rehearsal/owned-command"
import { benchmarkOptions, compiledBuildArtifacts, descendantResources, distribution, resultPartiality } from "./durable-benchmark-support"

// Heterogeneous capability wire records are validated by the production API and kernel.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Wire = any
const command = promisify(execFile), MiB = 1024 * 1024, tenantId = "tenant-a"
const runtimes: RuntimeKind[] = ["node", "python", "rust", "julia"]
// Same explicit non-release protocol identities as the host acceptance harness.
// Kept local to avoid importing its browser/orchestration implementation into this CLI.
const hostProtocolEnvironment = () => Object.fromEntries(runtimes.map((runtime, index) => [`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST`, `sha256:${String(index + 1).repeat(64)}`]))
const backend = process.cwd(), root = path.resolve(backend, "../..")
const hashFile = async (file: string) => createHash("sha256").update(await fs.readFile(file)).digest("hex")

async function sourceIdentity() {
  const tracked = (await command("git", ["ls-files", "-z", "src", "scripts", "tests", "python", "rust", "julia", "package.json", "package-lock.json", "next.config.ts"], { cwd: backend })).stdout.split("\0").filter(Boolean)
  const files = [...tracked.map(name => path.join(backend, name)), ...["owned-command.ts", "host-kernel.ts", "unified-compute.ts"].map(name => path.join(root, "scripts/local-stack-rehearsal", name))].sort()
  const hashes = await Promise.all(files.map(async file => ({ path: path.relative(root, file), sha256: await hashFile(file) })))
  return { commit: (await command("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim(),
    trackedChanges: (await command("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: root })).stdout.trim().split("\n").filter(Boolean),
    files: hashes, treeDigest: hashCanonical(hashes) }
}

async function buildFromFrozenSource(receipt: Wire) {
  const runner = new OwnedCommandRunner(), startedAt = new Date().toISOString(), start = performance.now()
  const args = ["node_modules/next/dist/bin/next", "build", "--turbopack"]
  const env: NodeJS.ProcessEnv = { NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", ORPHIC_BUILD_TARGET: "host",
    ...Object.fromEntries(["PATH", "LANG", "LC_ALL", "TZ", "HOME"].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])) }
  receipt.build = { startedAt, command: [process.execPath, ...args], sourceTreeDigest: receipt.source.treeDigest,
    environmentKeys: Object.keys(env).sort(), backendBinarySha256: await hashFile(process.execPath), status: "FAILED", includedInServiceMetrics: false }
  const stop = new AbortController(), onSignal = () => stop.abort()
  process.once("SIGINT", onSignal); process.once("SIGTERM", onSignal)
  try {
    const result = await runner.run(process.execPath, args, { cwd: backend, env, signal: stop.signal, timeoutMs: 180_000, maxBufferBytes: 2 * MiB, terminationGraceMs: 1500 })
    receipt.build.stdoutSha256 = createHash("sha256").update(result.stdout).digest("hex")
    receipt.build.stderrSha256 = createHash("sha256").update(result.stderr).digest("hex")
    const after = await sourceIdentity(); assert.equal(after.treeDigest, receipt.source.treeDigest); assert.equal(after.trackedChanges.length, 0)
    receipt.build.artifacts = await compiledBuildArtifacts(path.join(backend, ".next"))
    receipt.build.nextBuildId = (await fs.readFile(path.join(backend, ".next/BUILD_ID"), "utf8")).trim()
    receipt.build.status = "PASS"
  } catch (error) {
    if (error instanceof OwnedCommandError) {
      receipt.build.stdoutSha256 = createHash("sha256").update(error.stdout).digest("hex")
      receipt.build.stderrSha256 = createHash("sha256").update(error.stderr).digest("hex")
      receipt.build.exitCode = error.code
    }
    throw error
  } finally {
    process.off("SIGINT", onSignal); process.off("SIGTERM", onSignal); await runner.drain()
    receipt.build.ownedProcessesQuiesced = true; receipt.build.elapsedMs = performance.now() - start; receipt.build.endedAt = new Date().toISOString()
  }
}

async function main() {
  assert.equal(process.env.ORPHIC_DURABLE_BENCHMARK, "true", "Explicit ORPHIC_DURABLE_BENCHMARK=true is required.")
  assert.equal(process.version, "v22.23.4", "Use the pinned backend Node runtime.")
  const options = benchmarkOptions(process.argv.slice(2)), output = path.resolve(options.output)
  assert.equal(options.output, output, "Receipt path must be absolute.")
  await fs.mkdir(path.dirname(output), { recursive: true, mode: 0o700 })
  const directoryReal = await fs.realpath(path.dirname(output)), rootReal = await fs.realpath(root)
  assert.ok(directoryReal !== rootReal && !directoryReal.startsWith(`${rootReal}${path.sep}`), "Retain receipts outside the checkout.")
  const receiptFile = await fs.open(output, "wx", 0o600)
  const receipt: Wire = { contract: "pilot.durable-workload-benchmark.v1", runId: randomUUID(), startedAt: new Date().toISOString(), status: "FAILED",
    scope: { environment: "LOCAL_SYNTHETIC_HOST_WORKERS", api: "COMPILED_NEXT_HTTP_WITH_SIGNED_JWT_AND_LOOPBACK_JWKS", authoritativeQueue: "POSTGRESQL",
      objectStorage: "LOCAL_S3_WITH_APPLICATION_ENCRYPTION", retention: "SYNTHETIC_FIXTURE_POLICY_NOT_PROVIDER_LOCK_QUALIFICATION", kernelIsolation: "HOST_PROCESS_GUARDIAN_NOT_NETWORK_NAMESPACE",
      imageIdentity: "PROTOCOL_STAND_IN_NOT_RELEASE_IMAGE", publication: "EXISTING_OUTBOX_PUBLISHER_AND_VERIFIED_HASH_CHAIN",
      representativeness: "Repeated small reference fixtures, equal family counts; no imagery/point-cloud volume, production tenant mix, failover, GPU, external sources or physical actions.",
      productionSloEstablished: false, productionCostEstablished: false, operationalAuthorization: false },
    limits: { ...options, output: undefined, phaseConcurrencies: [1, 2, 4], batchJobs: 6, supervisorProcesses: 4, kernelProcesses: 4, publisherProcesses: 1,
      jobDeadlineMs: 180_000, objectListingCeiling: 4096, resourceSampleIdleIntervalMs: 250, storageEveryResourceSamples: 4, sampleCeilingsAreNotHardCgroupLimits: true },
    phases: [], jobs: [], processes: [], cleanup: { verified: false }, negativeControls: {}, metricDefinitions: {
      quantiles: "Nearest-rank empirical distribution; null means no samples. Tiny samples do not establish tail SLOs.",
      submission: "Monotonic duration of compiled HTTP enqueue call, after request/source retention; includes auth and durable input activation.",
      queue: "First started-attempt database timestamp minus job-created database timestamp.",
      execution: "Terminal-attempt database timestamp minus started-attempt timestamp; includes object IO and supervision, not just kernel math.",
      resultRead: "Monotonic time from enqueue request start to authorized retained-result HTTP read completion; includes completion polling with100ms idle intervals and query overhead.",
      publication: "Outbox published_at minus outbox created_at, from the database; polling and durable journal append included.",
      endToEnd: "Job creation to outbox published_at, database clock; does not include source intake or downstream customer delivery.",
      resources: "Samples of harness RSS and its current descendants with 250ms idle intervals; actual cadence/overhead is reported. RSS sums can double-count shared pages and miss short-lived peaks. PG and S3 service RSS is excluded.",
      storage: "Actual private-database physical size, object stored bytes/count and journal bytes, before/after and bounded periodic samples. Shared cluster WAL and backing-store amplification excluded.",
    } }
  let fixtureResources: { database: string; bucket: string } | undefined
  const database = process.env.CLOSURE_PRODUCT_PG_URL ?? process.env.CLOSURE_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
  const redact = (value: string) => {
    let result = value
    for (const [key, secret] of Object.entries(process.env)) if (secret && secret.length >= 4 && /PASSWORD|SECRET|TOKEN|ENCRYPTION_KEY|DATABASE_URL|ACCESS_KEY/.test(key)) result = result.split(secret).join("[REDACTED]")
    return result.replace(/postgres(?:ql)?:\/\/[^\s"']+/g, "[REDACTED_POSTGRES_URL]")
  }
  const priorEnvironment = { ...process.env }
  try {
    assert.ok(database && endpoint, "Set loopback CLOSURE_PRODUCT_PG_URL and CLOSURE_E2E_S3_ENDPOINT through the existing fixture environment.")
    receipt.source = await sourceIdentity()
    assert.equal(receipt.source.trackedChanges.length, 0, "Commit reviewed source before measuring it.")
    await buildFromFrozenSource(receipt)
    receipt.versions = { node: process.version, python: (await command(process.env.PILOT_PYTHON_BIN ?? "python3", ["--version"])).stdout.trim(),
      rustc: (await command("rustc", ["--version"])).stdout.trim(), julia: (await command(process.env.PILOT_JULIA_BIN ?? "julia", ["--startup-file=no", "--version"])).stdout.trim(),
      rustKernelSha256: process.env.PILOT_RUST_BIN ? await hashFile(process.env.PILOT_RUST_BIN) : null }
    Object.assign(process.env, hostProtocolEnvironment(), { CLOSURE_PRODUCT_HTTP: "true" })
    await withProductFixture(database, endpoint, async f => {
      fixtureResources = { database: new URL(process.env.PILOT_DATABASE_URL!).pathname.slice(1), bucket: f.bucket }
      receipt.fixture = fixtureResources
      receipt.versions.postgresql = (await f.owner.pool.query("SELECT version() AS version")).rows[0].version
      await exercise(f, receipt, options)
    })
    receipt.cleanup = { ...receipt.cleanup, ...(await verifyProductFixtureRemoved(database, endpoint, fixtureResources!)), verified: true }
    const after = await sourceIdentity(); assert.equal(after.treeDigest, receipt.source.treeDigest, "Measured source changed during the workload.")
    assert.equal(after.trackedChanges.length, 0)
    assert.equal((await compiledBuildArtifacts(path.join(backend, ".next"))).digest, receipt.build.artifacts.digest, "Measured compiled artifacts changed during the workload.")
    receipt.build.artifactsUnchanged = true
    receipt.sourceUnchanged = true
    receipt.status = "PASS"
  } catch (error) {
    receipt.error = { name: error instanceof Error ? error.name : "Error", message: redact(error instanceof Error ? error.message : String(error)) }
    if (database && endpoint && fixtureResources) {
      try { receipt.cleanup = { ...receipt.cleanup, ...(await verifyProductFixtureRemoved(database, endpoint, fixtureResources)), verified: receipt.cleanup.ownedProcessesQuiesced === true } }
      catch (cleanupError) { receipt.cleanup.error = redact(String(cleanupError)) }
    }
    process.exitCode = 1
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in priorEnvironment)) delete process.env[key]
    Object.assign(process.env, priorEnvironment)
    receipt.endedAt = new Date().toISOString()
    await receiptFile.writeFile(`${JSON.stringify(receipt, null, 2)}\n`); await receiptFile.sync(); await receiptFile.close()
    console.log(JSON.stringify({ status: receipt.status, receipt: output, jobs: receipt.jobs.length, error: receipt.error ?? null, cleanup: receipt.cleanup }))
  }
}

async function exercise(f: ProductFixture, receipt: Wire, options: ReturnType<typeof benchmarkOptions>) {
  const candidates = configuredCapabilityRuntimeCatalog(backend), specs = candidates.map(registerTransformation)
  for (const spec of candidates) await f.owner.registerTransformation(spec)
  await f.owner.replaceWorkerContractBindings(specs)
  const privateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "orphic-host-benchmark-")), ledger = path.join(privateDirectory, "ledger")
  const s3 = new S3Client({ endpoint: process.env.PILOT_OBJECT_ENDPOINT, region: "us-east-1", forcePathStyle: true,
    credentials: { accessKeyId: process.env.PILOT_OBJECT_ACCESS_KEY!, secretAccessKey: process.env.PILOT_OBJECT_SECRET_KEY! } })
  const runner = new OwnedCommandRunner(), stop = new AbortController(), samplerStop = new AbortController()
  const pending: Promise<void>[] = [], unexpected: Error[] = []
  let stopping = false, ordinal = 0, currentConcurrency = 1, sampleCount = 0
  const epoch = performance.now(), baseUsage = process.cpuUsage(), sampleIntervals: number[] = [], sampleOverheads: number[] = []
  const resources = { samples: 0, parentPeakRssBytes: 0, descendantPeakRssBytes: 0, descendantPeakCount: 0, peakQueued: 0, peakActive: 0 }
  const baseEnv: NodeJS.ProcessEnv = { NODE_ENV: "production", ...Object.fromEntries(["PATH", "LANG", "LC_ALL", "TZ", "JULIA_DEPOT_PATH"].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])) }
  const sourceCache = new Map<string, Wire>()
  function check() { if (unexpected.length) throw unexpected[0]; if (stop.signal.aborted) throw new Error("Benchmark wall or signal ceiling reached.") }
  const wall = setTimeout(() => { unexpected.push(new Error("Benchmark wall-time ceiling reached.")); stop.abort() }, options.wallSeconds * 1000)
  const signalStop = () => { unexpected.push(new Error("Benchmark interrupted by process signal.")); stop.abort() }
  process.once("SIGTERM", signalStop); process.once("SIGINT", signalStop)
  function launch(role: string, script: string, args: string[], env: NodeJS.ProcessEnv, runtime?: RuntimeKind) {
    const witness: Wire = { role, runtime }; receipt.processes.push(witness)
    pending.push(runner.run(process.execPath, ["--import", "tsx", script, ...args], { cwd: backend, env, signal: stop.signal,
      timeoutMs: options.wallSeconds * 1000, maxBufferBytes: MiB, terminationGraceMs: 1500 })
      .then(() => { if (!stopping) unexpected.push(new Error(`${role}/${runtime ?? "shared"} exited before measurement completed.`)) })
      .catch(error => { if (!stopping || !(error instanceof OwnedCommandError) || !error.ownedProcessesQuiesced) unexpected.push(error instanceof Error ? error : new Error(String(error))) }))
    return witness
  }
  async function until(label: string, predicate: () => Promise<boolean>, timeoutMs = 180_000) {
    const end = performance.now() + timeoutMs
    while (performance.now() < end) { check(); if (await predicate()) return; await delay(100) }
    throw new Error(`Workload deadline exceeded: ${label}`)
  }
  const request = async (route: string, body?: unknown) => new Request(`http://local.test/api/pilot/${route}`, { method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${await f.sign("durable-workload-operator", ["pilot:compute", "pilot:compute-read", "pilot:observation-retain"])}`,
      "x-tenant-id": tenantId, "x-read-purpose": "compute-result-inspection", "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  async function retain(observation: Wire) {
    const digest = hashCanonical(observation), prior = sourceCache.get(digest); if (prior) return prior
    const response = await f.invoke(observationPost, await request("observations", { observation })), value = await response.json()
    assert.ok([200, 201].includes(response.status), JSON.stringify(value)); sourceCache.set(digest, value)
    return value
  }
  const ref = (value: Wire) => retainedObservationReferences([{ observationId: value.observationId, observationDigest: value.observationDigest }])[0]!
  const examples: { spec: RegisteredTransformation; payload: Wire; semantics: Wire; sources: Wire[] }[] = []
  for (const id of ["adapter.stac.pydantic", "spatial.rtree", "projection.corridor-delay.julia"] as const) {
    const fixture = nativeCapabilityExample(id)
    examples.push({ spec: specs.find(s => s.id === id)!, payload: { contract: "pilot.catalog-input.v1", tenantId, inputObservationIds: fixture.sources, input: fixture.input }, semantics: fixture.semantics,
      sources: fixture.sources.map(sourceId => id === "adapter.stac.pydantic" ? { id: sourceId, contract: "pilot.stac-document-claim.v1", tenantId,
        sourceDigest: fixture.input.sourceDigest, sourceUrl: fixture.input.sourceUrl, feature: fixture.input.feature, partial: true } : { id: sourceId, tenantId, partial: true, value: null }) })
  }
  for (const [id, payload] of [["logistics.shipment-exception", shipmentExceptionFixture(tenantId)], ["logistics.material-genealogy", materialGenealogyFixture(tenantId)],
    ["measurement.calibrated-window", calibratedWindowRehearsalCases(tenantId)[0].payload]] as [string, Wire][]) {
    examples.push({ spec: specs.find(s => s.id === id)!, payload, semantics: documentedCapabilitySemantics(id, payload)!,
      sources: payload.inputObservationIds.map((id: string) => ({ id, tenantId, synthetic: true, evidenceKind: "bounded-workload-reference-fixture", value: null })) })
  }
  receipt.workloads = examples.map(example => ({ family: example.spec.id, runtime: example.spec.runtime, specDigest: example.spec.specDigest,
    sourceDigest: example.spec.sourceDigest, payloadBytes: Buffer.byteLength(JSON.stringify(example.payload)), payloadDigest: hashCanonical(example.payload),
    sourceIds: example.payload.inputObservationIds, resources: example.spec.resources, network: example.spec.network }))
  async function prepare(example: typeof examples[number]) {
    const sources = []
    for (const observation of example.sources) sources.push(ref(await retain(observation)))
    const requestEvidence = ref(await retain({ id: `workload-request-${++ordinal}`, contract: "pilot.capability-request.v1", tenantId, request: example.payload }))
    const { spec } = example, definition = capabilityDefinition(spec), implementation = capabilityImplementation(spec), metadata = { purpose: "bounded-local-workload" }
    return { contract: "capability.job.v1", tenantId, capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
      implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: spec.runtime, specDigest: spec.specDigest },
      requestEvidence, sourceEvidence: sources, semantics: example.semantics, budget: { cpuMillis: spec.resources.cpuMillis, memoryMiB: spec.resources.memoryMiB, timeoutMs: spec.resources.timeoutMs, gpuCount: 0 },
      deadline: new Date(Date.now() + 180_000).toISOString(), idempotencyKey: `durable-workload-${ordinal}`, metadata, metadataDigest: hashCanonical(metadata) }
  }
  async function enqueue(example: typeof examples[number], phase: string, body?: Wire) {
    check(); const req = await request("compute", body ?? await prepare(example)), start = performance.now(), response = await f.invoke(computePost, req), value = await response.json()
    assert.equal(response.status, 202, JSON.stringify(value))
    const witness: Wire = { jobId: value.job.id, family: example.spec.id, runtime: example.spec.runtime, phase, requestToAcceptedMs: performance.now() - start,
      createdAt: value.job.createdAt, requestedDeadline: value.job.deadline ?? null, sourceObservationIds: value.job.inputObservationIds, inputDigest: value.job.inputDigest }
    receipt.jobs.push(witness)
    return { witness, start, spec: example.spec }
  }
  async function complete(item: Awaited<ReturnType<typeof enqueue>>) {
    const { witness, start, spec } = item
    await until(witness.jobId, async () => {
      const job = await f.owner.tenantJob(tenantId, witness.jobId)
      witness.state = job.state; witness.attempts = job.attempt; witness.errorCode = job.errorCode ?? null
      assert.ok(!["dead-letter", "cancelled"].includes(job.state), `${spec.id}: ${job.state}/${job.errorCode}`)
      assert.ok(job.attempt <= 1, `${spec.id} retried; a retry cannot be counted as a clean load pass.`)
      return job.state === "succeeded"
    })
    const response = await f.invoke(computeGet, await request(`compute?jobId=${witness.jobId}&include=result`)), view = await response.json()
    assert.equal(response.status, 200, JSON.stringify(view)); assert.equal(view.result.admission, "UNADMITTED"); assert.equal(view.result.contractId, spec.id)
    witness.requestToResultReadMs = performance.now() - start
    const history = await f.owner.tenantAttemptHistory(tenantId, witness.jobId)
    assert.equal(history.truncated, false); assert.equal(history.unrecordedThroughGeneration, 0); assert.equal(history.events.length, 2)
    const begin = history.events.find(e => e.phase === "started")!, end = history.events.find(e => e.phase === "terminal")!
    assert.equal(end.outcome, "succeeded"); assert.equal(end.attemptId, begin.attemptId)
    assert.equal(begin.selection.specDigest, spec.specDigest); assert.equal(begin.selection.sourceDigest, spec.sourceDigest)
    witness.attemptId = begin.attemptId; witness.outcome = end.outcome; witness.outputDigest = view.job.outputDigest
    witness.queueMs = Date.parse(begin.recordedAt) - Date.parse(witness.createdAt)
    witness.executionMs = Date.parse(end.recordedAt) - Date.parse(begin.recordedAt)
    witness.startedAt = begin.recordedAt; witness.finishedAt = end.recordedAt
    witness.partiality = resultPartiality(view.result.value); witness.resultDigest = hashCanonical(view.result.value)
    if (spec.id === "adapter.stac.pydantic") { assert.equal(view.result.value.observation.presence, "partial"); assert.equal(view.result.value.observation.observationTime, null) }
    if (spec.id === "spatial.rtree") assert.deepEqual(view.result.value.items.map((item: Wire) => item.id), ["box-a"])
    if (spec.id === "projection.corridor-delay.julia") assert.ok(view.result.value.missingSourceIds.includes("source-gap"))
    if (spec.id === "logistics.shipment-exception") assert.equal(view.result.value.result.category, "OBSERVED_EXCEPTION")
    if (spec.id === "logistics.material-genealogy") assert.equal(view.result.value.result.status, "ASSESSABLE_DECLARATION")
    if (spec.id === "measurement.calibrated-window") assert.equal(view.result.value.result.featureCovariance[0][0], 9.5)
    witness.referenceAssertionPassed = true
  }
  async function storage() {
    const databaseBytes = Number((await f.owner.pool.query("SELECT pg_database_size(current_database()) AS bytes")).rows[0].bytes)
    let token: string | undefined, objectCount = 0, objectBytes = 0
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: f.bucket, ContinuationToken: token }))
      for (const item of page.Contents ?? []) { objectCount++; objectBytes += item.Size ?? 0 }
      assert.ok(objectCount <= 4096, "Object-count safety ceiling exceeded.")
      token = page.IsTruncated ? page.NextContinuationToken : undefined
      if (page.IsTruncated) assert.ok(token, "Missing object-list continuation token.")
    } while (token)
    let journalBytes = 0
    try { journalBytes = (await fs.stat(path.join(ledger, "journal.jsonl"))).size } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
    const result = { databaseBytes, objectBytes, objectCount, journalBytes, totalScopedBytes: databaseBytes + objectBytes + journalBytes }
    assert.ok(result.totalScopedBytes <= options.storageMiB * MiB, "Scoped storage safety ceiling exceeded.")
    return result
  }
  let sampler: Promise<void> | undefined
  try {
    receipt.storageBefore = await storage()
    await f.owner.setQuota({ tenantId, maxQueued: 1, maxActive: 1, maxPayloadBytes: 65536 })
    await f.owner.setBudget(tenantId, 1)
    const controlExample = examples.find(e => e.spec.id === "logistics.shipment-exception")!, body = await prepare(controlExample)
    const control = await enqueue(controlExample, "negative-control-recovered", body)
    const duplicate = await f.invoke(computePost, await request("compute", body)); assert.equal(duplicate.status, 200)
    assert.equal((await duplicate.json()).job.id, control.witness.jobId)
    const refused = await f.invoke(computePost, await request("compute", await prepare(controlExample)))
    assert.equal(refused.status, 429)
    assert.equal(await f.worker.lease("pilot-worker-node:durable-budget-control", { runtime: "node", transformations: [controlExample.spec], leaseMs: 30_000 }), null)
    assert.equal((await f.owner.tenantJob(tenantId, control.witness.jobId)).attempt, 0)
    assert.equal(Number((await f.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.compute_cost")).rows[0].n), 0)
    receipt.negativeControls = { queuedLimitHttp429: true, duplicateHttp200SameJob: true, insufficientBudgetNoLeaseOrReservation: true,
      budgetLimitMicrousd: 1, unexpectedFailuresHidden: false }
    await f.owner.setBudget(tenantId, 1_000_000_000)
    await f.owner.setQuota({ tenantId, maxQueued: Math.max(options.phaseJobs, 6) + 1, maxActive: 1, maxPayloadBytes: 65536 })
    const workerEnvironment = () => ({ ...baseEnv, ...Object.fromEntries(Object.entries(process.env).filter(([key]) => ["PILOT_OIDC_ISSUER", "PILOT_OIDC_AUDIENCE", "PILOT_OIDC_JWKS_URL", "PILOT_METRICS_TOKEN", "PILOT_LOCAL_REHEARSAL", ...Object.keys(hostProtocolEnvironment())].includes(key) || key.startsWith("PILOT_OBJECT_") && !key.endsWith("_FILE"))), HOME: privateDirectory, TSX_DISABLE_CACHE: "1", PILOT_WORKER_POLL_MS: "100" })
    sampler = (async () => {
      let previousSample: number | null = null
      while (!samplerStop.signal.aborted) {
        const samplingStart = performance.now()
        if (previousSample !== null) sampleIntervals.push(samplingStart - previousSample)
        previousSample = samplingStart
        const rss = process.memoryUsage().rss, descendants = await descendantResources(process.pid)
        resources.samples++; resources.parentPeakRssBytes = Math.max(resources.parentPeakRssBytes, rss)
        resources.descendantPeakRssBytes = Math.max(resources.descendantPeakRssBytes, descendants.rssBytes); resources.descendantPeakCount = Math.max(resources.descendantPeakCount, descendants.count)
        assert.ok(rss <= options.parentMemoryMiB * MiB, "Parent RSS safety ceiling exceeded.")
        assert.ok(descendants.rssBytes <= options.descendantMemoryMiB * MiB, "Descendant RSS safety ceiling exceeded.")
        const row = (await f.owner.pool.query("SELECT count(*) FILTER(WHERE state='leased')::int active, count(*) FILTER(WHERE state IN ('queued','retry'))::int queued FROM scale_runtime.compute_job WHERE tenant_id=$1", [tenantId])).rows[0]
        resources.peakQueued = Math.max(resources.peakQueued, row.queued); resources.peakActive = Math.max(resources.peakActive, row.active)
        assert.ok(row.active <= currentConcurrency, "Observed active jobs exceed tenant concurrency.")
        if (sampleCount++ % 4 === 0) { const observed = await storage(); receipt.storagePeakScopedBytes = Math.max(receipt.storagePeakScopedBytes ?? 0, observed.totalScopedBytes) }
        sampleOverheads.push(performance.now() - samplingStart)
        await delay(250, undefined, { signal: samplerStop.signal }).catch(error => { if (!samplerStop.signal.aborted) throw error })
      }
    })().catch(error => { unexpected.push(error instanceof Error ? error : new Error(String(error))); stop.abort() })
    for (const runtime of runtimes) {
      const socket = path.join(privateDirectory, `${runtime}.sock`), ready = path.join(privateDirectory, `${runtime}.json`)
      const kernelEnv = { ...baseEnv, ...hostProtocolEnvironment(), HOME: privateDirectory, TSX_DISABLE_CACHE: "1", ORPHIC_HOST_ACCEPTANCE: "true", PILOT_LOCAL_REHEARSAL: "true",
        ...Object.fromEntries(["PILOT_RUST_BIN", "PILOT_JULIA_BIN", "PILOT_PYTHON_BIN"].filter(key => process.env[key]).map(key => [key, process.env[key]])) }
      const witness = launch("kernel", path.join(root, "scripts/local-stack-rehearsal/host-kernel.ts"), [runtime, socket, ready], kernelEnv, runtime)
      await until(`${runtime} kernel readiness`, async () => { try { witness.ready = JSON.parse(await fs.readFile(ready, "utf8")); assert.equal(witness.ready.runtime, runtime); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error } }, 60_000)
      const url = new URL(process.env.PILOT_DATABASE_URL!); url.username = `pilot_worker_${runtime}`
      launch("supervisor", "scripts/run-pilot-worker.ts", [], { ...workerEnvironment(), PILOT_DATABASE_URL: url.href, PILOT_SERVICE_ID: `pilot-worker-${runtime}`, PILOT_WORKER_RUNTIME: runtime, PILOT_KERNEL_SOCKET: socket }, runtime)
    }
    const publisherUrl = new URL(process.env.PILOT_DATABASE_URL!); publisherUrl.username = "pilot_publisher"
    launch("publisher", "scripts/run-outbox-publisher.ts", [], { ...baseEnv, HOME: privateDirectory, TSX_DISABLE_CACHE: "1", PILOT_PUBLISHER_DATABASE_URL: publisherUrl.href, PILOT_SERVICE_ID: "pilot-outbox", LEDGER_ROOT: ledger })
    await complete(control)
    async function phase(name: string, concurrency: number, count: number) {
      currentConcurrency = concurrency
      await f.owner.setQuota({ tenantId, maxQueued: Math.max(options.phaseJobs, 6) + 1, maxActive: concurrency, maxPayloadBytes: 65536 })
      const start = performance.now(), tasks: Promise<void>[] = []
      let admissionFailure: unknown
      try { for (let i = 0; i < count; i++) { const item = await enqueue(examples[i % examples.length], name); const task = complete(item); task.catch(() => undefined); tasks.push(task) } } catch (error) { admissionFailure = error }
      const settled = await Promise.allSettled(tasks), failed = settled.find(result => result.status === "rejected")
      if (admissionFailure) throw admissionFailure
      if (failed?.status === "rejected") throw failed.reason
      const elapsedMs = performance.now() - start
      receipt.phases.push({ name, concurrency, jobs: count, elapsedMs, completedJobsPerSecond: count * 1000 / elapsedMs })
      console.log(JSON.stringify({ phase: name, jobs: count, elapsedMs }))
    }
    for (const concurrency of [1, 2, 4]) await phase(`concurrency-${concurrency}`, concurrency, options.phaseJobs)
    const soakStart = performance.now(), soakEnd = soakStart + options.soakSeconds * 1000
    let soakJobs = 0
    while (performance.now() < soakEnd && soakJobs < options.soakJobs) { await phase(`soak-batch-${soakJobs / 6 + 1}`, 4, 6); soakJobs += 6 }
    receipt.soak = { requestedDurationMs: options.soakSeconds * 1000, elapsedMs: performance.now() - soakStart, jobs: soakJobs,
      stopReason: performance.now() >= soakEnd ? "TIME_WINDOW_REACHED_THEN_DRAINED" : "JOB_CEILING_REACHED", continuousProductionStabilityEstablished: false }
    await until("outbox drained", async () => Number((await f.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.compute_outbox WHERE published_at IS NULL")).rows[0].n) === 0, 30_000)
    const publications = (await f.owner.pool.query("SELECT job_id, event_id, created_at, published_at, attempts FROM scale_runtime.compute_outbox ORDER BY created_at")).rows
    assert.equal(publications.length, receipt.jobs.length)
    for (const job of receipt.jobs) {
      const event = publications.find(row => row.job_id === job.jobId); assert.ok(event?.published_at)
      job.publicationMs = event.published_at.getTime() - event.created_at.getTime(); job.createdToPublicationMs = event.published_at.getTime() - Date.parse(job.createdAt)
      job.publishAttempts = event.attempts; job.eventId = event.event_id
    }
    const journal = new Journal(ledger).read(); assert.equal(journal.length, receipt.jobs.length)
    assert.equal(new Set(journal.map(event => event.body.eventId)).size, journal.length)
    for (const job of receipt.jobs) assert.ok(journal.some(event => event.type === "compute.result.unadmitted" && event.body.eventId === job.eventId && event.body.jobId === job.jobId && event.body.tenantId === tenantId))
    receipt.journal = { verifiedChain: true, uniqueEvents: journal.length, sha256: await hashFile(path.join(ledger, "journal.jsonl")), tailHash: journal.at(-1)?.hash }
    const cost = (await f.owner.pool.query("SELECT count(*)::int reservations, sum(estimated_microusd)::text reserved, count(actual_microusd)::int actual_known, sum(actual_microusd)::text actual FROM scale_runtime.compute_cost")).rows[0]
    assert.equal(cost.reservations, receipt.jobs.length)
    receipt.cost = { reservations: cost.reservations, internalReservedMicrousd: cost.reserved, settledAttempts: cost.actual_known, internalSettledMicrousd: cost.actual,
      actualProviderInvoice: null, explanation: "Contract admission reservations are internal synthetic rates. This does not measure cloud invoices, labor, full-host energy or commercial unit economics." }
    const measured = receipt.jobs.filter((job: Wire) => job.phase !== "negative-control-recovered")
    const summarize = (jobs: Wire[]) => ({ jobs: jobs.length, submission: distribution(jobs.map(j => j.requestToAcceptedMs)), queue: distribution(jobs.map(j => j.queueMs)),
      execution: distribution(jobs.map(j => j.executionMs)), resultRead: distribution(jobs.map(j => j.requestToResultReadMs)), publication: distribution(jobs.map(j => j.publicationMs)),
      endToEnd: distribution(jobs.map(j => j.createdToPublicationMs)) })
    receipt.metrics = { overall: summarize(measured), byFamily: Object.fromEntries(examples.map(e => [e.spec.id, summarize(measured.filter((j: Wire) => j.family === e.spec.id))])),
      byPhase: Object.fromEntries(receipt.phases.map((phase: Wire) => [phase.name, summarize(measured.filter((job: Wire) => job.phase === phase.name))])) }
    receipt.counts = { accepted: receipt.jobs.length, measured: measured.length, succeeded: receipt.jobs.filter((j: Wire) => j.state === "succeeded").length,
      attempts: receipt.jobs.reduce((sum: number, j: Wire) => sum + j.attempts, 0), retries: receipt.jobs.reduce((sum: number, j: Wire) => sum + Math.max(0, j.attempts - 1), 0),
      errors: receipt.jobs.filter((j: Wire) => j.errorCode).length, deadlineFailures: receipt.jobs.filter((j: Wire) => j.outcome === "timeout").length,
      scientificPartial: receipt.jobs.filter((j: Wire) => j.partiality === "PARTIAL").length, declaredComplete: receipt.jobs.filter((j: Wire) => j.partiality === "DECLARED_COMPLETE").length,
      scientificCoverageUndeclared: receipt.jobs.filter((j: Wire) => j.partiality === "UNDECLARED").length, expectedQuotaRefusals: 1, expectedBudgetNoLease: 1 }
    receipt.storageAfter = await storage()
    receipt.storageGrowth = Object.fromEntries(Object.keys(receipt.storageBefore).map(key => [key, receipt.storageAfter[key] - receipt.storageBefore[key]]))
    check()
  } finally {
    samplerStop.abort(); await sampler
    stopping = true; stop.abort(); clearTimeout(wall)
    process.off("SIGTERM", signalStop); process.off("SIGINT", signalStop)
    await Promise.all(pending); await runner.drain()
    receipt.resources = { ...resources, observedSampleIntervals: distribution(sampleIntervals), observedSampleOverheads: distribution(sampleOverheads),
      parentCpuMicros: process.cpuUsage(baseUsage), parentLifetimeMaxRssKiB: process.resourceUsage().maxRSS, elapsedMs: performance.now() - epoch }
    s3.destroy()
    // The runner proves owned process groups are gone before this private tree is removed.
    receipt.cleanup.ownedProcessesQuiesced = true
    await fs.rm(privateDirectory, { recursive: true })
    receipt.cleanup.privateWorkingDirectoryRemoved = true
    if (unexpected.length) throw unexpected[0]
  }
}

main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
