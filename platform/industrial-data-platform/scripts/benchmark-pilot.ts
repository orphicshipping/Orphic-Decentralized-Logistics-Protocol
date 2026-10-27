import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"

import { TransformationRegistry } from "../src/scaling/contracts"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { ReferenceComputeQueue } from "../src/scaling/queue"

const root = process.cwd()
const jobs = integer(process.env.PILOT_BENCHMARK_JOBS ?? "1000")
const sourcePaths = [
  "scripts/benchmark-pilot.ts", "src/scaling/catalog.ts", "src/scaling/contracts.ts",
  "src/scaling/queue.ts", "package-lock.json",
]
const sourceDigests = digests(sourcePaths)
const registry = new TransformationRegistry()
const spec = scalingTransformationCatalog(root).find((item) => item.runtime === "node")!
registry.register(spec)
const queue = new ReferenceComputeQueue({ registry })
queue.setQuota({ tenantId: "benchmark", maxQueued: jobs, maxActive: 32, maxPayloadBytes: 4096 })
const latencies: number[] = []
const memoryBefore = process.memoryUsage().rss
const started = performance.now()
for (let index = 0; index < jobs; index += 1) {
  const one = performance.now()
  queue.enqueue({
    tenantId: "benchmark",
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: `benchmark-${index}`,
    inputDigest: index.toString(16).padStart(64, "0"),
    parameters: { benchmark: true },
    inputObservationIds: [`obs-${index}`],
    payload: { id: `cost-${index}`, volume: 1, volumeUnit: "t", currency: "USD", tiers: [{ upTo: null, rate: 1, sourceObservationId: `obs-${index}`, coverage: "complete" }], assumptions: ["benchmark"], applicability: "synthetic benchmark" },
  })
  latencies.push(performance.now() - one)
}
const durationMs = performance.now() - started
const memoryAfter = process.memoryUsage().rss
latencies.sort((a, b) => a - b)
assert.deepEqual(digests(sourcePaths), sourceDigests, "Measured sources changed during the benchmark.")
assert.equal(queue.jobs("benchmark").length, jobs, "The benchmark queue did not retain every synthetic job.")

console.log(JSON.stringify({
  contract: "pilot.workload-evidence.v1",
  generatedAt: new Date().toISOString(),
  environment: {
    platform: os.platform(), release: os.release(), node: process.version, arch: process.arch,
    cpu: os.cpus()[0]?.model ?? "unavailable", logicalCpus: os.cpus().length,
    totalMemoryBytes: os.totalmem(), sourceCommit: command("git", ["rev-parse", "HEAD"]),
    sourceDirty: Boolean(command("git", ["status", "--porcelain"])),
  },
  sourceDigests,
  workload: { kind: "synthetic-in-memory-enqueue", jobs, payloadLimitBytes: 4096, maxActive: 32 },
  durationMs,
  enqueuePerSecond: jobs / (durationMs / 1000),
  latencyMs: { p50: percentile(latencies, 0.50), p95: percentile(latencies, 0.95), p99: percentile(latencies, 0.99), max: latencies.at(-1) ?? 0 },
  memory: { rssBeforeBytes: memoryBefore, rssAfterBytes: memoryAfter, rssDeltaBytes: memoryAfter - memoryBefore },
  guarantees: {
    allJobsRetained: true, measuredSourcesUnchanged: true, diskStateUsed: false,
    productionLimitsChanged: false, operatorHistoryAccessed: false,
  },
  referencePattern: {
    repository: "orphicsystems/Notations-State-Ledger",
    commit: "4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec",
    script: "scripts/benchmark-state-kernel.mjs",
  },
  authority: "measurement-only",
  thresholdsApproved: false,
}, null, 2))

function percentile(values: number[], fraction: number): number {
  return values[Math.max(0, Math.ceil(values.length * fraction) - 1)] ?? 0
}

function digests(files: string[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file, createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex")]))
}

function command(file: string, args: string[]): string {
  try { return execFileSync(file, args, { cwd: root, encoding: "utf8" }).trim() }
  catch { return "unavailable" }
}

function integer(raw: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 100_000) throw new Error("PILOT_BENCHMARK_JOBS must be between 1 and 100000.")
  return value
}
