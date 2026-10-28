/** Test-only original fetch-body capture. No interception or replacement GET. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const selectedHeaders = ['content-type', 'x-read-receipt-hash', 'x-result-digest', 'x-source-read-receipt-hash', 'x-read-surface', 'x-response-canonical-digest', 'x-denied-read-receipt-hash'];
type Snapshot = { url: string; method: string; status: number; requestBody: string | null; headers: Record<string, string>; body: string };
type Delivery = { snapshot: Snapshot; bytes: number; released: boolean };
const maximumResponseBytes = 8 * 1024 * 1024, maximumRetainedBytes = 64 * 1024 * 1024, maximumResponses = 512;
const maximumUrlBytes = 8192, maximumRequestBytes = 128 * 1024, maximumSnapshotBytes = 17 * 1024 * 1024, maximumKeyBytes = 1024 * 1024;

export async function installBrowserResponseCapture(context: any, origin: string) {
  assert.equal(new URL(origin).origin, origin);
  const binding = `__orphicOriginalResponse_${randomBytes(12).toString('hex')}`;
  type Waiter = { key: string; keyBytes: number; resolve: (delivery: Delivery) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
  const pending: Waiter[] = [], retained: { key: string; delivery: Delivery }[] = [];
  const seen = new Set<string>(), deliveries = new Set<Delivery>(), frames = new WeakMap<object, number>();
  let frameSequence = 0, evidenceBytes = 0, peakEvidenceBytes = 0, capturedCount = 0, consumedCount = 0, closed = false;
  function reserve(bytes: number) { assert.ok(evidenceBytes + bytes <= maximumRetainedBytes, 'Original-response evidence exceeds its total UTF-8 byte budget.'); evidenceBytes += bytes; peakEvidenceBytes = Math.max(peakEvidenceBytes, evidenceBytes); }
  function release(delivery: Delivery) { if (!delivery.released) { delivery.released = true; evidenceBytes -= delivery.bytes; deliveries.delete(delivery); } }
  function frameId(frame: object) { assert.ok(frame && typeof frame === 'object'); let id = frames.get(frame); if (id === undefined) { id = ++frameSequence; frames.set(frame, id); } return id; }
  function identity(snapshot: Omit<Snapshot, 'body'>, frame: object) {
    assert.equal(closed, false, 'Original response capture is closed.');
    assert.ok(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot));
    assert.ok(typeof snapshot.url === 'string' && Buffer.byteLength(snapshot.url) <= maximumUrlBytes);
    const url = new URL(snapshot.url); assert.equal(url.origin, origin); assert.ok(url.pathname.startsWith('/api/pilot/'));
    assert.ok(['GET', 'POST'].includes(snapshot.method)); assert.ok(Number.isInteger(snapshot.status) && snapshot.status >= 100 && snapshot.status <= 599);
    assert.ok(snapshot.requestBody === null || typeof snapshot.requestBody === 'string' && Buffer.byteLength(snapshot.requestBody) <= maximumRequestBytes);
    assert.ok(snapshot.headers && typeof snapshot.headers === 'object' && !Array.isArray(snapshot.headers));
    for (const [name, value] of Object.entries(snapshot.headers)) assert.ok(selectedHeaders.includes(name) && typeof value === 'string' && Buffer.byteLength(value) <= 4096 && !/[\r\n]/.test(value));
    const key = JSON.stringify([frameId(frame), snapshot.url, snapshot.method, snapshot.status, snapshot.requestBody, selectedHeaders.map(name => snapshot.headers[name] ?? null)]);
    const keyBytes = Buffer.byteLength(key); assert.ok(keyBytes <= maximumKeyBytes);
    return { key, keyBytes };
  }
  await context.exposeBinding(binding, (source: any, snapshot: Snapshot) => {
    assert.equal(closed, false, 'Original response capture is closed.');
    assert.equal(new URL(source.frame.url()).origin, origin, 'Only the selected browser origin may supply observations.');
    const { key, keyBytes } = identity(snapshot, source.frame);
    assert.ok(typeof snapshot.body === 'string' && Buffer.byteLength(snapshot.body) <= maximumResponseBytes);
    const bytes = Buffer.byteLength(JSON.stringify(snapshot)); assert.ok(bytes <= maximumSnapshotBytes);
    assert.ok(!seen.has(key) && seen.size < maximumResponses, 'Ambiguous or excessive original-response identity.');
    // This budget counts complete UTF-8 snapshots and identity keys, including
    // URL/request/headers. Runtime object overhead is not a heap measurement.
    reserve(keyBytes + bytes); seen.add(key); capturedCount++;
    const delivery = { snapshot, bytes, released: false }; deliveries.add(delivery);
    const at = pending.findIndex(entry => entry.key === key);
    if (at >= 0) { const [entry] = pending.splice(at, 1); clearTimeout(entry.timer); evidenceBytes -= entry.keyBytes; consumedCount++; entry.resolve(delivery); }
    else retained.push({ key, delivery });
  });
  const script = await readFile(new URL('./browser-fetch-observer.js', import.meta.url), 'utf8');
  await context.addInitScript({ content: `(${script.trim()})(${JSON.stringify({ origin, binding, maximumResponseBytes, maximumRequestBytes, maximumUrlBytes, maximumSnapshotBytes })});` });
  async function json(response: any) {
    assert.equal(closed, false, 'Original response capture is closed.');
    const request = response.request(), rawHeaders = response.headers();
    const headers = Object.fromEntries(selectedHeaders.filter(name => rawHeaders[name] !== undefined).map(name => [name, rawHeaders[name]]));
    // Pair bytes to ORIGINAL independent network metadata and its own frame.
    const { key, keyBytes } = identity({ url: response.url(), method: request.method(), status: response.status(), requestBody: request.postData(), headers }, request.frame());
    const at = retained.findIndex(entry => entry.key === key);
    let delivery: Delivery;
    if (at >= 0) { [{ delivery }] = retained.splice(at, 1); consumedCount++; }
    else {
      assert.ok(pending.length < maximumResponses && !pending.some(entry => entry.key === key), 'Too many or ambiguous pending capture readers.'); reserve(keyBytes);
      delivery = await new Promise<Delivery>((resolve, reject) => {
        const entry: Waiter = { key, keyBytes, resolve, reject, timer: setTimeout(() => { const index = pending.indexOf(entry); if (index >= 0) { pending.splice(index, 1); evidenceBytes -= keyBytes; } reject(new Error('Original browser response capture did not match its network identity.')); }, 20_000) };
        pending.push(entry);
      });
    }
    try { assert.equal(closed, false, 'Original response capture is closed.'); return JSON.parse(delivery.snapshot.body); }
    finally { release(delivery); }
  }
  function close() {
    if (closed) return; closed = true;
    for (const entry of pending.splice(0)) { clearTimeout(entry.timer); evidenceBytes -= entry.keyBytes; entry.reject(new Error('Original response capture closed.')); }
    for (const delivery of deliveries) release(delivery);
    retained.splice(0); seen.clear(); evidenceBytes = 0;
  }
  return { json, close, metadata: () => ({ contract: 'orphic.original-browser-fetch-capture.v1', capturedCount, consumedCount, maximumResponseBytes, maximumRetainedBytes, maximumResponses, maximumUrlBytes, maximumRequestBytes, maximumSnapshotBytes, maximumKeyBytes, evidenceBytes, peakEvidenceBytes, closed, byteAccounting: 'UTF-8 serialized snapshots plus complete seen/pending identity keys; excludes JavaScript/runtime object overhead', method: 'Native fetch passthrough; bounded original Response.clone copied before delivery; paired to exact network event and frame; no refetch or response replacement', timingLimit: 'Test-only capture delays response delivery. This is not latency/performance qualification.' }) };
}
