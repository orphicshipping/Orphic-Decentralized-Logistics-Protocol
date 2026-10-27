import fs from "node:fs"
import path from "node:path"

import { pilotTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation, type RuntimeKind } from "../src/scaling/contracts"
import { assertKernelExecutorIsolation, startKernelExecutor } from "../src/pilot/kernel-executor"
import { processGuardianCommand } from "../src/pilot/process-guardian"

async function main(): Promise<void> {
  const runtime = runtimeKind(process.env.PILOT_WORKER_RUNTIME)
  const socketPath = process.env.PILOT_KERNEL_SOCKET?.trim()
  if (!socketPath?.startsWith("/run/orphic-kernel/") || socketPath.includes("..")) {
    throw new Error("PILOT_KERNEL_SOCKET must be a bounded path below /run/orphic-kernel.")
  }
  const socketDirectory = fs.lstatSync(path.dirname(socketPath))
  if (!socketDirectory.isDirectory() || socketDirectory.uid !== 0 || socketDirectory.gid !== 0 || (socketDirectory.mode & 0o022) !== 0) {
    throw new Error("The kernel socket directory must be root-owned and not writable by the executor runtime.")
  }
  const interfaces = fs.existsSync("/sys/class/net") ? fs.readdirSync("/sys/class/net") : []
  const secrets = fs.existsSync("/run/secrets") ? fs.readdirSync("/run/secrets") : []
  assertKernelExecutorIsolation({ environment: process.env, networkInterfaces: interfaces, secretEntries: secrets })

  const specs = pilotTransformationCatalog(process.cwd(), imageDigests(process.env))
    .filter((spec) => spec.runtime === runtime)
    .map(registerTransformation)
  processGuardianCommand() // Fail startup if the immutable guardian is absent or unsupported.
  const executor = await startKernelExecutor({
    socketPath,
    runtime,
    specs,
    identity: { socketUid: 10_001, socketGid: 10_001, runtimeUid: 10_002, runtimeGid: 10_002 },
    onContainmentFailure: () => {
      console.error("Kernel descendant custody failed; terminating this executor namespace.")
      process.exit(1)
    },
  })
  if (process.getuid?.() !== 10_002 || process.getgid?.() !== 10_002) throw new Error("The kernel executor did not enter its isolated runtime identity.")
  const capabilityStatus = fs.readFileSync("/proc/self/status", "utf8").match(/^CapEff:\s+([0-9a-f]+)$/im)?.[1]
  if (!capabilityStatus || !/^0+$/.test(capabilityStatus)) throw new Error("The kernel executor retained effective bootstrap capabilities.")
  console.log(JSON.stringify({ contract: "pilot.kernel-executor.ready.v1", runtime, socketPath, transformations: specs.length, network: "none", secrets: 0, runtimeUid: 10_002, socketUid: 10_001 }))

  await new Promise<void>((resolve) => {
    const stop = () => resolve()
    process.once("SIGTERM", stop)
    process.once("SIGINT", stop)
  })
  await executor.close()
}

function runtimeKind(value: string | undefined): RuntimeKind {
  if (value === "node" || value === "python" || value === "rust" || value === "julia") return value
  throw new Error("PILOT_WORKER_RUNTIME must be node, python, rust, or julia.")
}

function imageDigests(env: NodeJS.ProcessEnv): Record<RuntimeKind, string> {
  const entries = { node: env.PILOT_NODE_IMAGE_DIGEST, python: env.PILOT_PYTHON_IMAGE_DIGEST, rust: env.PILOT_RUST_IMAGE_DIGEST, julia: env.PILOT_JULIA_IMAGE_DIGEST }
  for (const [runtime, digest] of Object.entries(entries)) {
    if (!digest || !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw new Error(`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST is required.`)
  }
  return Object.fromEntries(Object.entries(entries).map(([runtime, digest]) => [runtime, digest!.toLowerCase()])) as Record<RuntimeKind, string>
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
