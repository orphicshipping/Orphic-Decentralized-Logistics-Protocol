import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"
import { benchmarkOptions, compiledBuildArtifacts, descendantResources, distribution, resultPartiality } from "../scripts/durable-benchmark-support"

test("load safety ceilings reject missing, ambiguous, unbalanced and unbounded workloads", () => {
  const base = ["--output", "/tmp/fresh-receipt.json"]
  assert.deepEqual(benchmarkOptions(base), { output: base[1], phaseJobs: 12, soakSeconds: 30, soakJobs: 48, wallSeconds: 600, storageMiB: 512, parentMemoryMiB: 512, descendantMemoryMiB: 4096 })
  for (const extra of [["--phase-jobs", "7"], ["--phase-jobs", "49"], ["--soak-jobs", "0"], ["--soak-seconds", "301"], ["--wall-seconds", "80"],
    ["--storage-mib", "2048"], ["--gpu", "1"], ["--phase-jobs", "12", "--phase-jobs", "12"], ["--phase-jobs", "6.0"], ["--soak-jobs"]]) {
    assert.throws(() => benchmarkOptions([...base, ...extra]))
  }
  assert.throws(() => benchmarkOptions([]))
})

test("empty and incomplete duration samples cannot become zero or successful tail metrics", () => {
  assert.deepEqual(distribution([]), { samples: 0, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null })
  assert.deepEqual(distribution([1, 6, 2, 4, 3, 5]), { samples: 6, p50Ms: 3, p95Ms: 6, p99Ms: 6, maxMs: 6 })
  assert.deepEqual(distribution(Array.from({ length: 100 }, (_, i) => i + 1)), { samples: 100, p50Ms: 50, p95Ms: 95, p99Ms: 99, maxMs: 100 })
  for (const input of [[NaN], [Infinity], [-1], [undefined as unknown as number]]) assert.throws(() => distribution(input))
})

test("scientific partiality remains separate from successful execution and unknown coverage", () => {
  assert.equal(resultPartiality({ partial: true, status: "COMPUTED" }), "PARTIAL")
  assert.equal(resultPartiality({ partial: false, executionAuthorized: false }), "DECLARED_COMPLETE")
  assert.equal(resultPartiality({ observation: { presence: "partial" } }), "PARTIAL")
  assert.equal(resultPartiality({ missingSourceIds: ["source-gap"] }), "PARTIAL")
  for (const value of [null, {}, { status: "succeeded" }, { missingSourceIds: [] }, { items: [] }, { observation: { presence: "unknown" } }]) {
    assert.equal(resultPartiality(value), "UNDECLARED")
  }
})

test("Linux resource sampling includes owned children and does not call machine RSS a harness peak", async () => {
  const child = spawn(process.execPath, ["-e", "process.stdout.write('ready');setInterval(()=>{},1000)"], { stdio: ["ignore", "pipe", "ignore"] })
  try {
    await once(child.stdout!, "data")
    const result = await descendantResources(process.pid)
    assert.ok(result.count >= 1); assert.ok(result.rssBytes > 0)
    assert.deepEqual(await descendantResources(2_000_000_000), { count: 0, rssBytes: 0 })
  } finally { const exited = once(child, "exit"); child.kill("SIGTERM"); await exited }
})

test("compiled custody detects server mutations while naming its mutable-cache exclusion", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "orphic-build-inventory-"))
  try {
    for (const name of ["server", "static", "cache"]) await fs.mkdir(path.join(directory, name))
    await fs.writeFile(path.join(directory, "server/api.js"), "compiled-first")
    await fs.writeFile(path.join(directory, "BUILD_ID"), "same-id")
    const before = await compiledBuildArtifacts(directory)
    await fs.writeFile(path.join(directory, "cache/mutable"), "runtime cache")
    assert.equal((await compiledBuildArtifacts(directory)).digest, before.digest)
    await fs.writeFile(path.join(directory, "server/api.js"), "compiled-second")
    assert.notEqual((await compiledBuildArtifacts(directory)).digest, before.digest, "Unchanged BUILD_ID must not conceal changed server bytes.")
    await assert.rejects(compiledBuildArtifacts(directory, { files: 1, bytes: 1024 }), /ceiling/)
    await assert.rejects(compiledBuildArtifacts(directory, { files: 100, bytes: 1 }), /ceiling/)
    await fs.symlink(path.join(directory, "BUILD_ID"), path.join(directory, "server/redirect"))
    await assert.rejects(compiledBuildArtifacts(directory), /redirected/)
  } finally { await fs.rm(directory, { recursive: true }) }
})
