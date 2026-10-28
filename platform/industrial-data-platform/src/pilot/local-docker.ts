import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from "node:child_process"
import { immutableReleaseImageIds, RELEASE_IMAGE_NAMES } from "./release-readiness"

/** Qualification is local. Keep managed registry/proxy/trust configuration,
 * while preventing inherited context selectors from changing the daemon. */
export function localDockerEnvironment(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env, ...overrides }
  for (const key of ["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_TLS", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"]) delete env[key]
  for (const key of ["COMPOSE_FILE", "COMPOSE_ENV_FILES", "COMPOSE_PROJECT_NAME", "COMPOSE_PATH_SEPARATOR"]) delete env[key]
  env.COMPOSE_PROFILES = ""
  return env
}

export function runLocalDocker(args: readonly string[], options: Omit<ExecFileSyncOptionsWithStringEncoding, "encoding"> = {}): string {
  return execFileSync("docker", ["--host=unix:///var/run/docker.sock", ...args], { ...options, env: localDockerEnvironment(options.env), encoding: "utf8" })
}

export function assertLocalReleaseImages(value: unknown) {
  const images = immutableReleaseImageIds(value)
  for (const name of RELEASE_IMAGE_NAMES) if (runLocalDocker(["image", "inspect", "--format", "{{.Id}}", images[name]]).trim() !== images[name]) throw new Error(`Missing or mismatched physical release image: ${name}`)
  return images
}
