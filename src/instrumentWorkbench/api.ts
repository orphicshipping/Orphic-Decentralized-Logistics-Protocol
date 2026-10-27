import { identifier, parseBoundedJson, record, requireValue, validateCatalog, validateInspection, validateSource } from './model.ts';
import type { Catalog, ComputeDraft, Inspection, Json, JsonRecord, ReadResult, SourceReceipt } from './types';
import type { PlatformAccessTokenProvider } from '../data/platform/accessToken';

type Fetch = typeof fetch;
export class InstrumentApi {
  readonly tenantId: string;
  private readonly origin: string;
  constructor(options: { tenantId: string; origin: string; fetcher?: Fetch; accessToken?: PlatformAccessTokenProvider }) {
    this.tenantId = identifier(options.tenantId);
    const url = new URL(options.origin);
    requireValue(url.origin === options.origin && (url.protocol === 'https:' || ['localhost','127.0.0.1','[::1]'].includes(url.hostname)), 'The workbench requires an HTTPS same-origin gateway or loopback development origin.');
    this.origin = url.origin; this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis); this.accessToken = options.accessToken;
  }
  private readonly fetcher: Fetch;
  private readonly accessToken?: PlatformAccessTokenProvider;
  async catalog(): Promise<{ catalog: Catalog; custody: ReadResult }> {
    const custody = await this.request('/api/pilot/instruments', 'GET', 'instrumentation-catalog-inspection');
    return { catalog: validateCatalog(custody.value, this.tenantId), custody };
  }
  async inspect(jobId: string): Promise<Inspection> {
    const custody = await this.request(`/api/pilot/compute?jobId=${encodeURIComponent(identifier(jobId))}&include=result`, 'GET', 'compute-result-inspection');
    const inspection = validateInspection(custody.value, this.tenantId, { origin: 'gateway', readReceiptHash: custody.readReceiptHash, resultDigest: custody.resultDigest });
    requireValue(inspection.job.id === jobId, 'Inspected execution identity differs from the requested job.');
    requireValue(custody.resultDigest === inspection.job.outputDigest, 'Result response header differs from the retained job digest.');
    return inspection;
  }
  async status(jobId: string): Promise<Inspection> {
    const custody = await this.request(`/api/pilot/compute?jobId=${encodeURIComponent(identifier(jobId))}&include=status`, 'GET', 'compute-status');
    const inspection = validateInspection(custody.value, this.tenantId, { origin: 'gateway', readReceiptHash: custody.readReceiptHash, resultDigest: custody.resultDigest });
    requireValue(inspection.job.id === jobId, 'Inspected execution identity differs from the requested job.');
    return inspection;
  }
  async replay(jobId: string, idempotencyKey: string): Promise<JsonRecord> {
    return record((await this.request('/api/pilot/replay', 'POST', null, { jobId: identifier(jobId), idempotencyKey: identifier(idempotencyKey) })).value);
  }
  async retainObservation(observation: JsonRecord): Promise<SourceReceipt> {
    requireValue(observation.tenantId === undefined || observation.tenantId === this.tenantId, 'Cannot retain another tenant’s observation.');
    const reply = await this.request('/api/pilot/observations', 'POST', null, { observation });
    const receipt = validateSource(reply.value, this.tenantId).receipt;
    requireValue(receipt.observationId === observation.id, 'Retention response observation identity mismatch.');
    return receipt;
  }
  async submit(draft: ComputeDraft, requestReceipt: SourceReceipt): Promise<JsonRecord> {
    requireValue(draft.payload.tenantId === this.tenantId && requestReceipt.observationId === draft.requestObservationId, 'Retained request identity mismatch.');
    return record((await this.request('/api/pilot/compute', 'POST', null, {
      contractId: draft.contractId, contractVersion: draft.contractVersion, idempotencyKey: draft.idempotencyKey,
      payload: draft.payload, sourceEvidence: draft.sourceEvidence,
      requestEvidence: { observationId: requestReceipt.observationId, observationDigest: requestReceipt.observationDigest },
    })).value);
  }
  private async request(path: string, method: 'GET' | 'POST', purpose: string | null, body?: Json): Promise<ReadResult> {
    const allowed = path === '/api/pilot/instruments' || path === '/api/pilot/observations' || path === '/api/pilot/replay' || /^\/api\/pilot\/compute(?:\?jobId=[A-Za-z0-9%_.~-]+&include=(?:result|status))?$/.test(path);
    requireValue(allowed, 'Unsupported workbench API route.');
    const headers: Record<string, string> = { accept: 'application/json', 'x-tenant-id': this.tenantId };
    if (purpose) headers['x-read-purpose'] = purpose;
    if (method === 'POST') headers['content-type'] = 'application/json';
    if (this.accessToken) {
      const token = await this.accessToken(); requireValue(typeof token === 'string' && token.length > 0 && token.length <= 32_768 && !/[\r\n]/.test(token), 'Authenticated session did not supply a valid runtime access token.');
      headers.authorization = `Bearer ${token}`;
    }
    const serialized = body === undefined ? undefined : JSON.stringify(body);
    requireValue(serialized === undefined || new TextEncoder().encode(serialized).length <= 64 * 1024, 'Write exceeds the bounded API request size.');
    const response = await this.fetcher(new URL(path, this.origin), { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', headers, body: serialized, signal: AbortSignal.timeout(20_000) });
    requireValue(response.headers.get('content-type')?.includes('application/json'), `Gateway returned non-JSON HTTP ${response.status}. Check the authenticated API route.`);
    const reader = response.body?.getReader(); requireValue(reader, 'Gateway response body is absent.');
    const chunks: Uint8Array[] = []; let bytes = 0;
    while (true) { const next = await reader.read(); if (next.done) break; bytes += next.value.byteLength; if (bytes > 1_048_576) { await reader.cancel(); throw new Error('Gateway response exceeds the bounded inspection size.'); } chunks.push(next.value); }
    const merged = new Uint8Array(bytes); let offset = 0; for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    const value = parseBoundedJson(new TextDecoder('utf-8', { fatal: true }).decode(merged));
    if (!response.ok) {
      const error = record(value); const code = typeof error.error === 'string' ? error.error.slice(0,128) : 'request-refused';
      throw new Error(`HTTP ${response.status} · ${code}. ${response.status === 401 || response.status === 403 ? 'Use an authenticated session with the required tenant role.' : 'No execution success is assumed; inspect the job or request before retrying.'}`);
    }
    return { value, readReceiptHash: response.headers.get('x-read-receipt-hash'), resultDigest: response.headers.get('x-result-digest') };
  }
}
