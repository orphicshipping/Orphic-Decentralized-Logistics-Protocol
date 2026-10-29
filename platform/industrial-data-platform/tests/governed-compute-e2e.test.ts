import { bindNativeRehearsalSources } from "../src/pilot/native-modules-rehearsal"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import test from "node:test"

import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3"
import { exportJWK, generateKeyPair, SignJWT } from "jose"

import { GET as readCompute, POST as submitCompute } from "../src/app/api/pilot/compute/route"
import { POST as retainObservation } from "../src/app/api/pilot/observations/route"
import { GET as readInstruments } from "../src/app/api/pilot/instruments/route"
import { FoundationError, hashCanonical } from "../src/foundation/canonical"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, createOperationsRequestObservation, createRetainedDecisionEnvelope, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { PilotObjectStore } from "../src/pilot/object-store"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { executeOperationsTransformation, isOperationsTransformation } from "../src/pilot/operations-compute"
import { createReplayOriginalSummary, type InstrumentReplayRequest } from "../src/pilot/instrument-replay"
import { acquisitionCheckpointDigest, acquisitionRunReceiptDigest, type AcquisitionPlanRequest } from "../src/pilot/acquisition-plans"
import { graphDigest, type SystemGraph } from "../src/scientific/system-graph"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { TransformationRegistry, type RegisteredTransformation } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { repoRoot } from "./support"

const databaseUrl = process.env.CLOSURE_E2E_PG_URL
const objectEndpoint = process.env.CLOSURE_E2E_S3_ENDPOINT
const enabled = Boolean(databaseUrl && objectEndpoint)

test("authenticated request flows through PostgreSQL, worker, encrypted object, outbox, and governed read", { skip: !enabled }, async () => {
  const store = new PostgresComputeStore(databaseUrl!)
  const priorEnv = { ...process.env }
  const { privateKey, publicKey } = await generateKeyPair("RS256")
  const publicJwk = { ...(await exportJWK(publicKey)), kid: "compute-e2e", alg: "RS256", use: "sig" }
  const jwks = createServer((request, response) => {
    if (request.url !== "/jwks") {
      response.writeHead(404).end()
      return
    }
    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify({ keys: [publicJwk] }))
  })
  await new Promise<void>((resolve, reject) => {
    jwks.once("error", reject)
    jwks.listen(0, "127.0.0.1", () => resolve())
  })
  try {
    const address = jwks.address()
    assert.ok(address && typeof address === "object")
    const issuer = `http://127.0.0.1:${address.port}/`
    const bucket = "compute-e2e"
    const accessKeyId = process.env.CLOSURE_E2E_S3_ACCESS_KEY ?? "orphic-access"
    const secretAccessKey = process.env.CLOSURE_E2E_S3_SECRET_KEY ?? "orphic-secret-123"
    const s3 = new S3Client({
      endpoint: objectEndpoint,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    })
    try {
      await s3.send(new CreateBucketCommand({ Bucket: bucket }))
    } catch (error) {
      if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 409) throw error
    }

    Object.assign(process.env, {
      PILOT_DATABASE_URL: databaseUrl,
      PILOT_METRICS_TOKEN: "compute-e2e-metrics-token",
      PILOT_SERVICE_ID: "pilot-api",
      PILOT_OIDC_ISSUER: issuer,
      PILOT_OIDC_AUDIENCE: "orphic-pilot",
      PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2",
      PILOT_OBJECT_ENDPOINT: objectEndpoint,
      PILOT_OBJECT_REGION: "us-east-1",
      PILOT_OBJECT_BUCKET: bucket,
      PILOT_OBJECT_ACCESS_KEY: accessKeyId,
      PILOT_OBJECT_SECRET_KEY: secretAccessKey,
      PILOT_OBJECT_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock",
      PILOT_OBJECT_RETENTION_POLICY_ID: "compute-e2e-retention",
      PILOT_RETENTION_DAYS: "1",
      PILOT_OBJECT_FORCE_PATH_STYLE: "true",
      PILOT_LOCAL_REHEARSAL: "true",
    })

    await store.resetForRehearsal()
    const catalogSpec = scalingTransformationCatalog(repoRoot).find((candidate) => candidate.id === "uncertainty.covariance-propagate")
    assert.ok(catalogSpec)
    const spec = (await store.registerTransformation({
      ...catalogSpec,
      resources: { ...catalogSpec.resources, timeoutMs: 30_000 },
      deployment: "immutable-image",
      imageDigest: `sha256:${"9".repeat(64)}`,
    })).spec
    const settlementCatalogSpec = scalingTransformationCatalog(repoRoot).find((candidate) => candidate.id === "decision.settlement-capture")
    assert.ok(settlementCatalogSpec)
    const settlementSpec = (await store.registerTransformation({
      ...settlementCatalogSpec,
      resources: { ...settlementCatalogSpec.resources, timeoutMs: 30_000 },
      deployment: "immutable-image",
      imageDigest: `sha256:${"8".repeat(64)}`,
    })).spec
    const operationsSpecs: RegisteredTransformation[] = []
    for (const candidate of scalingTransformationCatalog(repoRoot).filter((item) => isOperationsTransformation(item.id))) {
      operationsSpecs.push((await store.registerTransformation({
        ...candidate,
        resources: { ...candidate.resources, timeoutMs: 30_000 },
        deployment: "immutable-image",
        imageDigest: `sha256:${"7".repeat(64)}`,
      })).spec)
    }
    // Every registered operation must have exactly one independent rehearsal.
    // Identity coverage survives catalog growth; a stale count must not block it.
    const cases = operationsRehearsalCases()
    assert.deepEqual(operationsSpecs.map(item => item.id).sort(), cases.map(item => item.transformationId).sort())
    await store.replaceWorkerContractBindings([spec, settlementSpec, ...operationsSpecs])
    await store.setQuota({ tenantId: "tenant-a", maxQueued: 4, maxActive: 1, maxPayloadBytes: 1_048_576 })
    await store.setBudget("tenant-a", 1_000_000)

    const token = await signedToken(privateKey, issuer)
    const missingRetentionRole = await signedToken(privateKey, issuer, ["pilot:compute"])
    const refusedRetention = await retainObservation(observationRequest(missingRetentionRole, "tenant-a", { id: "obs-refused-role" }))
    assert.equal(refusedRetention.status, 403)
    const wrongTenantRetention = await retainObservation(observationRequest(token, "tenant-b", { id: "obs-refused-tenant" }))
    assert.equal(wrongTenantRetention.status, 403)

    const sourceEvidence: RetainedObservationReceipt[] = []
    for (const [index, id] of ["obs-clock", "obs-reading-a", "obs-reading-b"].entries()) {
      const retained = await retainObservation(observationRequest(token, "tenant-a", { id, value: index + 1, unit: "hour" }))
      assert.ok(retained.status === 200 || retained.status === 201, `Unexpected retention status ${retained.status}.`)
      const receipt = await retained.json() as RetainedObservationReceipt
      assert.equal(receipt.observationId, id)
      assert.equal(receipt.standing, "UNADMITTED")
      assert.equal(receipt.authoritative, false)
      assert.match(receipt.retainedObjectDigest, /^[a-f0-9]{64}$/)
      sourceEvidence.push(receipt)
    }
    const duplicateRetention = await retainObservation(observationRequest(token, "tenant-a", { id: "obs-clock", value: 1, unit: "hour" }))
    assert.equal(duplicateRetention.status, 200)
    assert.equal(((await duplicateRetention.json()) as RetainedObservationReceipt).duplicate, true)
    process.env.PILOT_DATABASE_URL = "postgresql://unavailable:unavailable@127.0.0.1:1/unavailable"
    const auditFailure = await retainObservation(observationRequest(token, "tenant-a", { id: "obs-audit-retry", value: 4, unit: "hour" }))
    assert.equal(auditFailure.status, 500)
    process.env.PILOT_DATABASE_URL = databaseUrl!
    const recoveredAudit = await retainObservation(observationRequest(token, "tenant-a", { id: "obs-audit-retry", value: 4, unit: "hour" }))
    assert.equal(recoveredAudit.status, 200)
    assert.equal(((await recoveredAudit.json()) as RetainedObservationReceipt).duplicate, true, "An audit retry must reuse the immutable content-addressed object.")

    const objects = new PilotObjectStore(loadObjectStoreConfig(process.env))
    const refusedTenant = "tenant-without-quota"
    const refusedToken = await signedToken(privateKey, issuer, undefined, refusedTenant)
    const refusedDecision = {
      id: "case-refused-before-retention",
      production: "NO-GO" as const,
      admission: "UNADMITTED" as const,
      observations: [{ id: "obs-refused-settlement" }],
    }
    const refusedEnvelope = createRetainedDecisionEnvelope(refusedTenant, refusedDecision as never)
    const refused = await submitCompute(new Request("https://pilot.example/api/pilot/compute", {
      method: "POST",
      headers: {
        authorization: `Bearer ${refusedToken}`,
        "content-type": "application/json",
        "x-tenant-id": refusedTenant,
      },
      body: JSON.stringify({
        contractId: "decision.settlement-capture",
        contractVersion: "decision.settlement-capture.v1",
        idempotencyKey: "unregistered-settlement",
        payload: {
          decision: refusedDecision,
          settlement: {
            settlementId: "refused-settlement",
            knownAt: "2026-10-27T00:00:00.000Z",
            timeScale: "UTC",
            deliveredAt: { sourceIds: ["obs-refused-settlement"] },
          },
        },
      }),
    }))
    assert.equal(refused.status, 400)
    await assert.rejects(
      objects.getJson(refusedTenant, refusedEnvelope.objectKey),
      (error: unknown) => error instanceof FoundationError && error.code === "object-not-found",
      "A request refused by database admission must not leave an immutable retained-input orphan.",
    )

    const retryableDecision = {
      id: "case-retryable-retention",
      production: "NO-GO" as const,
      admission: "UNADMITTED" as const,
      observations: [{ id: "obs-retryable-settlement", smallExponent: 1e-7, largeExponent: 1e21, negativeZero: -0, "évidence": "航運" }],
    }
    const retryableRequestBody = {
      contractId: settlementSpec.id,
      contractVersion: settlementSpec.version,
      idempotencyKey: "retryable-settlement-retention",
      payload: {
        decision: retryableDecision,
        settlement: {
          settlementId: "retryable-settlement",
          knownAt: "2026-10-27T00:00:00.000Z",
          timeScale: "UTC",
          deliveredAt: { sourceIds: ["obs-retryable-settlement"] },
        },
      },
    }
    process.env.PILOT_OBJECT_ENDPOINT = "http://127.0.0.1:1"
    const retentionFailure = await submitCompute(computeRequest(token, retryableRequestBody))
    assert.equal(retentionFailure.status, 500)
    process.env.PILOT_OBJECT_ENDPOINT = objectEndpoint
    const stagedJob = await store.pool.query<{ id: string; input_ready: boolean }>(
      "SELECT id, input_ready FROM scale_runtime.compute_job WHERE tenant_id = 'tenant-a' AND idempotency_key = 'retryable-settlement-retention'",
    )
    assert.equal(stagedJob.rows[0]?.input_ready, false)
    assert.equal(await store.lease("pilot-worker-node:e2e-retention-blocked", {
      runtime: "node", transformations: [settlementSpec], leaseMs: 30_000,
    }), null, "A storage failure must leave an idempotently recoverable but non-leaseable settlement job.")
    const recoveredRetention = await submitCompute(computeRequest(token, retryableRequestBody))
    const recoveredBody = await recoveredRetention.json() as { duplicate: boolean; job: { id: string; state: string } }
    assert.equal(recoveredRetention.status, 200, JSON.stringify(recoveredBody))
    assert.equal(recoveredBody.duplicate, true)
    assert.equal(recoveredBody.job.id, stagedJob.rows[0]?.id)
    assert.equal((await store.pool.query<{ input_ready: boolean }>(
      "SELECT input_ready FROM scale_runtime.compute_job WHERE id = $1",
      [recoveredBody.job.id],
    )).rows[0]?.input_ready, true)

    const payload = covariancePayload()
    const submitted = await submitCompute(new Request("https://pilot.example/api/pilot/compute", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-tenant-id": "tenant-a",
      },
      body: JSON.stringify({
        contractId: spec.id,
        contractVersion: spec.version,
        idempotencyKey: "compute-e2e-covariance",
        payload,
        sourceEvidence: sourceEvidence.map(({ observationId, observationDigest }) => ({ observationId, observationDigest })),
      }),
    }))
    const submittedBody = await submitted.json() as { job: { id: string; state: string } }
    assert.equal(submitted.status, 202, JSON.stringify(submittedBody))
    assert.equal(submittedBody.job.state, "queued")

    const registry = new TransformationRegistry()
    registry.register(spec)
    for (const operationSpec of operationsSpecs) registry.register(operationSpec)
    const contentValueA = { candidate: "a" }
    const contentValueB = { candidate: "b" }
    const contentKeyA = `compute/${submittedBody.job.id}/content-addressed/${retainedComputeResultDigest(contentValueA)}.json`
    const contentKeyB = `compute/${submittedBody.job.id}/content-addressed/${retainedComputeResultDigest(contentValueB)}.json`
    const contentAddressedWrites = await Promise.allSettled([
      objects.putJson("tenant-a", contentKeyA, contentValueA),
      objects.putJson("tenant-a", contentKeyB, contentValueB),
    ])
    assert.equal(contentAddressedWrites.filter((outcome) => outcome.status === "fulfilled").length, 2)
    assert.equal((await objects.getJson<{ candidate: string }>("tenant-a", contentKeyA)).candidate, "a")
    assert.equal((await objects.getJson<{ candidate: string }>("tenant-a", contentKeyB)).candidate, "b")
    const workerId = "pilot-worker-node:compute-e2e"
    const worker = new ComputeWorker({
      lease: () => store.lease(workerId, { runtime: "node", transformations: [spec, ...operationsSpecs], leaseMs: 30_000 }),
      heartbeat: (jobId, owner, leaseToken) => store.heartbeat(jobId, owner, leaseToken, { leaseMs: 30_000 }),
      complete: (jobId, owner, leaseToken, output) => store.complete(jobId, owner, leaseToken, output),
      fail: (jobId, owner, leaseToken, failure) => store.fail(jobId, owner, leaseToken, failure),
    }, registry, workerId)
    for (const workerSpec of [spec, ...operationsSpecs]) worker.register(workerSpec.id, workerSpec.version, async ({ job, spec: registered, signal }) => {
      const output = validateTransformationResult(job, registered, await executeNodeTransformationIsolated(job, registered, signal))
      const resultEnvelope = {
        jobId: job.id,
        contractId: registered.id,
        contractVersion: registered.version,
        imageDigest: registered.imageDigest,
        admission: "UNADMITTED",
        value: output.value,
      } as const
      const expectedDigest = retainedComputeResultDigest(resultEnvelope)
      const retained = await objects.putJson(job.tenantId, computeResultObjectKey(job.id, expectedDigest), resultEnvelope, new Date(), signal)
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    const executed = await worker.runOnce()
    assert.equal(executed.status, "succeeded", JSON.stringify(executed))
    if (executed.status !== "succeeded") assert.fail("The governed compute job did not succeed.")
    assert.equal(executed.job.outputObservationIds.length, 0)
    assert.equal(executed.job.outputArtifactIds.length, 1)

    const read = await readCompute(new Request(`https://pilot.example/api/pilot/compute?jobId=${encodeURIComponent(submittedBody.job.id)}&include=result`, {
      headers: {
        authorization: `Bearer ${token}`,
        "x-tenant-id": "tenant-a",
        "x-read-purpose": "compute-result-inspection",
      },
    }))
    assert.equal(read.status, 200)
    assert.match(read.headers.get("x-read-receipt-hash") ?? "", /^[a-f0-9]{64}$/)
    const readBody = await read.json() as { job: { state: string; outputArtifactIds: string[] }; result: { admission: string; value: { contract: string } } }
    assert.equal(readBody.job.state, "succeeded")
    assert.equal(readBody.job.outputArtifactIds.length, 1)
    assert.equal(readBody.result.admission, "UNADMITTED")
    assert.equal(readBody.result.value.contract, "governed-covariance-propagation.receipt.v1")

    const durable = await store.pool.query<{ outbox_count: string; artifact_edges: string; read_receipts: string; audit_events: string }>(
      `SELECT
        (SELECT count(*)::text FROM scale_runtime.compute_outbox WHERE job_id = $1) AS outbox_count,
        (SELECT count(*)::text FROM scale_runtime.compute_artifact_lineage WHERE job_id = $1) AS artifact_edges,
        (SELECT count(*)::text FROM scale_runtime.read_receipt WHERE tenant_id = 'tenant-a') AS read_receipts,
        (SELECT count(*)::text FROM scale_runtime.audit_log WHERE tenant_id = 'tenant-a') AS audit_events`,
      [submittedBody.job.id],
    )
    assert.equal(durable.rows[0]?.outbox_count, "1")
    assert.equal(durable.rows[0]?.artifact_edges, "3")
    assert.equal(durable.rows[0]?.read_receipts, "1")
    assert.equal(durable.rows[0]?.audit_events, "8")
    const retentionAudit = await store.pool.query<{ resource: string; detail: RetainedObservationReceipt }>(
      `SELECT resource, detail
       FROM scale_runtime.audit_log
       WHERE tenant_id = 'tenant-a' AND action = 'observation.retain'
       ORDER BY seq`,
    )
    assert.equal(retentionAudit.rowCount, 5)
    for (const event of retentionAudit.rows) {
      assert.equal(event.resource, event.detail.objectKey)
      assert.equal(event.detail.objectKey, `observations/by-digest/${event.detail.observationDigest.slice(7)}.json`)
      assert.equal(event.detail.standing, "UNADMITTED")
      assert.equal(event.detail.authoritative, false)
    }

    // Each donor-inspired operation uses the same real API, PostgreSQL leases,
    // secret-free Node child, supervisor validation, encrypted store and read custody.
    const operationEvidence = new Map<string, RetainedObservationReceipt>()
    for (const [index, item] of cases.entries()) {
      const operationSpec = operationsSpecs.find((candidate) => candidate.id === item.transformationId)
      assert.ok(operationSpec)
      const operationPayload = syntheticRequestForTenant(item.payload, "tenant-a")
      const declaredSources = operationPayload.inputObservationIds as string[]
      for (const sourceId of declaredSources) {
        if (operationEvidence.has(sourceId)) continue
        const response = await retainObservation(observationRequest(token, "tenant-a", {
          id: sourceId, tenantId: "tenant-a", contract: "pilot.synthetic-source.v1",
          note: "Synthetic end-to-end fixture; identity custody does not attest measurement support.",
        }))
        assert.ok(response.status === 200 || response.status === 201, `${item.transformationId}: source retention ${response.status}`)
        operationEvidence.set(sourceId, await response.json() as RetainedObservationReceipt)
      }
      bindNativeRehearsalSources(operationPayload, [...operationEvidence.values()])
      const retainedRequest = await retainObservation(observationRequest(token, "tenant-a", createOperationsRequestObservation(
        `obs-e2e-request-${index}`, "tenant-a", operationPayload,
      )))
      assert.ok(retainedRequest.status === 200 || retainedRequest.status === 201, `${item.transformationId}: request retention ${retainedRequest.status}`)
      const requestReceipt = await retainedRequest.json() as RetainedObservationReceipt
      const references = declaredSources.map((sourceId) => {
        const receipt = operationEvidence.get(sourceId)!
        return { observationId: receipt.observationId, observationDigest: receipt.observationDigest }
      }).sort((left, right) => left.observationId.localeCompare(right.observationId))
      const requestEvidence = {
        observationId: requestReceipt.observationId, observationDigest: requestReceipt.observationDigest,
      }
      const requestBody = {
        contractId: operationSpec.id, contractVersion: operationSpec.version,
        idempotencyKey: `operations-e2e-${index}`, payload: operationPayload, sourceEvidence: references, requestEvidence,
      }
      if (item.transformationId === "logistics.supply-chain-risk") {
        const changed = structuredClone(operationPayload)
        changed.asOf = "2026-10-27T12:00:01.000Z"
        const tampered = await submitCompute(computeRequest(token, { ...requestBody, idempotencyKey: "operations-e2e-tampered-request", payload: changed }))
        assert.equal(tampered.status, 409)
        assert.equal((await tampered.json() as { error: string }).error, "compute-request-evidence")
        assert.equal((await store.pool.query(
          "SELECT 1 FROM scale_runtime.compute_job WHERE tenant_id = 'tenant-a' AND idempotency_key = 'operations-e2e-tampered-request'",
        )).rowCount, 0, "A changed request snapshot must be rejected before database enqueue.")
      }
      const accepted = await submitCompute(computeRequest(token, requestBody))
      const acceptedBody = await accepted.json() as { job: { id: string; inputDigest: string; inputObservationIds: string[] } }
      assert.equal(accepted.status, 202, `${item.transformationId}: ${JSON.stringify(acceptedBody)}`)
      assert.equal(acceptedBody.job.inputDigest, hashCanonical({ payload: operationPayload, sourceEvidence: references.map((reference) => ({ ...reference, objectKey: operationEvidence.get(reference.observationId)!.objectKey })), requestEvidence: { ...requestEvidence, objectKey: requestReceipt.objectKey } }))
      assert.deepEqual([...acceptedBody.job.inputObservationIds].sort(), [...declaredSources].sort())
      const operationExecution = await worker.runOnce()
      assert.equal(operationExecution.status, "succeeded", `${item.transformationId}: ${JSON.stringify(operationExecution)}`)
      if (operationExecution.status !== "succeeded") assert.fail(`Operational worker failed ${item.transformationId}`)
      assert.equal(operationExecution.job.id, acceptedBody.job.id)
      assert.deepEqual(operationExecution.job.outputObservationIds, [])
      assert.equal(operationExecution.job.outputArtifactIds.length, 1)

      const operationRead = await readCompute(new Request(`https://pilot.example/api/pilot/compute?jobId=${encodeURIComponent(acceptedBody.job.id)}&include=result`, {
        headers: { authorization: `Bearer ${token}`, "x-tenant-id": "tenant-a", "x-read-purpose": "compute-result-inspection" },
      }))
      const operationReadBody = await operationRead.json() as {
        job: { outputArtifactIds: string[]; outputObservationIds: string[]; outputDigest: string; admission: string }
        result: { jobId: string; contractId: string; contractVersion: string; imageDigest: string; admission: string; value: Record<string, unknown> }
      }
      assert.equal(operationRead.status, 200, `${item.transformationId}: ${JSON.stringify(operationReadBody)}`)
      assert.match(operationRead.headers.get("x-read-receipt-hash") ?? "", /^[a-f0-9]{64}$/)
      assert.equal(operationRead.headers.get("x-result-digest"), operationExecution.job.outputDigest)
      assert.equal(operationReadBody.result.contractId, operationSpec.id)
      assert.equal(operationReadBody.result.contractVersion, operationSpec.version)
      assert.equal(operationReadBody.result.imageDigest, operationSpec.imageDigest)
      assert.equal(operationReadBody.result.admission, "UNADMITTED")
      assert.equal(operationReadBody.job.admission, "UNADMITTED")
      assert.deepEqual(operationReadBody.job.outputArtifactIds, operationExecution.job.outputArtifactIds)
      assert.deepEqual(operationReadBody.job.outputObservationIds, [])
      const value = operationReadBody.result.value
      assert.equal(value.contract, operationSpec.outputSchema)
      assert.equal(value.tenantId, "tenant-a")
      assert.equal(value.standing, "UNADMITTED")
      assert.equal(value.authoritative, false)
      assert.equal(value.sourceLinkage, "DECLARED_REFERENCES")
      assert.equal(value.measurementSupportEstablished, false)
      assert.deepEqual([...(value.sourceObservationIds as string[])].sort(), [...declaredSources].sort())
      const requestDigest = value.requestDigest ?? value.inputDigest
      assert.ok(requestDigest === hashCanonical(operationPayload) || requestDigest === `sha256:${hashCanonical(operationPayload)}`)
      const { contentDigest, ...receiptBody } = value
      assert.ok(contentDigest === hashCanonical(receiptBody) || contentDigest === `sha256:${hashCanonical(receiptBody)}`)
      assert.deepEqual(await objects.getJson("tenant-a", computeResultObjectKey(operationExecution.job.id, operationExecution.job.outputDigest!)), operationReadBody.result)

      const edges = await store.pool.query<{ input_observation_id: string; output_artifact_id: string }>(
        "SELECT input_observation_id, output_artifact_id FROM scale_runtime.compute_artifact_lineage WHERE job_id = $1 ORDER BY input_observation_id", [operationExecution.job.id],
      )
      // Lineage membership is unordered; database locale collation need not
      // match JavaScript code-point ordering for mixed-case source identities.
      assert.deepEqual(edges.rows.map((edge) => edge.input_observation_id).sort(), [...declaredSources].sort())
      assert.ok(edges.rows.every((edge) => edge.output_artifact_id === operationExecution.job.outputArtifactIds[0]))
      const durableOperation = await store.pool.query<{ outbox_count: string; observation_edges: string; read_receipts: string; enqueue_audits: string; read_audits: string }>(
        `SELECT
          (SELECT count(*)::text FROM scale_runtime.compute_outbox WHERE job_id = $1 AND topic = 'compute.completed') AS outbox_count,
          (SELECT count(*)::text FROM scale_runtime.compute_lineage WHERE job_id = $1) AS observation_edges,
          (SELECT count(*)::text FROM scale_runtime.read_receipt WHERE tenant_id = 'tenant-a' AND resource = $2 AND result_digest = $3 AND result_count = 1) AS read_receipts,
          (SELECT count(*)::text FROM scale_runtime.audit_log WHERE tenant_id = 'tenant-a' AND resource = $1 AND action = 'compute.enqueue') AS enqueue_audits,
          (SELECT count(*)::text FROM scale_runtime.audit_log WHERE tenant_id = 'tenant-a' AND resource = $1 AND action = 'compute.read') AS read_audits`,
        [operationExecution.job.id, `compute/${operationExecution.job.id}`, operationExecution.job.outputDigest],
      )
      assert.deepEqual(durableOperation.rows[0], { outbox_count: "1", observation_edges: "0", read_receipts: "1", enqueue_audits: "1", read_audits: "1" })
    }
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.compute_job WHERE tenant_id = 'tenant-a' AND state = 'succeeded'")).rowCount, cases.length + 1)
    const instrumentRequest = (authorization: string, tenant = "tenant-a", purpose = "instrumentation-catalog-inspection") => new Request("http://localhost/api/pilot/instruments", {
      headers: { authorization: `Bearer ${authorization}`, "x-tenant-id": tenant, "x-read-purpose": purpose },
    })
    assert.equal((await readInstruments(instrumentRequest(missingRetentionRole))).status, 403)
    assert.equal((await readInstruments(instrumentRequest(token, "tenant-b"))).status, 403)
    assert.equal((await readInstruments(instrumentRequest(token, "tenant-a", "wrong-purpose"))).status, 403)
    await store.pool.query("ALTER ROLE pilot_api PASSWORD 'closure-runtime-role-password'")
    const catalogConnection = new URL(databaseUrl!)
    catalogConnection.username = "pilot_api"; catalogConnection.password = "closure-runtime-role-password"
    process.env.PILOT_DATABASE_URL = catalogConnection.toString()
    const instrumentResponse = await readInstruments(instrumentRequest(token))
    assert.equal(instrumentResponse.status, 200)
    const instrumentBody = await instrumentResponse.json() as { systems: unknown[]; transformations: { id: string; network: string; outputAdmission: string }[]; executionAuthorized: boolean; tenantId: string }
    assert.equal(instrumentBody.systems.length, 40)
    assert.equal(instrumentBody.transformations.length, 115)
    assert.ok(instrumentBody.transformations.every((item) => item.network === "none" && item.outputAdmission === "UNADMITTED"))
    assert.equal(instrumentBody.tenantId, "tenant-a")
    assert.equal(instrumentBody.executionAuthorized, false)
    assert.equal(instrumentResponse.headers.get("x-result-digest"), hashCanonical(instrumentBody))
    const instrumentCustody = await store.pool.query("SELECT receipt_hash FROM scale_runtime.read_receipt WHERE tenant_id = 'tenant-a' AND resource = 'instrumentation/catalog'")
    assert.equal(instrumentCustody.rowCount, 1)
    assert.equal(instrumentResponse.headers.get("x-read-receipt-hash"), instrumentCustody.rows[0]!.receipt_hash)
    assert.equal((await store.pool.query("SELECT 1 FROM scale_runtime.audit_log WHERE tenant_id = 'tenant-a' AND action = 'instrumentation.catalog.read'")).rowCount, 1)
  } finally {
    await store.pool.query("DROP SCHEMA IF EXISTS scale_runtime CASCADE")
    await store.close()
    await new Promise<void>((resolve) => jwks.close(() => resolve()))
    for (const key of Object.keys(process.env)) if (!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env, priorEnv)
  }
})

/** Rebind only trusted synthetic fixtures; production requests remain server-selected and verified. */
function syntheticRequestForTenant(input: unknown, tenantId: string): Record<string, unknown> {
  const payload = structuredClone(input) as Record<string, unknown>
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return
    if (Array.isArray(value)) { value.forEach(visit); return }
    for (const [key, child] of Object.entries(value)) {
      if (key === "tenantId") (value as Record<string, unknown>)[key] = tenantId
      else visit(child)
    }
  }
  visit(payload)
  if (payload.contract === "acquisition.plan-assess.request.v1" || payload.contract === "acquisition.checkpoint-transition.request.v1") {
    const plan = payload as unknown as AcquisitionPlanRequest
    if (plan.priorCheckpoint) {
      plan.priorCheckpoint.value.contentDigest = acquisitionCheckpointDigest(plan.priorCheckpoint.value)
      plan.priorCheckpoint.expectedDigest = plan.priorCheckpoint.value.contentDigest
      if (plan.run) {
        plan.run.baseCheckpointDigest = plan.priorCheckpoint.value.contentDigest
        plan.run.contentDigest = acquisitionRunReceiptDigest(plan.run)
      }
    }
  }
  if (payload.contract === "evidence.correction-impact.request.v1") payload.graphDigest = graphDigest(payload.graph as SystemGraph)
  if (payload.contract === "instrumentation.replay-check.request.v1") {
    const replay = payload as InstrumentReplayRequest
    const binding = replay.original.summary.resultBinding
    assert.ok(isOperationsTransformation(binding.contractId))
    const retained = { jobId: replay.original.jobId, ...binding, admission: "UNADMITTED" as const,
      value: executeOperationsTransformation(binding.contractId, replay.original.payload, tenantId) }
    replay.original.resultDigest = retainedComputeResultDigest(retained)
    replay.original.summary = createReplayOriginalSummary(retained, replay.original.payload)
  }
  return payload
}

async function signedToken(
  privateKey: CryptoKey,
  issuer: string,
  roles = ["pilot:compute", "pilot:compute-read", "pilot:observation-retain"],
  tenantId = "tenant-a",
): Promise<string> {
  const now = Math.floor(Date.now() / 1_000)
  return new SignJWT({ tenant_id: tenantId, roles, client_id: "compute-e2e-client" })
    .setProtectedHeader({ alg: "RS256", kid: "compute-e2e" })
    .setSubject("compute-e2e-operator")
    .setIssuer(issuer)
    .setAudience("orphic-pilot")
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(privateKey)
}

function computeRequest(token: string, body: Record<string, unknown>): Request {
  return new Request("https://pilot.example/api/pilot/compute", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-tenant-id": "tenant-a",
    },
    body: JSON.stringify(body),
  })
}

function observationRequest(token: string, tenantId: string, observation: Record<string, unknown>): Request {
  return new Request("https://pilot.example/api/pilot/observations", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-tenant-id": tenantId,
    },
    body: JSON.stringify({ observation }),
  })
}

function covariancePayload() {
  return {
    contract: "governed-covariance-propagation.request.v1",
    operationId: "delay.mean-covariance",
    operationVersion: "delay.mean-covariance.v1",
    input: {
      contract: "governed-covariance-artifact.v1",
      id: "cov-e2e-readings",
      quantityIds: ["reading-a", "reading-b"],
      units: ["hour", "hour"],
      frame: "facility-clock",
      basis: "shared-clock",
      referenceValues: [4, 4],
      matrix: [[1, 0.5], [0.5, 1]],
      sourceObservationIds: ["obs-clock", "obs-reading-a", "obs-reading-b"],
      coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null },
      assumptions: ["The local covariance is valid at the retained reference point."],
    },
    jacobian: [[0.5, 0.5]],
    output: {
      id: "cov-e2e-mean-delay",
      quantityIds: ["mean-delay"],
      units: ["hour"],
      frame: "facility-clock",
      basis: "arithmetic-mean",
      referenceValues: [4],
    },
    linearizationPoint: [4, 4],
    modelNodeId: "model-e2e-mean-delay",
    modelContentDigest: `sha256:${"a".repeat(64)}`,
  }
}
