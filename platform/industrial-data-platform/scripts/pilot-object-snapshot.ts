import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"

type SnapshotEntry = {
  key: string
  file: string
  bytes: number
  ciphertextSha256: string
  etag: string | null
  lastModified: string | null
  contentType: string | null
  metadata: Record<string, string>
}

export type SnapshotManifest = {
  contract: "pilot.object-snapshot.v1"
  generatedAt: string
  source: { provider: string; endpoint: string; bucket: string; retentionMode: string; retentionPolicyId: string | null }
  objects: SnapshotEntry[]
}

export type SnapshotConfig = ReturnType<typeof objectConfig>
export type SnapshotReport = { contract: string; operation: "export" | "import"; bucket: string; objects: number; restored?: number; duplicates?: number; result: "passed" }

export async function exportObjectSnapshot(client: S3Client, config: SnapshotConfig, directory: string): Promise<SnapshotReport> {
  directory = path.resolve(directory)
  await client.send(new HeadBucketCommand({ Bucket: config.bucket }))
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const entries: SnapshotEntry[] = []
  if (config.retentionMode === "object-lock") {
    let keyMarker: string | undefined
    let versionIdMarker: string | undefined
    do {
      const page = await client.send(new ListObjectVersionsCommand({ Bucket: config.bucket, KeyMarker: keyMarker, VersionIdMarker: versionIdMarker }))
      for (const listed of page.Versions?.filter((version) => version.IsLatest) ?? []) {
        await retainListedObject(listed, listed.VersionId)
      }
      keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined
      versionIdMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined
      if (page.IsTruncated && !keyMarker) throw new Error("Versioned object listing was truncated without a continuation marker.")
    } while (keyMarker)
  } else {
    let continuationToken: string | undefined
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket: config.bucket, ContinuationToken: continuationToken }))
      for (const listed of page.Contents ?? []) await retainListedObject(listed)
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
      if (page.IsTruncated && !continuationToken) throw new Error("Object listing was truncated without a continuation token.")
    } while (continuationToken)
  }

  async function retainListedObject(listed: { Key?: string; ETag?: string; LastModified?: Date; Size?: number }, versionId?: string): Promise<void> {
    if (!listed.Key) return
    const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: listed.Key, VersionId: versionId }))
    if (!response.Body) throw new Error(`Object ${listed.Key} has no body.`)
    const bytes = Buffer.from(await response.Body.transformToByteArray())
    const ciphertextSha256 = digest(bytes)
    const file = `${digest(Buffer.from(listed.Key, "utf8"))}.bin`
    fs.writeFileSync(path.join(directory, file), bytes, { mode: 0o600 })
    entries.push({
      key: listed.Key,
      file,
      bytes: bytes.length,
      ciphertextSha256,
      etag: response.ETag ?? listed.ETag ?? null,
      lastModified: (response.LastModified ?? listed.LastModified)?.toISOString() ?? null,
      contentType: response.ContentType ?? null,
      metadata: response.Metadata ?? {},
    })
  }
  entries.sort((a, b) => a.key.localeCompare(b.key))
  const manifest: SnapshotManifest = {
    contract: "pilot.object-snapshot.v1",
    generatedAt: new Date().toISOString(),
    source: {
      provider: config.provider,
      endpoint: config.endpoint,
      bucket: config.bucket,
      retentionMode: config.retentionMode,
      retentionPolicyId: config.retentionPolicyId,
    },
    objects: entries,
  }
  fs.writeFileSync(path.join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  return { contract: manifest.contract, operation: "export", bucket: config.bucket, objects: entries.length, result: "passed" }
}

export async function importObjectSnapshot(client: S3Client, config: SnapshotConfig, directory: string): Promise<SnapshotReport> {
  directory = path.resolve(directory)
  await client.send(new HeadBucketCommand({ Bucket: config.bucket }))
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8")) as SnapshotManifest
  if (manifest.contract !== "pilot.object-snapshot.v1" || !Array.isArray(manifest.objects)) throw new Error("Invalid object snapshot manifest.")
  let restored = 0
  let duplicates = 0
  for (const entry of manifest.objects) {
    const file = path.resolve(directory, entry.file)
    if (path.dirname(file) !== directory || !/^[a-f0-9]{64}\.bin$/.test(entry.file)) throw new Error(`Unsafe snapshot filename: ${entry.file}`)
    const bytes = fs.readFileSync(file)
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.ciphertextSha256) throw new Error(`Snapshot digest mismatch for ${entry.key}.`)
    let duplicate = false
    try {
      const existing = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: entry.key }))
      if (existing.Metadata?.["snapshot-ciphertext-sha256"] !== entry.ciphertextSha256) throw new Error(`Restore target already has different bytes at ${entry.key}.`)
      duplicate = true
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Restore target")) throw error
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status !== 404) throw error
    }
    if (!duplicate) {
      const retainUntil = new Date(Date.now() + config.retentionDays * 86_400_000)
      await client.send(new PutObjectCommand({
        Bucket: config.bucket,
        Key: entry.key,
        Body: bytes,
        ContentType: entry.contentType ?? "application/octet-stream",
        Metadata: { ...entry.metadata, "snapshot-ciphertext-sha256": entry.ciphertextSha256 },
        ...(config.retentionMode === "object-lock" ? { ObjectLockMode: "GOVERNANCE" as const, ObjectLockRetainUntilDate: retainUntil } : {}),
      }))
      restored += 1
    } else duplicates += 1
    const verified = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: entry.key }))
    if (!verified.Body || digest(Buffer.from(await verified.Body.transformToByteArray())) !== entry.ciphertextSha256) throw new Error(`Restored object verification failed for ${entry.key}.`)
  }
  return { contract: "pilot.object-restore.v1", operation: "import", bucket: config.bucket, objects: manifest.objects.length, restored, duplicates, result: "passed" }
}

export function objectConfig(env: NodeJS.ProcessEnv) {
  const provider = required(env, "PILOT_OBJECT_PROVIDER")
  const retentionMode = required(env, "PILOT_OBJECT_RETENTION_MODE")
  if (retentionMode !== "object-lock" && retentionMode !== "bucket-lock") throw new Error("PILOT_OBJECT_RETENTION_MODE must be object-lock or bucket-lock.")
  const retentionPolicyId = env.PILOT_OBJECT_RETENTION_POLICY_ID?.trim() || null
  if (retentionMode === "bucket-lock" && !retentionPolicyId) throw new Error("PILOT_OBJECT_RETENTION_POLICY_ID is required for bucket-lock retention.")
  return {
    provider,
    endpoint: required(env, "PILOT_OBJECT_ENDPOINT"),
    region: env.PILOT_OBJECT_REGION?.trim() || (provider === "r2" ? "auto" : "us-east-1"),
    bucket: required(env, "PILOT_OBJECT_BUCKET"),
    accessKeyId: secret(env, "PILOT_OBJECT_ACCESS_KEY"),
    secretAccessKey: secret(env, "PILOT_OBJECT_SECRET_KEY"),
    forcePathStyle: env.PILOT_OBJECT_FORCE_PATH_STYLE !== "false",
    retentionMode,
    retentionPolicyId,
    retentionDays: positiveInteger(env.PILOT_RETENTION_DAYS ?? "30"),
  }
}

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const direct = env[name]?.trim()
  const file = env[`${name}_FILE`]?.trim()
  if (direct && file) throw new Error(`${name} and ${name}_FILE cannot both be set.`)
  if (direct) return direct
  if (file) return fs.readFileSync(file, "utf8").trim()
  throw new Error(`${name} is required.`)
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim()
  if (!value) throw new Error(`${name} is required.`)
  return value
}

function positiveInteger(raw: string): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1) throw new Error("PILOT_RETENTION_DAYS must be a positive integer.")
  return value
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

async function main(): Promise<void> {
  const [operation, directoryArg] = process.argv.slice(2)
  if ((operation !== "export" && operation !== "import") || !directoryArg) throw new Error("Usage: pilot-object-snapshot.ts <export|import> DIRECTORY")
  const config = objectConfig(process.env)
  const directory = path.resolve(directoryArg)
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })
  const report = operation === "export"
    ? await exportObjectSnapshot(client, config, directory)
    : await importObjectSnapshot(client, config, directory)
  console.log(JSON.stringify(report))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
