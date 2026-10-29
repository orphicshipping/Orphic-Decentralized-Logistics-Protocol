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
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3"

export type SnapshotEntry = {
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
export type SnapshotReport =
  | { contract: "pilot.object-snapshot.v1"; operation: "export"; bucket: string; objects: number; result: "passed" }
  | { contract: "pilot.object-restore.v1"; operation: "import"; bucket: string; objects: number; restored: number; duplicates: number; result: "passed" }

const MAX_OBJECTS = 100_000
const MAX_OBJECT_BYTES = 64 * 1024 * 1024
const MAX_TOTAL_BYTES = 16 * 1024 * 1024 * 1024
const DIGEST = /^[a-f0-9]{64}$/
const PROVIDERS = new Set(["minio", "r2", "s3"])
const RETENTION_MODES = new Set(["object-lock", "bucket-lock"])

export async function exportObjectSnapshot(client: S3Client, config: SnapshotConfig, directory: string): Promise<SnapshotReport> {
  directory = path.resolve(directory)
  await client.send(new HeadBucketCommand({ Bucket: config.bucket }))
  if (fs.existsSync(directory) && fs.readdirSync(directory).length > 0) throw new Error(`Snapshot destination must be empty: ${directory}`)
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const entries: SnapshotEntry[] = []
  const seenKeys = new Set<string>()
  let totalBytes = 0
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
    if (!validObjectKey(listed.Key)) throw new Error(`Object storage returned an out-of-contract key: ${listed.Key}`)
    if (seenKeys.has(listed.Key)) throw new Error(`Object storage returned a duplicate latest key: ${listed.Key}`)
    if (entries.length >= MAX_OBJECTS) throw new Error(`Snapshot exceeds the ${MAX_OBJECTS}-object boundary.`)
    if (listed.Size != null && (!Number.isSafeInteger(listed.Size) || listed.Size < 0 || listed.Size > MAX_OBJECT_BYTES)) throw new Error(`Object ${listed.Key} exceeds its byte boundary.`)
    const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: listed.Key, VersionId: versionId }))
    if (!response.Body) throw new Error(`Object ${listed.Key} has no body.`)
    if (response.ContentLength != null && (!Number.isSafeInteger(response.ContentLength) || response.ContentLength < 0 || response.ContentLength > MAX_OBJECT_BYTES)) {
      throw new Error(`Object ${listed.Key} exceeds its byte boundary.`)
    }
    if (listed.Size != null && response.ContentLength != null && listed.Size !== response.ContentLength) {
      throw new Error(`Object ${listed.Key} changed size between listing and retrieval.`)
    }
    const file = `${digest(Buffer.from(listed.Key, "utf8"))}.bin`
    const streamed = await streamBodyToFile(response.Body, path.join(directory, file), (bytes) => {
      if (bytes > MAX_OBJECT_BYTES) throw new Error(`Object ${listed.Key} exceeds its byte boundary.`)
      if (!Number.isSafeInteger(totalBytes + bytes) || totalBytes + bytes > MAX_TOTAL_BYTES) throw new Error(`Snapshot exceeds the ${MAX_TOTAL_BYTES}-byte boundary.`)
    })
    if (response.ContentLength != null && streamed.bytes !== response.ContentLength) throw new Error(`Object ${listed.Key} body length differs from its response header.`)
    totalBytes += streamed.bytes
    entries.push({
      key: listed.Key,
      file,
      bytes: streamed.bytes,
      ciphertextSha256: streamed.sha256,
      etag: response.ETag ?? listed.ETag ?? null,
      lastModified: (response.LastModified ?? listed.LastModified)?.toISOString() ?? null,
      contentType: response.ContentType ?? null,
      metadata: normalizedMetadata(response.Metadata ?? {}, listed.Key),
    })
    seenKeys.add(listed.Key)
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
  validateSnapshotManifest(manifest)
  fs.writeFileSync(path.join(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
  return { contract: manifest.contract, operation: "export", bucket: config.bucket, objects: entries.length, result: "passed" }
}

export async function importObjectSnapshot(client: S3Client, config: SnapshotConfig, directory: string): Promise<SnapshotReport> {
  directory = path.resolve(directory)
  await client.send(new HeadBucketCommand({ Bucket: config.bucket }))
  const manifestFile = path.join(directory, "manifest.json")
  requireRegularFile(manifestFile, "snapshot manifest")
  const manifest = validateSnapshotManifest(JSON.parse(fs.readFileSync(manifestFile, "utf8")) as unknown)
  if (sameObjectStore(manifest.source.endpoint, manifest.source.bucket, config.endpoint, config.bucket)) {
    throw new Error("Restore target must be an isolated bucket, not the snapshot source bucket.")
  }
  const expectedFiles = new Set(["manifest.json", ...manifest.objects.map((entry) => entry.file)])
  const actualFiles = fs.readdirSync(directory, { withFileTypes: true })
  if (actualFiles.some((entry) => !entry.isFile() || !expectedFiles.has(entry.name)) || actualFiles.length !== expectedFiles.size) {
    throw new Error("Snapshot directory membership does not match its manifest.")
  }
  let restored = 0
  let duplicates = 0
  for (const entry of manifest.objects) {
    const file = path.resolve(directory, entry.file)
    if (path.dirname(file) !== directory) throw new Error(`Unsafe snapshot filename: ${entry.file}`)
    requireRegularFile(file, `snapshot object ${entry.file}`)
    const stat = fs.statSync(file)
    if (!Number.isSafeInteger(stat.size) || stat.size !== entry.bytes || stat.size > MAX_OBJECT_BYTES) throw new Error(`Snapshot digest mismatch for ${entry.key}.`)
    const local = await digestBoundedBody(fs.createReadStream(file), MAX_OBJECT_BYTES, `snapshot object ${entry.key}`)
    if (local.bytes !== entry.bytes || local.sha256 !== entry.ciphertextSha256) throw new Error(`Snapshot digest mismatch for ${entry.key}.`)
    const contentType = entry.contentType ?? "application/octet-stream"
    const expectedMetadata = restoreMetadata(entry, config)
    let duplicate = false
    let existingHead: HeadObjectCommandOutput | null = null
    try {
      existingHead = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: entry.key }))
      duplicate = true
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status !== 404) throw error
    }
    if (!duplicate) {
      const retainUntil = new Date(Date.now() + config.retentionDays * 86_400_000)
      await client.send(new PutObjectCommand({
        Bucket: config.bucket,
        Key: entry.key,
        Body: fs.createReadStream(file),
        ContentLength: entry.bytes,
        ContentType: contentType,
        IfNoneMatch: "*",
        Metadata: expectedMetadata,
        ...(config.retentionMode === "object-lock" ? { ObjectLockMode: "GOVERNANCE" as const, ObjectLockRetainUntilDate: retainUntil } : {}),
      }))
      restored += 1
    } else duplicates += 1
    const verifiedHead = existingHead ?? await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: entry.key }))
    assertRestoredHead(verifiedHead, entry, config, contentType, expectedMetadata)
    const verified = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: entry.key }))
    if (!verified.Body) throw new Error(`Restored object verification failed for ${entry.key}.`)
    if (verified.ContentLength != null && (!Number.isSafeInteger(verified.ContentLength) || verified.ContentLength !== entry.bytes)) {
      throw new Error(`Restored object verification failed for ${entry.key}.`)
    }
    const remote = await digestBoundedBody(verified.Body, MAX_OBJECT_BYTES, `restored object ${entry.key}`)
    if (remote.bytes !== entry.bytes || remote.sha256 !== entry.ciphertextSha256) throw new Error(`Restored object verification failed for ${entry.key}.`)
  }
  return { contract: "pilot.object-restore.v1", operation: "import", bucket: config.bucket, objects: manifest.objects.length, restored, duplicates, result: "passed" }
}

export function objectConfig(env: NodeJS.ProcessEnv) {
  const provider = required(env, "PILOT_OBJECT_PROVIDER")
  if (!PROVIDERS.has(provider)) throw new Error("PILOT_OBJECT_PROVIDER must be minio, r2, or s3.")
  const retentionMode = required(env, "PILOT_OBJECT_RETENTION_MODE")
  if (!RETENTION_MODES.has(retentionMode)) throw new Error("PILOT_OBJECT_RETENTION_MODE must be object-lock or bucket-lock.")
  const retentionPolicyId = env.PILOT_OBJECT_RETENTION_POLICY_ID?.trim() || null
  if (retentionMode === "bucket-lock" && !retentionPolicyId) throw new Error("PILOT_OBJECT_RETENTION_POLICY_ID is required for bucket-lock retention.")
  if (provider === "r2" && retentionMode !== "bucket-lock") throw new Error("Cloudflare R2 requires bucket-lock retention.")
  const endpoint = validatedEndpoint(required(env, "PILOT_OBJECT_ENDPOINT"), env.PILOT_LOCAL_REHEARSAL === "true")
  const bucket = bounded(required(env, "PILOT_OBJECT_BUCKET"), "PILOT_OBJECT_BUCKET", 255)
  return {
    provider,
    endpoint,
    region: env.PILOT_OBJECT_REGION?.trim() || (provider === "r2" ? "auto" : "us-east-1"),
    bucket,
    accessKeyId: secret(env, "PILOT_OBJECT_ACCESS_KEY"),
    secretAccessKey: secret(env, "PILOT_OBJECT_SECRET_KEY"),
    forcePathStyle: booleanValue(env.PILOT_OBJECT_FORCE_PATH_STYLE ?? "true", "PILOT_OBJECT_FORCE_PATH_STYLE"),
    retentionMode: retentionMode as "object-lock" | "bucket-lock",
    retentionPolicyId,
    retentionDays: positiveInteger(env.PILOT_RETENTION_DAYS ?? "30"),
  }
}

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const direct = env[name]?.trim()
  const file = env[`${name}_FILE`]?.trim()
  if (direct && file) throw new Error(`${name} and ${name}_FILE cannot both be set.`)
  if (direct) return direct
  if (file) {
    const value = fs.readFileSync(file, "utf8").trim()
    if (value) return value
  }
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

export function validateSnapshotManifest(value: unknown): SnapshotManifest {
  if (!plain(value) || value.contract !== "pilot.object-snapshot.v1" || !canonicalTimestamp(value.generatedAt) || !plain(value.source) || !Array.isArray(value.objects)) {
    throw new Error("Invalid object snapshot manifest.")
  }
  const source = value.source
  if (
    typeof source.provider !== "string" || !PROVIDERS.has(source.provider)
    || typeof source.endpoint !== "string" || validatedEndpoint(source.endpoint, true) !== source.endpoint
    || typeof source.bucket !== "string" || !validBounded(source.bucket, 255)
    || typeof source.retentionMode !== "string" || !RETENTION_MODES.has(source.retentionMode)
    || !(source.retentionPolicyId === null || validBounded(source.retentionPolicyId, 256))
    || (source.retentionMode === "bucket-lock" && source.retentionPolicyId === null)
    || (source.provider === "r2" && source.retentionMode !== "bucket-lock")
  ) throw new Error("Invalid object snapshot source declaration.")
  if (value.objects.length > MAX_OBJECTS) throw new Error(`Snapshot exceeds the ${MAX_OBJECTS}-object boundary.`)

  const keys = new Set<string>()
  const files = new Set<string>()
  let totalBytes = 0
  for (const raw of value.objects) {
    if (!plain(raw)) throw new Error("Snapshot object entry must be an object.")
    const key = raw.key
    const file = raw.file
    if (typeof key !== "string" || !validObjectKey(key) || keys.has(key)) throw new Error(`Invalid or duplicate snapshot object key: ${String(key)}`)
    const expectedFile = `${digest(Buffer.from(key, "utf8"))}.bin`
    if (typeof file !== "string" || file !== expectedFile) throw new Error(`Unsafe snapshot filename: ${String(file)}`)
    if (files.has(file)) throw new Error(`Duplicate snapshot filename for ${key}.`)
    if (!Number.isSafeInteger(raw.bytes) || (raw.bytes as number) < 0 || (raw.bytes as number) > MAX_OBJECT_BYTES) {
      throw new Error(`Snapshot object ${key} exceeds its byte boundary.`)
    }
    if (typeof raw.ciphertextSha256 !== "string" || !DIGEST.test(raw.ciphertextSha256)) throw new Error(`Snapshot object ${key} has an invalid digest.`)
    if (!(raw.etag === null || validBounded(raw.etag, 1024))) throw new Error(`Snapshot object ${key} has an invalid ETag.`)
    if (!(raw.lastModified === null || canonicalTimestamp(raw.lastModified))) throw new Error(`Snapshot object ${key} has an invalid modification time.`)
    if (!(raw.contentType === null || validBounded(raw.contentType, 256))) throw new Error(`Snapshot object ${key} has an invalid content type.`)
    if (!plain(raw.metadata) || Object.keys(raw.metadata).length > 64) throw new Error(`Snapshot object ${key} has invalid metadata.`)
    for (const [metadataKey, metadataValue] of Object.entries(raw.metadata)) {
      if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(metadataKey) || !validBounded(metadataValue, 2048)) throw new Error(`Snapshot object ${key} has invalid metadata.`)
    }
    keys.add(key)
    files.add(file)
    totalBytes += raw.bytes as number
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_TOTAL_BYTES) throw new Error(`Snapshot exceeds the ${MAX_TOTAL_BYTES}-byte boundary.`)
  }
  return value as unknown as SnapshotManifest
}

function validatedEndpoint(raw: string, allowPrivateHttp: boolean): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error("PILOT_OBJECT_ENDPOINT must be an absolute URL.")
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("PILOT_OBJECT_ENDPOINT must be a credential-free HTTP(S) origin.")
  }
  const local = parsed.hostname === "minio" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || (allowPrivateHttp && privateIpv4(parsed.hostname))
  if (parsed.protocol !== "https:" && !local) throw new Error("PILOT_OBJECT_ENDPOINT must use HTTPS outside a local rehearsal.")
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/"
  return parsed.toString().replace(/\/$/, "")
}

function sameObjectStore(sourceEndpoint: string, sourceBucket: string, targetEndpoint: string, targetBucket: string): boolean {
  return normalizedEndpoint(sourceEndpoint) === normalizedEndpoint(targetEndpoint) && sourceBucket === targetBucket
}

function normalizedEndpoint(raw: string): string {
  const parsed = new URL(raw)
  parsed.hostname = parsed.hostname.toLowerCase()
  parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/"
  return parsed.toString().replace(/\/$/, "")
}

function validObjectKey(value: string): boolean {
  return value.length > 0 && value.length <= 1024 && value.startsWith("tenants/") && !value.includes("\\") && !/[\u0000-\u001f\u007f]/.test(value)
    && !value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
}

function requireRegularFile(file: string, label: string): void {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} must be a regular file.`)
}

type BodyDigest = { bytes: number; sha256: string }

async function streamBodyToFile(body: unknown, file: string, validateBytes: (bytes: number) => void): Promise<BodyDigest> {
  const fd = fs.openSync(file, "wx", 0o600)
  const hash = createHash("sha256")
  let bytes = 0
  let complete = false
  try {
    for await (const chunk of bodyIterator(body, file)) {
      const buffer = Buffer.from(chunk)
      const next = bytes + buffer.length
      if (!Number.isSafeInteger(next)) throw new Error(`Object stream size overflow for ${file}.`)
      validateBytes(next)
      hash.update(buffer)
      let offset = 0
      while (offset < buffer.length) offset += fs.writeSync(fd, buffer, offset, buffer.length - offset)
      bytes = next
    }
    complete = true
    return { bytes, sha256: hash.digest("hex") }
  } finally {
    fs.closeSync(fd)
    if (!complete) fs.rmSync(file, { force: true })
  }
}

async function digestBoundedBody(body: unknown, maximumBytes: number, label: string): Promise<BodyDigest> {
  const hash = createHash("sha256")
  let bytes = 0
  for await (const chunk of bodyIterator(body, label)) {
    const buffer = Buffer.from(chunk)
    bytes += buffer.length
    if (!Number.isSafeInteger(bytes) || bytes > maximumBytes) throw new Error(`${label} exceeds its ${maximumBytes}-byte boundary.`)
    hash.update(buffer)
  }
  return { bytes, sha256: hash.digest("hex") }
}

function bodyIterator(body: unknown, label: string): AsyncIterable<Uint8Array> {
  const iterable = body as AsyncIterable<Uint8Array>
  if (typeof iterable?.[Symbol.asyncIterator] !== "function") throw new Error(`${label} did not provide a bounded readable stream.`)
  return iterable
}

function normalizedMetadata(metadata: Record<string, string>, key: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [rawKey, value] of Object.entries(metadata)) {
    const normalizedKey = rawKey.toLowerCase()
    if (Object.hasOwn(result, normalizedKey) && result[normalizedKey] !== value) throw new Error(`Object ${key} has ambiguous case-insensitive metadata.`)
    result[normalizedKey] = value
  }
  return Object.fromEntries(Object.entries(result).sort(([left], [right]) => left.localeCompare(right)))
}

export function restoreMetadata(entry: SnapshotEntry, config: SnapshotConfig): Record<string, string> {
  return normalizedMetadata({
    ...entry.metadata,
    "snapshot-ciphertext-sha256": entry.ciphertextSha256,
    "snapshot-retention-mode": config.retentionMode,
    "snapshot-retention-policy": config.retentionPolicyId ?? "s3-object-lock",
  }, entry.key)
}

export function assertRestoredHead(
  head: HeadObjectCommandOutput,
  entry: SnapshotEntry,
  config: SnapshotConfig,
  contentType: string,
  expectedMetadata: Record<string, string>,
): void {
  if (head.ContentLength !== entry.bytes
    || head.ContentType !== contentType
    || JSON.stringify(normalizedMetadata((head.Metadata ?? {}) as Record<string, string>, entry.key)) !== JSON.stringify(expectedMetadata)) {
    throw new Error(`Restore target already has different bytes or metadata at ${entry.key}.`)
  }
  if (config.retentionMode === "object-lock") {
    const mode = head.ObjectLockMode
    const retainUntil = head.ObjectLockRetainUntilDate
    const retainAt = retainUntil instanceof Date ? retainUntil.getTime() : Number.NaN
    if ((mode !== "GOVERNANCE" && mode !== "COMPLIANCE") || !Number.isFinite(retainAt) || retainAt <= Date.now()) {
      throw new Error(`Restore target lacks active object-lock retention at ${entry.key}.`)
    }
  }
}

function canonicalTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function validBounded(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum
}

function bounded(value: string, name: string, maximum: number): string {
  if (!validBounded(value, maximum)) throw new Error(`${name} must be a nonempty value of at most ${maximum} characters.`)
  return value
}

function booleanValue(raw: string, name: string): boolean {
  if (raw === "true") return true
  if (raw === "false") return false
  throw new Error(`${name} must be true or false.`)
}

function privateIpv4(hostname: string): boolean {
  const octets = hostname.split(".").map(Number)
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  return octets[0] === 10 || (octets[0] === 172 && octets[1]! >= 16 && octets[1]! <= 31) || (octets[0] === 192 && octets[1] === 168)
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

async function main(): Promise<void> {
  const [operation, directoryArg, ...extra] = process.argv.slice(2)
  if (!directoryArg) throw new Error("An object snapshot directory is required.")
  if (operation === "verify-compute-results" && extra.length === 2) {
    const [{ verifyRestoredComputeResults }, { validateBackupManifest }, { loadObjectStoreConfig }] = await Promise.all([
      import("./pilot-compute-result-evidence"), import("./pilot-backup-manifest"), import("../src/pilot/config"),
    ])
    const read = (file: string) => { requireRegularFile(file, "compute-result recovery input"); if (fs.statSync(file).size > 64 * 1024 * 1024) throw new Error("Compute-result recovery input exceeds its byte bound."); return fs.readFileSync(file) }
    const manifestBytes = read(path.join(path.resolve(directoryArg), "manifest.json")), objectManifestSha256 = digest(manifestBytes)
    const backup = validateBackupManifest(JSON.parse(read(path.resolve(extra[0])).toString("utf8")))
    if (objectManifestSha256 !== backup.objects.manifestSha256) throw new Error("Compute-result evidence snapshot differs from the verified backup manifest.")
    const report = await verifyRestoredComputeResults({ bindings: JSON.parse(read(path.resolve(extra[1])).toString("utf8")), succeededJobs: backup.quiescence.checkpoint.succeededJobs,
      checkpointDigest: backup.quiescence.checkpointDigest, objectManifest: JSON.parse(manifestBytes.toString("utf8")), objectManifestSha256, config: loadObjectStoreConfig() })
    console.log(JSON.stringify(report)); return
  }
  if (operation === "verify-alert-evidence" && extra.length === 3) {
    const [{ verifyRestoredAlertEvidence }, { validateBackupManifest }, { loadObjectStoreConfig }] = await Promise.all([
      import("./pilot-alert-evidence"), import("./pilot-backup-manifest"), import("../src/pilot/config"),
    ])
    const read = (file: string) => { requireRegularFile(file, "alert recovery input"); if (fs.statSync(file).size > 64 * 1024 * 1024) throw new Error("Alert recovery input exceeds its byte bound."); return fs.readFileSync(file) }
    const manifestBytes = read(path.join(path.resolve(directoryArg), "manifest.json")), objectManifestSha256 = digest(manifestBytes)
    const backup = validateBackupManifest(JSON.parse(read(path.resolve(extra[0])).toString("utf8")))
    if (objectManifestSha256 !== backup.objects.manifestSha256) throw new Error("Alert evidence snapshot differs from the verified backup manifest.")
    const report = await verifyRestoredAlertEvidence({ checkpoint: backup.quiescence.checkpoint, checkpointDigest: backup.quiescence.checkpointDigest,
      restored: JSON.parse(read(path.resolve(extra[1])).toString("utf8")), references: JSON.parse(read(path.resolve(extra[2])).toString("utf8")),
      objectManifest: JSON.parse(manifestBytes.toString("utf8")), objectManifestSha256, config: loadObjectStoreConfig() })
    console.log(JSON.stringify(report)); return
  }
  if ((operation !== "export" && operation !== "import") || extra.length !== 0) throw new Error("Usage: pilot-object-snapshot.ts <export|import> DIRECTORY | verify-alert-evidence DIRECTORY BACKUP_MANIFEST RESTORED_ALERTS ALERT_REFERENCES | verify-compute-results DIRECTORY BACKUP_MANIFEST RESTORED_COMPUTE_BINDINGS")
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
