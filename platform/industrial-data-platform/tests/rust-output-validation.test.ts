import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import { buildSpatialIndex, type SpatialIndexItem } from "../src/decision/spatial-index"
import { hashCanonical, isFoundationError } from "../src/foundation/canonical"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { repoRoot } from "./support"

const spec = new TransformationRegistry().register(scalingTransformationCatalog(repoRoot).find(item => item.id === "spatial.rtree")!).spec
const item = (id: string, x: number, sources: string[]): SpatialIndexItem => ({ id, frame: "LOCAL:EN", bounds: { minX: x, minY: 0, maxX: x + 1, maxY: 1 }, sourceIds: sources })
function fixture() {
  const payload = { frame: "LOCAL:EN", items: [item("inside", 0, ["source-a"]), item("outside", 10, ["source-outside"])], query: { frame: "LOCAL:EN", bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 } } }
  const value = { ...buildSpatialIndex(payload.items).search(payload.query.bounds, payload.query.frame), kernel: { name: "rstar", version: spec.libraries.rstar } }
  const now = "2026-10-27T12:00:00.000Z"
  const job: ComputeJob = { id: "rust-validation", tenantId: "tenant-a", contractId: spec.id, contractVersion: spec.version, idempotencyKey: "rust-validation", inputDigest: hashCanonical(payload), parameterDigest: hashCanonical({}), inputObservationIds: ["source-a", "source-outside"], payload, payloadBytes: Buffer.byteLength(JSON.stringify(payload)), priority: 0, state: "leased", attempt: 1, maxAttempts: 1, availableAt: now, leaseOwner: "rust-validation", leaseToken: null, leaseUntil: now, outputDigest: null, outputObservationIds: [], outputArtifactIds: [], outputAdmission: "UNADMITTED", errorCode: null, errorDetail: null, createdAt: now, updatedAt: now }
  return { payload, value, job }
}
const emitted = (value: unknown) => ({ value, observationIds: [] as string[], artifactIds: [`artifact:spatial.rtree:${hashCanonical(value)}`] })
const denied = (error: unknown) => isFoundationError(error) && error.code === "worker-output-contract"

test("Rust spatial supervisor independently rejects omitted/injected hits and extra fields even with consistent IDs and source union", () => {
  const { payload, value, job } = fixture()
  assert.equal(value.items.length, 1)
  assert.deepEqual(validateTransformationResult(job, spec, emitted(value)).value, value)
  for (const forged of [
    { ...value, items: [], sourceIds: [] },
    { ...value, items: [...value.items, payload.items[1]], sourceIds: ["source-a", "source-outside"] },
    { ...value, uncontractedPayload: "executor-controlled" },
    { ...value, kernel: { ...value.kernel, uncontractedPayload: "executor-controlled" } },
  ]) assert.throws(() => validateTransformationResult(job, spec, emitted(forged)), denied)
})

test("a genuinely empty Rust intersection remains valid but cannot hide an intersecting input", () => {
  const f = fixture(); f.payload.query.bounds = { minX: 100, minY: 100, maxX: 101, maxY: 101 }
  f.job.inputDigest = hashCanonical(f.payload)
  const value = { ...f.value, query: f.payload.query.bounds, items: [], sourceIds: [] }
  assert.deepEqual(validateTransformationResult(f.job, spec, emitted(value)).value, value)
  f.payload.items[0]!.bounds = { ...f.payload.query.bounds }
  f.job.inputDigest = hashCanonical(f.payload)
  assert.throws(() => validateTransformationResult(f.job, spec, emitted(value)), denied)
})

test("actual rstar binary keeps inclusive edge hits, Unicode order and per-item duplicate source declarations", context => {
  const binary = process.env.PILOT_RUST_BIN ?? path.join(repoRoot, "rust/spatial-index/target/debug/evidence-spatial-index")
  if (!fs.existsSync(binary)) { context.skip("Native rstar output requires the explicitly built Rust binary."); return }
  const f = fixture()
  f.payload.items = [item("z", 0, ["source-z", "source-z"]), item("A", 0, ["source-A"]), item("é", 0, ["source-é"]), item("\uE000", 0, ["source-\uE000"]), item("😀", 0, ["source-😀"]), item("outside", 10, ["source-outside"])]
  f.payload.query.bounds = { minX: 1, minY: 0, maxX: 1, maxY: 1 }
  f.job.inputDigest = hashCanonical(f.payload)
  f.job.inputObservationIds = [...new Set(f.payload.items.flatMap(item => item.sourceIds))].sort()
  const execution = spawnSync(binary, [], { cwd: repoRoot, input: JSON.stringify(f.payload), encoding: "utf8", timeout: 10_000 })
  assert.equal(execution.status, 0, execution.stderr)
  const value = JSON.parse(execution.stdout)
  assert.deepEqual(value.items.map((entry: { id: string }) => entry.id), ["A", "z", "é", "\uE000", "😀"])
  assert.deepEqual(value.items[1].sourceIds, ["source-z", "source-z"])
  assert.equal(value.items.length, 5)
  assert.equal(value.authoritative, false)
  assert.deepEqual(validateTransformationResult(f.job, spec, emitted(value)).value, value)
  assert.throws(() => validateTransformationResult(f.job, spec, emitted({ ...value, items: value.items.slice(1) })), /source union|recomputed|inconsistent/)
})
