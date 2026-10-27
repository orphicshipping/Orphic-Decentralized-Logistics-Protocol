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

import { exportObjectSnapshot, importObjectSnapshot, type SnapshotConfig, type SnapshotManifest } from "../scripts/pilot-object-snapshot"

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
    const restored = await importObjectSnapshot(target as unknown as S3Client, config, root)
    assert.deepEqual({ objects: restored.objects, restored: restored.restored, duplicates: restored.duplicates }, { objects: 2, restored: 2, duplicates: 0 })
    assert.deepEqual(target.get("tenants/a/one.bin")?.body, Buffer.from("encrypted-one"))
    assert.equal(target.get("tenants/a/one.bin")?.metadata.sha256, "plain-one")

    const repeated = await importObjectSnapshot(target as unknown as S3Client, config, root)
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
    await assert.rejects(importObjectSnapshot(target as unknown as S3Client, config, root), /different bytes/)

    fs.writeFileSync(path.join(root, manifest.objects[0]!.file), "tampered")
    await assert.rejects(importObjectSnapshot(new FakeSnapshotS3() as unknown as S3Client, config, root), /digest mismatch/)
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

type Stored = { body: Buffer; metadata: Record<string, string>; contentType: string }

class FakeSnapshotS3 {
  private readonly objects = new Map<string, Stored>()

  set(key: string, body: Buffer, metadata: Record<string, string>): void {
    this.objects.set(key, { body, metadata, contentType: "application/octet-stream" })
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
      return { Metadata: stored.metadata, ContentType: stored.contentType }
    }
    if (command instanceof GetObjectCommand) {
      const stored = this.objects.get(command.input.Key ?? "")
      if (!stored) throw { $metadata: { httpStatusCode: 404 } }
      return { Metadata: stored.metadata, ContentType: stored.contentType, Body: { transformToByteArray: async () => stored.body } }
    }
    if (command instanceof PutObjectCommand) {
      const key = command.input.Key ?? ""
      this.objects.set(key, {
        body: Buffer.from(command.input.Body as Uint8Array),
        metadata: command.input.Metadata ?? {},
        contentType: command.input.ContentType ?? "application/octet-stream",
      })
      return {}
    }
    throw new Error("Unexpected S3 command")
  }
}
