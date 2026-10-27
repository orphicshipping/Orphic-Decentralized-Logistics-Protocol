import { identifier, parseBoundedJson, record, requireValue } from '../instrumentWorkbench/model.ts';
import type { Json, JsonRecord } from '../instrumentWorkbench/types';

export const VIEWS = ['overview', 'twin', 'scene', 'instruments', 'industrial', 'state', 'packages', 'review', 'operations'] as const;
export type View = typeof VIEWS[number];
export const WRITE_TARGETS = ['state', 'package', 'review', 'shadow', 'observation', 'compute', 'replay', 'acquire'] as const;
export type WriteTarget = typeof WRITE_TARGETS[number];
const PATHS: Record<WriteTarget, string> = { state: '/api/pilot/state', package: '/api/pilot/packages', review: '/api/pilot/review', shadow: '/api/pilot/shadow', observation: '/api/pilot/observations', compute: '/api/pilot/compute', replay: '/api/pilot/replay', acquire: '/api/pilot/acquire' };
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
open <workspace>             overview · twin · scene · instruments · industrial · state · packages · review · operations
catalog [filter]              Inspect the authenticated method catalog
method <operation-id>         Inspect a loaded method and open its workbench
status <job-id>               Read retained run status
result <job-id>               Inspect a retained result; never replay it
state <entity> <validAt> <knownAt>   Reconstruct state at two explicit UTC instants
package <id> <version>        Inspect immutable package metadata
delivery <grant> <delivery-id> <purpose>   Review a package release before retrieval
correction <id>               Inspect a proposed correction and notice closure
notice <correction> <delivery>   Inspect your exact recipient notice
reviews <action-sha256>       Inspect current exact-action reviews
stage <target>                Preview the JSON editor request; confirmation sends it
                             targets: state · package · review · shadow · observation · compute · replay · acquire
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
  const maximum = target === 'acquire' ? 128 * 1024 : target === 'state' ? 32 * 1024 : 64 * 1024;
  const body = record(parseBoundedJson(raw, maximum));
  for (const value of [body, body.payload, body.observation]) {
    if (value && typeof value === 'object' && !Array.isArray(value)) requireValue(value.tenantId === undefined || value.tenantId === tenantId, 'The request belongs to a different tenant.');
  }
  return { path: PATHS[target], method: 'POST', purpose: null, effect: 'change', body: structuredClone(body) };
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
  return ({ twin: 'twin.html', scene: 'scene.html', instruments: 'instrument-workbench.html', industrial: 'industrial.html' } as Partial<Record<View, string>>)[view] ?? null;
}
