import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import path from "node:path"
import test from "node:test"

import { acceptRustSpatialView, acceptStacAdapterResult } from "../src/decision/native-bridge"

const repoRoot = process.cwd()

test("a partial STAC item flows through Pydantic and the rstar bounded-view contract", () => {
  const adaptedProcess = spawnSync("python3", [path.join(repoRoot, "python/stac_observation.py")], {
    cwd: repoRoot,
    encoding: "utf8",
    input: JSON.stringify({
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
    }),
  })
  assert.equal(adaptedProcess.status, 0, adaptedProcess.stderr)
  const adapted = acceptStacAdapterResult(JSON.parse(adaptedProcess.stdout) as unknown)

  assert.equal(adapted.observation.contractVersion, "decision.observation.v2")
  assert.equal(adapted.observation.presence, "partial")
  assert.deepEqual(adapted.observation.coverage.missing, ["geometry", "assets"])
  assert.equal(adapted.observation.observationInterval?.start, "2026-10-25T11:45:00.000Z")
  assert.equal(adapted.observation.producer?.library, "pydantic")
  assert.deepEqual(adapted.spatialIndexItem?.sourceIds, [adapted.observation.id])

  const binary = path.join(repoRoot, "rust/spatial-index/target/debug/evidence-spatial-index")
  const indexedProcess = spawnSync(binary, [], {
    cwd: repoRoot,
    encoding: "utf8",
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
  const view = acceptRustSpatialView(JSON.parse(indexedProcess.stdout) as unknown)

  assert.equal(view.contractVersion, "spatial.rtree.v1")
  assert.equal(view.kernel.name, "rstar")
  assert.equal(view.authoritative, false)
  assert.deepEqual(view.items.map((item) => item.id), [adapted.spatialIndexItem?.id])
  assert.deepEqual(view.sourceIds, [adapted.observation.id])
})
