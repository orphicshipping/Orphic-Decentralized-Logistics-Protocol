import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"

import type { RuntimeKind } from "../src/scaling/contracts"

type ImageLock = {
  contract: string
  release: string
  source: { commit: string; dirty: boolean }
  images: Record<"app" | "twin" | RuntimeKind, string>
}

function main(): void {
  const root = process.cwd()
  const lockPath = path.join(root, "deploy/pilot/image-lock.json")
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8")) as ImageLock
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim()
  const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()
  if (lock.contract !== "pilot.image-lock.v1" || lock.source.dirty || lock.source.commit !== head || dirty) {
    throw new Error("Runtime image rehearsal requires a clean current-commit image lock.")
  }
  const runtimes: RuntimeKind[] = ["node", "python", "rust", "julia"]
  const results = runtimes.map((runtime) => {
    const stdout = execFileSync("docker", [
      "run", "--rm", "--network", "none", "--read-only", "--tmpfs", "/tmp",
      "--security-opt", "no-new-privileges", "--cap-drop", "ALL", "--user", "10002:10002",
      lock.images[runtime], "node", "--import", "tsx", "scripts/rehearse-pilot-runtime.ts", runtime,
    ], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 4 * 1024 * 1024 })
    return { image: lock.images[runtime], ...JSON.parse(stdout) as Record<string, unknown> }
  })
  const evidence = {
    contract: "pilot.multi-runtime-image-rehearsal.v1",
    generatedAt: new Date().toISOString(),
    release: lock.release,
    sourceCommit: head,
    controls: { network: "none", readOnly: true, noNewPrivileges: true, capabilitiesDropped: "ALL", uid: 10002, supervisorUid: 10001 },
    runtimes: results,
    admission: "UNADMITTED",
    authority: "synthetic-rehearsal-only",
    result: "passed",
  }
  const outputPath = path.resolve(root, process.argv[2] || "evidence/pilot-multi-runtime-rehearsal.json")
  fs.writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify({ contract: evidence.contract, runtimes: results.length, outputPath, result: evidence.result }))
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
