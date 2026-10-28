import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { execFileSync } from "node:child_process"
import { GUARDIAN_FILES, guardianSha256, readGuardianFile, verifyGuardianContext } from "../../scripts/julia-guardian-context.mjs"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "./release-source"
import { runLocalDocker } from "./local-docker"

export const GUARDIAN_SOURCE_LABEL = "org.orphic.build.source-commit"
const ID = /^sha256:[a-f0-9]{64}$/
export function assertGuardianBuildOrder(services: readonly string[]): void {
  if (services.filter(service => service === "worker-node").length !== 1 || services.filter(service => service === "kernel-julia").length !== 1 || services.indexOf("worker-node") >= services.indexOf("kernel-julia")) throw new Error("The canonical build plan must build Node exactly once before Julia kernel guardian reuse.")
}
type Image = { Id: string; Os: string; Architecture: string; Config: { Labels?: Record<string, string>; Volumes?: Record<string, unknown>; Env?: string[]; User?: string } }

export function validateGuardianImage(value: unknown, imageId: string, commit: string): void {
  if (!ID.test(imageId) || imageId === `sha256:${"0".repeat(64)}` || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Guardian reuse requires an exact nonzero image ID and source commit.")
  const images = value as Image[]
  if (!Array.isArray(images) || images.length !== 1 || images[0]?.Id !== imageId || images[0].Os !== "linux" || images[0].Architecture !== "amd64" || images[0].Config?.Labels?.[GUARDIAN_SOURCE_LABEL] !== commit || images[0].Config.User !== "10001:10001" || !images[0].Config.Env?.includes("PILOT_WORKER_RUNTIME=node") || Object.keys(images[0].Config.Volumes ?? {}).length) throw new Error("Node guardian image has mismatched source, platform, runtime identity or volumes.")
}

type Dependencies = {
  docker: (args: readonly string[]) => string
  copy: (container: string, source: string, destination: string, maximum: number, workspace: string) => void
  capture: typeof captureCleanReleaseSource
  unchanged: typeof assertReleaseSourceUnchanged
}

/** Only canonical build orchestration calls this after worker-node succeeds.
 * The revision label is checked together with clean source and actual copied
 * native inputs; it is not treated as a compiler or source attestation alone. */
export function prepareJuliaGuardianContext(root: string, commit: string, imageId: string, workspace: string, completedBuild: { reference: string; attempt: number }, dependencies: Partial<Dependencies> = {}) {
  if (!ID.test(imageId) || imageId === `sha256:${"0".repeat(64)}` || !/^[a-f0-9]{40}$/.test(commit)) throw new Error("Guardian reuse requires an exact nonzero image ID and source commit.")
  if (!/^idp-pilot-worker-node:[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(completedBuild.reference) || completedBuild.reference.includes("..") || !Number.isSafeInteger(completedBuild.attempt) || completedBuild.attempt < 1 || completedBuild.attempt > 10) throw new Error("Guardian selection requires the bounded completed canonical Node build reference and attempt.")
  const docker = dependencies.docker ?? (args => runLocalDocker(args, { timeout: 30_000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }))
  const capture = dependencies.capture ?? captureCleanReleaseSource, unchanged = dependencies.unchanged ?? assertReleaseSourceUnchanged
  const original = capture(root)
  if (original.commit !== commit) throw new Error("Canonical Node build source changed before guardian selection.")
  validateGuardianImage(JSON.parse(docker(["image", "inspect", imageId])), imageId, commit)
  const stat = fs.lstatSync(workspace)
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(workspace) !== workspace || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new Error("Guardian workspace must be an owned private ordinary directory.")
  const context = path.join(workspace, "qualified"), bootstrap = path.join(workspace, "unprepared")
  if (JSON.stringify(fs.readdirSync(workspace)) !== JSON.stringify(["unprepared"]) || !fs.lstatSync(bootstrap).isDirectory() || fs.lstatSync(bootstrap).isSymbolicLink() || fs.readdirSync(bootstrap).length) throw new Error("Guardian context must be fresh, with only its empty bootstrap directory.")
  const extraction = fs.mkdtempSync(path.join(workspace, "extract-"))
  const name = `orphic-julia-guardian-${randomBytes(12).toString("hex")}`
  const copy = dependencies.copy ?? ((container, source, destination, maximum, owned) => {
    execFileSync("python3", [path.join(root, "deploy/pilot/services/bounded-image-copy.py"), "copy", "--container", container, "--source", source, "--destination", destination, "--maximum", String(maximum), "--workspace", owned], { timeout: 90_000, maxBuffer: 4096, stdio: ["ignore", "pipe", "pipe"] })
  })
  let created = false
  try {
    created = true
    docker(["create", "--name", name, "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--entrypoint", "/usr/local/bin/node", imageId])
    const files = [
      ["/app/bin/" + GUARDIAN_FILES[0], "binary", 1024 * 1024],
      ["/app/bin/" + GUARDIAN_FILES[1], "manifest", 4096],
      ["/app/native/process-guardian.c", "source", 1024 * 1024],
      ["/app/native/build-process-guardian.sh", "build-script", 64 * 1024],
    ] as const
    for (const [source, destination, maximum] of files) copy(name, source, path.join(extraction, destination), maximum, extraction)
    const source = readGuardianFile(path.join(root, "native/process-guardian.c"), 1024 * 1024), buildScript = readGuardianFile(path.join(root, "native/build-process-guardian.sh"), 64 * 1024)
    if (!source.equals(readGuardianFile(path.join(extraction, "source"), 1024 * 1024)) || !buildScript.equals(readGuardianFile(path.join(extraction, "build-script"), 64 * 1024))) throw new Error("Node image guardian source or compiler script differs from the clean build epoch.")
    const binary = readGuardianFile(path.join(extraction, "binary"), 1024 * 1024), manifest = readGuardianFile(path.join(extraction, "manifest"), 4096)
    fs.mkdirSync(context, { mode: 0o700 })
    fs.writeFileSync(path.join(context, GUARDIAN_FILES[0]), binary, { flag: "wx", mode: 0o555 })
    fs.writeFileSync(path.join(context, GUARDIAN_FILES[1]), manifest, { flag: "wx", mode: 0o444 })
    const verified = verifyGuardianContext(context, path.join(root, "native/process-guardian.c"), guardianSha256(binary))
    docker(["rm", "--force", "--volumes", name])
    created = false
    unchanged(original)
    const receipt = {
      contract: "pilot.julia-guardian-build-context.v1", sourceCommit: commit, nodeImageId: imageId, contextPath: context,
      canonicalNodeBuild: { service: "worker-node", reference: completedBuild.reference, successfulAttempt: completedBuild.attempt, selectedImageId: imageId, sourceCommit: commit, selection: "Exact physical ID selected by canonical builder only after its successful source-epoch-labelled Compose build", sourceCheckedBeforeAndAfterExtraction: true },
      ...verified, buildScriptSha256: guardianSha256(buildScript), nodeDockerfileSha256: guardianSha256(readGuardianFile(path.join(root, "deploy/pilot/workers/Dockerfile.node"), 64 * 1024)),
      files: GUARDIAN_FILES, extractionContainer: name, extractionContainerRemoved: true, containerExecuted: false, productionAuthorized: false,
    }
    fs.writeFileSync(path.join(workspace, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx", mode: 0o600 })
    return receipt
  } catch (error) {
    fs.rmSync(context, { recursive: true, force: true })
    throw error
  } finally {
    try { if (created) docker(["rm", "--force", "--volumes", name]) }
    finally { fs.rmSync(extraction, { recursive: true, force: true }) }
  }
}
