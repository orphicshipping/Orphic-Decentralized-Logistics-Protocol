import fs from "node:fs"
import path from "node:path"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { publishReleaseEvidence } from "../src/pilot/release-artifacts"
import { runLocalDocker, assertLocalReleaseImages } from "../src/pilot/local-docker"
import { parseStrictJson } from "../src/pilot/strict-json"

import type { RuntimeKind } from "../src/scaling/contracts"

type ImageLock = {
  contract: string
  release: string
  source: { commit: string; dirty: boolean }
  images: Record<"app" | "twin" | "gateway" | RuntimeKind, string>
}

function main(): void {
  const root = process.cwd()
  const lockPath = path.join(root, "deploy/pilot/image-lock.json")
  const source = captureCleanReleaseSource(root), head = source.commit
  const originalLock = fs.readFileSync(lockPath, "utf8"), lock = parseStrictJson(originalLock) as ImageLock
  if (lock.contract !== "pilot.image-lock.v2" || lock.source.dirty !== false || lock.source.commit !== head) {
    throw new Error("Runtime image rehearsal requires a clean current-commit image lock.")
  }
  const lockedImages = assertLocalReleaseImages(lock.images)
  const runtimes: RuntimeKind[] = ["node", "python", "rust", "julia"]
  const results = runtimes.map((runtime) => {
    const stdout = runLocalDocker([
      "run", "--rm", "--network", "none", "--read-only", "--tmpfs", "/tmp",
      "--security-opt", "no-new-privileges", "--cap-drop", "ALL", "--user", "10002:10002",
      lockedImages[runtime], "node", "--import", "tsx", "scripts/rehearse-pilot-runtime.ts", runtime,
    ], { cwd: root, stdio: ["ignore", "pipe", "inherit"], maxBuffer: 4 * 1024 * 1024 })
    return { image: lockedImages[runtime], ...JSON.parse(stdout) as Record<string, unknown> }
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
    sourceUnchangedAtCompletion: true,
    result: "passed",
  }
  const outputPath = publishReleaseEvidence({ root, release: lock.release, kind: "runtime-rehearsal", evidence, output: process.argv[2], validateSource: () => {
    assertReleaseSourceUnchanged(source)
    if (fs.readFileSync(lockPath, "utf8") !== originalLock) throw new Error("Image lock changed during runtime qualification.")
  } })
  console.log(JSON.stringify({ contract: evidence.contract, runtimes: results.length, outputPath, result: evidence.result }))
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
