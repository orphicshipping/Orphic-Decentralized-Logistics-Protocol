import assert from "node:assert/strict"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import test from "node:test"
import { buildSpatialIndex } from "../src/decision/spatial-index"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { executeTransformationViaKernelExecutor } from "../src/pilot/kernel-executor"
import { retainedComputeResultDigest, validateRetainedComputeResult } from "../src/pilot/governed-compute"
import { validateTransformationResult } from "../src/pilot/runtime-output"
import { BUILT_IMAGE_NAMES, BUILT_IMAGE_TARGETS } from "../src/pilot/release-image-map"
import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { repoRoot } from "./support"

const compose = fs.readFileSync(path.join(repoRoot, "deploy/pilot/compose.yml"), "utf8")
function service(name: string) {
  const block = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-zA-Z][\\w-]*:|^\\S|$(?![\\s\\S]))`, "m").exec(compose)
  assert.ok(block, name)
  return block[1]
}

test("native build targets belong to isolated kernels while supervisors keep runtime-specific custody", () => {
  const targets = BUILT_IMAGE_NAMES.map(role => BUILT_IMAGE_TARGETS[role].service)
  assert.equal(new Set(targets).size, 10)
  assert.ok(targets.indexOf("worker-node") < targets.indexOf("kernel-julia"))
  for (const runtime of ["python", "rust", "julia"] as const) {
    const worker = service(`worker-${runtime}`), kernel = service(`kernel-${runtime}`)
    assert.match(worker, /image: idp-pilot-worker-node:/); assert.doesNotMatch(worker, /^    build:/m)
    assert.match(worker, /<<: \*worker\n/)
    assert.ok(worker.includes(`PILOT_SERVICE_ID: pilot-worker-${runtime}`))
    assert.ok(worker.includes(`PILOT_DATABASE_URL_FILE: /run/secrets/postgres_worker_${runtime}_url`))
    assert.match(worker, /PILOT_KERNEL_SOCKET: \/run\/orphic-kernel\/executor.sock/)
    for (const block of [worker, kernel]) {
      assert.ok(block.includes(`PILOT_WORKER_RUNTIME: ${runtime}`))
      assert.ok(block.includes(`volumes: [kernel-${runtime}:/run/orphic-kernel]`))
    }
    assert.match(kernel, /<<: \*kernel-executor\n/)
    assert.ok(kernel.includes(`dockerfile: deploy/pilot/workers/Dockerfile.${runtime}`))
    assert.ok(kernel.includes(`image: idp-pilot-worker-${runtime}:`))
    assert.doesNotMatch(kernel, /postgres_worker_|object_secret_key|object_encryption_key/)
  }
  const builder = fs.readFileSync(path.join(repoRoot, "scripts/build-pilot-images.sh"), "utf8")
  assert.match(builder, /\[\[ "\$\{service\}" == "kernel-julia"/)
  assert.doesNotMatch(builder, /\[\[ "\$\{service\}" == "worker-julia"/)
})

function rustFixture() {
  const imageDigest = `sha256:${"b".repeat(64)}`
  const images = { node: `sha256:${"a".repeat(64)}`, python: `sha256:${"c".repeat(64)}`, rust: imageDigest, julia: `sha256:${"d".repeat(64)}` }
  const spec = new TransformationRegistry().register(pilotTransformationCatalog(repoRoot, images).find(item => item.id === "spatial.rtree")!).spec
  const payload = { frame: "LOCAL:EN", items: [{ id: "box", frame: "LOCAL:EN", bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, sourceIds: ["source-a"] }], query: { frame: "LOCAL:EN", bounds: { minX: 1, minY: 0, maxX: 1, maxY: 1 } } }
  const now = "2026-10-28T00:00:00.000Z"
  const job: ComputeJob = { id: "supervisor-boundary", tenantId: "tenant-a", contractId: spec.id, contractVersion: spec.version, idempotencyKey: "supervisor-boundary", inputDigest: hashCanonical(payload), parameterDigest: hashCanonical({}), inputObservationIds: ["source-a"], payload, payloadBytes: Buffer.byteLength(JSON.stringify(payload)), priority: 0, state: "leased", attempt: 1, maxAttempts: 1, availableAt: now, leaseOwner: "pilot-worker-rust", leaseToken: null, leaseUntil: now, outputDigest: null, outputObservationIds: [], outputArtifactIds: [], outputAdmission: "UNADMITTED", errorCode: null, errorDetail: null, createdAt: now, updatedAt: now }
  return { spec, job, payload, imageDigest }
}

test("Node-side pure validation retains the Rust selection and refuses a forged native result", () => {
  const { spec, job, payload, imageDigest } = rustFixture()
  const value = { ...buildSpatialIndex(payload.items).search(payload.query.bounds, payload.query.frame), kernel: { name: "rstar", version: spec.libraries.rstar } }
  const emitted = (result: unknown) => ({ value: result, observationIds: [], artifactIds: [`artifact:spatial.rtree:${hashCanonical(result)}`] })
  assert.equal(spec.runtime, "rust"); assert.equal(spec.imageDigest, imageDigest)
  assert.deepEqual(validateTransformationResult(job, spec, emitted(value)).value, value)
  const retained = { jobId: job.id, contractId: spec.id, contractVersion: spec.version, imageDigest: spec.imageDigest, admission: "UNADMITTED", value }
  const completed = { ...job, state: "succeeded" as const, outputDigest: retainedComputeResultDigest(retained) }
  assert.equal(validateRetainedComputeResult(retained, completed).imageDigest, imageDigest)
  // The completed digest binds the selected execution image, not this service's
  // Node image. This does not independently attest a physical container.
  assert.throws(() => validateRetainedComputeResult({ ...retained, imageDigest: `sha256:${"a".repeat(64)}` }, completed), error => isFoundationError(error) && error.code === "compute-result-integrity")
  assert.throws(() => validateTransformationResult(job, spec, emitted({ ...value, items: [], sourceIds: [] })), error => isFoundationError(error) && error.code === "worker-output-contract")
})

test("supervisor refuses absent RPC, lease tokens and network-enabled specs before connecting or falling back", async () => {
  const { spec, job } = rustFixture(), connect = net.createConnection
  let connections = 0
  net.createConnection = (() => { connections++; throw new Error("No connection is permitted in this pure test") }) as typeof net.createConnection
  try {
    const signal = new AbortController().signal
    const denied = (code: string) => (error: unknown) => isFoundationError(error) && error.code === code
    await assert.rejects(executeTransformationViaKernelExecutor(job, spec, signal, ""), denied("kernel-executor"))
    await assert.rejects(executeTransformationViaKernelExecutor({ ...job, leaseToken: "private-fence" }, spec, signal, "/unopened.sock"), denied("compute-lease"))
    await assert.rejects(executeTransformationViaKernelExecutor(job, { ...spec, network: "egress-allowlist" }, signal, "/unopened.sock"), denied("kernel-network"))
    assert.equal(connections, 0)
  } finally { net.createConnection = connect }
})
