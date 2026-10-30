import { identifier, parseBoundedJson, record, requireValue } from '../instrumentWorkbench/model.ts';
import type { ReadResult } from '../instrumentWorkbench/types';
import type { PlatformAccessTokenProvider } from '../data/platform/accessToken';
import type { ControlRequest } from './model';

/** Fixed same-origin routes. Commands cannot choose arbitrary URLs, headers or credentials. */
export class ControlApi {
  private readonly origin: string;
  private readonly fetcher: typeof fetch;
  private readonly options: { origin: string; tenantId: string; fetcher?: typeof fetch; accessToken?: PlatformAccessTokenProvider };
  readonly tenantId: string;
  constructor(options: { origin: string; tenantId: string; fetcher?: typeof fetch; accessToken?: PlatformAccessTokenProvider }) {
    const url = new URL(options.origin);
    requireValue(url.origin === options.origin && (url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)), 'Use the HTTPS same-origin gateway or loopback development server.');
    this.options = options; this.origin = url.origin; this.tenantId = identifier(options.tenantId); this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
  }
  async request(request: ControlRequest, signal?: AbortSignal): Promise<ReadResult> {
    const url = new URL(request.path, this.origin);
    requireValue(url.origin === this.origin && !url.hash && !url.username && !url.password, 'Only fixed same-origin application routes are supported.');
    const methods: Record<string, readonly string[]> = { '/api/pilot/instruments': ['GET'], '/api/pilot/compute': ['GET','POST'], '/api/pilot/state': ['GET','POST'], '/api/pilot/twin': ['GET'], '/api/pilot/packages': ['GET','POST'], '/api/pilot/review': ['GET','POST'], '/api/pilot/shadow': ['POST'], '/api/pilot/alerts': ['POST'], '/api/pilot/observations': ['GET','POST'], '/api/pilot/replay': ['POST'], '/api/pilot/acquire': ['POST'], '/api/pilot/acquisition': ['GET','POST'], '/api/pilot/workflows': ['GET','POST'], '/api/pilot/read': ['POST'], '/api/pilot/review/read': ['POST'], '/api/pilot/mcp': ['POST'], '/health': ['GET'] };
    requireValue(Object.hasOwn(methods, url.pathname) && methods[url.pathname].includes(request.method), 'Unsupported application route or method.');
    requireValue(request.method !== 'GET' || request.body === undefined, 'Read requests cannot carry a hidden request body.');
    const releases = url.pathname === '/api/pilot/packages' && url.searchParams.get('mode') === 'delivery';
    requireValue(request.method !== 'GET' || request.effect === (releases ? 'release' : 'inspect'), 'Package delivery must be staged as an explicit release.');
    requireValue(request.method !== 'POST' || !url.search, 'Writes require the exact application route without query overrides.');
    const headers: Record<string, string> = { accept: 'application/json', 'x-tenant-id': this.tenantId };
    if (request.purpose !== null) { requireValue(request.purpose.length > 0 && request.purpose.length <= 256 && !/[\u0000-\u001f\u007f]/.test(request.purpose), 'Invalid read purpose.'); headers['x-read-purpose'] = request.purpose; }
    if (this.options.accessToken) { const token = await this.options.accessToken(); requireValue(typeof token === 'string' && token.length > 0 && token.length <= 32_768 && !/[\r\n]/.test(token), 'Runtime identity did not supply a valid token.'); headers.authorization = `Bearer ${token}`; }
    let body: string | undefined;
    if (request.method === 'POST') {
      requireValue(request.effect === 'change' && request.body !== undefined, 'A write requires an explicitly staged body.');
      body = JSON.stringify(request.body);
      parseBoundedJson(body, ['/api/pilot/acquire','/api/pilot/acquisition'].includes(url.pathname) ? 128 * 1024 : url.pathname === '/api/pilot/alerts' ? 16 * 1024 : 64 * 1024);
      headers['content-type'] = 'application/json';
    }
    const response = await this.fetcher(url, { method: request.method, body, headers, credentials: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000) });
    requireValue(response.headers.get('content-type')?.includes('application/json'), `Gateway returned non-JSON HTTP ${response.status}. The authenticated route may be unavailable.`);
    // A delivery bundle is bounded to 4 MiB server-side; custody adds overhead.
    const maximum = (url.pathname === '/api/pilot/packages' && url.searchParams.get('mode') === 'delivery') || url.pathname === '/api/pilot/read' || url.pathname === '/api/pilot/review/read' || url.pathname === '/api/pilot/mcp' ? 6 * 1024 * 1024 : 1_048_576;
    const reader = response.body?.getReader(); requireValue(reader, 'Response body is absent.');
    const chunks: Uint8Array[] = []; let length = 0;
    try { while (true) { const next = await reader.read(); if (next.done) break; length += next.value.byteLength; requireValue(length <= maximum, 'Response exceeds the bounded inspection size.'); chunks.push(next.value); } }
    catch (error) { await reader.cancel().catch(() => undefined); throw error; }
    finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const value = parseBoundedJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), maximum, maximum > 1_048_576 ? { nodes: 200_000, array: 65_536, string: 1_048_576 } : undefined);
    if (!response.ok) { const error = record(value),denied=response.headers.get('x-denied-read-receipt-hash'); throw new Error(`HTTP ${response.status} · ${typeof error.error === 'string' ? error.error.slice(0,128) : 'request-refused'}. ${response.status === 401 || response.status === 403 ? 'The session requires the correct tenant role and purpose.' : 'Inspect the exact request or existing invocation before retrying.'}${denied&&/^[a-f0-9]{64}$/.test(denied)?` Refused-read receipt ${denied}.`:''}`); }
    const envelope = record(value);
    const rpcResult = envelope.result && typeof envelope.result === 'object' && !Array.isArray(envelope.result) ? envelope.result : null;
    const inspected = rpcResult?.structuredContent && typeof rpcResult.structuredContent === 'object' && !Array.isArray(rpcResult.structuredContent) ? rpcResult.structuredContent : null;
    for (const payload of [envelope, inspected]) {
      if (!payload) continue;
      for (const item of [payload, payload.job, payload.package, payload.bundle, payload.correction, payload.notice, payload.grant, payload.claim]) {
        if (item && typeof item === 'object' && !Array.isArray(item)) requireValue(item.tenantId === undefined || item.tenantId === this.tenantId, 'Response tenant differs from the selected workspace.');
      }
    }
    return { value, resultDigest: response.headers.get('x-result-digest'), readReceiptHash: response.headers.get('x-read-receipt-hash'), sourceReadReceiptHash: response.headers.get('x-source-read-receipt-hash'), responseCanonicalDigest: response.headers.get('x-response-canonical-digest'), surface: response.headers.get('x-read-surface') };
  }
}
