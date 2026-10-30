import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { hashCanonical, sha256 } from "../src/foundation/canonical"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { restoredAlertInventorySql, restoredAlertReferencesSql } from "../src/pilot/alert-recovery"
import { POST as alerts } from "../src/app/api/pilot/alerts/route"
import { POST as observations } from "../src/app/api/pilot/observations/route"
import { exportObjectSnapshot, importObjectSnapshot } from "../scripts/pilot-object-snapshot"
import { verifyRestoredAlertEvidence } from "../scripts/pilot-alert-evidence"
import { currentBackupCheckpointSql } from "./current-release-docker-fixture"
import { withProductFixture } from "./product-test-fixture"
import { rule, sample } from "./alert-fixtures"

test("actual alert SQL references resolve to authenticated imported source objects; missing, foreign-metadata and wrong-key targets refuse", { skip: process.env.ORPHIC_ALERT_RECOVERY_TEST !== "true", timeout: 60_000 }, async () => {
  assert.ok(process.env.CLOSURE_PG_URL && process.env.CLOSURE_E2E_S3_ENDPOINT)
  await withProductFixture(process.env.CLOSURE_PG_URL, process.env.CLOSURE_E2E_S3_ENDPOINT, async fixture => {
    const config = loadObjectStoreConfig(), targetBucket = `alert-recovery-${randomUUID().replaceAll("-", "")}`, directory = fs.mkdtempSync(path.join(os.tmpdir(), "alert-evidence-import-"))
    const client = new S3Client({ endpoint: config.endpoint, region: config.region, forcePathStyle: true, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } })
    let targetCreated = false
    try {
      const tenantId = "tenant-a", r = { ...rule(), deliveryDeadlineMs: 60_000 }
      const manager = await fixture.sign("alert-manager", ["pilot:alerts-manage", "pilot:observation-retain"])
      const controller = await fixture.sign("alert-controller", ["pilot:alerts-run", "pilot:alerts-ingest", "pilot:observation-read"], tenantId, { client_id: r.controllerServiceId, alert_rule: r.ruleId })
      const receiver = await fixture.sign("alert-receiver", ["pilot:alerts-ack"], tenantId, { client_id: r.receiverServiceId, alert_rule: r.ruleId })
      const call = async (token: string, body: unknown, observation = false) => {
        const response = await fixture.invoke(observation ? observations : alerts, new Request(`http://local.test/api/pilot/${observation ? "observations" : "alerts"}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": tenantId, "content-type": "application/json" }, body: JSON.stringify(body) }))
        const value = await response.json(); assert.equal(response.status, observation ? 201 : 200, JSON.stringify(value)); return value
      }
      await call(manager, { operation: "configure", ruleId: r.ruleId, expectedRevision: 0, rule: r })
      r.enabled = true; await call(manager, { operation: "configure", ruleId: r.ruleId, expectedRevision: 1, rule: r })
      for (const sequence of [0, 1]) {
        const saved = await call(manager, { observation: { ...sample(new Date().toISOString()), tenantId, sequence, id: `import-sample-${sequence}`, partial: sequence === 1 } }, true)
        assert.equal((await call(controller, { operation: "ingest", ruleId: r.ruleId, revision: 2, observation: { observationId: saved.observationId, observationDigest: saved.observationDigest } })).finding, sequence === 0 ? "ALERT" : "HELD")
        const lease = await call(controller, { operation: "claim", ruleId: r.ruleId })
        assert.equal((await call(receiver, { operation: "ack", ruleId: r.ruleId, occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken, messageDigest: lease.messageDigest })).acknowledged, true)
      }
      const source = fs.readFileSync(new URL("../scripts/pilot-backup.sh", import.meta.url), "utf8")
      const checkpoint = (await fixture.owner.pool.query(currentBackupCheckpointSql(source))).rows[0].json_build_object
      const restored = JSON.parse((await fixture.owner.pool.query(restoredAlertInventorySql(source))).rows[0].jsonb_build_object)
      const references = JSON.parse((await fixture.owner.pool.query(restoredAlertReferencesSql(source))).rows[0].reference_rows)
      const snapshotConfig = { ...config, provider: config.provider }
      await exportObjectSnapshot(client, snapshotConfig, directory)
      await client.send(new CreateBucketCommand({ Bucket: targetBucket })); targetCreated = true
      const target = { ...config, bucket: targetBucket }
      await importObjectSnapshot(client, { ...snapshotConfig, bucket: targetBucket }, directory)
      const manifestBytes = fs.readFileSync(path.join(directory, "manifest.json"))
      const input = { checkpoint, checkpointDigest: hashCanonical(checkpoint), restored, references, objectManifest: JSON.parse(manifestBytes.toString("utf8")), objectManifestSha256: sha256(manifestBytes), config: target }
      const report = await verifyRestoredAlertEvidence(input, client)
      assert.equal(report.references.length, 4); assert.equal(report.objects.length, 4)
      assert.equal(report.recoveryBucket, targetBucket)
      await assert.rejects(verifyRestoredAlertEvidence({ ...input, config: { ...target, encryptionKey: Buffer.alloc(32) } }, client), /authenticated decryption/)
      const key = `tenants/${report.objects[0].tenantId}/${report.objects[0].objectKey}`
      const retained = await client.send(new GetObjectCommand({ Bucket: targetBucket, Key: key })), bytes = await retained.Body!.transformToByteArray()
      await client.send(new DeleteObjectsCommand({ Bucket: targetBucket, Delete: { Objects: [{ Key: key }] } }))
      await assert.rejects(verifyRestoredAlertEvidence(input, client))
      await client.send(new PutObjectCommand({ Bucket: targetBucket, Key: key, Body: bytes, ContentType: "application/octet-stream", Metadata: { ...retained.Metadata, tenant: "tenant-b" } }))
      await assert.rejects(verifyRestoredAlertEvidence(input, client), /metadata/)
    } finally {
      if (targetCreated) {
        const listed = await client.send(new ListObjectsV2Command({ Bucket: targetBucket }))
        if (listed.Contents?.length) await client.send(new DeleteObjectsCommand({ Bucket: targetBucket, Delete: { Objects: listed.Contents.map(value => ({ Key: value.Key! })) } }))
        await client.send(new DeleteBucketCommand({ Bucket: targetBucket }))
      }
      client.destroy(); fs.rmSync(directory, { recursive: true, force: true })
    }
  })
})
