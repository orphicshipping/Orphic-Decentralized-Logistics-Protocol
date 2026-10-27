import type { EntityId, EntityState, LifecycleStatus, Timestamp, WorldEvent, WorldSnapshot } from '../contracts.ts';
import type { SpatialDataProvider } from '../provider.ts';
import { identifier, instant, validatedSnapshot, validatedState } from '../validation.ts';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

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
  authority: 'UNADMITTED' | 'ACCEPTED_PROJECTION';
  stateMode: 'held-constant';
  spatialReference: WorldSnapshot['meta']['spatialReference'];
  snapshot: WorldSnapshot;
  stateRecords: StateRecord[];
};

export type GovernedPlatformProviderConfig = {
  endpoint: string;
  tenantId: string;
  projectionId: string;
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
    this.config = config;
    this.id = `platform:${config.tenantId}:${config.projectionId}`;
  }

  async load(): Promise<WorldSnapshot> {
    const url = endpointUrl(this.config.endpoint, this.config.projectionId);
    const response = await (this.config.fetcher ?? fetch)(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        accept: 'application/json',
        'x-tenant-id': this.config.tenantId,
        'x-read-purpose': 'twin-inspection',
      },
    });
    if (!response.ok) throw new Error(`Governed twin projection refused with HTTP ${response.status}.`);
    const length = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new Error('Governed twin projection exceeds the response limit.');
    const source = await response.text();
    if (new TextEncoder().encode(source).byteLength > MAX_RESPONSE_BYTES) throw new Error('Governed twin projection exceeds the response limit.');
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
}

async function validatedEnvelope(input: unknown, tenantId: string, projectionId: string): Promise<ProjectionEnvelope> {
  if (!plain(input)) throw new Error('Governed twin response must be an object.');
  if (input.contract !== 'twin.world-projection.v1' || input.tenantId !== tenantId || input.projectionId !== projectionId) throw new Error('Governed twin response identity does not match the request.');
  if (!digest(input.sourceDigest) || !digest(input.projectionDigest)) throw new Error('Governed twin response requires source and projection digests.');
  instant(String(input.generatedAt));
  if (input.authority !== 'UNADMITTED' && input.authority !== 'ACCEPTED_PROJECTION') throw new Error('Governed twin response has an invalid authority label.');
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
  return Object.freeze({ ...input, snapshot, stateRecords }) as ProjectionEnvelope;
}

function endpointUrl(endpoint: string, projectionId: string): string {
  const base = typeof location === 'undefined' ? 'http://localhost' : location.origin;
  const url = new URL(endpoint, base);
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('Governed twin endpoint must use HTTPS outside local development.');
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
