import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { canonical, hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { executeTransformationViaKernelExecutor, startKernelExecutor } from "../src/pilot/kernel-executor"
import { runTerminableJsonProcess } from "../src/pilot/node-kernel-process"
import { pilotRehearsalCases } from "../src/pilot/rehearsal"
import { executeTransformation, validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation, TransformationRegistry, type RuntimeKind } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { repoRoot } from "./support"

type RecordValue = Record<string, unknown>
const denied = (error: unknown) => isFoundationError(error) && error.code === "worker-output-contract"
function fixture(runtime: Extract<RuntimeKind, "python" | "julia">) {
  const source = pilotRehearsalCases(runtime)[0]!
  const spec = new TransformationRegistry().register(scalingTransformationCatalog(repoRoot).find(spec => spec.id === source.transformationId)!).spec
  const payload = structuredClone(source.payload) as RecordValue, now = "2026-10-27T12:00:00.000Z"
  const job: ComputeJob = { id: `native-binding-${runtime}`, tenantId: "pilot-huron-south", contractId: spec.id, contractVersion: spec.version, idempotencyKey: `native-binding-${runtime}`, inputDigest: hashCanonical(payload), parameterDigest: hashCanonical({}), inputObservationIds: payload.sourceIds as string[] ?? ["obs-synthetic-stac"], payload, payloadBytes: Buffer.byteLength(JSON.stringify(payload)), priority: 0, state: "leased", attempt: 1, maxAttempts: 1, availableAt: now, leaseOwner: "native-binding", leaseToken: null, leaseUntil: now, outputDigest: null, outputObservationIds: [], outputArtifactIds: [], outputAdmission: "UNADMITTED", errorCode: null, errorDetail: null, createdAt: now, updatedAt: now }
  return { spec, payload, job }
}
function available(runtime: "python" | "julia"): boolean {
  const binary = runtime === "python" ? process.env.PILOT_PYTHON_BIN ?? "python3" : process.env.PILOT_JULIA_BIN ?? "julia"
  const result = spawnSync(binary, ["--version"], { encoding: "utf8", timeout: 10_000 })
  return (result.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT"
}

test("actual Pydantic output stays bound to source values, quality, coverage and its closed receipt", { timeout: 30_000 }, async context => {
  if (!available("python")) { context.skip("The native Pydantic provider is required for this conformance test."); return }
  const f = fixture("python"), actual = await executeTransformation(f.job, f.spec, context.signal)
  assert.deepEqual(validateTransformationResult(f.job, f.spec, actual), actual)
  const observation = (actual.value as { observation: RecordValue }).observation
  assert.equal(observation.presence, "partial")
  assert.equal(observation.review, "unreviewed")
  for (const change of [
    (value: RecordValue) => { (value.observation as RecordValue).value = "executor-invented-collection" },
    (value: RecordValue) => { value.uncontractedPayload = "executor-controlled" },
    (value: RecordValue) => { (value.adapter as RecordValue).uncontractedPayload = "executor-controlled" },
    (value: RecordValue) => { (value.observation as RecordValue).uncertainty = JSON.stringify({ "eo:cloud_cover": -999 }) },
    (value: RecordValue) => { ((value.observation as RecordValue).coverage as RecordValue).note = "all fields were measured" },
  ]) {
    const forged = structuredClone(actual); change(forged.value as RecordValue)
    assert.throws(() => validateTransformationResult(f.job, f.spec, forged), denied)
  }
})

test("Pydantic Unicode and floating quality JSON, interval+point times and conflict deduplication remain accepted", { timeout: 30_000 }, async context => {
  if (!available("python")) { context.skip("The native Pydantic provider is required for this conformance test."); return }
  const f = fixture("python"), feature = f.payload.feature as RecordValue
  feature.collection = "熱影"
  feature.geometry = {}
  feature.assets = { scene: { href: "https://example.test/scene" } }
  feature.properties = { datetime: "2026-10-27T00:00:00.000Z", start_datetime: "2026-10-26T23:00:00.000Z", end_datetime: "2026-10-27T00:00:00.000Z", "eo:quality": { label: "熱影", tiny: 1e-7, nested: [0, false, null] } }
  f.payload.conflictsWith = ["source-conflict", "source-conflict"]
  f.job.inputDigest = hashCanonical(f.payload)
  const actual = await executeTransformation(f.job, f.spec, context.signal)
  assert.deepEqual(validateTransformationResult(f.job, f.spec, actual), actual)
  const observation = (actual.value as { observation: RecordValue }).observation
  assert.equal(observation.value, "熱影"); assert.equal(observation.presence, "present")
  assert.deepEqual(observation.conflictsWith, ["source-conflict"])
})

test("actual Julia output binds exact target coverage/order, parameters and summary input identity", { timeout: 60_000 }, async context => {
  if (!available("julia")) { context.skip("The native Julia provider is required for this conformance test."); return }
  const f = fixture("julia"), actual = await executeTransformation(f.job, f.spec, context.signal)
  assert.deepEqual(validateTransformationResult(f.job, f.spec, actual), actual)
  const value = actual.value as { results: RecordValue[]; admission: string; authoritative: boolean }
  assert.equal(value.results.length, 4); assert.equal(value.admission, "UNADMITTED"); assert.equal(value.authoritative, false)
  for (const change of [
    (value: RecordValue) => { value.results = (value.results as unknown[]).slice(0, 1) },
    (value: RecordValue) => { (value.results as unknown[]).reverse() },
    (value: RecordValue) => { value.uncontractedPayload = "executor-controlled" },
    (value: RecordValue) => { (value.model as RecordValue).randomSeed = 999 },
    (value: RecordValue) => { (value.parameters as RecordValue).feedback = 999 },
    (value: RecordValue) => { (value.coverage as RecordValue).observedTargets = [0] },
    (value: RecordValue) => { (value.results as RecordValue[])[0]!.meanUtilization = 999 },
    (value: RecordValue) => { (value.summaryObservation as RecordValue).digest = "e".repeat(64) },
    (value: RecordValue) => { (value.summaryObservation as RecordValue).value = 999 },
    (value: RecordValue) => { (value.results as RecordValue[])[0]!.uncontractedPayload = "executor-controlled" },
  ]) {
    const forged = structuredClone(actual); change(forged.value as RecordValue)
    assert.throws(() => validateTransformationResult(f.job, f.spec, forged), denied)
  }
  const unknown = structuredClone(f.job)
  delete ((unknown.payload as RecordValue).observations as RecordValue[])[0]!.uncertainty
  assert.throws(() => validateTransformationResult(unknown, f.spec, actual), denied)
})

test("Julia zero-uncertainty output has independently checkable delay values without a Monte Carlo equivalence claim", { timeout: 60_000 }, async context => {
  if (!available("julia")) { context.skip("The native Julia provider is required for this conformance test."); return }
  const f = fixture("julia")
  for (const observation of f.payload.observations as RecordValue[]) if (observation.utilization !== null) observation.uncertainty = 0
  f.job.inputDigest = hashCanonical(f.payload)
  const actual = await executeTransformation(f.job, f.spec, context.signal)
  assert.deepEqual(validateTransformationResult(f.job, f.spec, actual), actual)
  const forged = structuredClone(actual), value = forged.value as { results: RecordValue[] }
  value.results[0]!.delayMeanHours = Number(value.results[0]!.delayMeanHours) + 0.1
  assert.throws(() => validateTransformationResult(f.job, f.spec, forged), denied)
})

test("canonical process encoding preserves exact native bytes including numeric-looking object keys", async context => {
  const input = { z: 0, nested: { "2": "two", "10": "ten", absent: null }, a: "π" }
  assert.notEqual(canonical(input), JSON.stringify(JSON.parse(canonical(input))))
  const command = { file: process.execPath, args: ["-e", "let raw='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>raw+=x);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({raw})))"], input, signal: context.signal }
  assert.deepEqual(await runTerminableJsonProcess({ ...command, inputEncoding: "canonical.v1" }), { raw: canonical(input) })
  assert.deepEqual(await runTerminableJsonProcess(command), { raw: JSON.stringify(input) })
})

test("actual Julia RPC and supervisor bind the same canonical input across insertion order and numeric-looking keys", { timeout: 60_000 }, async context => {
  if (!available("julia")) { context.skip("The native Julia provider is required for this conformance test."); return }
  const f = fixture("julia")
  f.payload.encodingWitness = { "2": "two", "10": "ten", z: null }
  const nativeInput = structuredClone(f.payload)
  const payload = { contract: "pilot.catalog-input.v1", tenantId: f.job.tenantId, inputObservationIds: f.job.inputObservationIds, input: nativeInput }
  const job = { ...f.job, payload, inputDigest: hashCanonical(payload), payloadBytes: Buffer.byteLength(JSON.stringify(payload)) }
  const spec = registerTransformation({ ...f.spec, deployment: "immutable-image", imageDigest: `sha256:${"a".repeat(64)}` })
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "orphic-julia-rpc-binding-")), socketPath = path.join(directory, "executor.sock")
  const executor = await startKernelExecutor({ socketPath, runtime: "julia", specs: [spec] })
  try {
    const actual = await executeTransformationViaKernelExecutor(job, spec, context.signal, socketPath)
    const summary = (actual.value as { summaryObservation: RecordValue }).summaryObservation
    assert.equal(summary.digest, hashCanonical(nativeInput))
    assert.notEqual(summary.digest, hashCanonical({ ...nativeInput, targets: [0] }))
    assert.deepEqual(validateTransformationResult(job, spec, actual), actual)
    const reordered = JSON.parse(canonical(job)) as ComputeJob
    assert.deepEqual(validateTransformationResult(reordered, spec, actual), actual)
    const direct = await executeTransformation(job, spec, context.signal)
    assert.deepEqual(direct, actual)
    const forged = structuredClone(actual); (forged.value as { summaryObservation: RecordValue }).summaryObservation.digest = "0".repeat(64)
    assert.throws(() => validateTransformationResult(job, spec, forged), denied)
  } finally { await executor.close(); await fs.rm(directory, { recursive: true, force: true }) }
})
