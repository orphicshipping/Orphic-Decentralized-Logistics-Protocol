/** Read-only inspection of this rehearsal's disposable database/object/journal. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createDecipheriv, createHash } from 'node:crypto';
const require = createRequire('/app/package.json');
const { Client } = require('pg');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
assert.equal(process.env.ORPHIC_LOCAL_FIXTURE, 'synthetic-only');
const jobId = process.argv[2]; assert.match(jobId || '', /^[a-zA-Z0-9_-]{1,256}$/);
const db = new Client({ connectionString: readFileSync('/run/secrets/postgres_admin_url', 'utf8').trim() });
await db.connect();
try {
  const job = (await db.query('SELECT id,tenant_id,state,attempt,output_digest,contract_id,contract_version FROM scale_runtime.compute_job WHERE id=$1', [jobId])).rows[0];
  assert.ok(job); assert.equal(job.tenant_id, 'pilot-huron-south'); assert.equal(job.state, 'succeeded');
  const key = `tenants/${job.tenant_id}/compute/${job.id}/results/${job.output_digest}.json`;
  const client = new S3Client({ endpoint: 'http://minio:9000', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: readFileSync('/run/secrets/object_access_key', 'utf8').trim(), secretAccessKey: readFileSync('/run/secrets/object_secret_key', 'utf8').trim() } });
  const object = await client.send(new GetObjectCommand({ Bucket: 'pilot-evidence', Key: key }));
  const encrypted = Buffer.from(await object.Body.transformToByteArray()); assert.equal(encrypted.subarray(0, 8).toString(), 'IDPOBJ01');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(readFileSync('/run/secrets/object_encryption_key', 'utf8').trim(), 'base64'), encrypted.subarray(8, 20));
  decipher.setAAD(Buffer.from(key)); decipher.setAuthTag(encrypted.subarray(20, 36));
  const plaintext = Buffer.concat([decipher.update(encrypted.subarray(68)), decipher.final()]);
  assert.equal(createHash('sha256').update(plaintext).digest('hex'), job.output_digest); assert.equal(encrypted.subarray(36, 68).toString('hex'), job.output_digest);
  const value = JSON.parse(plaintext.toString()); assert.equal(value.jobId, jobId); assert.equal(value.admission, 'UNADMITTED');
  const outbox = (await db.query('SELECT event_id,published_at FROM scale_runtime.compute_outbox WHERE job_id=$1', [jobId])).rows;
  assert.equal(outbox.length, 1); assert.ok(outbox[0].published_at);
  const journal = readFileSync('/journal/journal.jsonl', 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  const publications = journal.filter(entry => entry.type === 'compute.result.unadmitted' && entry.body.jobId === jobId);
  assert.equal(publications.length, 1); assert.equal(publications[0].body.eventId, outbox[0].event_id); assert.equal(publications[0].body.admission, 'UNADMITTED');
  const counts = (await db.query("SELECT (SELECT count(*)::int FROM scale_runtime.read_receipt WHERE decision='ALLOWED') AS allowed_reads,(SELECT count(*)::int FROM scale_runtime.read_receipt WHERE decision='DENIED') AS denied_reads,(SELECT count(*)::int FROM scale_runtime.transformation_contract) AS contracts")).rows[0];
  console.log(JSON.stringify({ contract: 'orphic.local-stack-storage-proof.v1', tenantId: job.tenant_id, jobId, attempt: job.attempt, state: job.state, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outputDigest: job.output_digest, imageDigest: value.imageDigest, contractId: job.contract_id, outboxPublications: 1, journalPublications: publications.length, counts, admission: value.admission }));
  client.destroy();
} finally { await db.end(); }
