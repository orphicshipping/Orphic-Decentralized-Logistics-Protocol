import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { scalingTransformationCatalog } from "../src/scaling/catalog"

test("the actual Julia handler ignores user startup code outside its pinned profile", { timeout: 90_000 }, context => {
  const executable = process.env.PILOT_JULIA_BIN || "julia"
  const version = spawnSync(executable, ["--startup-file=no", "--version"], { encoding: "utf8", timeout: 15_000 })
  if ((version.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") { context.skip("The native Julia binary is absent; this is an explicit native isolation check."); return }
  assert.equal(version.status, 0, version.stderr)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-julia-isolation-"))
  try {
    const depot = path.join(root, "depot"); fs.mkdirSync(path.join(depot, "config"), { recursive: true })
    fs.writeFileSync(path.join(depot, "config", "startup.jl"), 'error("UNREVIEWED_STARTUP_FILE_RAN")\n')
    const priorDepots = process.env.JULIA_DEPOT_PATH || path.join(os.homedir(), ".julia")
    const env = { ...process.env, JULIA_DEPOT_PATH: `${depot}${path.delimiter}${priorDepots}`, PILOT_JULIA_BIN: executable }
    // Both fixed model projects must ignore startup code; ordinary startup in
    // either project proves that this injected depot would otherwise run it.
    for (const project of ["julia", "julia/covariance"]) {
      const unsafe = spawnSync(executable, [`--project=${project}`, "-e", "print(1)"], { env, encoding: "utf8", timeout: 30_000 })
      assert.notEqual(unsafe.status, 0); assert.match(unsafe.stderr, /UNREVIEWED_STARTUP_FILE_RAN/)
    }
    const expected = scalingTransformationCatalog(process.cwd()).filter(spec => spec.runtime === "julia")
    const covariance = expected.find(spec => spec.id === "uncertainty.covariance-propagate.julia")!
    assert.ok(covariance, "The optional covariance implementation must share this startup isolation boundary.")
    assert.equal(covariance.entrypoint, "julia/covariance/pushforward.jl")
    for (const [file, library] of [["Project.toml", "project-sha256"], ["Manifest.toml", "manifest-sha256"]]) {
      assert.equal(covariance.libraries[library], createHash("sha256").update(fs.readFileSync(path.join("julia/covariance", file))).digest("hex"))
    }
    assert.ok(expected.some(spec => spec.id === "projection.corridor-delay.julia" && spec.entrypoint === "julia/corridor_delay.jl"))
    const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/rehearse-pilot-runtime.ts", "julia"], { env, encoding: "utf8", timeout: 60_000, maxBuffer: 1024 * 1024 })
    const report = JSON.parse(output) as { result: string; runtime: string; transformationCount: number; transformations: { result: string; transformation: { id: string; version: string; sourceDigest: string } }[] }
    assert.equal(report.runtime, "julia"); assert.equal(report.result, "passed"); assert.equal(report.transformationCount, expected.length)
    assert.deepEqual(report.transformations.map(item => item.transformation).sort((a, b) => a.id.localeCompare(b.id)), expected.map(({ id, version, sourceDigest }) => ({ id, version, sourceDigest })).sort((a, b) => a.id.localeCompare(b.id)))
    assert.ok(report.transformations.every(item => item.result === "passed"))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
