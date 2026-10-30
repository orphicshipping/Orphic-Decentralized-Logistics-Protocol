/** Fixed local rehearsal client. No endpoint, header or credential path comes
 * from an observation or browser. Never install as a production API. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALERT_FIXTURE_ENDPOINT = 'http://app:4317/api/pilot/alerts';
const tokenFiles = { controller: '/run/secrets/image_alert_controller_token', receiver: '/run/secrets/image_alert_receiver_token', foreign: '/run/secrets/image_alert_foreign_token' };
export async function requestImageAlert(actor, body, token, fetcher = fetch) {
  assert.ok(Object.hasOwn(tokenFiles, actor));
  assert.ok(body && typeof body === 'object' && !Array.isArray(body));
  assert.equal(body.ruleId, 'image-temperature');
  assert.ok(['ingest', 'claim', 'outcome', 'ack'].includes(body.operation));
  const wire = JSON.stringify(body); assert.ok(Buffer.byteLength(wire) <= 16_384);
  assert.ok(typeof token === 'string' && token.length > 0 && token.length <= 8192 && !/[\r\n]/.test(token));
  const signal = AbortSignal.timeout(10_000);
  const response = await fetcher(ALERT_FIXTURE_ENDPOINT, { method: 'POST', redirect: 'error', signal,
    headers: { authorization: `Bearer ${token}`, 'x-tenant-id': 'pilot-huron-south', 'content-type': 'application/json' }, body: wire });
  assert.ok(response.headers.get('content-type')?.includes('application/json'));
  const reader = response.body?.getReader(); assert.ok(reader);
  const chunks = []; let bytes = 0;
  try {
    while (true) { signal.throwIfAborted(); const next = await reader.read(); if (next.done) break; bytes += next.value.byteLength; assert.ok(bytes <= 256 * 1024); chunks.push(Buffer.from(next.value)); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
  return { status: response.status, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))) };
}
function boundedFile(filename, maximum) {
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { const stat = fs.fstatSync(fd); assert.ok(stat.isFile() && stat.size <= maximum); const buffer = Buffer.alloc(maximum + 1), length = fs.readSync(fd, buffer, 0, buffer.length, 0); assert.ok(length <= maximum); return buffer.subarray(0, length).toString('utf8'); }
  finally { fs.closeSync(fd); }
}
async function main() {
  assert.equal(process.env.ORPHIC_LOCAL_FIXTURE, 'synthetic-only');
  const [actor, filename, extra] = process.argv.slice(2);
  assert.equal(extra, undefined); assert.ok(Object.hasOwn(tokenFiles, actor));
  assert.equal(filename, '/local/image-alert-request.json');
  const result = await requestImageAlert(actor, JSON.parse(boundedFile(filename, 16_384)), boundedFile(tokenFiles[actor], 8192).trim());
  // This private exec pipe is consumed by the parent fixture; it contains only
  // the bounded API reply. Service JWTs never enter arguments or output.
  process.stdout.write(JSON.stringify(result));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { console.error('Fixed local alert client failed closed.'); process.exitCode = 1; });
