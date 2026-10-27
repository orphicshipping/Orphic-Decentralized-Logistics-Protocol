import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectVersionsCommand,
  type S3Client,
} from "@aws-sdk/client-s3"

import {
  exportObjectSnapshot,
  importObjectSnapshot,
  type SnapshotConfig,
  type SnapshotManifest,
} from "../scripts/pilot-object-snapshot"

const objectLockConfig: SnapshotConfig = {
  provider: "minio",
  endpoint: "http://minio:9000",
  region: "us-east-1",
  bucket: "pilot-evidence",
  accessKeyId: "access",
  secretAccessKey: "secret",
  forcePathStyle: true,
  retentionMode: "object-lock",
  retentionPolicyId: null,
  retentionDays: 30,
}

test("object-lock export paginates versions, fetches exact current versions, and omits deleted keys", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-version-pagination-"))
  try {
    const source = new PaginatedVersionS3()
    const report = await exportObjectSnapshot(source as unknown as S3Client, objectLockConfig, root)
    assert.equal(report.objects, 2)
    assert.deepEqual(source.listInputs, [
      { keyMarker: undefined, versionIdMarker: undefined },
      { keyMarker: "tenants/a/current-b.bin", versionIdMarker: "version-b2" },
    ])
    assert.deepEqual(source.getInputs, [
      { key: "tenants/a/current-a.bin", versionId: "version-a2" },
      { key: "tenants/a/current-b.bin", versionId: "version-b2" },
    ])
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")) as SnapshotManifest
    assert.deepEqual(manifest.objects.map((entry) => entry.key), [
      "tenants/a/current-a.bin",
      "tenants/a/current-b.bin",
    ])
    assert.equal(manifest.objects.some((entry) => entry.key === "tenants/a/deleted.bin"), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object-lock export refuses truncated version pages without a continuation marker", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-version-marker-"))
  try {
    const client = {
      async send(command: unknown) {
        if (command instanceof HeadBucketCommand) return {}
        if (command instanceof ListObjectVersionsCommand) return { IsTruncated: true, Versions: [] }
        throw new Error("Unexpected S3 command")
      },
    }
    await assert.rejects(
      exportObjectSnapshot(client as unknown as S3Client, objectLockConfig, root),
      /truncated without a continuation marker/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object export stops a streaming body that exceeds the byte boundary", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-stream-boundary-"))
  const oneMiB = Buffer.alloc(1024 * 1024, 7)
  const client = {
    async send(command: unknown) {
      if (command instanceof HeadBucketCommand) return {}
      if (command instanceof ListObjectVersionsCommand) {
        return { IsTruncated: false, Versions: [{ Key: "tenants/a/oversized.bin", VersionId: "v1", IsLatest: true }] }
      }
      if (command instanceof GetObjectCommand) {
        return {
          ContentLength: 1,
          Metadata: {},
          Body: {
            async *[Symbol.asyncIterator]() {
              for (let index = 0; index < 65; index += 1) yield oneMiB
            },
          },
        }
      }
      throw new Error("Unexpected S3 command")
    },
  }
  try {
    await assert.rejects(
      exportObjectSnapshot(client as unknown as S3Client, objectLockConfig, root),
      /exceeds its byte boundary/,
    )
    assert.deepEqual(fs.readdirSync(root), [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test("object restore rejects malformed contracts and traversal filenames before reading bytes", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-malformed-manifest-"))
  const client = {
    async send(command: unknown) {
      if (command instanceof HeadBucketCommand) return {}
      throw new Error("Unexpected S3 command")
    },
  }
  try {
    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({ contract: "other", objects: [] }))
    await assert.rejects(
      importObjectSnapshot(client as unknown as S3Client, objectLockConfig, root),
      /Invalid object snapshot manifest/,
    )

    fs.writeFileSync(path.join(root, "manifest.json"), JSON.stringify({
      contract: "pilot.object-snapshot.v1",
      generatedAt: "2026-10-27T00:00:00.000Z",
      source: { provider: "minio", endpoint: "http://minio:9000", bucket: "source-evidence", retentionMode: "object-lock", retentionPolicyId: null },
      objects: [{
        key: "tenants/a/escape.bin",
        file: "../escape.bin",
        bytes: 0,
        ciphertextSha256: "0".repeat(64),
        etag: null,
        lastModified: null,
        contentType: null,
        metadata: {},
      }],
    }))
    await assert.rejects(
      importObjectSnapshot(client as unknown as S3Client, objectLockConfig, root),
      /Unsafe snapshot filename/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

class PaginatedVersionS3 {
  readonly listInputs: Array<{ keyMarker: string | undefined; versionIdMarker: string | undefined }> = []
  readonly getInputs: Array<{ key: string | undefined; versionId: string | undefined }> = []

  async send(command: unknown): Promise<Record<string, unknown>> {
    if (command instanceof HeadBucketCommand) return {}
    if (command instanceof ListObjectVersionsCommand) {
      this.listInputs.push({ keyMarker: command.input.KeyMarker, versionIdMarker: command.input.VersionIdMarker })
      if (!command.input.KeyMarker) {
        return {
          IsTruncated: true,
          NextKeyMarker: "tenants/a/current-b.bin",
          NextVersionIdMarker: "version-b2",
          Versions: [
            { Key: "tenants/a/current-a.bin", VersionId: "version-a2", IsLatest: true },
            { Key: "tenants/a/current-a.bin", VersionId: "version-a1", IsLatest: false },
            { Key: "tenants/a/deleted.bin", VersionId: "version-deleted-old", IsLatest: false },
          ],
          DeleteMarkers: [
            { Key: "tenants/a/deleted.bin", VersionId: "delete-marker", IsLatest: true },
          ],
        }
      }
      return {
        IsTruncated: false,
        Versions: [
          { Key: "tenants/a/current-b.bin", VersionId: "version-b2", IsLatest: true },
          { Key: "tenants/a/current-b.bin", VersionId: "version-b1", IsLatest: false },
        ],
      }
    }
    if (command instanceof GetObjectCommand) {
      this.getInputs.push({ key: command.input.Key, versionId: command.input.VersionId })
      const body = Buffer.from(`${command.input.Key}:${command.input.VersionId}`)
      return {
        ETag: `etag-${command.input.VersionId}`,
        LastModified: new Date("2026-10-27T00:00:00.000Z"),
        ContentType: "application/octet-stream",
        Metadata: { version: command.input.VersionId ?? "missing" },
        ContentLength: body.length,
        Body: { async *[Symbol.asyncIterator]() { yield body } },
      }
    }
    throw new Error("Unexpected S3 command")
  }
}
