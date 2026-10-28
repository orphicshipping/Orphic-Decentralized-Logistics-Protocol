import { identifier, parseBoundedJson, record, requireValue, validateCatalog, validateInspection, validateSource } from './model.ts';
import type { AcquisitionDraft, AcquisitionResult, Catalog, ComputeDraft, Inspection, Json, JsonRecord, ReadResult, SourceReceipt } from './types';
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
  async acquire(draft: AcquisitionDraft): Promise<AcquisitionResult> {
    const reply = record((await this.request('/api/pilot/acquire', 'POST', null, draft as unknown as Json)).value);
    requireValue(reply.contract === undefined || reply.contract === 'pilot.acquisition-capture.v1', 'Unknown acquisition receipt contract.');
    requireValue(reply.tenantId === undefined || reply.tenantId === this.tenantId, 'Acquisition receipt tenant mismatch.');
    requireValue(reply.format === undefined || reply.format === draft.format, 'Acquisition receipt format mismatch.');
    requireValue(reply.standing === undefined || reply.standing === 'UNADMITTED', 'Acquisition cannot admit its own source.');
    for (const key of ['authoritative','measurementSupportEstablished','sourceAuthenticityEstablished','executionAuthorized']) requireValue(reply[key] === undefined || reply[key] === false, 'Acquisition receipt cannot establish authority or measurement support.');
    const source = validateSource(reply.source, this.tenantId).receipt, request = validateSource(reply.request, this.tenantId).receipt;
    requireValue(source.observationId === draft.sourceId && request.observationId === draft.requestId, 'Acquisition receipt identities differ from the reviewed source and request.');
    const inspection = validateInspection({job:reply.job}, this.tenantId, {origin:'gateway',readReceiptHash:null,resultDigest:null});
    const operation = draft.format === 'USGS_GEOJSON' ? 'acquisition.extract-usgs' : draft.format === 'NOAA_WATER_LEVEL' ? 'acquisition.extract-noaa' : 'carrier.safer-extract';
    requireValue(inspection.job.transformation.id === operation && inspection.job.transformation.version === `${operation}.v1`, 'Acquisition execution differs from the reviewed extractor.');
    requireValue(typeof reply.duplicate === 'boolean' && inspection.job.inputObservationIds.length === 1 && inspection.job.inputObservationIds[0] === source.observationId, 'Acquisition execution does not bind the exact retained source.');
    let rawUtf8Digest: string | null = null;
    if (reply.rawUtf8Digest !== undefined) {
      const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(draft.documentJson));
      const expected = `sha256:${Array.from(new Uint8Array(bytes), value=>value.toString(16).padStart(2,'0')).join('')}`;
      requireValue(reply.rawUtf8Digest === expected, 'Captured raw UTF-8 digest differs from the exact reviewed document.');
      rawUtf8Digest = expected;
    }
    return {source,request,job:inspection.job,duplicate:reply.duplicate,rawUtf8Digest};
  }
  async retainObservation(observation: JsonRecord): Promise<SourceReceipt> {
    requireValue(observation.tenantId === undefined || observation.tenantId === this.tenantId, 'Cannot retain another tenant’s observation.');
    const reply = await this.request('/api/pilot/observations', 'POST', null, { observation });
    const receipt = validateSource(reply.value, this.tenantId).receipt;
    requireValue(receipt.observationId === observation.id, 'Retention response observation identity mismatch.');
    return receipt;
  }
  async submit(draft: ComputeDraft, requestReceipt?: SourceReceipt): Promise<JsonRecord> {
    requireValue(draft.payload.tenantId === undefined || draft.payload.tenantId === this.tenantId, 'Retained request identity mismatch.');
    const needsRequest = draft.requiresRequestEvidence !== false;
    if (needsRequest) requireValue(requestReceipt?.observationId === draft.requestObservationId, 'Retained request identity mismatch.');
    else requireValue(requestReceipt === undefined, 'This legacy method does not accept a retained request snapshot.');
    return record((await this.request('/api/pilot/compute', 'POST', null, {
      contractId: draft.contractId, contractVersion: draft.contractVersion, idempotencyKey: draft.idempotencyKey,
      payload: draft.payload, sourceEvidence: draft.sourceEvidence,
      ...(needsRequest ? { requestEvidence: { observationId: requestReceipt!.observationId, observationDigest: requestReceipt!.observationDigest } } : {}),
    })).value);
  }
  private async request(path: string, method: 'GET' | 'POST', purpose: string | null, body?: Json): Promise<ReadResult> {
    const allowed = path === '/api/pilot/instruments' || path === '/api/pilot/observations' || path === '/api/pilot/replay' || path === '/api/pilot/acquire' || /^\/api\/pilot\/compute(?:\?jobId=[A-Za-z0-9%_.~-]+&include=(?:result|status))?$/.test(path);
    requireValue(allowed, 'Unsupported workbench API route.');
    const headers: Record<string, string> = { accept: 'application/json', 'x-tenant-id': this.tenantId };
    if (purpose) headers['x-read-purpose'] = purpose;
    if (method === 'POST') headers['content-type'] = 'application/json';
    if (this.accessToken) {
      const token = await this.accessToken(); requireValue(typeof token === 'string' && token.length > 0 && token.length <= 32_768 && !/[\r\n]/.test(token), 'Authenticated session did not supply a valid runtime access token.');
      headers.authorization = `Bearer ${token}`;
    }
    const serialized = body === undefined ? undefined : JSON.stringify(body);
    const maximumWriteBytes = path === '/api/pilot/acquire' ? 128 * 1024 : 64 * 1024;
    requireValue(serialized === undefined || new TextEncoder().encode(serialized).length <= maximumWriteBytes, 'Write exceeds the bounded API request size.');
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
