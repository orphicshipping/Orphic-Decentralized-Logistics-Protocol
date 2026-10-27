import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import test from "node:test"

import { acceptJuliaCorridorDelay } from "../src/decision/native-bridge"
import { validateTransformationOutput } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"

const repoRoot = process.cwd()

test("Julia projects partial corridor evidence through a seeded nonlinear uncertainty contract", (context) => {
  const process = spawnSync("julia", ["--project=julia", path.join(repoRoot, "julia/corridor_delay.jl")], {
    cwd: repoRoot,
    encoding: "utf8",
    input: JSON.stringify({
      id: "yard-congestion-17",
      corridor: "yard-a-gate-4",
      frame: "LINEAR-REFERENCE:YARD-A",
      sourceIds: ["obs-gate-1", "obs-gate-2", "obs-gate-gap"],
      observations: [
        { sourceId: "obs-gate-1", position: 0, utilization: 0.6, uncertainty: 0.03 },
        { sourceId: "obs-gate-gap", position: 5, utilization: null, uncertainty: null },
        { sourceId: "obs-gate-2", position: 10, utilization: 0.95, uncertainty: 0.08 },
      ],
      targets: [0, 5, 10, 12],
      parameters: {
        threshold: 0.75,
        feedback: 3,
        exponent: 2,
        baseDelayHours: 1.5,
        ensembleSize: 128,
        randomSeed: 1701,
      },
    }),
  })
  if ((process.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    context.skip("Julia is verified by the dedicated Julia test command and runtime image when it is unavailable on the Node test host.")
    return
  }
  assert.equal(process.status, 0, process.stderr)
  const projection = acceptJuliaCorridorDelay(JSON.parse(process.stdout) as unknown)

  assert.equal(projection.coverage.status, "partial")
  assert.deepEqual(projection.missingSourceIds, ["obs-gate-gap"])
  assert.equal(projection.results[3].status, "missing")
  assert.equal(projection.results[3].reason, "outside-observed-support")
  assert.ok((projection.results[2].delayP90Hours ?? 0) > (projection.results[0].delayP90Hours ?? 0))
  assert.deepEqual(projection.summaryObservation.sourceIds, projection.sourceIds)
  assert.equal(projection.summaryObservation.presence, "partial")
  assert.equal(projection.summaryObservation.producer?.library, "Interpolations")
})

test("the TypeScript boundary refuses a Julia projection that promotes itself to authority", () => {
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === "projection.corridor-delay.julia")!
  const spec = new TransformationRegistry().register(candidate).spec
  assert.throws(
    () => validateTransformationOutput({ payload: {} } as ComputeJob, spec, {
      contract: "projection.corridor-delay.julia",
      contractVersion: "projection.corridor-delay.julia.v1",
      authoritative: true,
      model: {},
    }),
    /corridor-delay v1 boundary/,
  )
})
