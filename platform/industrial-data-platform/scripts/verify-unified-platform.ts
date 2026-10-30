/** Repeatable local acceptance, never a release/image or commercial approval.
 * Fresh immutable source, real CPU workers/storage/Chromium, fail on first bad
 * attempt, retain every outcome. No retries or stitched success streaks. */
import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { capabilityCatalog } from "../src/capabilities/catalog"
import { readSpatialBuild } from "../src/platform/spatial-build"
import { OwnedCommandRunner, OwnedCommandError } from "../../../scripts/local-stack-rehearsal/owned-command"
import { validateAcceptanceRun, validateCompleteAcceptanceSeries, UNIFIED_JOB_COUNT, type AcceptanceExpectation } from "../../../scripts/local-stack-rehearsal/acceptance-series"

async function main() {
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), root = path.resolve(backend, "../..")
const args = process.argv.slice(2)
assert.ok(args.length % 2 === 0 && args.every((value, i) => i % 2 !== 0 || ["--runs", "--output"].includes(value)), "Usage: pilot:acceptance [--runs 1..10] [--output fresh-absolute-directory]")
assert.equal(new Set(args.filter((_, i) => i % 2 === 0)).size, args.length / 2)
const option = (key: string) => { const at = args.indexOf(key); return at === -1 ? undefined : args[at + 1] }
const target = Number(option("--runs") ?? "10")
assert.ok(Number.isSafeInteger(target) && target >= 1 && target <= 10)
assert.equal(process.version, "v22.23.4", "Run this backend command with declared Node22.23.4; root builds separately use Node24.")
const frontendNode = process.env.ORPHIC_FRONTEND_NODE
assert.ok(frontendNode && path.isAbsolute(frontendNode), "ORPHIC_FRONTEND_NODE must name the installed Node24 binary used to build the twin.")
for (const name of ["CLOSURE_PRODUCT_PG_URL", "CLOSURE_E2E_S3_ENDPOINT", "CLOSURE_PG_URL", "PILOT_RUST_BIN", "ORPHIC_COMPUTE_ENERGY_BIN"]) assert.ok(process.env[name], `${name} is required; no worker/integration skips are accepted.`)
for (const name of ["CLOSURE_PRODUCT_PG_URL", "CLOSURE_E2E_S3_ENDPOINT", "CLOSURE_PG_URL"]) assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(process.env[name]!).hostname), "Acceptance uses only existing disposable loopback services.")
const source = captureCleanReleaseSource(root)
// A runtime restart can discard /tmp while preserving the source workspace.
// Keep the default evidence beside the checkout, outside its frozen tree.
const output = option("--output") ?? path.join(path.dirname(root), `orphic-unified-${source.commit.slice(0, 12)}-${randomUUID()}`)
assert.ok(path.isAbsolute(output) && !output.startsWith(root + path.sep) && !fs.existsSync(output), "Use a fresh output directory outside the source checkout.")
fs.mkdirSync(output, { mode: 0o700 })
const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex")
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 })
const protectedValues = new Set(Object.entries(process.env).filter(([key, value]) => /PASSWORD|SECRET|TOKEN|ACCESS_KEY|ENCRYPTION_KEY/.test(key) && (value?.length ?? 0) >= 8).map(([, value]) => value!))
for (const [key, value] of Object.entries(process.env)) if (value && /(?:DATABASE|PG)_URL$/.test(key)) { try { const password = new URL(value).password; if (password) protectedValues.add(decodeURIComponent(password)) } catch { /* No speculative credential discovery. */ } }
const redact = (value: string) => { for (const secret of protectedValues) value = value.split(secret).join("[REDACTED]"); return value.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]") }
const runner = new OwnedCommandRunner(), cancellation = new AbortController()
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => cancellation.abort(new Error(`Acceptance stopped by ${signal}`)))
const commands: { id: string; program: string; args: string[]; cwd: string; exitCode: number | null; log: string; logSha256: string; durationMs: number }[] = []
const receipts: unknown[] = [], runs: unknown[] = []
const startedAt = new Date().toISOString()
write("invocation.json", { contract: "orphic.unified-host-invocation.v1", sourceCommit: source.commit, startedAt, target, backendNode: process.version,
  scope: "An invocation is not a passing result. Qualification requires a complete successful series.json and its bound receipts." })
let expected: AcceptanceExpectation | null = null, failure: string | null = null, summary: unknown = null
const env: NodeJS.ProcessEnv = { ...process.env, NODE_DISABLE_COLORS: "1", ORPHIC_NATIVE_TEST: "true", ORPHIC_CAPABILITY_NATIVE_TEST: "true", ORPHIC_ACQUISITION_TEST: "true", ORPHIC_WORKFLOW_TEST: "true", ORPHIC_COMPUTE_ATTEMPT_TEST: "true", ORPHIC_CORRIDOR_STORE_TEST: "true", ORPHIC_PROBE_PG_TEST: "true", ORPHIC_PUBLIC_SOURCE_INTEGRATION_TEST: "true", ORPHIC_RESIN_INTEGRATION_TEST: "true", ORPHIC_MOLDING_INTEGRATION_TEST: "true", ORPHIC_DOCUMENTED_GAPS_TEST: "true", ORPHIC_ALERT_TEST: "true", ORPHIC_ALERT_RECOVERY_TEST: "true" }
delete env.ORPHIC_ACQUISITION_FAST_CHECK; delete env.ORPHIC_WORKFLOW_FAST_CHECK
delete env.PILOT_CATALOG_PUBLIC_DOCKER; delete env.PILOT_ENCRYPTED_RESTORE_DOCKER
delete env.CLOSURE_PRODUCT_HTTP
async function command(id: string, program: string, values: string[], cwd = backend, extra: Record<string, string | undefined> = {}, timeoutMs = 240_000) {
  cancellation.signal.throwIfAborted(); assertReleaseSourceUnchanged(source)
  console.log(JSON.stringify({ phase: id, state: "running" }))
  write(`${id}.started.json`, { phase: id, startedAt: new Date().toISOString(), sourceCommit: source.commit, program, args: values, cwd: path.relative(root, cwd) || "." })
  const start = performance.now(); let stdout: Buffer = Buffer.alloc(0), stderr = "", exitCode: number | null = 0
  try { const result = await runner.run(program, values, { cwd, env: { ...env, ...extra }, signal: cancellation.signal, timeoutMs, maxBufferBytes: 32 * 1024 * 1024 }); stdout = result.stdout; stderr = result.stderr.toString("utf8") }
  catch (error) { if (error instanceof OwnedCommandError) { stdout = error.stdout; stderr = error.stderr; exitCode = error.code ?? 1 } else throw error }
  const raw = redact(stdout.toString("utf8") + (stderr ? "\n[stderr]\n" + stderr : "")), log = `${id}.log`
  fs.writeFileSync(path.join(output, log), raw, { flag: "wx", mode: 0o600 })
  commands.push({ id, program, args: values, cwd: path.relative(root, cwd) || ".", exitCode, log, logSha256: sha(raw), durationMs: performance.now() - start })
  write(`${id}.exited.json`, { phase: id, exitedAt: new Date().toISOString(), command: commands.at(-1) })
  assertReleaseSourceUnchanged(source)
  assert.equal(exitCode, 0, `${id} failed; inspect ${path.join(output, log)}. A new source requires a fresh series.`)
  console.log(JSON.stringify({ phase: id, state: "passed", durationMs: Math.round(performance.now() - start) }))
  return raw
}
function testCounts(text: string) {
  const count = (name: string) => { const match = [...text.matchAll(new RegExp(`^[ℹ#] ${name} (\\d+)$`, "gm"))].at(-1); assert.ok(match, `Missing complete ${name} summary`); return Number(match[1]) }
  return { tests: count("tests"), passed: count("pass"), failed: count("fail"), skipped: count("skipped"), cancelled: count("cancelled") }
}
function builtArtifacts() {
  const files: { path: string; sha256: string; bytes: number }[] = []
  const walk = (directory: string) => { for (const name of fs.readdirSync(directory).sort()) { const filename = path.join(directory, name), stat = fs.lstatSync(filename); assert.ok(!stat.isSymbolicLink(), "Build evidence must not follow redirected artifact paths."); if (stat.isDirectory()) walk(filename); else if (stat.isFile()) { const bytes = fs.readFileSync(filename); files.push({ path: path.relative(root, filename), sha256: sha(bytes), bytes: bytes.length }) } } }
  for (const directory of [path.join(root, "dist"), path.join(backend, ".next/server"), path.join(backend, ".next/static")]) walk(directory)
  return { digest: sha(JSON.stringify(files)), files }
}
function nativeSpatialArtifacts() {
  const spatialRoot = process.env.ORPHIC_SPATIAL_TEST_ROOT ?? backend
  assert.ok(path.isAbsolute(spatialRoot))
  const build = readSpatialBuild(spatialRoot)
  assert.ok(build, "Required native spatial tests must have an actual pinned build.")
  const receiptFile = path.join(spatialRoot, "artifacts/spatial-build/receipt.json")
  const receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"))
  const declared = { ...receipt.binaryDigests, ...receipt.runtimeLibraryDigests } as Record<string, string>
  for (const [filename, digest] of Object.entries(declared)) {
    assert.ok(path.isAbsolute(filename) && /^[a-f0-9]{64}$/.test(digest))
    assert.equal(sha(fs.readFileSync(filename)), digest, "Native spatial build bytes differ from their retained build receipt.")
  }
  const filenames = [...new Set([receiptFile, build.sofa.tool, build.sofa.tool.replace(/sofa-dtdb$/, "sofa-c2t"),
    build.sofa.library, path.join(build.proj.prefix, "bin/projinfo"), path.join(build.proj.prefix, "bin/proj"), ...Object.keys(declared)])].sort()
  return { root: spatialRoot, build, files: filenames.map(filename => ({ path: filename, sha256: sha(fs.readFileSync(filename)) })),
    scope: "Actual required host reference calls; declared library closure is checked when present. Not independent geodetic or field qualification." }
}
try {
  const nativeSpatial = nativeSpatialArtifacts()
  const frontendVersion = (await command("frontend-runtime", frontendNode!, ["--version"])).trim()
  assert.match(frontendVersion, /^v24\./)
  await command("python-runtime", process.env.PILOT_PYTHON_BIN ?? "python3", ["--version"])
  await command("julia-runtime", process.env.PILOT_JULIA_BIN ?? "julia", ["--version"])
  await command("rust-runtime", "rustc", ["--version"])
  await command("python-tests", process.env.PILOT_PYTHON_BIN ?? "python3", ["-m", "unittest", "discover", "-s", "python/tests", "-p", "test_*.py"])
  await command("rust-tests", process.execPath, ["--import", "tsx", "scripts/check-native-runtime.ts", "rust"])
  await command("julia-tests", process.env.PILOT_JULIA_BIN ?? "julia", ["--startup-file=no", "--project=julia", "julia/test/runtests.jl"])
  const frontEnv = { PATH: `${path.dirname(frontendNode!)}${path.delimiter}${env.PATH ?? ""}` }
  const rootChecks = testCounts(await command("frontend-build", frontendNode!, ["--run", "build"], root, frontEnv))
  assert.equal(rootChecks.failed + rootChecks.skipped + rootChecks.cancelled, 0)
  await command("backend-types", process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--incremental", "false"])
  await command("harness-types", process.execPath, ["node_modules/typescript/bin/tsc", "--project", "../../scripts/local-stack-rehearsal/tsconfig.json", "--noEmit"])
  await command("backend-lint", process.execPath, ["node_modules/eslint/bin/eslint.js"])
  await command("capability-inventory", process.execPath, ["--import", "tsx", "scripts/write-capability-inventory.ts", "--check"])
  await command("backend-inspection", process.execPath, ["--import", "tsx", "-e", 'import { inspectHandoff } from "./src/foundation/handoff.ts"; const r=inspectHandoff(process.cwd()); if(!r.ok){console.log(r.problems.join("\\n"));process.exit(1)}'])
  await command("backend-build", process.execPath, ["node_modules/next/dist/bin/next", "build", "--turbopack"], backend, { ORPHIC_BUILD_TARGET: "host" })
  const tests = fs.readdirSync(path.join(backend, "tests")).filter(name => name.endsWith(".test.ts")).sort().map(name => `tests/${name}`)
  const fullLog = await command("backend-full-regression", process.execPath, ["--import", "tsx", "--test", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=tap", `--test-reporter-destination=${path.join(output, "backend-full-regression.tap")}`, "--test-concurrency=1", ...tests], backend, {}, 3_600_000)
  const fullCounts = testCounts(fullLog)
  assert.equal(fullCounts.failed + fullCounts.cancelled, 0)
  assert.equal(fullCounts.skipped, 2, "Only the two unexecuted complete-image qualification gates may remain skipped in this host regression.")
  assert.ok(fullLog.includes("six newly public methods execute via signed") && fullLog.includes("actual sealed encrypted restore of synthetic recovery seeds"))
  await command("root-dependency-audit", "npm", ["audit", "--include=dev", "--audit-level=high"], root, frontEnv)
  await command("backend-dependency-audit", "npm", ["audit", "--include=dev", "--audit-level=high"], backend, { PATH: `${path.dirname(process.execPath)}${path.delimiter}${env.PATH ?? ""}` })
  const specs = scalingTransformationCatalog(backend), catalog = capabilityCatalog(specs)
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean)
  const sourceHashes = Object.fromEntries(files.map(file => { const filename = path.join(root, file); return [file, sha(fs.lstatSync(filename).isSymbolicLink() ? fs.readlinkSync(filename) : fs.readFileSync(filename))] }))
  const browserMetadata = JSON.parse(fs.readFileSync(path.join(root, "node_modules/playwright-core/browsers.json"), "utf8")), lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"))
  expected = { definitions: catalog.definitions.length, bindings: catalog.implementations.length, frontendEntrySha256: sha(fs.readFileSync(path.join(root, "dist/index.html"))), backendBuildId: fs.readFileSync(path.join(backend, ".next/BUILD_ID"), "utf8"), sourceHashes,
    browserVersion: browserMetadata.browsers.find((b: { name: string }) => b.name === "chromium-headless-shell").browserVersion, browserDriverVersion: lock.packages["node_modules/playwright-core"].version }
  const artifacts = builtArtifacts()
  assert.deepEqual(nativeSpatialArtifacts(), nativeSpatial, "Native artifacts changed during preflight.")
  write("built-artifacts.json", artifacts)
  write("frozen-inputs.json", { source: { commit: source.commit }, backendNode: process.version, backendBinarySha256: sha(fs.readFileSync(process.execPath)), frontendVersion, frontendBinarySha256: sha(fs.readFileSync(frontendNode!)), rustBinarySha256: sha(fs.readFileSync(process.env.PILOT_RUST_BIN!)), cpuPrototypeBinarySha256: sha(fs.readFileSync(process.env.ORPHIC_COMPUTE_ENERGY_BIN!)), expected, rootChecks, fullCounts,
    nativeSpatial, excludedImageGates: ["catalog-public-e2e complete-image Docker qualification", "encrypted-restore complete-image Docker qualification"], noGpuExecutionAuthorized: true })
  for (let ordinal = 1; ordinal <= target; ordinal++) {
    const id = `run-${String(ordinal).padStart(2, "0")}`, filename = path.join(output, `${id}.json`)
    await command(id, process.execPath, ["--import", "tsx", path.join(root, "scripts/rehearse-control-panel.ts"), filename], backend,
      { ORPHIC_CONTROL_REHEARSAL: "true", ORPHIC_UNIFIED_ACCEPTANCE: "true" }, 300_000)
    const bytes = fs.readFileSync(filename), text = bytes.toString("utf8")
    assert.equal(redact(text), text, "A receipt contains a credential; qualification and publication are withheld.")
    const receipt = JSON.parse(text); validateAcceptanceRun(receipt, expected, receipts)
    receipts.push(receipt); runs.push({ ordinal, result: "passed", receipt: `${id}.json`, receiptSha256: sha(bytes), nonce: receipt.unifiedCase.nonce, jobs: receipt.unifiedCase.allJobIds })
    assertReleaseSourceUnchanged(source)
    assert.equal(sha(fs.readFileSync(path.join(root, "dist/index.html"))), expected.frontendEntrySha256)
    assert.equal(fs.readFileSync(path.join(backend, ".next/BUILD_ID"), "utf8"), expected.backendBuildId)
    assert.equal(builtArtifacts().digest, artifacts.digest, "A compiled server, static asset or frontend file changed during the consecutive series.")
    assert.deepEqual(nativeSpatialArtifacts(), nativeSpatial, "Native artifacts changed during the consecutive series.")
    console.log(JSON.stringify({ consecutivePasses: ordinal, target, successfulJobs: ordinal * UNIFIED_JOB_COUNT }))
  }
  summary = validateCompleteAcceptanceSeries(receipts, expected, target)
} catch (error) { failure = redact(error instanceof Error ? error.message : String(error)); process.exitCode = 1 }
finally {
  await runner.drain()
  const progress = path.join(output, "backend-full-regression.tap")
  if (fs.existsSync(progress)) fs.writeFileSync(progress, redact(fs.readFileSync(progress, "utf8")), { mode: 0o600 })
  write("series.json", { contract: "orphic.unified-host-acceptance-series.v1", startedAt, endedAt: new Date().toISOString(), sourceCommit: source.commit, target,
    result: failure ? "failed" : "passed", consecutivePasses: failure ? 0 : receipts.length, completedBeforeFailure: failure ? receipts.length : null, summary, runs, commands, failure,
    scope: "Fresh same-source/same-build host control-panel → compiled API/reviewer → PostgreSQL/encrypted object store → actual language supervisor/IPC/kernel → durable workflow/outbox/journal. Synthetic declarations and protocol image pins are not complete-image/network-namespace/recovery or independent domain/production qualification.",
    imagesQualified: false, recoveryQualified: false, physicalActionAuthorized: false })
  console.log(JSON.stringify({ result: failure ? "failed" : "passed", target, consecutivePasses: failure ? 0 : receipts.length, output, failure }))
}
}
void main().catch(error => { console.error(error instanceof Error ? error.message : "Acceptance preflight failed."); process.exitCode = 1 })
