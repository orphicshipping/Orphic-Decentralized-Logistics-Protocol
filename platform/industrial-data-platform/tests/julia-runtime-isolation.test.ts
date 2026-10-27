import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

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
    // Prove the probe is effective: ordinary startup would execute this file.
    const unsafe = spawnSync(executable, ["--project=julia", "-e", "print(1)"], { env, encoding: "utf8", timeout: 30_000 })
    assert.notEqual(unsafe.status, 0); assert.match(unsafe.stderr, /UNREVIEWED_STARTUP_FILE_RAN/)
    const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/rehearse-pilot-runtime.ts", "julia"], { env, encoding: "utf8", timeout: 60_000, maxBuffer: 1024 * 1024 })
    const report = JSON.parse(output) as { result: string; runtime: string; transformationCount: number; transformations: { result: string }[] }
    assert.equal(report.runtime, "julia"); assert.equal(report.result, "passed"); assert.equal(report.transformationCount, 1)
    assert.ok(report.transformations.every(item => item.result === "passed"))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
