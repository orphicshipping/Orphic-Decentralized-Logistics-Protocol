import { performance } from "node:perf_hooks"
import { canonical, hashCanonical } from "../src/foundation/canonical"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { executeTransformation, validateTransformationResult } from "../src/pilot/runtime-handlers"
import { retainedComputeResultDigest } from "../src/pilot/governed-compute"
import { covarianceInterchangeFixture, JULIA_IMPL, NODE_IMPL } from "../tests/covariance-interchange-fixture"

async function main() {
  const samples: { dimension: number; repetition: number; implementation: string; fullWorkloadMs: number; valueDigest: string; retainedDigest: string; serializedInputBytes: number; serializedOutputBytes: number }[] = []
  for (const dimension of [2, 8]) {
    const f = covarianceInterchangeFixture(dimension === 2 ? undefined : request => {
      request.input.quantityIds = Array.from({ length: dimension }, (_, i) => `x${i}`)
      request.input.units = request.input.quantityIds.map(() => "abstract-unit")
      request.input.referenceValues = request.input.quantityIds.map(() => 0)
      request.input.matrix = request.input.quantityIds.map((_, i) => request.input.quantityIds.map((_, j) => i === j ? i + 1 : .25))
      request.jacobian = request.input.quantityIds.map((_, i) => request.input.quantityIds.map((_, j) => i === j ? 1 : ((i + j) % 3 - 1) / 8))
      request.linearizationPoint = [...request.input.referenceValues]
      request.output.quantityIds = request.input.quantityIds.map((_, i) => `u${i}`)
      request.output.units = [...request.input.units]; request.output.referenceValues = [...request.input.referenceValues]
    })
    for (let repetition = 0; repetition < 3; repetition++) for (const implementation of [NODE_IMPL, JULIA_IMPL]) {
      const started = performance.now(), prepared = await f.prepare(implementation)
      const output = implementation === NODE_IMPL
        ? await executeNodeTransformationIsolated(prepared.job, prepared.spec, new AbortController().signal)
        : await executeTransformation(prepared.job, prepared.spec, new AbortController().signal)
      const validated = validateTransformationResult(prepared.job, prepared.spec, output)
      const retained = { jobId: prepared.job.id, contractId: prepared.spec.id, contractVersion: prepared.spec.version, imageDigest: prepared.spec.imageDigest, admission: "UNADMITTED", value: validated.value,
        ...(validated.implementationEvidence ? { implementationEvidence: validated.implementationEvidence } : {}) }
      const retainedDigest = retainedComputeResultDigest(retained)
      samples.push({ dimension, repetition, implementation, fullWorkloadMs: performance.now() - started, valueDigest: hashCanonical(validated.value), retainedDigest,
        serializedInputBytes: Buffer.byteLength(canonical(prepared.job.payload)), serializedOutputBytes: Buffer.byteLength(canonical(retained)) })
    }
  }
  for (const dimension of [2, 8]) if (new Set(samples.filter(s => s.dimension === dimension).map(s => s.valueDigest)).size !== 1) throw new Error("Implementation receipt mismatch.")
  const medians = [2, 8].flatMap(dimension => [NODE_IMPL, JULIA_IMPL].map(implementation => {
    const times = samples.filter(s => s.dimension === dimension && s.implementation === implementation).map(s => s.fullWorkloadMs).sort((a, b) => a - b)
    return { dimension, implementation, medianMs: times[1] }
  }))
  console.log(JSON.stringify({ contract: "capability.covariance-interchange-benchmark.v1", scope: "HOST_CPU_GUARDED_PROCESS_ABSTRACT_NUMERICAL_ONLY", samples, medians,
    includes: ["immutable in-memory request/source adapter", "startup", "serialization", "IPC", "kernel", "parsing", "checked reference validation", "outer receipt digest"],
    excludes: ["PostgreSQL", "remote object-store IO", "container/image attestation", "GPU", "energy measurement", "physical/domain qualification"],
    caches: "Fresh child processes; host/package/file caches may be warm. No claim of isolated hardware or production throughput.", defaultImplementation: NODE_IMPL, accelerationClaimed: false }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
