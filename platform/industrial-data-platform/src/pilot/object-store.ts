import { GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

import { canonical, FoundationError, sha256 } from "../foundation/canonical"
import type { PilotConfig } from "./config"

type StoreConfig = PilotConfig["objectStore"]
const ENVELOPE_MAGIC = Buffer.from("IDPOBJ01", "ascii")
const ENVELOPE_OVERHEAD_BYTES = 68
export const DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES = 8 * 1024 * 1024

export class PilotObjectStore {
  private readonly client: S3Client

  constructor(private readonly config: StoreConfig, client?: S3Client) {
    this.client = client ?? new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    })
  }

  async health(): Promise<void> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }))
  }

  async putJson(tenantId: string, key: string, value: unknown, now = new Date(), signal?: AbortSignal): Promise<{ key: string; digest: string; duplicate: boolean }> {
    const objectKey = tenantKey(tenantId, key)
    const plaintext = Buffer.from(`${canonical(value)}\n`, "utf8")
    const digest = sha256(plaintext)
    if (plaintext.length > DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES) throw new FoundationError("object-size", `Object plaintext exceeds ${DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES} bytes.`, 413)
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", this.config.encryptionKey, iv)
    cipher.setAAD(Buffer.from(objectKey, "utf8"))
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()
    const body = Buffer.concat([ENVELOPE_MAGIC, iv, tag, Buffer.from(digest, "hex"), ciphertext])
    const retainUntil = new Date(now.getTime() + this.config.retentionDays * 86_400_000)
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: objectKey,
        Body: body,
        ContentType: "application/octet-stream",
        IfNoneMatch: "*",
        Metadata: {
          sha256: digest,
          tenant: tenantId,
          encryption: "aes-256-gcm",
          iv: iv.toString("base64"),
          tag: tag.toString("base64"),
          "retention-mode": this.config.retentionMode,
          "retention-policy": this.config.retentionPolicyId ?? "s3-object-lock",
          "retain-until": retainUntil.toISOString(),
        },
        ...(this.config.kmsKeyId ? { ServerSideEncryption: "aws:kms" as const, SSEKMSKeyId: this.config.kmsKeyId } : {}),
        ...(this.config.retentionMode === "object-lock" ? {
          ObjectLockMode: "GOVERNANCE" as const,
          ObjectLockRetainUntilDate: retainUntil,
        } : {}),
      }), { abortSignal: signal })
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status !== 409 && status !== 412) throw error
      const existing = await this.client.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: objectKey }), { abortSignal: signal })
      if (existing.Metadata?.sha256 !== digest || existing.Metadata?.tenant !== tenantId) {
        throw new FoundationError("object-conflict", "An immutable object key already names different bytes or a different tenant.", 409)
      }
      return { key: objectKey, digest, duplicate: true }
    }
    return { key: objectKey, digest, duplicate: false }
  }

  async getJson<T>(tenantId: string, key: string, signal?: AbortSignal, maxPlaintextBytes = DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES): Promise<T> {
    if (!Number.isSafeInteger(maxPlaintextBytes) || maxPlaintextBytes < 1 || maxPlaintextBytes > DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES) {
      throw new FoundationError("object-size", `Object read limit must be between 1 and ${DEFAULT_MAX_OBJECT_PLAINTEXT_BYTES} bytes.`)
    }
    const objectKey = tenantKey(tenantId, key)
    let response
    try {
      response = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: objectKey }), { abortSignal: signal })
    } catch (error) {
      if (isS3ObjectNotFound(error)) throw new FoundationError("object-not-found", `Object ${objectKey} does not exist.`, 404)
      throw error
    }
    if (!response.Body) throw new FoundationError("object-missing", `Object ${objectKey} has no body.`)
    const maxEnvelopeBytes = maxPlaintextBytes + ENVELOPE_OVERHEAD_BYTES
    if (response.ContentLength != null && response.ContentLength > maxEnvelopeBytes) throw new FoundationError("object-size", `Object ${objectKey} exceeds the ${maxPlaintextBytes}-byte plaintext limit.`, 413)
    const envelope = await readBoundedBody(response.Body, maxEnvelopeBytes, objectKey)
    if (envelope.length < ENVELOPE_OVERHEAD_BYTES || !envelope.subarray(0, 8).equals(ENVELOPE_MAGIC)) throw new FoundationError("object-integrity", `Object ${objectKey} has an invalid encrypted envelope.`)
    const iv = envelope.subarray(8, 20)
    const tag = envelope.subarray(20, 36)
    const embeddedDigest = envelope.subarray(36, 68).toString("hex")
    if (
      response.Metadata?.tenant !== tenantId
      || response.Metadata?.encryption !== "aes-256-gcm"
      || response.Metadata?.iv !== iv.toString("base64")
      || response.Metadata?.tag !== tag.toString("base64")
    ) {
      throw new FoundationError("object-integrity", `Object ${objectKey} has inconsistent tenant or encryption metadata.`)
    }
    const ciphertext = envelope.subarray(68)
    const decipher = createDecipheriv("aes-256-gcm", this.config.encryptionKey, iv)
    decipher.setAAD(Buffer.from(objectKey, "utf8"))
    decipher.setAuthTag(tag)
    let bytes: Buffer
    try {
      bytes = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    } catch {
      throw new FoundationError("object-integrity", `Object ${objectKey} failed authenticated decryption.`)
    }
    if (bytes.length > maxPlaintextBytes) throw new FoundationError("object-size", `Object ${objectKey} exceeds the ${maxPlaintextBytes}-byte plaintext limit.`, 413)
    const actualDigest = sha256(bytes)
    if (actualDigest !== embeddedDigest || (response.Metadata?.sha256 != null && actualDigest !== response.Metadata.sha256)) {
      throw new FoundationError("object-integrity", `Object ${objectKey} failed digest verification.`)
    }
    return JSON.parse(bytes.toString("utf8")) as T
  }
}

function isS3ObjectNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const candidate = error as {
    name?: unknown
    code?: unknown
    Code?: unknown
    $metadata?: { httpStatusCode?: unknown }
  }
  const codes = [candidate.name, candidate.code, candidate.Code]
  return candidate.$metadata?.httpStatusCode === 404 && codes.some((code) => code === "NoSuchKey" || code === "NotFound")
}

async function readBoundedBody(body: unknown, maxBytes: number, objectKey: string): Promise<Buffer> {
  const iterable = body as AsyncIterable<Uint8Array>
  if (typeof iterable?.[Symbol.asyncIterator] !== "function") {
    throw new FoundationError("object-stream", `Object ${objectKey} did not provide a bounded readable stream.`)
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of iterable) {
    const bytes = Buffer.from(chunk)
    total += bytes.length
    if (total > maxBytes) throw new FoundationError("object-size", `Object ${objectKey} exceeds its configured read limit.`, 413)
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, total)
}

export function tenantKey(tenantId: string, key: string): string {
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(tenantId)) throw new FoundationError("tenant", "Tenant IDs must be bounded filesystem-safe identifiers.")
  const normalized = key.replace(/^\/+/, "")
  if (!normalized || normalized.includes("..") || normalized.includes("\\")) throw new FoundationError("object-key", "Object keys cannot escape the tenant prefix.")
  return `tenants/${tenantId}/${normalized}`
}
