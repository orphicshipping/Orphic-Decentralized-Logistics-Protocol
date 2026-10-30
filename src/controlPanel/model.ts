import { identifier, parseBoundedJson, record, requireValue } from '../instrumentWorkbench/model.ts';
import type { Json, JsonRecord } from '../instrumentWorkbench/types';

export const VIEWS = ['overview', 'twin', 'world', 'scene', 'instruments', 'industrial', 'state', 'packages', 'review', 'operations'] as const;
export type View = typeof VIEWS[number];
export const WRITE_TARGETS = ['state', 'package', 'review', 'shadow', 'observation', 'disposition', 'alerts', 'compute', 'replay', 'acquire', 'acquisition', 'workflow', 'read', 'review-read', 'mcp'] as const;
export type WriteTarget = typeof WRITE_TARGETS[number];
const PATHS: Record<WriteTarget, string> = { state: '/api/pilot/state', package: '/api/pilot/packages', review: '/api/pilot/review', shadow: '/api/pilot/shadow', observation: '/api/pilot/observations', disposition: '/api/pilot/observations', alerts: '/api/pilot/alerts', compute: '/api/pilot/compute', replay: '/api/pilot/replay', acquire: '/api/pilot/acquire', acquisition: '/api/pilot/acquisition', workflow: '/api/pilot/workflows', read: '/api/pilot/read', 'review-read': '/api/pilot/review/read', mcp: '/api/pilot/mcp' };
export type ControlRequest = { path: string; method: 'GET' | 'POST'; purpose: string | null; effect: 'inspect' | 'change' | 'release'; body?: JsonRecord };
export type Command =
  | { kind: 'help' | 'clear' | 'health' }
  | { kind: 'open'; view: View }
  | { kind: 'catalog'; filter: string }
  | { kind: 'method'; id: string }
  | { kind: 'stage'; target: WriteTarget }
  | { kind: 'request'; request: ControlRequest }
  | { kind: 'twin'; text: string }
  | { kind: 'scene'; text: string };

export const COMMAND_HELP = `help                         Show this reference
open <workspace>             overview · twin · world · scene · instruments · industrial · state · packages · review · operations
catalog [filter]              Inspect the authenticated method catalog
method <operation-id>         Inspect a loaded method and open its workbench
status <job-id>               Read retained run status
result <job-id>               Inspect a retained result; never replay it
observation <id> <sha256:digest>   Inspect one exact retained observation
workflow <plan-id>            Inspect an installed closed workflow definition and recent run history
workflow-run <plan-id> <run-id>   Inspect durable child steps and failure/result occurrences
acquisition <plan-id>         Inspect acquisition control, runs and installed checkpoints
state <entity> <validAt> <knownAt>   Reconstruct state at two explicit UTC instants
package <id> <version>        Inspect immutable package metadata
delivery <grant> <delivery-id> <purpose>   Review a package release before retrieval
correction <id>               Inspect a proposed correction and notice closure
notice <correction> <delivery>   Inspect your exact recipient notice
reviews <action-sha256>       Inspect current exact-action reviews
stage <target>                Preview the JSON editor request; confirmation sends it
                             targets: state · package · review · shadow · observation · disposition · alerts · compute · replay · acquire · acquisition · workflow · read · review-read · mcp
twin <command>               Existing geographic search, layers, time and routes
scene <command>              Existing bounded scene-workspace command grammar
health                       Inspect gateway dependency readiness
clear                        Clear this terminal session's displayed results

This is a bounded application command interface. Server roles, source custody and review gates still apply.`;

export function isView(value: string): value is View { return (VIEWS as readonly string[]).includes(value); }
function digest(value: string): string { requireValue(/^[a-f0-9]{64}$/i.test(value), 'Use a SHA-256 action digest with 64 hexadecimal characters.'); return value.toLowerCase(); }
function instant(value: string): string {
  requireValue(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)), 'Use an explicit UTC instant, for example 2026-10-27T12:00:00.000Z.');
  requireValue(new Date(value).toISOString() === value.replace(/Z$/, value.includes('.') ? 'Z' : '.000Z'), 'UTC date or time is invalid.');
  return value;
}
function query(path: string, params: Record<string, string>, purpose: string, effect: ControlRequest['effect'] = 'inspect'): Command {
  return { kind: 'request', request: { path: `${path}?${new URLSearchParams(params)}`, method: 'GET', purpose, effect } };
}
function exact(parts: string[], count: number): void { requireValue(parts.length === count, 'Command arguments do not match the help reference.'); }
export function parseCommand(raw: string): Command {
  requireValue(typeof raw === 'string' && raw.length <= 2048 && !/[\u0000-\u001f\u007f]/.test(raw), 'Enter one bounded command without control characters.');
  const text = raw.trim(), parts = text.split(/\s+/), verb = parts[0].toLowerCase();
  if (!text || verb === 'help' || verb === '?') { exact(parts, 1); return { kind: 'help' }; }
  if (verb === 'clear' || verb === 'health') { exact(parts, 1); return { kind: verb }; }
  if (verb === 'open') { exact(parts, 2); const view = parts[1].toLowerCase(); requireValue(isView(view), 'Unknown workspace. Use help to see available views.'); return { kind: 'open', view }; }
  if (verb === 'catalog') return { kind: 'catalog', filter: parts.slice(1).join(' ').slice(0, 256) };
  if (verb === 'method') { exact(parts, 2); return { kind: 'method', id: identifier(parts[1]) }; }
  if (verb === 'stage') { exact(parts, 2); const target = parts[1].toLowerCase(); requireValue((WRITE_TARGETS as readonly string[]).includes(target), 'Unknown request target.'); return { kind: 'stage', target: target as WriteTarget }; }
  if (verb === 'status' || verb === 'result') { exact(parts, 2); return query('/api/pilot/compute', { jobId: identifier(parts[1]), include: verb === 'status' ? 'status' : 'result' }, verb === 'status' ? 'compute-status' : 'compute-result-inspection'); }
  if (verb === 'observation') { exact(parts,3); requireValue(/^sha256:[a-f0-9]{64}$/.test(parts[2]),'Use the exact retained sha256: observation digest.'); return query('/api/pilot/observations',{observationId:identifier(parts[1]),observationDigest:parts[2]},'observation-inspection'); }
  if (verb === 'workflow') { exact(parts, 2); return query('/api/pilot/workflows', { planId: identifier(parts[1]) }, 'workflow-inspection'); }
  if (verb === 'workflow-run') { exact(parts, 3); return query('/api/pilot/workflows', { planId: identifier(parts[1]), runId: identifier(parts[2]) }, 'workflow-inspection'); }
  if (verb === 'acquisition') { exact(parts, 2); return query('/api/pilot/acquisition', { planId: identifier(parts[1]) }, 'acquisition-status-inspection'); }
  if (verb === 'state') { exact(parts, 4); return query('/api/pilot/state', { entityId: identifier(parts[1]), validAt: instant(parts[2]), knownAt: instant(parts[3]) }, 'temporal-state-inspection'); }
  if (verb === 'package') { exact(parts, 3); return query('/api/pilot/packages', { mode: 'manifest', packageId: identifier(parts[1]), version: identifier(parts[2]) }, 'package-management'); }
  if (verb === 'delivery') { exact(parts, 4); return query('/api/pilot/packages', { mode: 'delivery', grantId: identifier(parts[1]), deliveryId: identifier(parts[2]) }, identifier(parts[3]), 'release'); }
  if (verb === 'correction') { exact(parts, 2); return query('/api/pilot/packages', { mode: 'correction', correctionId: identifier(parts[1]) }, 'package-correction-inspection'); }
  if (verb === 'notice') { exact(parts, 3); return query('/api/pilot/packages', { mode: 'notice', correctionId: identifier(parts[1]), deliveryId: identifier(parts[2]) }, 'package-correction-notice'); }
  if (verb === 'reviews') { exact(parts, 2); return query('/api/pilot/review', { actionDigest: digest(parts[1]) }, 'review-action-status'); }
  if (verb === 'twin' || verb === 'scene') { requireValue(parts.length > 1, 'Supply an existing workspace command.'); return { kind: verb, text: parts.slice(1).join(' ') }; }
  throw new Error('Unknown command. Use help; shell commands, SQL and arbitrary URLs are not accepted.');
}

export function stageRequest(target: WriteTarget, raw: string, tenantId: string): ControlRequest {
  identifier(tenantId); requireValue(Object.hasOwn(PATHS, target), 'Unknown request target.');
  const maximum = (target === 'acquire' || target === 'acquisition') ? 128 * 1024 : target === 'state' ? 32 * 1024 : target === 'alerts' ? 16 * 1024 : 64 * 1024;
  const body = record(parseBoundedJson(raw, maximum));
  if (target === 'disposition') requireValue(body.contract === 'pilot.shipment-exception-disposition.request.v1', 'Choose the exact shipment-exception disposition contract.');
  for (const value of [body, body.payload, body.observation]) {
    if (value && typeof value === 'object' && !Array.isArray(value)) requireValue(value.tenantId === undefined || value.tenantId === tenantId, 'The request belongs to a different tenant.');
  }
  const purpose = target === 'mcp' ? 'read-surface:mcp' : target === 'read' || target === 'review-read' ? surfacePurpose(body.surface) : null;
  return { path: PATHS[target], method: 'POST', purpose, effect: 'change', body: structuredClone(body) };
}

function surfacePurpose(value: unknown): string {
  requireValue(typeof value === 'string' && ['ui','export','dossier','graph','object','mcp'].includes(value), 'Choose an explicit supported read surface.');
  return `read-surface:${value}`;
}

/** Export selectors are reconstructed from the original inspection. Cached
 * payload bytes and caller-provided object paths are never uploaded as evidence. */
export function freshExportRequest(request: ControlRequest): ControlRequest | null {
  let source: JsonRecord, reviewer = false;
  if (request.method === 'POST' && ['/api/pilot/read','/api/pilot/review/read'].includes(request.path) && request.body?.source) {
    source = structuredClone(record(request.body.source)); reviewer = request.path === '/api/pilot/review/read';
  } else if (request.method === 'GET') {
    const url = new URL(request.path,'https://local.invalid'), q = url.searchParams;
    const selected = (key: string) => { const value = q.get(key); requireValue(value !== null, 'The original inspection has incomplete scope.'); return value; };
    if (url.pathname === '/api/pilot/instruments') source = { kind:'catalog' };
    else if (url.pathname === '/api/pilot/observations') source = { kind:'observation',observationId:selected('observationId'),observationDigest:selected('observationDigest') };
    else if (url.pathname === '/api/pilot/compute') source = { kind:'compute',jobId:selected('jobId'),include:q.get('include') || 'status' };
    else if (url.pathname === '/api/pilot/workflows') source = q.has('runId') ? { kind:'workflow',mode:'run',planId:selected('planId'),runId:selected('runId') } : { kind:'workflow',mode:'plan',planId:selected('planId') };
    else if (url.pathname === '/api/pilot/acquisition') source = { kind:'acquisition',planId:selected('planId') };
    else if (url.pathname === '/api/pilot/state') source = { kind:'state',entityId:selected('entityId'),validAt:selected('validAt'),knownAt:selected('knownAt') };
    else if (url.pathname === '/api/pilot/twin') source = { kind:'twin',projectionId:selected('projectionId') };
    else if (url.pathname === '/api/pilot/review') { source = { kind:'review',actionDigest:selected('actionDigest') }; reviewer = true; }
    else if (url.pathname === '/api/pilot/packages') {
      source = { kind:'package',mode:selected('mode') };
      const fields: Record<string,string[]> = { manifest:['packageId','version'],delivery:['grantId','deliveryId'],correction:['correctionId'],notice:['correctionId','deliveryId'] };
      const mode = selected('mode'); if (!Object.hasOwn(fields,mode)) return null;
      for (const key of fields[mode]) source[key] = selected(key);
      if (mode === 'delivery') { requireValue(request.purpose, 'The original grant purpose is required.'); source.purpose = request.purpose; }
    } else return null;
  } else return null;
  return { path: reviewer ? '/api/pilot/review/read' : '/api/pilot/read', method:'POST',purpose:'read-surface:export',effect:'change',body:{surface:'export',source} };
}

/** One immutable tenant generation per asynchronous operation; it also covers A→B→A switches. */
export class WorkspaceSession {
  private generation = 0;
  private tenant = '';
  private controller = new AbortController();
  change(tenant: string): void { this.controller.abort(); this.controller = new AbortController(); this.tenant = tenant; this.generation++; }
  capture(): { tenantId: string; signal: AbortSignal; assertCurrent: () => void } {
    const generation = this.generation, tenantId = identifier(this.tenant);
    return { tenantId, signal: this.controller.signal, assertCurrent: () => { requireValue(generation === this.generation && tenantId === this.tenant, 'Tenant changed. The old response was discarded; a write already sent may still exist under the original tenant.'); } };
  }
}

export function framePath(view: View): string | null {
  return ({ twin: 'twin.html', world: 'twin.html', scene: 'scene.html', instruments: 'instrument-workbench.html', industrial: 'industrial.html' } as Partial<Record<View, string>>)[view] ?? null;
}
