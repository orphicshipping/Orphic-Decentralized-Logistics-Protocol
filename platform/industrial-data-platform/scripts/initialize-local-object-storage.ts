import {
  CreateBucketCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  PutBucketVersioningCommand,
  PutObjectLockConfigurationCommand,
  S3Client,
} from "@aws-sdk/client-s3"

import { loadObjectStoreConfig } from "../src/pilot/config"

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function initialize(): Promise<void> {
  const config = loadObjectStoreConfig()
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  })

  let lastError: unknown
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      try {
        await client.send(new CreateBucketCommand({ Bucket: config.bucket, ObjectLockEnabledForBucket: true }))
      } catch (error) {
        const name = (error as { name?: string }).name
        if (name !== "BucketAlreadyOwnedByYou" && name !== "BucketAlreadyExists") throw error
      }
      await client.send(new PutBucketVersioningCommand({
        Bucket: config.bucket,
        VersioningConfiguration: { Status: "Enabled" },
      }))
      await client.send(new PutObjectLockConfigurationCommand({
        Bucket: config.bucket,
        ObjectLockConfiguration: {
          ObjectLockEnabled: "Enabled",
          Rule: { DefaultRetention: { Mode: "GOVERNANCE", Days: config.retentionDays } },
        },
      }))
      const [versioning, objectLock] = await Promise.all([
        client.send(new GetBucketVersioningCommand({ Bucket: config.bucket })),
        client.send(new GetObjectLockConfigurationCommand({ Bucket: config.bucket })),
      ])
      if (versioning.Status !== "Enabled" || objectLock.ObjectLockConfiguration?.ObjectLockEnabled !== "Enabled") {
        throw new Error("Local object storage did not retain the required versioning and object-lock controls.")
      }
      console.log(JSON.stringify({
        contract: "pilot.local-object-storage.v1",
        bucket: config.bucket,
        versioning: versioning.Status,
        objectLock: objectLock.ObjectLockConfiguration.ObjectLockEnabled,
        retentionMode: objectLock.ObjectLockConfiguration.Rule?.DefaultRetention?.Mode,
        retentionDays: objectLock.ObjectLockConfiguration.Rule?.DefaultRetention?.Days,
        result: "ready",
      }))
      return
    } catch (error) {
      lastError = error
      if (attempt < 30) await delay(2_000)
    }
  }
  throw lastError
}

initialize().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
