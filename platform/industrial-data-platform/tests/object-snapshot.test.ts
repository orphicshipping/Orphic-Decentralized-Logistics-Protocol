import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3"

import { exportObjectSnapshot, importObjectSnapshot, objectConfig, type SnapshotConfig, type SnapshotManifest } from "../scripts/pilot-object-snapshot"

const config: SnapshotConfig = {
  provider: "r2",
  endpoint: "https://account.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "recovery",
  accessKeyId: "access",
  secretAccessKey: "secret",
  forcePathStyle: true,
  retentionMode: "bucket-lock",
  retentionPolicyId: "recovery-30d",
  retentionDays: 30,
}
const targetConfig: SnapshotConfig = { ...config, bucket: "recovery-target" }

test("provider-neutral object snapshots restore ciphertext, metadata, and duplicates", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-snapshot-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/one.bin", Buffer.from("encrypted-one"), { sha256: "plain-one" })
    source.set("tenants/a/two.bin", Buffer.from("encrypted-two"), { sha256: "plain-two" })
    const exported = await exportObjectSnapshot(source as unknown as S3Client, config, root)
    assert.equal(exported.objects, 2)
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")) as SnapshotManifest
    assert.deepEqual(manifest.objects.map((entry) => entry.key), ["tenants/a/one.bin", "tenants/a/two.bin"])

    const target = new FakeSnapshotS3()
    const restored = await importObjectSnapshot(target as unknown as S3Client, targetConfig, root)
    if (restored.operation !== "import") assert.fail("Expected an object import receipt.")
    assert.deepEqual({ objects: restored.objects, restored: restored.restored, duplicates: restored.duplicates }, { objects: 2, restored: 2, duplicates: 0 })
    assert.deepEqual(target.get("tenants/a/one.bin")?.body, Buffer.from("encrypted-one"))
    assert.equal(target.get("tenants/a/one.bin")?.metadata.sha256, "plain-one")

    const repeated = await importObjectSnapshot(target as unknown as S3Client, targetConfig, root)
    if (repeated.operation !== "import") assert.fail("Expected an object import receipt.")
    assert.deepEqual({ restored: repeated.restored, duplicates: repeated.duplicates }, { restored: 0, duplicates: 2 })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object restore refuses tampered snapshots and conflicting target keys", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-snapshot-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/one.bin", Buffer.from("encrypted-one"), {})
    await exportObjectSnapshot(source as unknown as S3Client, config, root)
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")) as SnapshotManifest
    const target = new FakeSnapshotS3()
    target.set("tenants/a/one.bin", Buffer.from("different"), {})
    await assert.rejects(importObjectSnapshot(target as unknown as S3Client, targetConfig, root), /different bytes/)

    fs.writeFileSync(path.join(root, manifest.objects[0]!.file), "tampered")
    await assert.rejects(importObjectSnapshot(new FakeSnapshotS3() as unknown as S3Client, targetConfig, root), /digest mismatch/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("duplicate restore requires exact content metadata and active retention", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-duplicate-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/one.bin", Buffer.from("encrypted-one"), { sha256: "plain-one" })
    await exportObjectSnapshot(source as unknown as S3Client, config, root)

    const wrongType = new FakeSnapshotS3()
    await importObjectSnapshot(wrongType as unknown as S3Client, targetConfig, root)
    wrongType.setContentType("tenants/a/one.bin", "text/plain")
    await assert.rejects(importObjectSnapshot(wrongType as unknown as S3Client, targetConfig, root), /different bytes or metadata/)

    const wrongMetadata = new FakeSnapshotS3()
    await importObjectSnapshot(wrongMetadata as unknown as S3Client, targetConfig, root)
    wrongMetadata.setMetadata("tenants/a/one.bin", { "snapshot-ciphertext-sha256": "0".repeat(64) })
    await assert.rejects(importObjectSnapshot(wrongMetadata as unknown as S3Client, targetConfig, root), /different bytes or metadata/)

    const objectLocked = new FakeSnapshotS3()
    const objectLockTarget: SnapshotConfig = {
      ...targetConfig,
      provider: "minio",
      endpoint: "http://minio:9000",
      retentionMode: "object-lock",
      retentionPolicyId: null,
    }
    await importObjectSnapshot(objectLocked as unknown as S3Client, objectLockTarget, root)
    objectLocked.setRetention("tenants/a/one.bin", null, null)
    await assert.rejects(importObjectSnapshot(objectLocked as unknown as S3Client, objectLockTarget, root), /lacks active object-lock retention/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object-lock snapshots read exact current versions", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-version-snapshot-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/current.bin", Buffer.from("retained-version"), {})
    const exported = await exportObjectSnapshot(source as unknown as S3Client, {
      ...config,
      provider: "minio",
      retentionMode: "object-lock",
      retentionPolicyId: null,
    }, root)
    assert.equal(exported.objects, 1)
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")) as SnapshotManifest
    assert.equal(manifest.objects[0]?.key, "tenants/a/current.bin")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object restore refuses the source bucket and malformed directory membership", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-isolation-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/one.bin", Buffer.from("encrypted-one"), {})
    await exportObjectSnapshot(source as unknown as S3Client, config, root)
    await assert.rejects(importObjectSnapshot(new FakeSnapshotS3() as unknown as S3Client, config, root), /isolated bucket/)
    fs.writeFileSync(path.join(root, "undeclared.bin"), "unexpected")
    await assert.rejects(importObjectSnapshot(new FakeSnapshotS3() as unknown as S3Client, targetConfig, root), /directory membership/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object restore strictly validates manifest identities and bounds", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-object-manifest-"))
  try {
    const source = new FakeSnapshotS3()
    source.set("tenants/a/one.bin", Buffer.from("encrypted-one"), {})
    await exportObjectSnapshot(source as unknown as S3Client, config, root)
    const manifestFile = path.join(root, "manifest.json")
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")) as SnapshotManifest
    manifest.objects.push({ ...manifest.objects[0]! })
    fs.writeFileSync(manifestFile, JSON.stringify(manifest))
    await assert.rejects(importObjectSnapshot(new FakeSnapshotS3() as unknown as S3Client, targetConfig, root), /duplicate snapshot object key/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("snapshot transport configuration fails closed", () => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PILOT_OBJECT_PROVIDER: "r2",
    PILOT_OBJECT_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    PILOT_OBJECT_BUCKET: "evidence",
    PILOT_OBJECT_RETENTION_MODE: "bucket-lock",
    PILOT_OBJECT_RETENTION_POLICY_ID: "evidence-30d",
    PILOT_OBJECT_ACCESS_KEY: "access",
    PILOT_OBJECT_SECRET_KEY: "secret",
  }
  assert.equal(objectConfig(env).provider, "r2")
  assert.throws(() => objectConfig({ ...env, PILOT_OBJECT_PROVIDER: "other" }), /must be minio, r2, or s3/)
  assert.throws(() => objectConfig({ ...env, PILOT_OBJECT_ENDPOINT: "http://account.r2.cloudflarestorage.com" }), /must use HTTPS/)
  assert.throws(() => objectConfig({ ...env, PILOT_OBJECT_FORCE_PATH_STYLE: "sometimes" }), /must be true or false/)
})

type Stored = { body: Buffer; metadata: Record<string, string>; contentType: string; objectLockMode: string | null; retainUntil: Date | null }

class FakeSnapshotS3 {
  private readonly objects = new Map<string, Stored>()

  set(key: string, body: Buffer, metadata: Record<string, string>): void {
    this.objects.set(key, { body, metadata, contentType: "application/octet-stream", objectLockMode: null, retainUntil: null })
  }

  setContentType(key: string, contentType: string): void {
    const stored = this.objects.get(key)
    if (!stored) throw new Error("missing test object")
    stored.contentType = contentType
  }

  setMetadata(key: string, metadata: Record<string, string>): void {
    const stored = this.objects.get(key)
    if (!stored) throw new Error("missing test object")
    stored.metadata = metadata
  }

  setRetention(key: string, objectLockMode: string | null, retainUntil: Date | null): void {
    const stored = this.objects.get(key)
    if (!stored) throw new Error("missing test object")
    stored.objectLockMode = objectLockMode
    stored.retainUntil = retainUntil
  }

  get(key: string): Stored | undefined {
    return this.objects.get(key)
  }

  async send(command: unknown): Promise<Record<string, unknown>> {
    if (command instanceof HeadBucketCommand) return {}
    if (command instanceof ListObjectsV2Command) {
      return { IsTruncated: false, Contents: [...this.objects.keys()].map((Key) => ({ Key, ETag: `etag-${Key}`, LastModified: new Date("2026-10-26T00:00:00Z") })) }
    }
    if (command instanceof ListObjectVersionsCommand) {
      return { IsTruncated: false, Versions: [...this.objects.keys()].map((Key) => ({ Key, VersionId: `version-${Key}`, IsLatest: true, ETag: `etag-${Key}`, LastModified: new Date("2026-10-26T00:00:00Z") })) }
    }
    if (command instanceof HeadObjectCommand) {
      const stored = this.objects.get(command.input.Key ?? "")
      if (!stored) throw { $metadata: { httpStatusCode: 404 } }
      return {
        Metadata: stored.metadata,
        ContentType: stored.contentType,
        ContentLength: stored.body.length,
        ObjectLockMode: stored.objectLockMode,
        ObjectLockRetainUntilDate: stored.retainUntil,
      }
    }
    if (command instanceof GetObjectCommand) {
      const stored = this.objects.get(command.input.Key ?? "")
      if (!stored) throw { $metadata: { httpStatusCode: 404 } }
      const body = stored.body
      return {
        Metadata: stored.metadata,
        ContentType: stored.contentType,
        ContentLength: body.length,
        Body: { async *[Symbol.asyncIterator]() { yield body } },
      }
    }
    if (command instanceof PutObjectCommand) {
      const key = command.input.Key ?? ""
      const body = await collectBody(command.input.Body)
      this.objects.set(key, {
        body,
        metadata: command.input.Metadata ?? {},
        contentType: command.input.ContentType ?? "application/octet-stream",
        objectLockMode: command.input.ObjectLockMode ?? null,
        retainUntil: command.input.ObjectLockRetainUntilDate ?? null,
      })
      return {}
    }
    throw new Error("Unexpected S3 command")
  }
}

async function collectBody(body: unknown): Promise<Buffer> {
  if (body instanceof Uint8Array) return Buffer.from(body)
  const chunks: Buffer[] = []
  for await (const chunk of body as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}
