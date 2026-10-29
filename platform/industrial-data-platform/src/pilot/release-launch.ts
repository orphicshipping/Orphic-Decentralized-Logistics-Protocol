/** Local container administration, separate from application/physical authority.
 * No environment values or resolved secret-bearing Compose document are returned
 * as evidence. Every supported launch/maintenance command consumes this seam.
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "./release-source"
import { readCompleteReleaseLock } from "./release-lock-file"
import { parseReleaseOverlay, verifyReleaseImageEnvironment } from "./release-readiness"
import { RELEASE_IMAGE_ENV, RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "./release-image-map"
import { verifyResolvedReleaseConfiguration } from "./release-inventory"
import { runLocalDocker, localDockerEnvironment } from "./local-docker"
import { parseStrictJson } from "./strict-json"

const MAX_CONFIG_BYTES = 4 * 1024 * 1024
const PROJECT = /^[a-z0-9][a-z0-9_-]{0,62}$/
const PROFILES = new Set(["local-object-storage", "setup", "backup", "recovery", "verify-r2", "acquisition-local", "workflow-local"])
const COMMANDS = new Set(["up", "ps", "exec", "run", "stop", "logs", "down", "config"])
const FORBIDDEN = /^(?:-f(?:.*)?|--file(?:=.*)?|-p(?:.*)?|--project-name(?:=.*)?|--project-directory(?:=.*)?|--env-file(?:=.*)?|--profile(?:=.*)?|--build|--pull(?:=.*)?|--dry-run)$/
const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex")

function ordinaryFile(file: string, maximum: number): Buffer {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size < 1 || stat.size > maximum || fs.realpathSync(file) !== file) throw new Error("Release configuration file is linked, nonordinary or outside its bound.")
  const bytes = fs.readFileSync(file)
  if (bytes.length !== stat.size) throw new Error("Release configuration changed while being read.")
  return bytes
}

export function validateComposeInvocation(project: string, profiles: readonly string[], command: readonly string[]): void {
  if (!PROJECT.test(project) || project === "industrial-data-platform-pilot") throw new Error("Use an explicit bounded local project; the historical default project is protected.")
  if (profiles.length > PROFILES.size || new Set(profiles).size !== profiles.length || profiles.some(profile => !PROFILES.has(profile))) throw new Error("Unknown or duplicate deployment profile.")
  if (!command.length || !COMMANDS.has(command[0]) || command.length > 256 || command.some(value => !value || value.length > 65_536 || value.includes("\0")) || command.slice(1).some(value => FORBIDDEN.test(value))) throw new Error("Unsupported Compose command or configuration/build override.")
}

export function prepareSealedReleaseInvocation(rootValue: string, project: string, profiles: readonly string[], command: readonly string[]) {
  validateComposeInvocation(project, profiles, command)
  const root = path.resolve(rootValue), source = captureCleanReleaseSource(root)
  const release = readCompleteReleaseLock(root), lock = release.lock
  if (lock.source.commit !== source.commit) throw new Error("Deployment lock belongs to a different source commit.")
  const deployment = path.join(root, "deploy/pilot"), generatedFile = path.join(deployment, ".image-digests.env"), overlay = path.join(deployment, "compose.images.yml"), environmentFile = path.join(deployment, ".env.pilot")
  const generated = ordinaryFile(generatedFile, 16_384), overlayBytes = ordinaryFile(overlay, 16_384), environment = ordinaryFile(environmentFile, 131_072)
  verifyReleaseImageEnvironment(generated.toString("utf8"), lock.images)
  const bindings = parseReleaseOverlay(overlayBytes.toString("utf8"))
  if (Object.keys(bindings).length !== Object.keys(RELEASE_SERVICES).length || Object.entries(RELEASE_SERVICES).some(([service, role]) => bindings[service] !== lock.images[role])) throw new Error("Deployment overlay differs from its complete lock.")
  for (const [relative, expected] of Object.entries(lock.configuration.files)) if (digest(ordinaryFile(path.join(source.root, relative), MAX_CONFIG_BYTES)) !== expected) throw new Error("Critical deployment configuration differs from its lock.")
  const env = localDockerEnvironment(Object.fromEntries(RELEASE_IMAGE_NAMES.map(role => [RELEASE_IMAGE_ENV[role], lock.images[role]])))
  for (const key of ["COMPOSE_FILE", "COMPOSE_ENV_FILES", "COMPOSE_PROJECT_NAME", "COMPOSE_PATH_SEPARATOR"]) delete env[key]
  // Compose adds ambient profiles to CLI profiles. Set an explicit empty value
  // to override both the parent shell and operator env-file defaults.
  env.COMPOSE_PROFILES = ""
  env.PILOT_RELEASE = lock.release
  // Build-only contexts cannot be reached after the sealed overlay resets builds.
  // Compose still interpolates canonical build blocks before applying overlays.
  env.PILOT_GOSU_GO_SDK_CONTEXT = deployment
  env.PILOT_HEALTH_COMPILER_CONTEXT = deployment
  env.PILOT_SEAWEED_BUILD_CONTEXT = deployment
  env.PILOT_GATEWAY_BUILD_CONTEXT = deployment
  env.PILOT_JULIA_GUARDIAN_CONTEXT = deployment
  env.PILOT_JULIA_GUARDIAN_SHA256 = "unprepared"
  const args = ["compose", "--project-name", project, "--project-directory", deployment, "--env-file", environmentFile, "--env-file", generatedFile, "-f", path.join(deployment, "compose.yml"), "-f", overlay]
  const original = { environment: digest(environment), generated: digest(generated), overlay: digest(overlayBytes), lock: release.sha256 }
  const validate = () => {
    assertReleaseSourceUnchanged(source)
    if (readCompleteReleaseLock(root).sha256 !== original.lock || digest(ordinaryFile(environmentFile, 131_072)) !== original.environment || digest(ordinaryFile(generatedFile, 16_384)) !== original.generated || digest(ordinaryFile(overlay, 16_384)) !== original.overlay) throw new Error("Deployment inputs changed during preflight.")
  }
  const effective = parseStrictJson(runLocalDocker([...args, "--profile", "*", "config", "--format", "json"], { env, timeout: 30_000, maxBuffer: MAX_CONFIG_BYTES, stdio: ["ignore", "pipe", "pipe"] }))
  const evidence = verifyResolvedReleaseConfiguration(effective, lock)
  validate()
  const runtimeArgs = [...args, ...profiles.flatMap(profile => ["--profile", profile]), ...command]
  if (command[0] === "up") runtimeArgs.splice(args.length + profiles.length * 2 + 1, 0, "--no-build", "--pull", "never")
  if (command[0] === "run") runtimeArgs.splice(args.length + profiles.length * 2 + 1, 0, "--pull", "never")
  return { args: runtimeArgs, environment: env, lock, source, evidence, validate }
}

/** Maintenance must not inspect a stale project's database or object store. */
export function verifyExistingProjectImages(project: string, lock: ReturnType<typeof readCompleteReleaseLock>["lock"]): void {
  if (!PROJECT.test(project)) throw new Error("Invalid project.")
  const ids = runLocalDocker(["ps", "--all", "--filter", `label=com.docker.compose.project=${project}`, "--format", "{{.ID}}"], { timeout: 15_000, maxBuffer: 131_072, stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n").filter(Boolean)
  if (ids.length > 256 || ids.some(id => !/^[a-f0-9]{12,64}$/.test(id))) throw new Error("Invalid project container inventory.")
  for (const id of ids) {
    const value = JSON.parse(runLocalDocker(["container", "inspect", id], { timeout: 15_000, maxBuffer: MAX_CONFIG_BYTES, stdio: ["ignore", "pipe", "pipe"] })) as { Image: string; Config: { Labels?: Record<string, string> } }[]
    const labels = value[0]?.Config?.Labels, service = labels?.["com.docker.compose.service"], role = service && RELEASE_SERVICES[service as keyof typeof RELEASE_SERVICES]
    if (value.length !== 1 || labels?.["com.docker.compose.project"] !== project || !role || value[0].Image !== lock.images[role]) throw new Error("Existing project containers differ from the sealed release; use a separate local project or reconcile its images.")
  }
}
