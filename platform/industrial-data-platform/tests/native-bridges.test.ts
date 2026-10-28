import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

import type { StacAdapterResult } from "../src/decision/native-bridge"
import { hashCanonical } from "../src/foundation/canonical"
import { validateTransformationOutput } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"

const repoRoot = process.cwd()

test("a partial STAC item flows through Pydantic and the rstar bounded-view contract", (context) => {
  const stacPayload = {
    acquisitionId: "stac-acquisition-17",
    receivedAt: "2026-10-25T12:00:00.000Z",
    sourceDigest: "c".repeat(64),
    sourceUrl: "https://catalog.example.test/items/yard-thermal-17",
    feature: {
      type: "Feature",
      stac_version: "1.1.0",
      id: "yard-thermal-17",
      collection: "thermal-yard",
      bbox: [-82.42, 42.95, -82.38, 43.01],
      geometry: null,
      properties: {
        start_datetime: "2026-10-25T11:45:00.000Z",
        end_datetime: "2026-10-25T11:55:00.000Z",
        "eo:cloud_cover": 37,
      },
      assets: {},
      links: [],
    },
  }
  const adaptedProcess = spawnSync(process.env.PILOT_PYTHON_BIN || "python3", [path.join(repoRoot, "python/stac_observation.py")], {
    cwd: repoRoot,
    encoding: "utf8",
    input: JSON.stringify(stacPayload),
    timeout: 15_000,
  })
  assert.equal(adaptedProcess.status, 0, adaptedProcess.stderr)
  const stacSpec = registered("adapter.stac.pydantic")
  const adapted = validateTransformationOutput(job(stacSpec, stacPayload), stacSpec, JSON.parse(adaptedProcess.stdout) as unknown) as StacAdapterResult

  assert.equal(adapted.observation.contractVersion, "decision.observation.v2")
  assert.equal(adapted.observation.presence, "partial")
  assert.deepEqual(adapted.observation.coverage.missing, ["geometry", "assets"])
  assert.equal(adapted.observation.observationInterval?.start, "2026-10-25T11:45:00.000Z")
  assert.equal(adapted.observation.producer?.library, "pydantic")
  assert.deepEqual(adapted.spatialIndexItem?.sourceIds, [adapted.observation.id])
  assert.throws(
    () => validateTransformationOutput(job(stacSpec, { ...stacPayload, sourceDigest: "d".repeat(64) }), stacSpec, JSON.parse(adaptedProcess.stdout) as unknown),
    /not bound to its STAC request/,
  )

  const configuredBinary = process.env.PILOT_RUST_BIN?.trim()
  const binary = configuredBinary || path.join(repoRoot, "rust/spatial-index/target/debug/evidence-spatial-index")
  if (!fs.existsSync(binary)) {
    assert.equal(Boolean(configuredBinary), false, "The explicitly configured Rust bridge is absent; this is a failed configuration, not a native skip.")
    context.skip("The local Rust bridge binary is absent; this joint Python/Rust check was not executed.")
    return
  }
  fs.accessSync(binary, fs.constants.X_OK)
  const indexedProcess = spawnSync(binary, [], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 15_000,
    input: JSON.stringify({
      frame: "OGC:CRS84",
      items: [adapted.spatialIndexItem],
      query: {
        frame: "OGC:CRS84",
        bounds: { minX: -83, minY: 42, maxX: -82, maxY: 44 },
      },
    }),
  })
  assert.equal(indexedProcess.status, 0, indexedProcess.stderr)
  const rustPayload = {
    frame: "OGC:CRS84",
    items: [adapted.spatialIndexItem],
    query: { frame: "OGC:CRS84", bounds: { minX: -83, minY: 42, maxX: -82, maxY: 44 } },
  }
  const rustSpec = registered("spatial.rtree")
  const view = validateTransformationOutput(job(rustSpec, rustPayload), rustSpec, JSON.parse(indexedProcess.stdout) as unknown) as {
    contractVersion: string
    kernel: { name: string }
    authoritative: boolean
    items: Array<{ id: string }>
    sourceIds: string[]
  }

  assert.equal(view.contractVersion, "spatial.rtree.v1")
  assert.equal(view.kernel.name, "rstar")
  assert.equal(view.authoritative, false)
  assert.deepEqual(view.items.map((item) => item.id), [adapted.spatialIndexItem?.id])
  assert.deepEqual(view.sourceIds, [adapted.observation.id])
})

function registered(id: string): RegisteredTransformation {
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === id)
  assert.ok(candidate)
  return new TransformationRegistry().register(candidate).spec
}

function job(spec: RegisteredTransformation, payload: unknown): ComputeJob {
  const now = "2026-10-27T12:00:00.000Z"
  return {
    id: `job-native-${spec.id}`,
    tenantId: "tenant-a",
    contractId: spec.id,
    contractVersion: spec.version,
    idempotencyKey: `native-${spec.id}`,
    inputDigest: hashCanonical(payload),
    parameterDigest: hashCanonical({ native: spec.id }),
    inputObservationIds: ["obs-native-source"],
    payload,
    payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 1,
    availableAt: now,
    leaseOwner: "native-test",
    leaseToken: "native-test-token",
    leaseUntil: "2026-10-27T12:01:00.000Z",
    outputDigest: null,
    outputObservationIds: [],
    outputArtifactIds: [],
    outputAdmission: "UNADMITTED",
    errorCode: null,
    errorDetail: null,
    createdAt: now,
    updatedAt: now,
  }
}
