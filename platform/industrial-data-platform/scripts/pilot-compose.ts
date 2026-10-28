import { spawnSync } from "node:child_process"
import { prepareSealedReleaseInvocation, verifyExistingProjectImages } from "../src/pilot/release-launch"
import { RELEASE_IMAGE_NAMES, type ReleaseImageName } from "../src/pilot/release-image-map"
import { runLocalDocker, assertLocalReleaseImages } from "../src/pilot/local-docker"

function main() {
  const values = process.argv.slice(2), divider = values.indexOf("--")
  if (divider < 2 || values[0] !== "--project") throw new Error("Usage: pilot-compose.ts --project LOCAL_NAME [--profile NAME ...] -- COMMAND")
  const project = values[1], options = values.slice(2, divider), profiles: string[] = []
  for (let at = 0; at < options.length; at += 2) {
    if (options[at] !== "--profile" || !options[at + 1]) throw new Error("Only explicit fixed profiles are accepted.")
    profiles.push(options[at + 1])
  }
  const requested = values.slice(divider + 1), imageQuery = requested[0] === "image-id"
  if (imageQuery && (requested.length !== 2 || !RELEASE_IMAGE_NAMES.includes(requested[1] as ReleaseImageName))) throw new Error("Unknown release artifact role.")
  const command = imageQuery ? ["config"] : requested, prepared = prepareSealedReleaseInvocation(process.cwd(), project, profiles, command)
  assertLocalReleaseImages(prepared.lock.images)
  if (command[0] !== "up") verifyExistingProjectImages(project, prepared.lock)
  prepared.validate()
  if (imageQuery) {
    const image = prepared.lock.images[requested[1] as ReleaseImageName]
    if (runLocalDocker(["image", "inspect", "--format", "{{.Id}}", image], { stdio: ["ignore", "pipe", "pipe"] }).trim() !== image) throw new Error("Release image is unavailable.")
    process.stdout.write(`${image}\n`)
    return
  }
  const result = spawnSync("docker", ["--host=unix:///var/run/docker.sock", ...prepared.args], { env: prepared.environment, stdio: "inherit" })
  if (result.error) throw new Error("The local Compose command could not start.")
  process.exitCode = result.status ?? 1
}
try { main() } catch (error) {
  // Child configuration errors may contain operator environment values. They
  // are intentionally suppressed; source/lock failures remain a blocked run.
  console.error(error instanceof Error && error.message.startsWith("Usage:") ? error.message : "Sealed local deployment preflight or command failed. No deployment qualification was granted.")
  process.exitCode = 1
}
