/** Read-only rehearsal inspector. Optional observations need tsx; job-only calls and imports remain plain Node. */
import { createRequire } from 'node:module';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { createDecipheriv, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TENANT = 'pilot-huron-south';
const MAGIC = Buffer.from('IDPOBJ01');
const PLAINTEXT_LIMIT = 8 * 1024 * 1024, ENVELOPE_OVERHEAD = 68;
const OBJECT_LIMIT = PLAINTEXT_LIMIT + ENVELOPE_OVERHEAD, JOURNAL_LIMIT = 16 * 1024 * 1024;
const SHA = /^[a-f0-9]{64}$/, JOB = /^[a-zA-Z0-9_-]{1,256}$/, ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,255}$/;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function check(condition, message) { if (!condition) throw new Error(message); }
function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function selector(value) {
  check(record(value) && Object.keys(value).sort().join(',') === 'objectKey,observationDigest,observationId', 'Invalid observation selector fields.');
  check(typeof value.observationId === 'string' && ID.test(value.observationId) && typeof value.observationDigest === 'string' && /^sha256:[a-f0-9]{64}$/.test(value.observationDigest), 'Invalid observation selector identity.');
  check(value.objectKey === `observations/by-digest/${value.observationDigest.slice(7)}.json`, 'Observation selector must name its exact logical digest key.');
  return { observationId: value.observationId, observationDigest: value.observationDigest, objectKey: value.objectKey };
}

/** Supply the production duplicate-rejecting parser without importing TS at module load.
 * @param {string | undefined} raw
 * @param {((source: string) => unknown) | undefined} parseJson
 */
export function parseSelectors(raw, parseJson = undefined) {
  if (raw === undefined) return [];
  check(typeof raw === 'string' && Buffer.byteLength(raw) <= 16 * 1024 && typeof parseJson === 'function', 'Optional selectors require bounded JSON and its strict parser.');
  const values = parseJson(raw);
  check(Array.isArray(values) && values.length <= 16, 'At most16 observation selectors are accepted.');
  const refs = values.map(selector);
  check(new Set(refs.map(ref => ref.observationId)).size === refs.length && new Set(refs.map(ref => ref.objectKey)).size === refs.length, 'Observation selectors cannot repeat identities or objects.');
  return refs;
}

/** @param {unknown} body @param {number | undefined} contentLength */
export async function readObjectBody(body, contentLength = undefined) {
  check(contentLength === undefined || Number.isSafeInteger(contentLength) && contentLength >= 0 && contentLength <= OBJECT_LIMIT, 'Encrypted object envelope exceeds its declared framing bound.');
  check(body && typeof body[Symbol.asyncIterator] === 'function', 'Encrypted object requires a bounded byte stream.');
  const chunks = []; let total = 0;
  for await (const chunk of body) {
    check(chunk instanceof Uint8Array, 'Object stream supplied non-byte data.');
    total += chunk.byteLength; check(total <= OBJECT_LIMIT, 'Encrypted object envelope exceeds8MiB plaintext plus68 framing bytes.');
    chunks.push(Buffer.from(chunk));
  }
  check(contentLength === undefined || total === contentLength, 'Encrypted object differs from its declared byte length.');
  return Buffer.concat(chunks, total);
}

export function readBoundedFile(file, maximum) {
  check(Number.isSafeInteger(maximum) && maximum > 0 && maximum <= JOURNAL_LIMIT, 'Invalid file read bound.');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd); check(info.isFile() && info.size <= maximum, 'Inspection input is not a bounded ordinary file.');
    const chunks = []; let total = 0;
    for (;;) {
      const chunk = Buffer.alloc(Math.min(64 * 1024, maximum - total + 1)), count = readSync(fd, chunk, 0, chunk.length, null);
      if (!count) break;
      total += count; check(total <= maximum, 'Inspection input grew beyond its byte bound.'); chunks.push(chunk.subarray(0, count));
    }
    return Buffer.concat(chunks, total);
  } finally { closeSync(fd); }
}

/** Authenticate physical tenant-prefixed key AAD, actual ciphertext and both hash commitments.
 * @param {Buffer} encrypted @param {Buffer} key @param {string} objectKey
 * @param {unknown} metadata @param {string | undefined} expectedDigest
 */
export function decryptObject(encrypted, key, objectKey, metadata, expectedDigest = undefined) {
  check(Buffer.isBuffer(encrypted) && encrypted.length >= ENVELOPE_OVERHEAD && encrypted.length <= OBJECT_LIMIT && encrypted.subarray(0, 8).equals(MAGIC), 'Invalid encrypted envelope or8MiB plaintext-plus-framing bound.');
  check(Buffer.isBuffer(key) && key.length === 32, 'AES-256 requires an exact32-byte key.');
  check(typeof objectKey === 'string' && /^tenants\/pilot-huron-south\/(?:compute\/[a-zA-Z0-9_-]{1,256}\/results\/[a-f0-9]{64}\.json|observations\/by-digest\/[a-f0-9]{64}\.json)$/.test(objectKey), 'Inspection object key escapes its fixed tenant or purpose.');
  check(expectedDigest === undefined || typeof expectedDigest === 'string' && SHA.test(expectedDigest), 'Invalid expected plaintext digest.');
  const iv = encrypted.subarray(8, 20), tag = encrypted.subarray(20, 36), embedded = encrypted.subarray(36, 68).toString('hex');
  check(record(metadata) && metadata.tenant === TENANT && metadata.encryption === 'aes-256-gcm' && metadata.iv === iv.toString('base64') && metadata.tag === tag.toString('base64') && metadata.sha256 === embedded, 'Encrypted object metadata contradicts its header or tenant.');
  const decipher = createDecipheriv('aes-256-gcm', key, iv); decipher.setAAD(Buffer.from(objectKey)); decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(encrypted.subarray(ENVELOPE_OVERHEAD)), decipher.final()]), plaintextSha256 = digest(plaintext);
  check(plaintext.length <= PLAINTEXT_LIMIT, 'Authenticated plaintext exceeds8MiB.');
  check(plaintextSha256 === embedded && (expectedDigest === undefined || plaintextSha256 === expectedDigest), 'Authenticated plaintext fails its embedded or expected digest.');
  return { plaintext, plaintextSha256 };
}

/** Only commitments escape, never the decrypted envelope or observation. */
export function inspectObservation(encrypted, key, reference, metadata, contracts) {
  const ref = selector(reference);
  check(contracts && typeof contracts.canonical === 'function' && typeof contracts.validateRetainedObservationEnvelope === 'function' && typeof contracts.parseStrictJson === 'function', 'Actual production retained-observation contracts are required.');
  const { plaintext, plaintextSha256 } = decryptObject(encrypted, key, `tenants/${TENANT}/${ref.objectKey}`, metadata);
  const value = contracts.parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
  const envelope = contracts.validateRetainedObservationEnvelope(value, TENANT, ref);
  check(plaintext.equals(Buffer.from(`${contracts.canonical(envelope)}\n`)), 'Observation object must contain exact production canonical envelope bytes plus LF.');
  return { ...ref, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, plaintextSha256 };
}

export function journalPublication(bytes, jobId, eventId, parseJson = JSON.parse) {
  check(Buffer.isBuffer(bytes) && bytes.length <= JOURNAL_LIMIT && JOB.test(jobId) && ID.test(eventId), 'Invalid bounded journal selection.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  let start = 0, lines = 0, publications = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start); if (end === -1) end = text.length;
    const line = text.slice(start, end); start = end + 1; if (!line.trim()) continue;
    check(++lines <= 100_000, 'Journal record count exceeds the bounded inspection.');
    const entry = parseJson(line); check(record(entry) && typeof entry.type === 'string' && record(entry.body), 'Invalid journal record.');
    if (entry.type !== 'compute.result.unadmitted' || entry.body.jobId !== jobId) continue;
    check(entry.body.tenantId === TENANT && entry.body.eventId === eventId && entry.body.admission === 'UNADMITTED', 'Journal publication contradicts its fixed tenant, actual outbox event or standing.');
    check(++publications === 1, 'Duplicate journal publication.');
  }
  check(publications === 1, 'The actual job has no unique journal publication.');
  return { journalEventId: eventId, journalPublications: publications };
}

async function main() {
  check(process.env.ORPHIC_LOCAL_FIXTURE === 'synthetic-only', 'Only the fixed disposable local fixture is supported.');
  const [jobId, rawRefs, ...extra] = process.argv.slice(2);
  check(JOB.test(jobId || '') && extra.length === 0, 'A bounded fixed job selector and optional observation JSON are required.');
  // /app and TS dependencies are resolved only inside the actual container entrypoint.
  const require = createRequire('/app/package.json');
  const contracts = rawRefs === undefined ? null : {
    canonical: require('./src/foundation/canonical.ts').canonical,
    validateRetainedObservationEnvelope: require('./src/pilot/governed-compute.ts').validateRetainedObservationEnvelope,
    parseStrictJson: require('./src/pilot/strict-json.ts').parseStrictJson,
  };
  const refs = parseSelectors(rawRefs, contracts?.parseStrictJson), parseJson = contracts?.parseStrictJson ?? JSON.parse;
  const { Client } = require('pg'), { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
  const secret = name => readBoundedFile(`/run/secrets/${name}`, 16 * 1024).toString('utf8').trim();
  const encryptionText = secret('object_encryption_key'), key = Buffer.from(encryptionText, 'base64');
  check(key.length === 32 && key.toString('base64') === encryptionText, 'Invalid local encryption key encoding.');
  const db = new Client({ connectionString: secret('postgres_admin_url'), query_timeout: 10_000 });
  let client, proof;
  try {
    await db.connect();
    const job = (await db.query('SELECT id,tenant_id,state,attempt,output_digest,contract_id,contract_version FROM scale_runtime.compute_job WHERE id=$1 AND tenant_id=$2', [jobId, TENANT])).rows[0];
    check(job && job.tenant_id === TENANT && job.state === 'succeeded' && SHA.test(job.output_digest), 'A fixed-tenant successful job with a retained result is required.');
    client = new S3Client({ endpoint: 'http://minio:9000', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: secret('object_access_key'), secretAccessKey: secret('object_secret_key') } });
    const get = async logicalKey => {
      const object = await client.send(new GetObjectCommand({ Bucket: 'pilot-evidence', Key: `tenants/${TENANT}/${logicalKey}` }), { abortSignal: AbortSignal.timeout(20_000) });
      return { bytes: await readObjectBody(object.Body, object.ContentLength), metadata: object.Metadata };
    };
    const resultKey = `compute/${job.id}/results/${job.output_digest}.json`, object = await get(resultKey);
    const { plaintext } = decryptObject(object.bytes, key, `tenants/${TENANT}/${resultKey}`, object.metadata, job.output_digest);
    const value = parseJson(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
    check(record(value) && value.jobId === jobId && value.contractId === job.contract_id && value.contractVersion === job.contract_version && value.admission === 'UNADMITTED' && (value.imageDigest === null || typeof value.imageDigest === 'string' && /^sha256:[a-f0-9]{64}$/.test(value.imageDigest)), 'Retained result identity or standing differs from its actual job.');
    const encryptedObservations = [];
    for (const ref of refs) { const observed = await get(ref.objectKey); encryptedObservations.push(inspectObservation(observed.bytes, key, ref, observed.metadata, contracts)); }
    const outbox = (await db.query('SELECT event_id,published_at FROM scale_runtime.compute_outbox WHERE job_id=$1 AND tenant_id=$2', [jobId, TENANT])).rows;
    check(outbox.length === 1 && outbox[0].published_at && ID.test(outbox[0].event_id), 'The actual job requires one published outbox event.');
    const publication = journalPublication(readBoundedFile('/journal/journal.jsonl', JOURNAL_LIMIT), jobId, outbox[0].event_id, parseJson);
    const counts = (await db.query("SELECT (SELECT count(*)::int FROM scale_runtime.read_receipt WHERE tenant_id=$1 AND decision='ALLOWED') AS allowed_reads,(SELECT count(*)::int FROM scale_runtime.read_receipt WHERE tenant_id=$1 AND decision='DENIED') AS denied_reads,(SELECT count(*)::int FROM scale_runtime.transformation_contract) AS contracts", [TENANT])).rows[0];
    proof = { contract: 'orphic.local-stack-storage-proof.v1', tenantId: TENANT, jobId, attempt: job.attempt, state: job.state, encryptedMagic: 'IDPOBJ01', authenticatedDecryption: true, outputDigest: job.output_digest, imageDigest: value.imageDigest, contractId: job.contract_id, outboxPublications: outbox.length, outboxEventId: outbox[0].event_id, ...publication, encryptedObservations, counts, admission: value.admission };
  } finally { try { client?.destroy(); } finally { await db.end(); } }
  console.log(JSON.stringify(proof));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void main().catch(() => { process.stderr.write('Local storage inspection failed; no storage proof was produced.\n'); process.exitCode = 1; });
}
