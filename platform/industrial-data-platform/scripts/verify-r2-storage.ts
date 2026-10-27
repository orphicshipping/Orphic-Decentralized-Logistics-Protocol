import {
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { randomUUID } from "node:crypto"

import { isFoundationError } from "../src/foundation/canonical"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { PilotObjectStore } from "../src/pilot/object-store"

async function main(): Promise<void> {
  const config = loadObjectStoreConfig()
  if (config.provider !== "r2" || config.retentionMode !== "bucket-lock" || !config.retentionPolicyId) {
    throw new Error("R2 verification requires provider=r2, bucket-lock retention, and a retention policy ID.")
  }

  const tenantId = process.env.PILOT_R2_PROBE_TENANT?.trim() || "pilot-retention-probe"
  const key = `verification/${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID()}.json`
  const marker = randomUUID()
  const objects = new PilotObjectStore(config)
  await objects.health()
  const retained = await objects.putJson(tenantId, key, { contract: "pilot.r2-verification.v1", marker })
  const readback = await objects.getJson<{ marker: string }>(tenantId, key)
  if (readback.marker !== marker) throw new Error("R2 encrypted readback did not match the retained probe.")
  const conditionalKey = `verification/conditional-${randomUUID()}.json`
  const conditionalWrites = await Promise.allSettled([
    objects.putJson(tenantId, conditionalKey, { contract: "pilot.r2-conditional-create.v1", candidate: "a" }),
    objects.putJson(tenantId, conditionalKey, { contract: "pilot.r2-conditional-create.v1", candidate: "b" }),
  ])
  const rejected = conditionalWrites.filter((result) => result.status === "rejected")
  if (conditionalWrites.filter((result) => result.status === "fulfilled").length !== 1
    || rejected.length !== 1
    || !isFoundationError(rejected[0]?.reason)
    || rejected[0].reason.code !== "object-conflict") {
    throw new Error("R2 did not enforce atomic conditional creation for an immutable object key.")
  }
  const conditionalReadback = await objects.getJson<{ candidate: string }>(tenantId, conditionalKey)
  if (conditionalReadback.candidate !== "a" && conditionalReadback.candidate !== "b") throw new Error("R2 conditional-create readback was invalid.")

  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })
  let deleteRejected = false
  try {
    await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: retained.key }))
  } catch {
    deleteRejected = true
  }
  let stillPresent = true
  try {
    await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: retained.key }))
  } catch {
    stillPresent = false
  }
  if (!deleteRejected || !stillPresent) throw new Error("The R2 retention probe was deletable. Verify the bucket-lock rule before pilot use.")

  console.log(JSON.stringify({
    contract: "pilot.r2-verification.v1",
    provider: "r2",
    bucket: config.bucket,
    key: retained.key,
    encryptedRoundTrip: "passed",
    conditionalCreate: "passed",
    retentionPolicyId: config.retentionPolicyId,
    deleteRejected,
    stillPresent,
    result: "passed",
  }))
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
