import fs from "node:fs"

import { FoundationError } from "../foundation/canonical"

export type PilotConfig = {
  databaseUrl: string
  metricsDatabaseUrl: string
  serviceId: string
  metricsToken: string
  oidc: {
    issuer: string
    audience: string
    jwksUrl: string
    tenantClaim: string
    rolesClaim: string
  }
  objectStore: {
    provider: "minio" | "r2" | "s3"
    endpoint: string
    region: string
    bucket: string
    accessKeyId: string
    secretAccessKey: string
    encryptionKey: Buffer
    kmsKeyId: string | null
    retentionDays: number
    retentionMode: "object-lock" | "bucket-lock"
    retentionPolicyId: string | null
    forcePathStyle: boolean
  }
}

export type PilotReviewerConfig = {
  databaseUrl: string
  serviceId: string
  oidc: PilotConfig["oidc"]
}

export type PilotPublisherConfig = {
  databaseUrl: string
  serviceId: string
}

export function loadPilotConfig(env: NodeJS.ProcessEnv = process.env): PilotConfig {
  const oidc = loadOidcConfig(env)
  const databaseUrl = secret(env, "PILOT_DATABASE_URL")
  return {
    databaseUrl,
    metricsDatabaseUrl: optionalSecret(env, "PILOT_METRICS_DATABASE_URL") ?? databaseUrl,
    serviceId: required(env, "PILOT_SERVICE_ID"),
    metricsToken: secret(env, "PILOT_METRICS_TOKEN"),
    oidc,
    objectStore: loadObjectStoreConfig(env),
  }
}

export function loadPilotReviewerConfig(env: NodeJS.ProcessEnv = process.env): PilotReviewerConfig {
  return {
    databaseUrl: secret(env, "PILOT_REVIEWER_DATABASE_URL"),
    serviceId: required(env, "PILOT_SERVICE_ID"),
    oidc: loadOidcConfig(env),
  }
}

export function loadPilotPublisherConfig(env: NodeJS.ProcessEnv = process.env): PilotPublisherConfig {
  return {
    databaseUrl: secret(env, "PILOT_PUBLISHER_DATABASE_URL"),
    serviceId: required(env, "PILOT_SERVICE_ID"),
  }
}

function loadOidcConfig(env: NodeJS.ProcessEnv): PilotConfig["oidc"] {
  const issuer = required(env, "PILOT_OIDC_ISSUER")
  const jwksUrl = env.PILOT_OIDC_JWKS_URL?.trim() || `${issuer.replace(/\/$/, "")}/.well-known/jwks.json`
  requireUrl(issuer, "PILOT_OIDC_ISSUER", true)
  requireUrl(jwksUrl, "PILOT_OIDC_JWKS_URL", true)
  return {
    issuer,
    audience: required(env, "PILOT_OIDC_AUDIENCE"),
    jwksUrl,
    tenantClaim: env.PILOT_OIDC_TENANT_CLAIM?.trim() || "tenant_id",
    rolesClaim: env.PILOT_OIDC_ROLES_CLAIM?.trim() || "roles",
  }
}

export function loadObjectStoreConfig(env: NodeJS.ProcessEnv = process.env): PilotConfig["objectStore"] {
  const endpoint = required(env, "PILOT_OBJECT_ENDPOINT")
  const provider = choice(env.PILOT_OBJECT_PROVIDER ?? "minio", "PILOT_OBJECT_PROVIDER", ["minio", "r2", "s3"] as const)
  const retentionMode = choice(env.PILOT_OBJECT_RETENTION_MODE ?? (provider === "r2" ? "bucket-lock" : "object-lock"), "PILOT_OBJECT_RETENTION_MODE", ["object-lock", "bucket-lock"] as const)
  const retentionPolicyId = env.PILOT_OBJECT_RETENTION_POLICY_ID?.trim() || null
  const kmsKeyId = optionalSecret(env, "PILOT_OBJECT_KMS_KEY_ID")
  requireUrl(endpoint, "PILOT_OBJECT_ENDPOINT", true, env.PILOT_LOCAL_REHEARSAL === "true")
  if (provider === "r2" && retentionMode !== "bucket-lock") throw new FoundationError("pilot-config", "Cloudflare R2 requires an externally configured bucket-lock retention policy.")
  if (retentionMode === "bucket-lock" && !retentionPolicyId) throw new FoundationError("pilot-config", "PILOT_OBJECT_RETENTION_POLICY_ID is required for bucket-lock retention.")
  if (provider === "r2" && kmsKeyId) throw new FoundationError("pilot-config", "Cloudflare R2 does not accept an AWS KMS key ID. Client-side AES-256-GCM remains enabled.")
  return {
    provider,
    endpoint,
    region: env.PILOT_OBJECT_REGION?.trim() || (provider === "r2" ? "auto" : "us-east-1"),
    bucket: required(env, "PILOT_OBJECT_BUCKET"),
    accessKeyId: secret(env, "PILOT_OBJECT_ACCESS_KEY"),
    secretAccessKey: secret(env, "PILOT_OBJECT_SECRET_KEY"),
    encryptionKey: encryptionKey(secret(env, "PILOT_OBJECT_ENCRYPTION_KEY")),
    kmsKeyId,
    retentionDays: positiveInteger(env.PILOT_RETENTION_DAYS ?? "30", "PILOT_RETENTION_DAYS"),
    retentionMode,
    retentionPolicyId,
    forcePathStyle: env.PILOT_OBJECT_FORCE_PATH_STYLE !== "false",
  }
}

function choice<const T extends readonly string[]>(raw: string, name: string, allowed: T): T[number] {
  const value = raw.trim()
  if (!(allowed as readonly string[]).includes(value)) throw new FoundationError("pilot-config", `${name} must be one of: ${allowed.join(", ")}.`)
  return value as T[number]
}

export function secret(env: NodeJS.ProcessEnv, name: string): string {
  const direct = env[name]?.trim()
  const file = env[`${name}_FILE`]?.trim()
  if (direct && file) throw new FoundationError("pilot-config", `${name} and ${name}_FILE cannot both be set.`)
  if (direct) return direct
  if (file) {
    const value = fs.readFileSync(file, "utf8").trim()
    if (value) return value
  }
  throw new FoundationError("pilot-config", `${name} must be supplied directly or through ${name}_FILE.`)
}

function optionalSecret(env: NodeJS.ProcessEnv, name: string): string | null {
  if (!env[name] && !env[`${name}_FILE`]) return null
  return secret(env, name)
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()
  if (!value) throw new FoundationError("pilot-config", `${name} is required.`)
  return value
}

function positiveInteger(raw: string, name: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) throw new FoundationError("pilot-config", `${name} must be a positive integer.`)
  return value
}

function requireUrl(raw: string, name: string, requireHttps: boolean, allowPrivateRehearsal = false): void {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new FoundationError("pilot-config", `${name} must be an absolute URL.`)
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "minio" || (allowPrivateRehearsal && isPrivateIpv4(parsed.hostname))
  if (requireHttps && parsed.protocol !== "https:" && !local) {
    throw new FoundationError("pilot-config", `${name} must use HTTPS outside a local rehearsal.`)
  }
}

function isPrivateIpv4(hostname: string): boolean {
  const octets = hostname.split(".").map(Number)
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  return octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168)
}

function encryptionKey(raw: string): Buffer {
  const value = Buffer.from(raw, "base64")
  if (value.length !== 32) throw new FoundationError("pilot-config", "PILOT_OBJECT_ENCRYPTION_KEY must be a base64-encoded 32-byte key.")
  return value
}
