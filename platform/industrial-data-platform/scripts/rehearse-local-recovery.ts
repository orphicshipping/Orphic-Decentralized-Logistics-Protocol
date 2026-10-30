import { SCALE_SCHEMA_TABLE_COUNT } from "../src/scaling/schema-inventory"
/** Real, isolated local recovery of current-schema PostgreSQL, objects and journal.
 * Only loopback services and freshly generated databases/buckets are accepted.
 * This is not live R2, geographic disaster recovery or production acceptance.
 */
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { randomBytes, randomUUID } from "node:crypto"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3"
import { canonical, hashCanonical, sha256 } from "../src/foundation/canonical"
import { Journal } from "../src/foundation/journal"
import { PilotObjectStore } from "../src/pilot/object-store"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { PostgresComputeStore, SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { TransformationRegistry } from "../src/scaling/contracts"
import { ComputeWorker } from "../src/scaling/worker"
import { operationsRehearsalCases } from "../src/pilot/operations-rehearsal"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { validateTransformationResult } from "../src/pilot/runtime-handlers"
import { computeResultObjectKey, createOperationsRequestObservation, createRetainedObservationEnvelope, loadRetainedComputeResult, prepareGovernedComputeSubmission, retainedComputeResultDigest, retainedObservationReferences, validateRetainedObservationEnvelope, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { exportObjectSnapshot, importObjectSnapshot, type SnapshotConfig, type SnapshotManifest } from "./pilot-object-snapshot"
import { exportJournalSnapshot, verifyJournalSnapshot } from "./pilot-journal-snapshot"
import { encrypt, decrypt } from "./pilot-crypt"
import { reconstructState } from "../src/state/bitemporal"
import { dropLocalRehearsalDatabase } from "./local-database-cleanup"
import { PILOT_APPROVALS } from "../src/pilot/approval"
import { assemblePackageBundle, packageSourceLoader, preparePackageDraft, resolvePackageDraft, verifyPackageEvidence } from "../src/products/package-custody"
import { POST as readSurface } from "../src/app/api/pilot/read/route"
import { POST as readReviewerSurface } from "../src/app/api/pilot/review/read/route"
import { POST as alertSurface } from "../src/app/api/pilot/alerts/route"
import { POST as observationSurface } from "../src/app/api/pilot/observations/route"

export type RecoveryReadRow = {
  tenant_id: string; subject: string; surface: string; purpose: string; resource: string; decision: string;
  result_digest: string | null; result_count: number | null; previous_hash: string; receipt_hash: string; occurred_at: Date;
}
export type RecoveryAuditRow = {
  tenant_id: string; actor_id: string; service_id: string | null; action: string; resource: string; outcome: string;
  detail: Record<string, unknown>; previous_hash: string; event_hash: string; occurred_at: Date;
}
export type RecoveryProjection = { sourceReadReceiptHash: string; receiptHash: string; surface: string; serviceId: string }

/** Recompute both existing chains and their exact cross-links, rather than
 * treating an unchanged row count or copied hash as proof of valid custody. */
export function verifyRecoveryReadAuditChains(reads: RecoveryReadRow[], audits: RecoveryAuditRow[], expected: RecoveryProjection[]) {
  const readHeads = new Map<string, string>(), auditHeads = new Map<string, string>()
  for (const row of reads) {
    assert.equal(row.previous_hash, readHeads.get(row.tenant_id) ?? "0".repeat(64), "Broken recovered read chain.")
    assert.equal(row.receipt_hash, hashCanonical({ tenantId: row.tenant_id, subject: row.subject, surface: row.surface,
      purpose: row.purpose, resource: row.resource, decision: row.decision, resultDigest: row.result_digest,
      resultCount: row.result_count, previousHash: row.previous_hash, occurredAt: row.occurred_at.toISOString() }), "Recovered read hash does not bind its contents.")
    assert.ok(!reads.slice(0, reads.indexOf(row)).some((previous) => previous.receipt_hash === row.receipt_hash), "Duplicate recovered read identity.")
    readHeads.set(row.tenant_id, row.receipt_hash)
  }
  for (const row of audits) {
    assert.equal(row.previous_hash, auditHeads.get(row.tenant_id) ?? "0".repeat(64), "Broken recovered audit chain.")
    assert.equal(row.event_hash, hashCanonical({ tenantId: row.tenant_id, actorId: row.actor_id, serviceId: row.service_id,
      action: row.action, resource: row.resource, outcome: row.outcome, detail: row.detail,
      previousHash: row.previous_hash, occurredAt: row.occurred_at.toISOString() }), "Recovered audit hash does not bind its contents.")
    auditHeads.set(row.tenant_id, row.event_hash)
  }
  const projected = reads.filter((row) => row.purpose === `read-surface:${row.surface}` && row.surface !== "api")
  assert.equal(projected.length, expected.length, "Unexpected recovered surface receipt population.")
  assert.equal(audits.filter((row) => row.action === "read.surface").length, expected.length, "Unexpected recovered surface audit population.")
  for (const witness of expected) {
    const base = reads.find((row) => row.receipt_hash === witness.sourceReadReceiptHash)
    const receipt = reads.find((row) => row.receipt_hash === witness.receiptHash)
    assert.ok(base && receipt, "A recovered surface receipt lost its original source read.")
    assert.equal(base.surface, "api"); assert.equal(base.decision, "ALLOWED"); assert.equal(receipt.decision, "ALLOWED")
    assert.equal(receipt.surface, witness.surface); assert.equal(receipt.purpose, `read-surface:${witness.surface}`)
    assert.equal(receipt.previous_hash, base.receipt_hash, "The fixture's fresh projection must follow its exact source.")
    for (const key of ["tenant_id", "subject", "resource", "result_digest", "result_count"] as const) assert.equal(receipt[key], base[key])
    assert.ok(receipt.occurred_at.getTime() >= base.occurred_at.getTime() && receipt.occurred_at.getTime() - base.occurred_at.getTime() < 10_000)
    const linked = audits.filter((row) => row.action === "read.surface" && row.detail.readReceiptHash === receipt.receipt_hash)
    assert.equal(linked.length, 1, "A recovered surface read needs exactly one linked audit.")
    assert.equal(linked[0].tenant_id, receipt.tenant_id); assert.equal(linked[0].actor_id, receipt.subject)
    assert.equal(linked[0].service_id, witness.serviceId); assert.equal(linked[0].resource, receipt.resource); assert.equal(linked[0].outcome, "allowed")
    assert.deepEqual(linked[0].detail, { readReceiptHash: receipt.receipt_hash, sourceReadReceiptHash: base.receipt_hash, sourcePurpose: base.purpose, surface: receipt.surface })
  }
  return { readRecords: reads.length, auditRecords: audits.length, projectedReads: projected.length,
    readChainHeads: Object.fromEntries(readHeads), auditChainHeads: Object.fromEntries(auditHeads),
    surfaces: [...new Set(expected.map((item) => item.surface))].sort(),
    serviceIdentities: [...new Set(expected.map((item) => item.serviceId))].sort() }
}

function loopback(raw: string, protocol: string[]) {
  const url = new URL(raw)
  if (!protocol.includes(url.protocol) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Local recovery rehearsal accepts loopback services only.")
  return url
}

async function seedProjectedReads(input: { tenant: string; jobId: string; packageId: string; actionDigest: string;
  apiUrl: string; reviewerUrl: string; objectConfig: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; encryptionKey: Buffer } }) {
  const previous = { ...process.env }, { privateKey, publicKey } = await generateKeyPair("RS256"), kid = randomUUID()
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" }
  const jwks = createServer((_request, response) => response.end(JSON.stringify({ keys: [jwk] })))
  await new Promise<void>((resolve) => jwks.listen(0, "127.0.0.1", resolve))
  try {
    const address = jwks.address(); assert.ok(address && typeof address === "object")
    const issuer = `http://127.0.0.1:${address.port}/`
    Object.assign(process.env, {
      PILOT_DATABASE_URL: input.apiUrl, PILOT_DATABASE_URL_FILE: "", PILOT_REVIEWER_DATABASE_URL: input.reviewerUrl, PILOT_REVIEWER_DATABASE_URL_FILE: "",
      PILOT_SERVICE_ID: "pilot-api", PILOT_METRICS_TOKEN: "synthetic-local-recovery", PILOT_METRICS_TOKEN_FILE: "",
      PILOT_OIDC_ISSUER: issuer, PILOT_OIDC_AUDIENCE: "orphic-recovery", PILOT_OIDC_JWKS_URL: `${issuer}jwks`,
      PILOT_OBJECT_PROVIDER: "r2", PILOT_OBJECT_ENDPOINT: input.objectConfig.endpoint, PILOT_OBJECT_REGION: "us-east-1", PILOT_OBJECT_BUCKET: input.objectConfig.bucket,
      PILOT_OBJECT_ACCESS_KEY: input.objectConfig.accessKeyId, PILOT_OBJECT_ACCESS_KEY_FILE: "", PILOT_OBJECT_SECRET_KEY: input.objectConfig.secretAccessKey, PILOT_OBJECT_SECRET_KEY_FILE: "",
      PILOT_OBJECT_ENCRYPTION_KEY: input.objectConfig.encryptionKey.toString("base64"), PILOT_OBJECT_ENCRYPTION_KEY_FILE: "",
      PILOT_OBJECT_RETENTION_MODE: "bucket-lock", PILOT_OBJECT_RETENTION_POLICY_ID: "synthetic-local-rehearsal", PILOT_RETENTION_DAYS: "1", PILOT_OBJECT_FORCE_PATH_STYLE: "true",
    })
    const sign = (subject: string, roles: string[], scope: Record<string, string> = {}) => new SignJWT({ ...scope, tenant_id: input.tenant, roles }).setProtectedHeader({ alg: "RS256", kid })
      .setIssuer(issuer).setAudience("orphic-recovery").setSubject(subject).setIssuedAt().setExpirationTime("5m").sign(privateKey)
    const reader = await sign("recovery-reader", ["pilot:compute-read", "pilot:export", "pilot:agent-read", "pilot:package-write"])
    const reviewer = await sign("recovery-reviewer", ["pilot:review"])
    const witnesses: RecoveryProjection[] = []
    for (const surface of ["ui", "export", "object", "mcp", "dossier", "ui"] as const) {
      const isReview = witnesses.length === 5
      const source = isReview ? { kind: "review", actionDigest: input.actionDigest }
        : surface === "dossier" ? { kind: "package", mode: "manifest", packageId: input.packageId, version: "1" }
        : { kind: "compute", jobId: input.jobId, include: "result" }
      process.env.PILOT_SERVICE_ID = isReview ? "pilot-reviewer" : "pilot-api"
      const response = await (isReview ? readReviewerSurface : readSurface)(new Request(`http://local.test/api/pilot/${isReview ? "review/read" : "read"}`, {
        method: "POST", headers: { authorization: `Bearer ${isReview ? reviewer : reader}`, "x-tenant-id": input.tenant,
          "x-read-purpose": `read-surface:${surface}`, "content-type": "application/json" }, body: JSON.stringify({ surface, source }),
      }))
      const body: unknown = await response.json()
      assert.equal(response.status, 200, `Signed recovery ${isReview ? "reviewer" : "API"} ${surface} read failed: ${JSON.stringify(body)}`)
      const sourceReadReceiptHash = response.headers.get("x-source-read-receipt-hash"), receiptHash = response.headers.get("x-read-receipt-hash")
      assert.match(sourceReadReceiptHash ?? "", /^[a-f0-9]{64}$/); assert.match(receiptHash ?? "", /^[a-f0-9]{64}$/)
      assert.equal(response.headers.get("x-response-canonical-digest"), hashCanonical(body))
      assert.equal(response.headers.get("cache-control"), "no-store")
      witnesses.push({ sourceReadReceiptHash: sourceReadReceiptHash!, receiptHash: receiptHash!, surface, serviceId: process.env.PILOT_SERVICE_ID })
    }
    // Retain a real alert declaration/sample and independently signed ACK, so
    // recovery proves nonempty delivery/cursor history, not just four empty tables.
    process.env.PILOT_SERVICE_ID = "pilot-api"
    const manager = await sign("recovery-alert-manager", ["pilot:alerts-manage", "pilot:observation-retain"])
    const rule = { contract: "pilot.alert-rule.v1", ruleId: "recovery-temperature", sourceId: "recovery-logger", metric: "temperature", unit: "Celsius", comparison: "ABOVE", threshold: 8,
      maxAgeMs: 60_000, deliveryDeadlineMs: 60_000, maxAttempts: 3, backoffMs: 100, retentionMs: 60_000, controllerServiceId: "recovery-alert-controller", receiverServiceId: "recovery-alert-receiver", enabled: false }
    const controller = await sign(rule.controllerServiceId, ["pilot:alerts-run", "pilot:alerts-ingest", "pilot:observation-read"], { client_id: rule.controllerServiceId, alert_rule: rule.ruleId })
    const receiver = await sign(rule.receiverServiceId, ["pilot:alerts-ack"], { client_id: rule.receiverServiceId, alert_rule: rule.ruleId })
    const call = async (token: string, body: Record<string, unknown>, observation = false) => {
      const response = await (observation ? observationSurface : alertSurface)(new Request(`http://local.test/api/pilot/${observation ? "observations" : "alerts"}`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "x-tenant-id": input.tenant, "content-type": "application/json" }, body: JSON.stringify(body),
      }))
      const value = await response.json(); assert.ok(response.ok, `Recovery alert seed failed: ${JSON.stringify(value)}`); return value
    }
    await call(manager, { operation: "configure", ruleId: rule.ruleId, expectedRevision: 0, rule })
    rule.enabled = true
    await call(manager, { operation: "configure", ruleId: rule.ruleId, expectedRevision: 1, rule })
    const now = new Date().toISOString()
    const saved = await call(manager, { observation: { contract: "pilot.telemetry-sample.v1", id: "recovery-alert-sample", tenantId: input.tenant, sourceId: rule.sourceId, sequence: 0, metric: rule.metric, unit: rule.unit, value: 9, observedAt: now, receivedAt: now, partial: false, conflictsWith: [] } }, true)
    assert.equal((await call(controller, { operation: "ingest", ruleId: rule.ruleId, revision: 2, observation: { observationId: saved.observationId, observationDigest: saved.observationDigest } })).finding, "ALERT")
    const lease = await call(controller, { operation: "claim", ruleId: rule.ruleId }); assert.equal(lease.claimed, true)
    assert.equal((await call(receiver, { operation: "ack", ruleId: rule.ruleId, occurrenceId: lease.occurrenceId, attempt: lease.attempt, leaseToken: lease.leaseToken, messageDigest: lease.messageDigest })).acknowledged, true)
    return witnesses
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in previous)) delete process.env[name]
    Object.assign(process.env, previous)
    await new Promise<void>((resolve, reject) => jwks.close((error) => error ? reject(error) : resolve()))
  }
}

async function readAuditState(store: PostgresComputeStore, tenant: string) {
  const reads = await store.pool.query<RecoveryReadRow>("SELECT * FROM scale_runtime.read_receipt WHERE tenant_id=$1 ORDER BY seq", [tenant])
  const audits = await store.pool.query<RecoveryAuditRow>("SELECT * FROM scale_runtime.audit_log WHERE tenant_id=$1 ORDER BY seq", [tenant])
  return { reads: reads.rows, audits: audits.rows }
}

async function validateRestoreBoundary(store: PostgresComputeStore, sql: string) {
  const result = await store.pool.query(sql)
  const statements = Array.isArray(result) ? result : [result]
  const value = statements.flatMap((statement) => statement.rows).find((row) => row.jsonb_build_object)?.jsonb_build_object
  assert.equal(value?.result, "passed", "The restore boundary did not return its validated receipt.")
  return value as { result: "passed"; currentCatalogContracts: number; catalogIdentitySha256: string; apiFunctions: number; reviewerFunctions: number; metricsFunctions: number }
}

async function main() {
  if (process.env.PILOT_LOCAL_REHEARSAL !== "true") throw new Error("PILOT_LOCAL_REHEARSAL=true is required.")
  const adminUrl = loopback(required("PILOT_REHEARSAL_PG_URL"), ["postgres:", "postgresql:"])
  const endpoint = loopback(required("PILOT_REHEARSAL_S3_ENDPOINT"), ["http:", "https:"]).origin
  const id = randomUUID(), nonce = id.replaceAll("-", ""), sourceDb = `recovery_source_${nonce}`, targetDb = `recovery_target_${nonce}`
  const sourceBucket = `recovery-source-${nonce}`, targetBucket = `recovery-target-${nonce}`
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "orphic-recovery-"))
  const admin = new Pool({ connectionString: adminUrl.href }), stores: PostgresComputeStore[] = []
  const client = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: {
    accessKeyId: process.env.PILOT_REHEARSAL_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey: process.env.PILOT_REHEARSAL_S3_SECRET_KEY ?? "orphic-secret-123",
  } })
  const config: SnapshotConfig = { provider: "r2", endpoint, region: "us-east-1", bucket: sourceBucket,
    accessKeyId: process.env.PILOT_REHEARSAL_S3_ACCESS_KEY ?? "orphic-access", secretAccessKey: process.env.PILOT_REHEARSAL_S3_SECRET_KEY ?? "orphic-secret-123",
    forcePathStyle: true, retentionMode: "bucket-lock", retentionPolicyId: "synthetic-local-rehearsal", retentionDays: 1 }
  // Exercise the same client-encrypted R2 wire profile as local API tests;
  // the actual server is local and no live R2 qualification is claimed.
  const objectConfig = { ...config, provider: "r2" as const, encryptionKey: randomBytes(32), kmsKeyId: null }
  const started = Date.now()
  let succeeded = false
  let publishReceipt: (() => void) | null = null
  const connection = (database: string) => { const url = new URL(adminUrl); url.pathname = `/${database}`; return url.href }
  const runtimeConnection = (database: string, role: string) => {
    const url = new URL(connection(database)); url.username = role
    url.password = process.env.PILOT_REHEARSAL_RUNTIME_ROLE_PASSWORD ?? required("CLOSURE_RUNTIME_ROLE_PASSWORD")
    return url.href
  }
  const boundarySql = execFileSync("bash", ["scripts/verify-pilot-postgres-restore.sh", "--emit-validation-sql"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  const pgEnv = { ...process.env, PGHOST: adminUrl.hostname, PGPORT: adminUrl.port || "5432", PGUSER: decodeURIComponent(adminUrl.username), PGPASSWORD: decodeURIComponent(adminUrl.password) }
  try {
    for (const database of [sourceDb, targetDb]) await admin.query(`CREATE DATABASE "${database}"`)
    for (const bucket of [sourceBucket, targetBucket]) await client.send(new CreateBucketCommand({ Bucket: bucket }))
    const source = new PostgresComputeStore(connection(sourceDb)); stores.push(source)
    await source.install()
    // Synthetic image bindings exercise the normal SQL fencing contract. They
    // do not identify physical images; no container qualification is claimed.
    const catalog = scalingTransformationCatalog(process.cwd()).map((entry) => ({ ...entry,
      deployment: "immutable-image" as const, imageDigest: `sha256:${sha256(`synthetic-recovery:${entry.runtime}`)}` }))
    const registered = []
    for (const spec of catalog) registered.push((await source.registerTransformation(spec)).spec)
    await source.replaceWorkerContractBindings(registered)
    await source.setQuota({ tenantId: "recovery-synthetic", maxQueued: 2, maxActive: 1, maxPayloadBytes: 65_536 })
    await source.setBudget("recovery-synthetic", 1_000_000)
    await source.recordAudit({ tenantId: "recovery-synthetic", actorId: "recovery-rehearsal", action: "recovery.seed", resource: "synthetic-only", outcome: "succeeded", detail: { synthetic: true } })
    const objects = new PilotObjectStore(objectConfig), payload = { contract: "recovery.synthetic.v1", partial: true, amount: null, standing: "UNADMITTED", authoritative: false }
    const key = "observations/synthetic.json", tenant = "recovery-synthetic"
    await objects.putJson(tenant, key, payload)
    const sourceJournal = path.join(work, "source-journal"), journal = new Journal(sourceJournal)
    journal.append("recovery.synthetic", { synthetic: true, tenantId: tenant, observationKey: key }, new Date().toISOString())
    const item = operationsRehearsalCases().find((entry) => entry.transformationId === "acquisition.extract-usgs")!
    const computePayload: Record<string, unknown> = { ...(item.payload as Record<string, unknown>), tenantId: tenant }
    const inputs = computePayload.inputObservationIds as string[]
    const references = []
    for (const observationId of inputs) {
      const envelope = createRetainedObservationEnvelope(tenant, { id: observationId, tenantId: tenant, synthetic: true, rawDocumentJson: computePayload.rawDocumentJson })
      await objects.putJson(tenant, envelope.objectKey, envelope)
      references.push({ observationId, observationDigest: envelope.observationDigest })
    }
    const request = createRetainedObservationEnvelope(tenant, createOperationsRequestObservation("request-recovery", tenant, computePayload))
    await objects.putJson(tenant, request.objectKey, request)
    const registry = new TransformationRegistry(), spec = registry.register(catalog.find((entry) => entry.id === item.transformationId)!).spec
    const submission = prepareGovernedComputeSubmission({ tenantId: tenant, contractId: spec.id, contractVersion: spec.version,
      idempotencyKey: "recovery-compute", payload: computePayload, sourceEvidence: references,
      requestEvidence: { observationId: request.observationId, observationDigest: request.observationDigest } })
    await verifyRetainedSourceEvidence(submission, tenant, (objectKey) => objects.getJson(tenant, objectKey))
    const enqueued = await source.enqueue({ ...submission, tenantId: tenant })
    const workerId = "pilot-worker-node:recovery"
    const worker = new ComputeWorker({
      lease: () => source.lease(workerId, { runtime: "node", transformations: [spec], leaseMs: 30_000 }),
      heartbeat: (job, owner, token) => source.heartbeat(job, owner, token, { leaseMs: 30_000 }),
      complete: (job, owner, token, output) => source.complete(job, owner, token, output),
      fail: (job, owner, token, error) => source.fail(job, owner, token, error),
    }, registry, workerId)
    worker.register(spec.id, spec.version, async ({ job, spec: declaration, signal }) => {
      const output = validateTransformationResult(job, declaration, await executeNodeTransformationIsolated(job, declaration, signal))
      const envelope = { jobId: job.id, contractId: declaration.id, contractVersion: declaration.version, imageDigest: declaration.imageDigest, admission: "UNADMITTED", value: output.value }
      const digest = retainedComputeResultDigest(envelope)
      const retained = await objects.putJson(tenant, computeResultObjectKey(job.id, digest), envelope)
      return { digest: retained.digest, observationIds: output.observationIds, artifactIds: output.artifactIds }
    })
    assert.equal((await worker.runOnce()).status, "succeeded")
    for (const event of await source.leaseOutbox("pilot-outbox", { limit: 10 })) {
      assert.ok(event.leaseToken)
      journal.append("compute.result.unadmitted", { eventId: event.id, tenantId: event.tenantId, jobId: event.jobId, topic: event.topic, payload: event.payload, admission: "UNADMITTED" }, new Date().toISOString())
      await source.markPublished(event.id, "pilot-outbox", event.leaseToken)
    }
    const sourceJob = await source.tenantJob(tenant, enqueued.job.id)
    assert.ok(sourceJob && sourceJob.state === "succeeded")
    const sourceResult = await loadRetainedComputeResult(sourceJob, (objectKey) => objects.getJson(tenant, objectKey))
    const read = await source.recordReadReceipt({ tenantId: tenant, subject: "recovery-reader", surface: "api", purpose: "compute-result-inspection",
      resource: `compute/${sourceJob.id}`, decision: "ALLOWED", resultDigest: sourceJob.outputDigest!, resultCount: 1 })
    const draft = { id: "recovery-state-old", entityId: "synthetic-shipment", predicate: "eta", value: null,
      valid: { from: "2026-10-26T00:00:00.000Z", to: null }, sourceEvidence: references, corrects: null, status: "ASSERTED" as const }
    const oldClaim = await source.appendTemporalClaim({ tenantId: tenant, subject: "recovery-reader", draft })
    await source.appendTemporalClaim({ tenantId: tenant, subject: "recovery-reader", draft: { ...draft, id: "recovery-state-correction", value: { partial: true, eta: null }, corrects: draft.id } })
    const temporalBefore = await source.temporalHistory(tenant, draft.entityId)
    const correctedClaim = temporalBefore.find((claim) => claim.id === "recovery-state-correction")!
    const productDraft = preparePackageDraft({ id: "recovery-dossier", version: "1", members: [
      { id: "source", dependsOn: [], source: { kind: "observation", observationId: references[0].observationId, observationDigest: references[0].observationDigest } },
      { id: "result", dependsOn: ["source"], source: { kind: "compute-result", jobId: sourceJob.id, outputDigest: sourceJob.outputDigest } },
      { id: "claim", dependsOn: ["source"], source: { kind: "temporal-claim", entityId: draft.entityId, claimId: correctedClaim.id, claimDigest: correctedClaim.digest } },
    ] })
    const retainedProduct = await source.createProductPackage({ tenantId: tenant, subject: "recovery-custodian",
      draft: await resolvePackageDraft(tenant, productDraft, packageSourceLoader(tenant, source, objects)) })
    await verifyPackageEvidence(tenant, references[0], objects)
    const grant = await source.proposeProductGrant({ tenantId: tenant, subject: "recovery-custodian", draft: { id: "recovery-grant", packageId: productDraft.id, version: "1", recipientId: "recovery-recipient", purpose: "local-recovery", expiresAt: new Date(Date.now() + 3600_000).toISOString(), evidence: references[0] } })
    // These are explicit synthetic protocol reviews, never commercial approval.
    for (const kind of PILOT_APPROVALS) await source.recordActionReview({ tenantId: tenant, actionDigest: grant.action.actionDigest, kind, decision: "APPROVED", approvedBy: "synthetic-recovery-reviewer", approverRole: "pilot:review", evidenceDigest: references[0].observationDigest.slice(7), expiresAt: new Date(Date.now() + 3600_000) })
    const bundleBefore = await assemblePackageBundle({ package: retainedProduct.package, recipientId: "recovery-recipient", grantId: "recovery-grant", deliveryId: "recovery-delivery" }, packageSourceLoader(tenant, source, objects))
    const delivery = await source.commitProductDelivery({ tenantId: tenant, subject: "recovery-recipient", grantId: "recovery-grant", deliveryId: "recovery-delivery", purpose: "local-recovery", bundleDigest: sha256(canonical(bundleBefore)) })
    await source.acknowledgeProductDelivery({ tenantId: tenant, subject: "recovery-recipient", deliveryId: "recovery-delivery", receiptDigest: delivery.receipt.digest })
    const correctionDraft = { id: "recovery-correction-closed", packageId: productDraft.id, version: "1", correctedMemberIds: ["source"], replacementPackage: null, evidence: references[0] }
    await source.createProductCorrection({ tenantId: tenant, subject: "recovery-custodian", draft: correctionDraft })
    const pending = await source.getProductCorrection(tenant, "recovery-custodian", correctionDraft.id)
    assert.equal(pending.notificationClosure.closed, false)
    await source.acknowledgeProductCorrection({ tenantId: tenant, subject: "recovery-recipient", correctionId: correctionDraft.id, deliveryId: "recovery-delivery", noticeDigest: pending.notices[0].digest as string })
    await source.createProductCorrection({ tenantId: tenant, subject: "recovery-custodian", draft: { ...correctionDraft, id: "recovery-correction-open" } })
    await source.revokeProductGrant({ tenantId: tenant, subject: "recovery-custodian", grantId: "recovery-grant", reason: "Synthetic recovery permission withdrawn." })
    const closedBefore = await source.getProductCorrection(tenant, "recovery-custodian", correctionDraft.id)
    const openBefore = await source.getProductCorrection(tenant, "recovery-custodian", "recovery-correction-open")
    assert.equal(closedBefore.notificationClosure.closed, true); assert.equal(openBefore.notificationClosure.closed, false)
    const projectedReads = await seedProjectedReads({ tenant, jobId: sourceJob.id, packageId: productDraft.id, actionDigest: grant.action.actionDigest,
      apiUrl: runtimeConnection(sourceDb, "pilot_api"), reviewerUrl: runtimeConnection(sourceDb, "pilot_reviewer"), objectConfig })
    const alertsBefore = await readAlertState(source, tenant)
    assert.equal(alertsBefore.alert_rule_revision.length, 2); assert.equal(alertsBefore.alert_occurrence.length, 1)
    assert.equal(alertsBefore.alert_delivery.length, 1); assert.equal(alertsBefore.alert_delivery[0]!.state, "ACKNOWLEDGED"); assert.equal(alertsBefore.alert_delivery_event.length, 2)
    const custodyBefore = await readAuditState(source, tenant)
    const chainsBefore = verifyRecoveryReadAuditChains(custodyBefore.reads, custodyBefore.audits, projectedReads)
    const sourceBoundary = await validateRestoreBoundary(source, boundarySql)
    const sourceCatalog = (await source.pool.query("SELECT contract_id,contract_version,spec_digest FROM scale_runtime.transformation_contract ORDER BY contract_id,contract_version")).rows
    const journalBefore = await verifyJournalSnapshot(sourceJournal)
    const before = await state(source)
    const archive = path.join(work, "backup"); fs.mkdirSync(archive)
    execFileSync("pg_dump", ["--format=custom", "--file", path.join(archive, "postgres.dump"), "--dbname", sourceDb], { env: pgEnv, stdio: ["ignore", "pipe", "pipe"] })
    const exported = await exportObjectSnapshot(client, config, path.join(archive, "objects"))
    await exportJournalSnapshot(sourceJournal, path.join(archive, "journal"))
    assert.equal(canonical(await state(source)), canonical(before), "Source database changed during backup.")
    assert.deepEqual(await verifyJournalSnapshot(sourceJournal), journalBefore)
    const tar = path.join(work, "backup.tar"), encrypted = path.join(work, "backup.enc"), restoredTar = path.join(work, "restored.tar"), backupKey = randomBytes(32)
    execFileSync("tar", ["-C", archive, "-cf", tar, "postgres.dump", "objects", "journal"])
    await encrypt(tar, encrypted, backupKey)
    // Authentication failure must leave no published plaintext.
    await assert.rejects(decrypt(encrypted, path.join(work, "wrong-key.tar"), randomBytes(32)))
    assert.equal(fs.existsSync(path.join(work, "wrong-key.tar")), false)
    await decrypt(encrypted, restoredTar, backupKey)
    assert.equal(sha256(fs.readFileSync(tar)), sha256(fs.readFileSync(restoredTar)))
    const restore = path.join(work, "restore"); fs.mkdirSync(restore)
    execFileSync("tar", ["-C", restore, "-xf", restoredTar]) // Only our own freshly generated archive.
    execFileSync("pg_restore", ["--no-owner", "--exit-on-error", "--dbname", targetDb, path.join(restore, "postgres.dump")], { env: pgEnv, stdio: ["ignore", "pipe", "pipe"] })
    const target = new PostgresComputeStore(connection(targetDb)); stores.push(target)
    const after = await state(target)
    assert.deepEqual(after, before); assert.equal(after.schemaVersion, SCALE_SCHEMA_VERSION)
    const restoredBoundary = await validateRestoreBoundary(target, boundarySql)
    assert.deepEqual(restoredBoundary, sourceBoundary)
    assert.deepEqual((await target.pool.query("SELECT contract_id,contract_version,spec_digest FROM scale_runtime.transformation_contract ORDER BY contract_id,contract_version")).rows, sourceCatalog)
    assert.equal(after.contracts, catalog.length); assert.equal(after.tables, SCALE_SCHEMA_TABLE_COUNT); assert.ok(after.auditRecords >= 1)
    const restoreConfig = { ...config, bucket: targetBucket }
    const imported = await importObjectSnapshot(client, restoreConfig, path.join(restore, "objects"))
    const repeated = await importObjectSnapshot(client, restoreConfig, path.join(restore, "objects"))
    assert.equal(imported.operation, "import"); assert.equal(repeated.operation, "import")
    if (imported.operation !== "import" || repeated.operation !== "import") throw new Error("Unexpected snapshot receipt.")
    assert.ok(imported.restored >= 4); assert.equal(repeated.duplicates, imported.restored); assert.equal(repeated.restored, 0)
    const restoredObjects = new PilotObjectStore({ ...objectConfig, bucket: targetBucket })
    assert.deepEqual(await restoredObjects.getJson(tenant, key), payload)
    await assert.rejects(restoredObjects.getJson("foreign-tenant", key))
    const restoredJob = await target.tenantJob(tenant, sourceJob.id)
    assert.ok(restoredJob && restoredJob.state === "succeeded")
    await assert.rejects(target.tenantJob("foreign-tenant", sourceJob.id), /tenant-bound compute job does not exist/)
    const restoredResult = await loadRetainedComputeResult(restoredJob, (objectKey) => restoredObjects.getJson(tenant, objectKey))
    assert.deepEqual(restoredResult, sourceResult)
    const alertsAfter = await readAlertState(target, tenant)
    assert.deepEqual(alertsAfter, alertsBefore, "Recovered alert cursor, revisions, lease history or ACK changed.")
    const alertReferences = [...alertsAfter.alert_rule_revision.map(row => row.declaration), ...alertsAfter.alert_occurrence.map(row => row.observation_ref)]
    for (const ref of retainedObservationReferences(alertReferences)) validateRetainedObservationEnvelope(await restoredObjects.getJson(tenant, ref.objectKey), tenant, ref)
    const custodyAfter = await readAuditState(target, tenant)
    assert.deepEqual(custodyAfter, custodyBefore); assert.ok(custodyAfter.reads.some((entry) => entry.receipt_hash === read.receiptHash))
    const chainsAfter = verifyRecoveryReadAuditChains(custodyAfter.reads, custodyAfter.audits, projectedReads)
    assert.deepEqual(chainsAfter, chainsBefore)
    assert.equal(after.succeededJobs, 1); assert.equal(after.publishedOutbox, 1); assert.ok(after.artifactLineage >= 1)
    const temporalAfter = await target.temporalHistory(tenant, draft.entityId)
    assert.deepEqual(temporalAfter, temporalBefore)
    assert.equal(after.temporalClaims, 2)
    assert.deepEqual(reconstructState(temporalAfter, { tenantId: tenant, validAt: draft.valid.from, knownAt: oldClaim.claim.recordedAt }).claims.map((claim) => claim.id), [draft.id])
    const restoredProduct = await target.getProductPackage(tenant, "recovery-custodian", productDraft.id, "1")
    assert.deepEqual(restoredProduct, retainedProduct.package)
    const bundleAfter = await assemblePackageBundle({ package: restoredProduct, recipientId: "recovery-recipient", grantId: "recovery-grant", deliveryId: "recovery-delivery" }, packageSourceLoader(tenant, target, restoredObjects))
    assert.deepEqual(bundleAfter, bundleBefore)
    assert.deepEqual(await target.getProductCorrection(tenant, "recovery-custodian", correctionDraft.id), closedBefore)
    assert.deepEqual(await target.getProductCorrection(tenant, "recovery-custodian", "recovery-correction-open"), openBefore)
    await assert.rejects(target.authorizeProductDelivery(tenant, "recovery-recipient", "recovery-grant"), (error: unknown) => (error as { http: number }).http === 403)
    await assert.rejects(target.getProductPackage("foreign-tenant", "recovery-custodian", productDraft.id, "1"), (error: unknown) => (error as { http: number }).http === 404)
    assert.equal(after.productPackages, 1); assert.equal(after.productGrants, 1); assert.equal(after.productDeliveries, 1)
    assert.equal(after.productCorrections, 2); assert.equal(after.productCorrectionAcks, 1); assert.equal(after.productGrantRevocations, 1)
    const journalAfter = await verifyJournalSnapshot(path.join(restore, "journal"))
    assert.equal(journalAfter.headHash, journalBefore.headHash)
    const manifest = JSON.parse(fs.readFileSync(path.join(restore, "objects/manifest.json"), "utf8")) as SnapshotManifest
    const firstFile = path.join(restore, "objects", manifest.objects[0].file)
    const saved = fs.readFileSync(firstFile); fs.writeFileSync(firstFile, "tampered")
    await assert.rejects(importObjectSnapshot(client, restoreConfig, path.join(restore, "objects")), /digest/i)
    fs.writeFileSync(firstFile, saved)
    const receipt = { contract: "pilot.local-recovery-rehearsal.v1", sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), sourceDirty: Boolean(execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim()),
      implementationFiles: Object.fromEntries(["scripts/rehearse-local-recovery.ts", "scripts/verify-pilot-postgres-restore.sh", "scripts/local-database-cleanup.ts", "scripts/pilot-crypt.ts", "scripts/pilot-object-snapshot.ts", "scripts/pilot-journal-snapshot.ts", "src/scaling/catalog.ts", "src/scaling/postgres.ts", "src/scaling/schema-inventory.ts", "src/pilot/alert-schema.ts", "src/pilot/alert-contract.ts", "src/pilot/alert-broker.ts", "src/app/api/pilot/alerts/route.ts", "src/pilot/object-store.ts", "src/pilot/governed-compute.ts", "src/state/temporal-schema.ts", "src/state/temporal-draft.ts", "src/state/bitemporal.ts", "src/products/schema.ts", "src/products/delivery.ts", "src/products/package-custody.ts", "src/products/corrections.ts", "src/pilot/review-state-sql.ts", "src/governance/surface-schema.ts", "src/pilot/surface-read.ts", "src/pilot/read-policy.ts", "src/app/api/pilot/read/route.ts", "src/app/api/pilot/review/read/route.ts", "src/app/api/pilot/compute/route.ts", "src/app/api/pilot/packages/route.ts", "src/app/api/pilot/review/route.ts"]
        .map((file) => [file, sha256(fs.readFileSync(file))])),
      generatedAt: new Date().toISOString(), result: "passed", schema: after, objectSnapshot: exported, objectRestore: imported,
      repeatedRestore: repeated, journalHeadPreserved: true, encryptedArchiveSha256: sha256(fs.readFileSync(encrypted)),
      authenticationFailureRefused: true, tamperedSnapshotRefused: true, foreignTenantObjectReadRefused: true,
      completedResultRestored: true, readCustodyPreserved: true, artifactLineagePreserved: true,
      exactCatalogPreserved: true, leastPrivilegeCapabilitiesRestored: true, sourceBoundary, restoredBoundary,
      signedApiSourceReadsProjected: true, projectedReadAuditLinksRestored: true, recomputedCustodyChains: chainsAfter,
      projectedReadWitnesses: projectedReads,
      temporalHistoryRestored: true, previousKnowledgePreserved: true,
      packageMembershipRestored: true, revokedGrantDeniedAfterRestore: true, correctionAcknowledgementsRestored: true, independentCorrectionClosurePreserved: true,
      alertStateRestored: { revisions: alertsAfter.alert_rule_revision.length, occurrences: alertsAfter.alert_occurrence.length, deliveryEvents: alertsAfter.alert_delivery_event.length, acknowledged: true, cursorAndFenceHistoryPreserved: true, retainedReferencesVerified: alertReferences.length, stateDigest: hashCanonical(alertsAfter) },
      generatedResourcesRemoved: true,
      syntheticImageBindings: true,
      syntheticReviewRecords: true,
      durationMs: Date.now() - started, productionQualified: false,
      limitations: ["Synthetic quiescent catalog, isolated Node job, encrypted sources/results, temporal history, reviewed product custody, nonempty alert revisions/retained sample/fenced acknowledgement, per-correction acknowledgements and signed in-process API/reviewer reads with actual PostgreSQL principals and local JWKS/object services. UI/export/object/MCP/dossier receipt projections are exercised; this is not a browser, compiled HTTP or graph-source fixture. Review records are synthetic protocol fixtures, not commercial approvals. This is not live R2, hosted IAM/bucket-lock proof, a production container topology, cross-region failure, PITR or operational RPO/RTO acceptance."] }
    const output = path.resolve(process.argv[2] || path.join(work, "receipt.json"))
    // Publish a passing receipt only after successful resource cleanup below.
    publishReceipt = () => {
      fs.writeFileSync(output, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
      console.log(JSON.stringify({ contract: receipt.contract, result: receipt.result, schemaVersion: after.schemaVersion, contracts: after.contracts, tables: after.tables, output }))
    }
    succeeded = true
  } finally {
    const cleanupErrors: unknown[] = []
    for (const store of stores) { try { await store.close() } catch (error) { cleanupErrors.push(error) } }
    for (const database of [sourceDb, targetDb]) { try { await dropLocalRehearsalDatabase(admin, database) } catch (error) { cleanupErrors.push(error) } }
    try { await admin.end() } catch (error) { cleanupErrors.push(error) }
    for (const bucket of [sourceBucket, targetBucket]) {
      try {
        let token: string | undefined
        do {
          const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }))
          if (page.Contents?.length) await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: page.Contents.map((object) => ({ Key: object.Key! })) } }))
          token = page.IsTruncated ? page.NextContinuationToken : undefined
        } while (token)
        await client.send(new DeleteBucketCommand({ Bucket: bucket }))
      } catch (error) { cleanupErrors.push(error) }
    }
    client.destroy()
    if (cleanupErrors.length) throw new AggregateError(cleanupErrors, `Local recovery resource cleanup failed; scratch retained at ${work}.`)
    if (succeeded && process.argv[2]) fs.rmSync(work, { recursive: true, force: true })
    else console.error(`Recovery scratch retained: ${work}`)
  }
  publishReceipt?.()
}

async function readAlertState(store: PostgresComputeStore, tenant: string) {
  const tables = ["alert_rule_revision", "alert_occurrence", "alert_delivery", "alert_delivery_event"] as const
  const result = {} as Record<typeof tables[number], Array<Record<string, unknown>>>
  for (const table of tables) {
    const rows = (await store.pool.query(`SELECT * FROM scale_runtime.${table} WHERE tenant_id=$1 ORDER BY to_jsonb(${table})::text`, [tenant])).rows
    result[table] = JSON.parse(JSON.stringify(rows)) as Array<Record<string, unknown>>
  }
  return result
}

async function state(store: PostgresComputeStore) {
  const query = await store.pool.query(`SELECT (SELECT max(version) FROM scale_runtime.schema_version) AS "schemaVersion",
    (SELECT count(*)::int FROM information_schema.tables WHERE table_schema='scale_runtime') AS tables,
    (SELECT count(*)::int FROM scale_runtime.transformation_contract) AS contracts,
    (SELECT count(*)::int FROM scale_runtime.tenant_quota) AS tenants,
    (SELECT count(*)::int FROM scale_runtime.audit_log) AS "auditRecords",
    (SELECT count(*)::int FROM scale_runtime.compute_job WHERE state='succeeded') AS "succeededJobs",
    (SELECT count(*)::int FROM scale_runtime.compute_outbox WHERE published_at IS NOT NULL) AS "publishedOutbox",
    (SELECT count(*)::int FROM scale_runtime.compute_artifact_lineage) AS "artifactLineage",
    (SELECT count(*)::int FROM scale_runtime.compute_attempt_event) AS "attemptEvents",
    (SELECT count(*)::int FROM scale_runtime.temporal_claim) AS "temporalClaims",
    (SELECT count(*)::int FROM scale_runtime.product_package) AS "productPackages",
    (SELECT count(*)::int FROM scale_runtime.product_grant) AS "productGrants",
    (SELECT count(*)::int FROM scale_runtime.product_delivery) AS "productDeliveries",
    (SELECT count(*)::int FROM scale_runtime.product_correction) AS "productCorrections",
    (SELECT count(*)::int FROM scale_runtime.product_correction_ack) AS "productCorrectionAcks",
    (SELECT count(*)::int FROM scale_runtime.product_grant_revocation) AS "productGrantRevocations"`)
  return query.rows[0] as { schemaVersion: string; tables: number; contracts: number; tenants: number; auditRecords: number; succeededJobs: number; publishedOutbox: number; artifactLineage: number; attemptEvents: number; temporalClaims: number; productPackages: number; productGrants: number; productDeliveries: number; productCorrections: number; productCorrectionAcks: number; productGrantRevocations: number }
}
function required(name: string) { const value = process.env[name]; if (!value) throw new Error(`${name} is required.`); return value }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1 })
