import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import test from "node:test"
import { spawnSync } from "node:child_process"

import { canonical, hashCanonical, sha256 } from "../src/foundation/canonical"
import { COMPUTE_ENERGY_PROGRAM_FILES, computeEnergyProgramDigest, computeEnergySpec, createComputeEnergyHandler, notationsCommit, validateComputeEnergyReceipt, type ComputeEnergyPayload, type ComputeEnergyRequest } from "../src/pilot/compute-energy"
import { computeResultObjectKey, createOperationsRequestObservation, createRetainedObservationEnvelope, retainedComputeResultDigest, validateRetainedComputeResult } from "../src/pilot/governed-compute"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const nativeBinary = process.env.ORPHIC_COMPUTE_ENERGY_BIN
const native = { skip: !nativeBinary && "set ORPHIC_COMPUTE_ENERGY_BIN to the built native runtime" }

function fixture() {
  const request = JSON.parse(fs.readFileSync(path.join(repoRoot, "rust/compute-energy/examples/pipeline.json"), "utf8")) as ComputeEnergyRequest
  const source = createRetainedObservationEnvelope(request.tenantId, { id: "synthetic-imu", tenantId: request.tenantId, contract: "synthetic-imu.v1", values: request.samples })
  request.sources = [{ observationId: source.observationId, digest: source.observationDigest.slice(7) }]
  const retained = createRetainedObservationEnvelope(request.tenantId, createOperationsRequestObservation("synthetic-request", request.tenantId, request))
  const reference = (r: typeof source) => ({ observationId: r.observationId, observationDigest: r.observationDigest, objectKey: r.objectKey })
  const payload: ComputeEnergyPayload = { request, requestEvidence: reference(retained), sourceEvidence: [reference(source)] }
  const objects = new Map<string, unknown>([[source.objectKey, source], [retained.objectKey, retained]])
  const registry = new TransformationRegistry(), spec = registry.register(computeEnergySpec(repoRoot, "cpu")).spec
  const queue = new ReferenceComputeQueue({ registry })
  queue.setQuota({ tenantId: request.tenantId, maxQueued: 4, maxActive: 1, maxPayloadBytes: 128 * 1024 })
  const enqueue = () => queue.enqueue({ tenantId: request.tenantId, contractId: spec.id, contractVersion: spec.version,
    idempotencyKey: request.requestId, inputDigest: hashCanonical(payload), parameters: {}, inputObservationIds: request.sources.map(s => s.observationId), payload })
  const worker = new ComputeWorker(queue, registry, "compute-energy-rehearsal")
  const options = {
    binaryPath: nativeBinary || "/unbuilt-native-runtime",
    binarySha256: nativeBinary ? sha256(fs.readFileSync(nativeBinary)) : "a".repeat(64), programDigest: computeEnergyProgramDigest(repoRoot),
    loadRetainedJson: async (tenantId: string, key: string) => { assert.equal(tenantId, request.tenantId); assert.ok(objects.has(key)); return objects.get(key) },
    retainOutput: async (...[job, registered, output, signal]: Parameters<Parameters<typeof createComputeEnergyHandler>[0]["retainOutput"]>) => {
      assert.equal(job.leaseToken, null); assert.equal(signal.aborted, false)
      const envelope = { jobId: job.id, contractId: registered.id, contractVersion: registered.version, imageDigest: registered.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope); objects.set(computeResultObjectKey(job.id, digest), structuredClone(envelope))
      return { digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    },
  }
  return { request, payload, objects, registry, spec, queue, worker, options, enqueue }
}

test("Notations commitment framing agrees with independently constructed bytes", () => {
  // Python struct.pack('<Q', ...) framing for tag='t', fields=[b'ab', b''].
  const bytes = Buffer.from("0100000000000000740200000000000000020000000000000061620000000000000000", "hex")
  assert.equal(notationsCommit("t", [Buffer.from("ab"), Buffer.alloc(0)]), createHash("sha256").update(bytes).digest("hex"))
  assert.notEqual(notationsCommit("t", [Buffer.from("ab"), Buffer.alloc(0)]), notationsCommit("t", [Buffer.from("a"), Buffer.from("b")]))
})

test("CPU and CUDA specifications declare their actual resources without activating a release", () => {
  const cpu = computeEnergySpec(repoRoot, "cpu"), gpu = computeEnergySpec(repoRoot, "cuda")
  assert.equal(cpu.runtime, "rust"); assert.equal(cpu.resources.gpuCount, 0); assert.equal(gpu.resources.gpuCount, 1)
  assert.equal(gpu.network, "none"); assert.equal(gpu.cacheable, false); assert.equal(gpu.outputAdmission, "UNADMITTED")
  assert.equal(new TransformationRegistry().register(gpu).spec.productionReady, false)
})

test("program commitment covers both vendored dependency manifests", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-energy-program-"))
  const manifests = ["vendor/notations/execution-commitment/Cargo.toml", "vendor/notations/execution-serialization/Cargo.toml"]
  const files = [...new Set([...COMPUTE_ENERGY_PROGRAM_FILES, ...manifests])]
  try {
    for (const file of files) {
      const destination = path.join(directory, "rust/compute-energy", file)
      fs.mkdirSync(path.dirname(destination), { recursive: true })
      fs.copyFileSync(path.join(repoRoot, "rust/compute-energy", file), destination)
    }
    const original = computeEnergyProgramDigest(directory)
    for (const file of manifests) {
      const destination = path.join(directory, "rust/compute-energy", file), before = fs.readFileSync(destination)
      fs.appendFileSync(destination, "\n# changed build input\n")
      assert.notEqual(computeEnergyProgramDigest(directory), original, file)
      fs.writeFileSync(destination, before)
    }
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
})

test("native output sample identity survives the existing canonical JSON custody boundary", native, () => {
  const f = fixture()
  f.request.inputFrame = "world-local"
  f.request.stages = [{ kind: "affine3", fromFrame: "world-local", toFrame: "world-local",
    linear: [[-1,0,0],[0,1,0],[0,0,1]], translation: [0,0,0] }]
  f.request.samples = [[0,1,1,0,-1,-1,0,1,1]]
  const execution = spawnSync(nativeBinary!, [], { input: JSON.stringify(f.request), encoding: "utf8" })
  assert.equal(execution.status, 0, execution.stderr)
  const receipt = JSON.parse(execution.stdout) as { samples: number[][] }
  validateComputeEnergyReceipt(receipt, f.request, f.options.programDigest)
  // PilotObjectStore.putJson uses this exact canonical encoder, which encodes -0 as 0.
  const reopened = JSON.parse(canonical(receipt))
  assert.doesNotThrow(() => validateComputeEnergyReceipt(reopened, f.request, f.options.programDigest))
  assert.equal(Object.is(receipt.samples[0]![3], -0), false)
  assert.deepEqual(receipt.samples[0], [0,1,1,0,-1,-1,0,1,1])
  // A noncanonical reply must not enter custody, even if its digest uses canonical zero.
  reopened.samples[0][3] = -0
  assert.throws(() => validateComputeEnergyReceipt(reopened, f.request, f.options.programDigest), /sample output/)
})

test("all vendored Notations files match their pinned upstream Git blobs", () => {
  const root = path.join(repoRoot, "rust/compute-energy")
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "vendor/notations/PROVENANCE.json"), "utf8")) as { revision: string; files: Array<{ path: string; gitBlob: string }> }
  assert.equal(manifest.revision, "b40abcc2160de5c91d98dd6eeb2ffd0615426fa1")
  for (const file of manifest.files) {
    const bytes = fs.readFileSync(path.join(root, file.path))
    assert.equal(createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"), file.gitBlob, file.path)
  }
})

test("native CPU process completes through the existing queue, worker and retained-result contracts", native, async () => {
  const f = fixture(); f.enqueue()
  f.worker.register(f.spec.id, f.spec.version, createComputeEnergyHandler(f.options))
  const completed = await f.worker.runOnce(); assert.equal(completed.status, "succeeded")
  if (completed.status !== "succeeded") return
  assert.equal(completed.job.outputAdmission, "UNADMITTED"); assert.equal(completed.job.outputObservationIds.length, 0)
  assert.equal(completed.job.outputArtifactIds.length, 1)
  const envelope = validateRetainedComputeResult(f.objects.get(computeResultObjectKey(completed.job.id, completed.job.outputDigest!)), completed.job)
  const receipt = envelope.value as { samples: number[][]; telemetry: { deviceEnergyMillijoules: null } }
  assert.deepEqual(receipt.samples[0], [95.5,203,306,-5,4,6,0,0,9.80665])
  assert.equal(receipt.telemetry.deviceEnergyMillijoules, null)
})

test("changed numerical values are refused against the separately retained request", native, async () => {
  const f = fixture(); f.request.samples[0]![0] = 999; f.enqueue()
  f.worker.register(f.spec.id, f.spec.version, createComputeEnergyHandler(f.options))
  const result = await f.worker.runOnce(); assert.equal(result.status, "retry")
  if (result.status === "retry") { assert.match(result.job.errorDetail!, /retained claim/); assert.equal(result.job.outputDigest, null) }
})

test("source digest mismatch and cross-tenant requests fail before native execution", native, async () => {
  const f = fixture(); const queued = f.enqueue().job, handler = createComputeEnergyHandler(f.options)
  const run = (job: typeof queued) => handler({ job: { ...job, leaseToken: null }, spec: f.spec, signal: new AbortController().signal })
  await assert.rejects(run({ ...queued, tenantId: "other-tenant" }), /another tenant/)
  const changed = structuredClone(queued); const p = changed.payload as ComputeEnergyPayload
  p.request.sources[0]!.digest = "f".repeat(64); changed.inputDigest = hashCanonical(p)
  await assert.rejects(run(changed), /retained claim/)
})

test("native binary pinning, program pinning and cancellation are enforced", native, async () => {
  const f = fixture(), queued = f.enqueue().job
  const context = { job: { ...queued, leaseToken: null }, spec: f.spec, signal: new AbortController().signal }
  await assert.rejects(createComputeEnergyHandler({ ...f.options, binarySha256: "0".repeat(64) })(context), /pinned binary/)
  await assert.rejects(createComputeEnergyHandler({ ...f.options, programDigest: "0".repeat(64) })(context), /exact request/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(createComputeEnergyHandler(f.options)({ ...context, signal: controller.signal }), /cancelled/)
})

test("a wrong retention digest cannot complete a native compute job", native, async () => {
  const f = fixture(); f.enqueue()
  f.worker.register(f.spec.id, f.spec.version, createComputeEnergyHandler({ ...f.options, retainOutput: async (...args) => ({ ...await f.options.retainOutput(...args), digest: "0".repeat(64) }) }))
  const result = await f.worker.runOnce(); assert.equal(result.status, "retry")
  if (result.status === "retry") assert.match(result.job.errorDetail!, /retention failed/)
})

test("cross-runtime commitments and output integrity reject swapped or corrupted native receipts", native, () => {
  const f = fixture(), execution = spawnSync(nativeBinary!, [], { input: JSON.stringify(f.request), encoding: "utf8" })
  assert.equal(execution.status, 0, execution.stderr)
  const receipt = JSON.parse(execution.stdout) as Record<string, unknown>
  validateComputeEnergyReceipt(receipt, f.request, f.options.programDigest)
  assert.throws(() => validateComputeEnergyReceipt({ ...receipt, tenantId: "other-tenant" }, f.request, f.options.programDigest), /exact request/)
  assert.throws(() => validateComputeEnergyReceipt({ ...receipt, samples: [[0,0,0,0,0,0,0,0,0]] }, f.request, f.options.programDigest), /output digest/)
  assert.throws(() => validateComputeEnergyReceipt({ ...receipt, telemetry: { ...(receipt.telemetry as object), deviceEnergyMillijoules: 0 } }, f.request, f.options.programDigest), /scope/)
})
