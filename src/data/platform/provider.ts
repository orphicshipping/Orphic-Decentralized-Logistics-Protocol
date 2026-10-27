import type { EntityId, EntityState, GovernedGraphEdge, GovernedTwinOverlay, LifecycleStatus, Timestamp, WorldEvent, WorldSnapshot } from '../contracts.ts';
import type { SpatialDataProvider } from '../provider.ts';
import { deepFreeze, identifier, instant, validatedSnapshot, validatedState } from '../validation.ts';
import type { PlatformAccessTokenProvider } from './accessToken.ts';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const NODE_KINDS = ['entity', 'observation', 'model', 'transformation', 'constraint', 'certificate', 'decision', 'outcome'];
const EDGE_KINDS: GovernedGraphEdge['kind'][] = ['observes', 'input-to', 'output-of', 'derives-from', 'constrains', 'certifies', 'conflicts-with', 'corrects', 'acted-on', 'resulted-in'];
const SETTLEMENT_STAGES = ['candidate', 'quoted', 'booked', 'monitoring', 'exception', 'reconciled'];
const TIME_SCALES = ['GPS', 'UTC', 'Galileo', 'TAI', 'unknown'];

type StateRecord = {
  entityId: EntityId;
  utilization: number;
  congestion: number;
  status: LifecycleStatus;
};

type ProjectionEnvelope = {
  contract: 'twin.world-projection.v1';
  tenantId: string;
  projectionId: string;
  sourceDigest: string;
  projectionDigest: string;
  generatedAt: Timestamp;
  authority: 'UNADMITTED';
  stateMode: 'held-constant';
  spatialReference: WorldSnapshot['meta']['spatialReference'];
  snapshot: WorldSnapshot;
  stateRecords: StateRecord[];
  governedOverlay?: GovernedTwinOverlay;
};

export type GovernedPlatformProviderConfig = {
  endpoint: string;
  tenantId: string;
  projectionId: string;
  accessToken?: PlatformAccessTokenProvider;
  gatewaySession?: boolean;
  fetcher?: typeof fetch;
};

export class GovernedPlatformProvider implements SpatialDataProvider {
  readonly id: string;
  readonly label = 'Governed platform projection';
  private readonly config: GovernedPlatformProviderConfig;
  private envelope: ProjectionEnvelope | null = null;
  private states = new Map<EntityId, StateRecord>();
  private events = new Map<EntityId, WorldEvent>();

  constructor(config: GovernedPlatformProviderConfig) {
    bounded(config.tenantId, 'tenantId');
    bounded(config.projectionId, 'projectionId');
    if ((config.accessToken === undefined) === (config.gatewaySession !== true)) {
      throw new Error('Governed platform provider requires exactly one authenticated transport.');
    }
    this.config = config;
    this.id = `platform:${config.tenantId}:${config.projectionId}`;
  }

  async load(): Promise<WorldSnapshot> {
    const url = endpointUrl(this.config.endpoint, this.config.projectionId);
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-tenant-id': this.config.tenantId,
      'x-read-purpose': 'twin-inspection',
    };
    if (this.config.accessToken) headers.authorization = `Bearer ${await accessToken(this.config.accessToken)}`;
    const response = await (this.config.fetcher ?? fetch)(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers,
    });
    if (!response.ok) throw new Error(`Governed twin projection refused with HTTP ${response.status}.`);
    const length = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new Error('Governed twin projection exceeds the response limit.');
    const source = await boundedResponseText(response, MAX_RESPONSE_BYTES);
    let decoded: unknown;
    try { decoded = JSON.parse(source); } catch { throw new Error('Governed twin projection is not valid JSON.'); }
    const envelope = await validatedEnvelope(decoded, this.config.tenantId, this.config.projectionId);
    if (response.headers.get('x-projection-digest') !== envelope.projectionDigest) throw new Error('Governed twin response header does not match its projection digest.');
    this.envelope = envelope;
    this.states = new Map(envelope.stateRecords.map((state) => [state.entityId, state]));
    this.events = new Map(envelope.snapshot.events.map((event) => [event.id, event]));
    return envelope.snapshot;
  }

  stateAt(entityId: EntityId, t: Timestamp): EntityState {
    if (!this.envelope) throw new Error('Governed twin projection is not loaded.');
    const id = identifier(entityId, 'entityId');
    const state = this.states.get(id);
    if (!state) throw new Error(`Governed twin projection has no declared state for ${id}.`);
    const at = instant(t);
    const range = this.envelope.snapshot.timeRange;
    if (at < instant(range.start) || at > instant(range.end)) throw new Error('Time outside governed projection range.');
    const activeEventIds = [...this.events.values()]
      .filter((event) => event.affects.includes(id) && instant(event.start) <= at && (event.end === undefined || at < instant(event.end)))
      .map((event) => event.id)
      .sort();
    return validatedState({ ...state, t, activeEventIds }, id, t, this.events);
  }

  governedEvidence(): GovernedTwinOverlay | null {
    return this.envelope?.governedOverlay
      ? deepFreeze(structuredClone(this.envelope.governedOverlay))
      : null;
  }

  projectionAuthority(): 'UNADMITTED' {
    if (!this.envelope) throw new Error('Governed twin projection is not loaded.');
    return this.envelope.authority;
  }
}

async function accessToken(provider: PlatformAccessTokenProvider): Promise<string> {
  let value: unknown;
  try {
    value = await provider();
  } catch {
    throw new Error('Platform access-token acquisition failed.');
  }
  if (typeof value !== 'string' || value.length < 8 || value.length > 16 * 1024 || value.trim() !== value || !/^[\x21-\x7e]+$/.test(value) || /^Bearer\s/i.test(value)) {
    throw new Error('Platform access-token provider returned an invalid token.');
  }
  return value;
}

async function validatedEnvelope(input: unknown, tenantId: string, projectionId: string): Promise<ProjectionEnvelope> {
  if (!plain(input)) throw new Error('Governed twin response must be an object.');
  finiteJson(input);
  if (input.contract !== 'twin.world-projection.v1' || input.tenantId !== tenantId || input.projectionId !== projectionId) throw new Error('Governed twin response identity does not match the request.');
  if (!digest(input.sourceDigest) || !digest(input.projectionDigest)) throw new Error('Governed twin response requires source and projection digests.');
  instant(String(input.generatedAt));
  if (input.authority !== 'UNADMITTED') throw new Error('Governed twin response has an invalid authority label.');
  if (input.stateMode !== 'held-constant' || !Array.isArray(input.stateRecords)) throw new Error('Governed twin response needs declared held-constant state records.');
  const { projectionDigest, ...base } = input;
  if (await sha256(canonical(base)) !== projectionDigest) throw new Error('Governed twin response failed its projection digest contract.');
  const snapshot = validatedSnapshot(input.snapshot);
  if (canonical(input.spatialReference) !== canonical(snapshot.meta.spatialReference)) throw new Error('Governed twin spatial reference differs from its snapshot.');
  const entityIds = new Set([...snapshot.nodes, ...snapshot.routes, ...snapshot.flows].map((record) => record.id));
  const seen = new Set<string>();
  const stateRecords = input.stateRecords.map((value) => {
    if (!plain(value)) throw new Error('Governed twin state must be an object.');
    const entityId = identifier(value.entityId, 'state.entityId');
    if (!entityIds.has(entityId) || seen.has(entityId)) throw new Error('Governed twin state identity is missing or duplicated.');
    seen.add(entityId);
    const utilization = fraction(value.utilization, 'state.utilization');
    const congestion = fraction(value.congestion, 'state.congestion');
    const statuses: LifecycleStatus[] = ['active', 'inactive', 'planned', 'degraded', 'disrupted', 'unknown'];
    if (!statuses.includes(value.status as LifecycleStatus)) throw new Error('Governed twin state has an invalid status.');
    return { entityId, utilization, congestion, status: value.status as LifecycleStatus };
  });
  for (const id of entityIds) if (!seen.has(id)) throw new Error(`Governed twin state is missing ${id}.`);
  const governedOverlay = input.governedOverlay === undefined ? undefined : await validatedGovernedOverlay(input.governedOverlay, tenantId);
  return Object.freeze({ ...input, snapshot, stateRecords, ...(governedOverlay ? { governedOverlay } : {}) }) as ProjectionEnvelope;
}

async function validatedGovernedOverlay(input: unknown, tenantId: string): Promise<GovernedTwinOverlay> {
  if (!plain(input) || input.contract !== 'twin.governed-overlay.v1' || input.tenantId !== tenantId || input.standing !== 'UNADMITTED' || input.authoritative !== false || !digest(input.overlayDigest)) {
    throw new Error('Governed twin evidence has an invalid identity, authority, or digest.');
  }
  if (!Array.isArray(input.graphRetrievals) || input.graphRetrievals.length > 8 || !Array.isArray(input.settlements) || input.settlements.length > 100 || input.graphRetrievals.length + input.settlements.length === 0) {
    throw new Error('Governed twin evidence exceeds or misses its collection bounds.');
  }
  let nodeCount = 0; let edgeCount = 0; const sourceIds: string[] = [];
  for (const rawRetrieval of input.graphRetrievals) {
    if (!plain(rawRetrieval) || rawRetrieval.contract !== 'governed-system-graph.retrieval.v1' || !prefixedDigest(rawRetrieval.graphDigest) || rawRetrieval.standing !== 'UNADMITTED' || rawRetrieval.authoritative !== false
      || !Array.isArray(rawRetrieval.nodes) || !Array.isArray(rawRetrieval.edges) || !plain(rawRetrieval.query) || !plain(rawRetrieval.depthByNode) || typeof rawRetrieval.truncated !== 'boolean') {
      throw new Error('Governed twin graph retrieval is invalid.');
    }
    const query = rawRetrieval.query;
    if (!strings(query.seedNodeIds) || query.seedNodeIds.length < 1 || new Set(query.seedNodeIds).size !== query.seedNodeIds.length
      || !['incoming', 'outgoing', 'both'].includes(String(query.direction))
      || !integer(query.maxDepth, 0, 8) || !integer(query.maxNodes, 1, 1000)
      || query.seedNodeIds.length > Number(query.maxNodes)
      || (query.edgeKinds !== undefined && (!Array.isArray(query.edgeKinds) || query.edgeKinds.some((kind) => !EDGE_KINDS.includes(kind as GovernedGraphEdge['kind']))))) {
      throw new Error('Governed twin graph query is invalid.');
    }
    const nodes = new Set<string>();
    for (const value of rawRetrieval.nodes) {
      if (!plain(value) || !boundedIdentifier(value.id) || nodes.has(value.id) || value.tenantId !== tenantId || !NODE_KINDS.includes(String(value.kind))
        || !prefixedDigest(value.contentDigest) || !strings(value.sourceObservationIds) || typeof value.partial !== 'boolean' || !plain(value.attributes)) {
        throw new Error('Governed twin graph node is invalid or crosses the tenant boundary.');
      }
      finiteJson(value.attributes); nodes.add(value.id); sourceIds.push(...value.sourceObservationIds);
    }
    if (query.seedNodeIds.some((id) => !nodes.has(id))) throw new Error('Governed twin graph seed is not present in its retrieval.');
    const edgeIds = new Set<string>();
    for (const value of rawRetrieval.edges) {
      if (!plain(value) || !boundedIdentifier(value.id) || edgeIds.has(value.id) || value.tenantId !== tenantId || !EDGE_KINDS.includes(value.kind as GovernedGraphEdge['kind'])
        || !boundedIdentifier(value.from) || !boundedIdentifier(value.to) || !nodes.has(value.from) || !nodes.has(value.to)
        || !strings(value.sourceObservationIds) || !plain(value.attributes)) throw new Error('Governed twin graph edge is invalid or crosses the tenant boundary.');
      edgeIds.add(value.id); finiteJson(value.attributes); sourceIds.push(...value.sourceObservationIds);
    }
    if (Object.keys(rawRetrieval.depthByNode).length !== nodes.size) throw new Error('Governed twin graph depths do not cover the retrieval.');
    for (const [id, depth] of Object.entries(rawRetrieval.depthByNode)) if (!nodes.has(id) || !integer(depth, 0, Number(query.maxDepth))) throw new Error('Governed twin graph depth is invalid.');
    nodeCount += rawRetrieval.nodes.length; edgeCount += rawRetrieval.edges.length;
  }
  if (nodeCount > 2000 || edgeCount > 5000) throw new Error('Governed twin graph exceeds its aggregate bounds.');
  let observationCount = 0;
  for (const rawSettlement of input.settlements) {
    if (!plain(rawSettlement) || rawSettlement.tenantId !== tenantId || !boundedIdentifier(rawSettlement.decisionId) || !SETTLEMENT_STAGES.includes(String(rawSettlement.stage))
      || !strings(rawSettlement.recordedObservationIds) || new Set(rawSettlement.recordedObservationIds).size !== rawSettlement.recordedObservationIds.length
      || !strings(rawSettlement.absentMetrics) || !Array.isArray(rawSettlement.observations)) throw new Error('Governed twin settlement summary is invalid.');
    const observationIds: string[] = []; const absent: string[] = [];
    for (const observation of rawSettlement.observations) {
      if (!plain(observation) || !boundedIdentifier(observation.id) || observation.subject !== rawSettlement.decisionId || typeof observation.predicate !== 'string' || !observation.predicate.startsWith('decision.operational.')
        || !['present', 'missing'].includes(String(observation.presence))
        || (observation.presence === 'missing' ? observation.value !== null : observation.value === null)
        || (typeof observation.value !== 'string' && typeof observation.value !== 'number' && observation.value !== null)
        || (typeof observation.value === 'number' && !Number.isFinite(observation.value)) || (observation.unit !== null && typeof observation.unit !== 'string')
        || !digest(observation.digest) || !strings(observation.sourceIds) || observation.sourceIds.length === 0 || !strings(observation.conflictsWith) || !strings(observation.assumptions)
        || (observation.observationTime === null) !== (observation.observationScale === null)
        || (observation.observationTime !== null && (typeof observation.observationTime !== 'string' || !validInstant(observation.observationTime) || !TIME_SCALES.includes(String(observation.observationScale))))
        || (observation.receiptTime !== null && (typeof observation.receiptTime !== 'string' || !validInstant(observation.receiptTime)))
        || (observation.uncertainty !== null && typeof observation.uncertainty !== 'string') || (observation.sourceKind !== null && typeof observation.sourceKind !== 'string')
        || !validProducer(observation.producer) || !validCoverage(observation.coverage)) throw new Error('Governed twin settlement observation is invalid.');
      if (observation.observationInterval !== null && !validInterval(observation.observationInterval)) throw new Error('Governed twin settlement interval is invalid.');
      observationIds.push(observation.id); sourceIds.push(...observation.sourceIds);
      if (observation.presence === 'missing') absent.push(observation.predicate.slice('decision.operational.'.length));
    }
    if (canonical(observationIds) !== canonical(rawSettlement.recordedObservationIds) || canonical(absent) !== canonical(rawSettlement.absentMetrics)) throw new Error('Governed twin settlement membership is inconsistent.');
    observationCount += rawSettlement.observations.length;
  }
  if (observationCount > 500) throw new Error('Governed twin settlements exceed their observation bound.');
  const expectedSources = [...new Set(sourceIds)].sort();
  if (!strings(input.sourceObservationIds) || canonical(input.sourceObservationIds) !== canonical(expectedSources)) throw new Error('Governed twin evidence lineage is inconsistent.');
  const { overlayDigest, ...base } = input;
  if (await sha256(canonical(base)) !== overlayDigest) throw new Error('Governed twin evidence failed its digest contract.');
  if (new TextEncoder().encode(canonical(input)).byteLength > 2 * 1024 * 1024) throw new Error('Governed twin evidence exceeds the response limit.');
  return deepFreeze(structuredClone(input)) as unknown as GovernedTwinOverlay;
}

function endpointUrl(endpoint: string, projectionId: string): string {
  const browserOrigin = typeof location === 'undefined' ? null : location.origin;
  const base = browserOrigin ?? 'http://localhost';
  const url = new URL(endpoint, base);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('Governed twin endpoint must use HTTPS outside local development.');
  if (browserOrigin !== null && url.origin !== browserOrigin) throw new Error('Governed twin endpoint must be same-origin so access tokens cannot cross the deployment boundary.');
  url.searchParams.set('projectionId', projectionId);
  return url.toString();
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}
function bounded(value: string, name: string): void {
  if (!/^[a-z0-9][a-z0-9_.-]{1,127}$/i.test(value)) throw new Error(`${name} is invalid.`);
}
function digest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function prefixedDigest(value: unknown): value is string { return typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value); }
function boundedIdentifier(value: unknown): value is string { return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 256; }
function strings(value: unknown): value is string[] { return Array.isArray(value) && value.every(boundedIdentifier); }
function integer(value: unknown, minimum: number, maximum: number): boolean { return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum; }
function validCoverage(value: unknown): boolean {
  return plain(value) && ['complete', 'partial', 'unknown'].includes(String(value.status)) && strings(value.observed) && strings(value.missing)
    && (value.note === null || typeof value.note === 'string') && !(value.status === 'complete' && value.missing.length > 0);
}
function validInterval(value: unknown): boolean {
  if (!plain(value) || typeof value.start !== 'string' || typeof value.end !== 'string' || typeof value.scale !== 'string') return false;
  const start = Date.parse(value.start), end = Date.parse(value.end);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start && TIME_SCALES.includes(value.scale);
}
function validProducer(value: unknown): boolean {
  return value === null || (plain(value) && boundedIdentifier(value.tool) && boundedIdentifier(value.version)
    && (value.library === null || typeof value.library === 'string') && (value.libraryVersion === null || typeof value.libraryVersion === 'string'));
}
function validInstant(value: string): boolean { return Number.isFinite(Date.parse(value)); }
function finiteJson(value: unknown, depth = 0, budget = { values: 0 }, ancestors = new Set<object>()): void {
  budget.values += 1;
  if (budget.values > 500_000 || depth > 32) throw new Error('Governed twin evidence exceeds its structural boundary.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Governed twin evidence contains a non-finite number.');
  if (typeof value === 'string' && value.length > 4096) throw new Error('Governed twin evidence contains oversized text.');
  if (!value || typeof value !== 'object') return;
  if (ancestors.has(value)) throw new Error('Governed twin evidence must be acyclic.');
  ancestors.add(value);
  if (Array.isArray(value)) {
    if (value.length > 100_000) throw new Error('Governed twin evidence contains an oversized collection.');
    for (const item of value) finiteJson(item, depth + 1, budget, ancestors);
  } else {
    if (!plain(value) || Object.keys(value).length > 100_000) throw new Error('Governed twin evidence contains an invalid object.');
    for (const item of Object.values(value)) finiteJson(item, depth + 1, budget, ancestors);
  }
  ancestors.delete(value);
}
function fraction(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${name} must be between zero and one.`);
  return value;
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}
async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((item) => item.toString(16).padStart(2, '0')).join('');
}

async function boundedResponseText(response: Response, maximumBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      bytes += value.byteLength;
      if (bytes > maximumBytes) {
        await reader.cancel('response limit exceeded');
        throw new Error('Governed twin projection exceeds the response limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal: true }).decode(body);
}
