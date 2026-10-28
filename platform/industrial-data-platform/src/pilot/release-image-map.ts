/** Complete image roles and service bindings shared by build/launch/qualification. */
export const RELEASE_LOCK_CONTRACT = "pilot.image-lock.v3" as const
export const MAX_RELEASE_LOCK_BYTES = 65_536
export const BUILT_IMAGE_NAMES = ["app", "node", "python", "rust", "julia", "twin", "gateway", "object", "metrics", "postgres"] as const
export const RELEASE_IMAGE_NAMES = [...BUILT_IMAGE_NAMES, "redis"] as const
export type ReleaseImageName = typeof RELEASE_IMAGE_NAMES[number]
export const BUILT_IMAGE_TARGETS: Record<typeof BUILT_IMAGE_NAMES[number], { service: string; tag: string }> = {
  app: { service: "app", tag: "idp-pilot-app" }, node: { service: "worker-node", tag: "idp-pilot-worker-node" },
  python: { service: "kernel-python", tag: "idp-pilot-worker-python" }, rust: { service: "kernel-rust", tag: "idp-pilot-worker-rust" },
  julia: { service: "kernel-julia", tag: "idp-pilot-worker-julia" }, twin: { service: "twin", tag: "orphic-real-time-twin" },
  gateway: { service: "twin-auth", tag: "idp-pilot-gateway" }, object: { service: "minio", tag: "idp-pilot-object" },
  metrics: { service: "prometheus", tag: "idp-pilot-metrics" }, postgres: { service: "postgres", tag: "idp-pilot-postgres" },
}
export const RELEASE_IMAGE_ENV: Record<ReleaseImageName, string> = {
  app: "PILOT_APP_IMAGE_DIGEST", node: "PILOT_NODE_IMAGE_DIGEST", python: "PILOT_PYTHON_IMAGE_DIGEST", rust: "PILOT_RUST_IMAGE_DIGEST",
  julia: "PILOT_JULIA_IMAGE_DIGEST", twin: "PILOT_TWIN_IMAGE_DIGEST", gateway: "PILOT_TWIN_AUTH_IMAGE", object: "PILOT_OBJECT_SERVER_IMAGE",
  metrics: "PILOT_METRICS_IMAGE", postgres: "PILOT_POSTGRES_IMAGE", redis: "PILOT_TWIN_SESSION_IMAGE",
}
const SHA = /^sha256:[a-f0-9]{64}$/
export function immutableReleaseImageIds(value: unknown): Record<ReleaseImageName, string> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Missing immutable release image table.")
  const images = value as Record<string, unknown>, result = Object.create(null) as Record<ReleaseImageName, string>
  if (Object.keys(images).length !== RELEASE_IMAGE_NAMES.length || Object.keys(images).some(name => !(RELEASE_IMAGE_NAMES as readonly string[]).includes(name))) throw new Error("Unexpected or missing release image role.")
  for (const name of RELEASE_IMAGE_NAMES) {
    const image = images[name]
    if (typeof image !== "string" || !SHA.test(image) || image === `sha256:${"0".repeat(64)}`) throw new Error(`Invalid immutable release image ID: ${name}`)
    result[name] = image
  }
  return result
}
// Service images describe physical containers. Transformation imageDigest
// separately binds the execution kernel selected by runtime.
export const RELEASE_SERVICES: Record<string, ReleaseImageName> = {
  app: "app", reviewer: "app", "worker-node": "node", "kernel-node": "node",
  "worker-python": "node", "kernel-python": "python", "worker-rust": "node", "kernel-rust": "rust",
  "worker-julia": "node", "kernel-julia": "julia", twin: "twin", "twin-auth": "gateway", outbox: "node", install: "node",
  "workflow-controller": "node", "acquisition-controller": "node", "minio-init": "node", "kernel-socket-init": "node", "journal-init": "node",
  "object-backup": "node", "journal-backup": "node", "object-restore": "node", "r2-verify": "node",
  minio: "object", prometheus: "metrics", postgres: "postgres", "postgres-role-reconcile": "postgres", "twin-auth-session": "redis",
}
