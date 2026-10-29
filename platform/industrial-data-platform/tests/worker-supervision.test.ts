import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { performance } from "node:perf_hooks"
import test from "node:test"

import { isFoundationError, hashCanonical } from "../src/foundation/canonical"
import { assertKernelExecutorIsolation, executeTransformationViaKernelExecutor, startKernelExecutor } from "../src/pilot/kernel-executor"
import { executeNodeTransformationIsolated, runTerminableJsonProcess } from "../src/pilot/node-kernel-process"
import { pilotRehearsalCases, verifyPilotRehearsalIdentifiers, verifyPilotRehearsalOutput } from "../src/pilot/rehearsal"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation, TransformationRegistry } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"
import { repoRoot } from "./support"

test("the Node worker runs a catalog kernel in a lease-free child process", async () => {
  const rehearsal = pilotRehearsalCases("node")[0]!
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === rehearsal.transformationId)!
  const registry = new TransformationRegistry()
  const spec = registry.register(candidate).spec
  const output = await executeNodeTransformationIsolated(job(spec.id, spec.version, rehearsal.payload), spec, new AbortController().signal)
  verifyPilotRehearsalOutput("node", output.value, rehearsal.transformationId)
  verifyPilotRehearsalIdentifiers(rehearsal, output)
})

test("the supervisor invokes a catalog kernel through bounded Unix-domain executor RPC", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-kernel-rpc-"))
  const socketPath = path.join(directory, "executor.sock")
  const rehearsal = pilotRehearsalCases("node")[0]!
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === rehearsal.transformationId)!
  const spec = registerTransformation({
    ...candidate,
    deployment: "immutable-image",
    imageDigest: `sha256:${"a".repeat(64)}`,
  })
  const executor = await startKernelExecutor({ socketPath, runtime: "node", specs: [spec] })
  try {
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600)
    const output = await executeTransformationViaKernelExecutor(
      job(spec.id, spec.version, rehearsal.payload),
      spec,
      new AbortController().signal,
      socketPath,
    )
    verifyPilotRehearsalOutput("node", output.value, rehearsal.transformationId)
    verifyPilotRehearsalIdentifiers(rehearsal, output)
  } finally {
    await executor.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test("a cancelled RPC remains active until its kernel has terminated", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-kernel-cancel-"))
  const socketPath = path.join(directory, "executor.sock")
  const rehearsal = pilotRehearsalCases("node")[0]!
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === rehearsal.transformationId)!
  const spec = registerTransformation({ ...candidate, deployment: "immutable-image", imageDigest: `sha256:${"a".repeat(64)}` })
  const leased = job(spec.id, spec.version, rehearsal.payload)
  const valid = await executeNodeTransformationIsolated(leased, spec, new AbortController().signal)
  let calls = 0
  let markStarted!: () => void
  let markStopped!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const stopped = new Promise<void>((resolve) => { markStopped = resolve })
  const executor = await startKernelExecutor({
    socketPath,
    runtime: "node",
    specs: [spec],
    execute: async (_job, _spec, signal) => {
      calls += 1
      if (calls > 1) return valid
      markStarted()
      await new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => {
        setTimeout(() => {
          markStopped()
          reject(new Error("terminated"))
        }, 100)
      }, { once: true }))
      return valid
    },
  })
  try {
    const controller = new AbortController()
    const first = executeTransformationViaKernelExecutor(leased, spec, controller.signal, socketPath)
    await started
    controller.abort()
    await assert.rejects(first, (error: unknown) => isFoundationError(error) && error.code === "worker-aborted")
    await assert.rejects(executeTransformationViaKernelExecutor(leased, spec, new AbortController().signal, socketPath))
    assert.equal(calls, 1, "A second kernel must not start while cancellation is still terminating the first.")
    await stopped
    await delay(10)
    const output = await executeTransformationViaKernelExecutor(leased, spec, new AbortController().signal, socketPath)
    assert.deepEqual(output, valid)
  } finally {
    await executor.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test("the supervisor rejects executor identities that do not match the validated output", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-kernel-tamper-"))
  const socketPath = path.join(directory, "executor.sock")
  const rehearsal = pilotRehearsalCases("node")[0]!
  const candidate = scalingTransformationCatalog(repoRoot).find((item) => item.id === rehearsal.transformationId)!
  const spec = registerTransformation({
    ...candidate,
    deployment: "immutable-image",
    imageDigest: `sha256:${"a".repeat(64)}`,
  })
  const leased = job(spec.id, spec.version, rehearsal.payload)
  const valid = await executeNodeTransformationIsolated(leased, spec, new AbortController().signal)
  const executor = await startKernelExecutor({
    socketPath,
    runtime: "node",
    specs: [spec],
    execute: async () => ({ ...valid, observationIds: ["forged-observation-id"] }),
  })
  try {
    await assert.rejects(
      executeTransformationViaKernelExecutor(leased, spec, new AbortController().signal, socketPath),
      (error: unknown) => isFoundationError(error) && error.code === "worker-output-contract",
    )
  } finally {
    await executor.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

test("kernel executor startup refuses credentials, mounted secrets, and external interfaces", () => {
  assert.doesNotThrow(() => assertKernelExecutorIsolation({
    environment: {
      NODE_ENV: "production",
      PILOT_KERNEL_SOCKET: "/run/orphic-kernel/executor.sock",
      PILOT_NODE_IMAGE_DIGEST: `sha256:${"a".repeat(64)}`,
      PILOT_WORKER_RUNTIME: "node",
    },
    networkInterfaces: ["lo"],
    secretEntries: [],
  }))
  assert.throws(
    () => assertKernelExecutorIsolation({ environment: { PILOT_DATABASE_URL: "postgresql://private" }, networkInterfaces: ["lo"], secretEntries: [] }),
    (error: unknown) => isFoundationError(error) && error.code === "kernel-isolation",
  )
  assert.throws(
    () => assertKernelExecutorIsolation({ environment: { UPSTREAM_API_TOKEN: "private" }, networkInterfaces: ["lo"], secretEntries: [] }),
    (error: unknown) => isFoundationError(error) && error.code === "kernel-isolation",
  )
  assert.throws(
    () => assertKernelExecutorIsolation({ environment: {}, networkInterfaces: ["lo", "eth0"], secretEntries: [] }),
    (error: unknown) => isFoundationError(error) && error.code === "kernel-isolation",
  )
  assert.throws(
    () => assertKernelExecutorIsolation({ environment: {}, networkInterfaces: ["lo"], secretEntries: ["object_secret_key"] }),
    (error: unknown) => isFoundationError(error) && error.code === "kernel-isolation",
  )
})

test("pilot Compose separates credential supervisors from no-network bounded executors", () => {
  const compose = fs.readFileSync(path.join(repoRoot, "deploy/pilot/compose.yml"), "utf8")
  const executorPolicy = compose.slice(compose.indexOf("x-kernel-executor:"), compose.indexOf("services:"))
  assert.match(executorPolicy, /network_mode: none/)
  assert.match(executorPolicy, /pids_limit: 64/)
  assert.match(executorPolicy, /read_only: true/)
  assert.match(executorPolicy, /no-new-privileges:true/)
  assert.match(executorPolicy, /cap_drop: \[ALL\]/)
  assert.match(executorPolicy, /cap_add: \[CHOWN, SETGID, SETUID\]/)
  assert.match(executorPolicy, /user: "0:0"/)
  assert.match(executorPolicy, /stop_grace_period: 75s/)
  assertNoRuntimeSecrets(executorPolicy, 2)
  assert.throws(() => assertNoRuntimeSecrets(executorPolicy + "\n  secrets: [object_secret_key]\n", 2))
  const initializer = serviceBlock(compose, "kernel-socket-init")
  assert.match(initializer, /entrypoint: \[node, scripts\/initialize-pilot-volumes\.mjs\]/)
  assert.match(initializer, /command: \[kernel-sockets\]/)
  const initialization = fs.readFileSync(path.join(repoRoot, "scripts/initialize-pilot-volumes.mjs"), "utf8")
  assert.match(initialization, /own\(directory, 0, 0\); fs\.chmodSync\(directory, 0o755\)/)
  for (const runtime of ["node", "python", "rust", "julia"]) {
    const executor = serviceBlock(compose, `kernel-${runtime}`)
    assert.match(executor, /^    <<: \*kernel-executor$/m)
    // A transient certificate under build.secrets is not a runtime mount.
    // The exact runtime-property level must still refuse credentials.
    assertNoRuntimeSecrets(executor, 4)
    assert.throws(() => assertNoRuntimeSecrets(executor + "\n    secrets: [object_secret_key]\n", 4))
    assert.match(executor, /mem_limit:/)
    assert.match(executor, /cpus:/)
    assert.match(executor, new RegExp(`kernel-${runtime}:/run/orphic-kernel`))
    const supervisor = serviceBlock(compose, `worker-${runtime}`)
    assert.match(supervisor, /PILOT_KERNEL_SOCKET: \/run\/orphic-kernel\/executor\.sock/)
    assert.match(supervisor, new RegExp(`kernel-${runtime}:/run/orphic-kernel`))
  }
})

function assertNoRuntimeSecrets(block: string, propertyIndent: number): void {
  assert.doesNotMatch(block, new RegExp(`^ {${propertyIndent}}secrets\\s*:`, "m"))
}

test("aborting a synchronous Node child is a hard bounded termination", async () => {
  const controller = new AbortController()
  const started = performance.now()
  const execution = runTerminableJsonProcess({
    file: process.execPath,
    args: ["-e", "process.stdin.resume(); while (true) {}"],
    input: { bounded: true },
    signal: controller.signal,
    cwd: repoRoot,
  })
  setTimeout(() => controller.abort(), 50)
  await assert.rejects(execution, (error: unknown) => isFoundationError(error) && error.code === "worker-aborted")
  assert.ok(performance.now() - started < 1_500, "A synchronous child must not outlive the termination bound.")
})

test("an already-aborted Node boundary never starts useful kernel work", async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    runTerminableJsonProcess({ file: process.execPath, args: ["-e", "process.stdout.write('{}')"], input: {}, signal: controller.signal }),
    (error: unknown) => isFoundationError(error) && error.code === "worker-aborted",
  )
})

test("the Node kernel process does not inherit supervisor credentials", async () => {
  const secretName = "ORPHIC_TEST_SUPERVISOR_SECRET"
  const prior = process.env[secretName]
  process.env[secretName] = "must-not-cross-process-boundary"
  try {
    const result = await runTerminableJsonProcess({
      file: process.execPath,
      args: ["-e", `process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(JSON.stringify({inherited:process.env.${secretName}??null})))`],
      input: {},
      signal: new AbortController().signal,
    })
    assert.deepEqual(result, { inherited: null })
  } finally {
    if (prior == null) delete process.env[secretName]
    else process.env[secretName] = prior
  }
})

test("aborting a Node kernel terminates descendants in its process group", { skip: process.platform === "win32" }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-kernel-group-"))
  const startedPath = path.join(directory, "started")
  const escapedPath = path.join(directory, "escaped")
  const descendant = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(startedPath)},'1');setTimeout(()=>fs.writeFileSync(${JSON.stringify(escapedPath)},'1'),500)`
  const parent = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});process.stdin.resume();while(true){}`
  const controller = new AbortController()
  try {
    const execution = runTerminableJsonProcess({
      file: process.execPath,
      args: ["-e", parent],
      input: { bounded: true },
      signal: controller.signal,
      cwd: repoRoot,
    })
    const started = performance.now()
    while (!fs.existsSync(startedPath) && performance.now() - started < 1_000) await delay(10)
    assert.equal(fs.existsSync(startedPath), true, "The descendant must start before cancellation is tested.")
    controller.abort()
    await assert.rejects(execution, (error: unknown) => isFoundationError(error) && error.code === "worker-aborted")
    await delay(650)
    assert.equal(fs.existsSync(escapedPath), false, "A descendant must not survive the kernel process-group termination.")
  } finally {
    fs.rmSync(directory, { force: true, recursive: true })
  }
})

test("a successful kernel cannot leave a process-group descendant behind", { skip: process.platform === "win32" }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-kernel-success-group-"))
  const startedPath = path.join(directory, "started")
  const escapedPath = path.join(directory, "escaped")
  const descendant = `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(startedPath)},'1');setTimeout(()=>fs.writeFileSync(${JSON.stringify(escapedPath)},'1'),500)`
  const parent = `const fs=require('node:fs');const child=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore'});child.unref();const deadline=Date.now()+1000;while(!fs.existsSync(${JSON.stringify(startedPath)})&&Date.now()<deadline){};process.stdout.write('{}')`
  try {
    await runTerminableJsonProcess({
      file: process.execPath,
      args: ["-e", parent],
      input: {},
      signal: new AbortController().signal,
      cwd: repoRoot,
    })
    assert.equal(fs.existsSync(startedPath), true, "The descendant must start before the successful parent exits.")
    await delay(650)
    assert.equal(fs.existsSync(escapedPath), false, "A descendant must not survive a successful kernel process exit.")
  } finally {
    fs.rmSync(directory, { force: true, recursive: true })
  }
})

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function serviceBlock(compose: string, service: string): string {
  const marker = `  ${service}:\n`
  const start = compose.indexOf(marker)
  assert.notEqual(start, -1, `Compose service ${service} is missing.`)
  const remainder = compose.slice(start + marker.length)
  const next = remainder.search(/\n  [a-zA-Z0-9_-]+:\n/)
  return compose.slice(start, next === -1 ? compose.length : start + marker.length + next)
}

function job(contractId: string, contractVersion: string, payload: unknown): ComputeJob {
  const now = "2026-10-27T00:00:00.000Z"
  return {
    id: `isolated-${contractId}`,
    tenantId: "pilot-huron-south",
    contractId,
    contractVersion,
    idempotencyKey: `isolated-${contractId}`,
    inputDigest: hashCanonical(payload),
    parameterDigest: hashCanonical({ isolated: true }),
    inputObservationIds: ["obs-isolated-source"],
    payload,
    payloadBytes: Buffer.byteLength(JSON.stringify(payload)),
    priority: 0,
    state: "leased",
    attempt: 1,
    maxAttempts: 1,
    availableAt: now,
    leaseOwner: "node-supervisor",
    leaseToken: null,
    leaseUntil: "2026-10-27T00:01:00.000Z",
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
