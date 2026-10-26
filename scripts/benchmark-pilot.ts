import { performance } from "node:perf_hooks"

import { TransformationRegistry } from "../src/scaling/contracts"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { ReferenceComputeQueue } from "../src/scaling/queue"

const jobs = integer(process.env.PILOT_BENCHMARK_JOBS ?? "1000")
const registry = new TransformationRegistry()
const spec = scalingTransformationCatalog(process.cwd()).find((item) => item.runtime === "node")!
registry.register(spec)
const queue = new ReferenceComputeQueue({ registry })
queue.setQuota({ tenantId: "benchmark", maxQueued: jobs, maxActive: 32, maxPayloadBytes: 4096 })
const latencies: number[] = []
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
latencies.sort((a, b) => a - b)
console.log(JSON.stringify({
  contract: "pilot.workload-evidence.v1",
  environment: { node: process.version, arch: process.arch, commit: process.env.GIT_COMMIT ?? null },
  jobs,
  durationMs,
  enqueuePerSecond: jobs / (durationMs / 1000),
  enqueueP95Ms: latencies[Math.ceil(latencies.length * 0.95) - 1],
  authority: "measurement-only",
  thresholdsApproved: false,
}, null, 2))

function integer(raw: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 100_000) throw new Error("PILOT_BENCHMARK_JOBS must be between 1 and 100000.")
  return value
}
