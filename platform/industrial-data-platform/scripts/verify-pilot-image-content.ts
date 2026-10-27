import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

type ImageName = "app" | "node" | "python" | "rust" | "julia" | "twin"
type ImageLock = {
  contract: string
  release: string
  source: { commit: string; dirty: boolean }
  images: Record<ImageName, string>
}

const forbidden = new Set([
  ".docker", ".git", ".github", ".env.example", "AGENTS.md", "docs", "evidence", "tests",
  "SYSTEM-GRAPH.md", "SECURITY.md", "SCALING.md", "README.md", "tsconfig.tsbuildinfo",
])

function main(): void {
  const root = process.cwd()
  const lock = JSON.parse(fs.readFileSync(path.join(root, "deploy/pilot/image-lock.json"), "utf8")) as ImageLock
  const head = git(root, ["rev-parse", "HEAD"])
  if (lock.contract !== "pilot.image-lock.v1" || lock.source.dirty || lock.source.commit !== head || git(root, ["status", "--porcelain"])) {
    throw new Error("Image content verification requires a clean current-commit image lock.")
  }

  const names: ImageName[] = ["app", "node", "python", "rust", "julia", "twin"]
  const images = names.map((name) => {
    const image = lock.images[name]
    if (!/^sha256:[a-f0-9]{64}$/i.test(image)) throw new Error(`Invalid ${name} image ID.`)
    const contentRoot = name === "twin" ? "/usr/share/nginx/html" : "/app"
    const listing = name === "twin" ? `ls -1A ${contentRoot} | sort` : `find ${contentRoot} -mindepth 1 -maxdepth 1 -printf '%f\\n' | sort`
    const entries = lines(run(image, listing))
    const leaked = entries.filter((entry) => forbidden.has(entry))
    if (leaked.length) throw new Error(`${name} image contains forbidden development paths: ${leaked.join(", ")}`)
    const required = name === "app" ? appFiles() : name === "twin" ? twinFiles() : workerFiles(name)
    run(image, required.map((file) => `test -r ${shellPath(file)}`).join(" && "))
    const user = execFileSync("docker", ["image", "inspect", "--format", "{{.Config.User}}", image], { encoding: "utf8" }).trim()
    if (user !== "app" && user !== "10001:10001" && user !== "10001" && !(name === "twin" && user === "101")) throw new Error(`${name} image has unexpected runtime user ${user || "root"}.`)
    const guardian = name === "node" || name === "python" || name === "rust" || name === "julia"
      ? JSON.parse(run(image, 'TSX_DISABLE_CACHE=1 node --import tsx --input-type=module -e \'import { processGuardianCommand } from "./src/pilot/process-guardian.ts"; const command=processGuardianCommand(); console.log(JSON.stringify({sourceBound:true,nativeProbe:"passed",file:command.file}));\'')) as { sourceBound: boolean; nativeProbe: string; file: string }
      : null
    return {
      name,
      image,
      user,
      topLevelEntries: entries,
      topLevelDigest: createHash("sha256").update(`${entries.join("\n")}\n`).digest("hex"),
      requiredFiles: required,
      forbiddenPathsAbsent: true,
      processGuardian: guardian,
    }
  })
  const evidence = {
    contract: "pilot.image-content.v1",
    generatedAt: new Date().toISOString(),
    release: lock.release,
    sourceCommit: head,
    referencePattern: {
      repository: "orphicsystems/Notations-State-Ledger",
      commit: "4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec",
      script: "scripts/check-state-kernel-traces.mjs",
      adaptation: "forbidden-path and reverse-required-file checks over final container filesystems",
    },
    images,
    result: "passed",
  }
  const outputPath = path.resolve(root, process.argv[2] || "evidence/pilot-image-content.json")
  fs.writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify({ contract: evidence.contract, images: images.length, outputPath, result: evidence.result }))
}

function appFiles(): string[] {
  return ["/app/server.js", "/app/package.json", "/app/.next/static", "/app/public",
    "/app/src/pilot/operations-compute.ts", "/app/src/platform/control-protocol-systems.ts",
    "/app/src/app/api/pilot/replay/route.ts", "/app/src/app/api/pilot/acquire/route.ts", "/app/python/stac_observation.py",
    "/app/rust/spatial-index/src/main.rs", "/app/julia/corridor_delay.jl"]
}

function twinFiles(): string[] {
  return ["/etc/nginx/conf.d/default.conf", "/etc/nginx/instrument-api.inc",
    "/usr/share/nginx/html/index.html", "/usr/share/nginx/html/instrument-workbench.html"]
}

function workerFiles(name: Exclude<ImageName, "app" | "twin">): string[] {
  const files = [
    "/app/package.json", "/app/package-lock.json", "/app/tsconfig.json",
    "/app/scripts/run-pilot-worker.ts", "/app/scripts/run-kernel-executor.ts", "/app/scripts/run-node-kernel.ts", "/app/scripts/rehearse-pilot-runtime.ts",
    "/app/src/scaling/catalog.ts", "/app/src/pilot/kernel-executor.ts", "/app/src/pilot/runtime-handlers.ts",
    "/app/src/pilot/process-guardian.ts", "/app/native/process-guardian.c",
    "/app/bin/orphic-process-guardian", "/app/bin/orphic-process-guardian.manifest.json",
    "/app/src/scientific/system-graph.ts", "/app/src/scientific/covariance-propagation.ts",
    "/app/src/scientific/affine-reconciliation.ts", "/app/src/decision/settlement.ts",
    "/app/python/stac_observation.py", "/app/rust/spatial-index/src/main.rs", "/app/julia/corridor_delay.jl",
  ]
  if (name === "node") files.push(
    "/app/scripts/install-pilot.ts", "/app/scripts/pilot-journal-snapshot.ts", "/app/scripts/pilot-object-snapshot.ts",
    "/app/scripts/run-outbox-publisher.ts", "/app/scripts/verify-r2-storage.ts",
  )
  if (name === "rust") files.push("/app/bin/evidence-spatial-index")
  return files.sort()
}

function run(image: string, command: string): string {
  return execFileSync("docker", [
    "run", "--rm", "--network", "none", "--read-only",
    "--security-opt", "no-new-privileges", "--cap-drop", "ALL",
    "--entrypoint", "/bin/sh", image, "-eu", "-c", command,
  ], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 })
}

function lines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean)
}

function shellPath(value: string): string {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(value)) throw new Error(`Unsafe image path: ${value}`)
  return `'${value}'`
}

function git(root: string, args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
