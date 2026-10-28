import { requestProfile } from './request-profile.ts';
import type { AcquisitionDraft, Catalog, ComputeDraft, FacilityPreview, FacilityProjectionView, Inspection, InstrumentSpec, Json, JsonRecord, LoadedSource, NoaaRequestContext, NumericView, SourceReceipt, TracePoint, RequestProfile } from './types';

export const JSON_LIMITS = { bytes: 1_048_576, nodes: 20_000, depth: 24, array: 4096 } as const;
export const ACQUISITION_MAX_BYTES = 40 * 1024;
/** Decode exactly once without BOM stripping or replacement of invalid UTF-8. */
export function decodeAcquisitionDocument(bytes: Uint8Array): string {
  requireValue(bytes.byteLength <= ACQUISITION_MAX_BYTES, 'Source document exceeds the 40 KiB acquisition limit.');
  return new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(bytes);
}
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
const HASH = /^(?:sha256:)?[a-f0-9]{64}$/i;
export function requireValue(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
export function record(value: unknown): JsonRecord { requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object.'); return value as JsonRecord; }
export function identifier(value: unknown): string { requireValue(typeof value === 'string' && ID.test(value), 'Enter a bounded identifier using letters, numbers, dots, colons, underscores or hyphens.'); return value; }
function hash(value: unknown): value is string { return typeof value === 'string' && HASH.test(value); }
function stringList(value: unknown): value is string[] { return Array.isArray(value) && value.length <= 512 && value.every(item => typeof item === 'string' && ID.test(item)) && new Set(value).size === value.length; }
/** Output labels are opaque display data, never job/source selectors, paths or commands.
 * Match normalizeComputeOutputIds: at most 512 UTF-16 units, trimmed, C0/DEL-free. */
function opaqueOutputIds(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > 1000) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || item.length < 1 || item.length > 512 || item.trim() !== item || /[\u0000-\u001f\u007f]/.test(item) || ids.has(item)) return false;
    ids.add(item);
  }
  return true;
}

/** Bounded JSON reader that rejects duplicate members and ambiguous numeric input before rendering. */
export function parseBoundedJson(source: string, maximumBytes: number = JSON_LIMITS.bytes, profile?: { nodes?: number; array?: number; string?: number }): Json {
  requireValue(new TextEncoder().encode(source).length <= maximumBytes, 'JSON exceeds the bounded import size.');
  const limits = { nodes: profile?.nodes ?? JSON_LIMITS.nodes, array: profile?.array ?? JSON_LIMITS.array, string: profile?.string ?? 65_536 };
  requireValue(Object.values(limits).every(value => Number.isSafeInteger(value) && value > 0 && value <= 5 * 1024 * 1024), 'Invalid JSON inspection profile.');
  let index = 0, nodes = 0;
  const ws = () => { while (/[\t\n\r ]/.test(source[index] ?? '') && index < source.length) index++; };
  const string = (): string => {
    const start = index; requireValue(source[index++] === '"', 'Expected a JSON string.');
    let closed = false;
    while (index < source.length) { const c = source[index++]; if (c === '\\') { index++; continue; } if (c === '"') { closed = true; break; } }
    requireValue(closed, 'Unterminated JSON string.'); const value = JSON.parse(source.slice(start, index));
    requireValue(typeof value === 'string' && value.length <= limits.string, 'JSON text field exceeds the display bound.'); return value;
  };
  const value = (depth: number): Json => {
    requireValue(++nodes <= limits.nodes && depth <= JSON_LIMITS.depth, 'JSON exceeds structural limits.'); ws();
    if (source[index] === '"') return string();
    if (source[index] === '{') {
      index++; ws(); const out: JsonRecord = Object.create(null), seen = new Set<string>();
      if (source[index] === '}') { index++; return out; }
      while (index < source.length) {
        ws(); const key = string(); requireValue(!seen.has(key), `Duplicate JSON member: ${key.slice(0,80)}`); seen.add(key); ws();
        requireValue(source[index++] === ':', 'Expected a JSON member separator.'); out[key] = value(depth + 1); ws();
        const next = source[index++]; if (next === '}') return out; requireValue(next === ',', 'Expected an object separator.');
      }
      throw new Error('Unterminated JSON object.');
    }
    if (source[index] === '[') {
      index++; ws(); const out: Json[] = []; if (source[index] === ']') { index++; return out; }
      while (index < source.length) { requireValue(out.length < limits.array, 'JSON collection exceeds the display bound.'); out.push(value(depth + 1)); ws(); const next = source[index++]; if (next === ']') return out; requireValue(next === ',', 'Expected an array separator.'); }
      throw new Error('Unterminated JSON array.');
    }
    for (const [literal, parsed] of [['true', true], ['false', false], ['null', null]] as const) if (source.startsWith(literal, index)) { index += literal.length; return parsed; }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(index));
    requireValue(match, 'Expected a finite JSON value.'); index += match[0].length; const numeric = Number(match[0]);
    requireValue(Number.isFinite(numeric), 'Non-finite JSON number.');
    const mantissa = match[0].split(/[eE]/)[0]; requireValue(numeric !== 0 || !/[1-9]/.test(mantissa), 'Nonzero JSON number underflows binary64.'); return numeric;
  };
  const out = value(0); ws(); requireValue(index === source.length, 'Trailing or malformed JSON.'); return out;
}

export function validateCatalog(input: Json, tenantId: string): Catalog {
  const raw = record(input);
  requireValue(raw.contract === 'instrumentation.local-catalog.v1' && raw.tenantId === tenantId && raw.authority === 'DESCRIPTIVE_MANIFEST' && raw.executionAuthorized === false, 'Catalog identity or authority does not match this tenant.');
  requireValue(Array.isArray(raw.transformations) && raw.transformations.length <= 256 && Array.isArray(raw.systems) && raw.systems.length <= 128, 'Invalid catalog collections.');
  const ids = new Set<string>();
  for (const item of raw.transformations) {
    const spec = record(item); const id = identifier(spec.id); requireValue(!ids.has(id), 'Duplicate transformation identity.'); ids.add(id);
    for (const key of ['version','runtime','inputSchema','outputSchema','entrypoint','network']) requireValue(typeof spec[key] === 'string' && (spec[key] as string).length <= 512, 'Invalid transformation metadata.');
    requireValue(hash(spec.sourceDigest) && spec.outputAdmission === 'UNADMITTED', 'Transformation source binding or admission is invalid.'); record(spec.resources); record(spec.libraries);
    if (spec.requestProfile !== undefined) validateRequestProfile(spec.requestProfile, spec);
  }
  return structuredClone(raw) as unknown as Catalog;
}

export function validateSource(input: Json, tenantId: string): LoadedSource {
  const raw = record(input), envelope = raw.contract === 'pilot.retained-observation.v1';
  if (envelope) requireValue(raw.tenantId === tenantId, 'Imported evidence belongs to another tenant.');
  requireValue(raw.standing === 'UNADMITTED' && raw.authoritative === false, 'Evidence must retain unadmitted standing.');
  const observationId = identifier(raw.observationId);
  requireValue(typeof raw.observationDigest === 'string' && /^sha256:[a-f0-9]{64}$/.test(raw.observationDigest) && raw.objectKey === `observations/by-digest/${raw.observationDigest.slice(7)}.json`, 'Evidence needs the exact digest-addressed retained observation key.');
  if (raw.retainedObjectDigest !== undefined) requireValue(hash(raw.retainedObjectDigest), 'Invalid retained-object digest.');
  const observation = envelope ? record(raw.observation) : null;
  if (observation) requireValue(observation.id === observationId && (observation.tenantId === undefined || observation.tenantId === tenantId), 'Retained observation identity mismatch.');
  const receipt: SourceReceipt = { observationId, observationDigest: raw.observationDigest as string, objectKey: raw.objectKey, standing: 'UNADMITTED', authoritative: false };
  if (typeof raw.retainedObjectDigest === 'string') receipt.retainedObjectDigest = raw.retainedObjectDigest;
  if (typeof raw.auditEventHash === 'string' && hash(raw.auditEventHash)) receipt.auditEventHash = raw.auditEventHash;
  return { receipt, observation: observation ? structuredClone(observation) : null, origin: 'imported', selected: true };
}

export function validateInspection(input: Json, tenantId: string, custody: Inspection['custody']): Inspection {
  const raw = record(input), job = record(raw.job), transformation = record(job.transformation);
  requireValue(job.contract === 'pilot.governed-compute-job.v1' && job.tenantId === tenantId && job.admission === 'UNADMITTED', 'Execution tenant, contract or admission mismatch.');
  identifier(job.id); identifier(transformation.id); requireValue(typeof transformation.version === 'string' && transformation.version.length <= 128, 'Invalid operation version.');
  requireValue(['queued','leased','retry','succeeded','dead-letter','cancelled'].includes(String(job.state)) && hash(job.inputDigest), 'Invalid execution state or input digest.');
  requireValue(stringList(job.inputObservationIds), 'Invalid execution identity list.');
  const observations = job.outputObservationIds, artifacts = job.outputArtifactIds;
  requireValue(opaqueOutputIds(observations) && opaqueOutputIds(artifacts), 'Invalid execution output identity list.');
  const outputCount = observations.length + artifacts.length;
  requireValue(outputCount <= 1000 && (job.state !== 'succeeded' || outputCount > 0)
    && new Set([...observations, ...artifacts]).size === outputCount, 'Invalid execution output identity union.');
  requireValue(job.outputDigest === null || hash(job.outputDigest), 'Invalid execution output digest.');
  let artifact: Json = null, imageDigest: string | null = null;
  if (raw.result !== undefined) {
    const result = record(raw.result);
    requireValue(job.state === 'succeeded' && result.jobId === job.id && result.contractId === transformation.id && result.contractVersion === transformation.version && result.admission === 'UNADMITTED' && Object.hasOwn(result, 'value'), 'Retained result does not match its execution.');
    requireValue(result.imageDigest === null || hash(result.imageDigest), 'Invalid execution image digest.');
    imageDigest = result.imageDigest as string | null; artifact = result.value;
    if (artifact !== null && typeof artifact === 'object' && !Array.isArray(artifact)) {
      requireValue(artifact.tenantId === undefined || artifact.tenantId === tenantId, 'Artifact tenant mismatch.');
      requireValue(artifact.authoritative === undefined || artifact.authoritative === false, 'Artifact cannot claim authority.');
      requireValue(artifact.standing === undefined || artifact.standing === 'UNADMITTED', 'Artifact admission is invalid.');
    }
  }
  return { job: structuredClone(job) as unknown as Inspection['job'], artifact: structuredClone(artifact), imageDigest, custody: { ...custody } };
}

export function inspectNumeric(value: Json): NumericView {
  const out: NumericView = { scalars: [], matrices: [], tables: [] };
  const visit = (item: Json, path: string, depth: number) => {
    if (depth > 10 || out.scalars.length >= 160) return;
    if (item === null || typeof item !== 'object') { out.scalars.push({ path, value: item === null ? 'Unknown / absent' : String(item), kind: item === null ? 'missing' : typeof item }); return; }
    if (Array.isArray(item)) {
      if (item.length && item.length <= 16 && item.every(row => Array.isArray(row) && row.length > 0 && row.length <= 16 && row.every(v => v === null || typeof v === 'number')) && item.every(row => (row as Json[]).length === (item[0] as Json[]).length)) { out.matrices.push({ path, values: item as (number | null)[][] }); return; }
      if (item.length && item.length <= 256 && item.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))) {
        const rows = item as JsonRecord[]; const columns = [...new Set(rows.flatMap(row => Object.keys(row)))].slice(0, 10);
        out.tables.push({ path, columns, rows: rows.slice(0, 64) }); return;
      }
      item.slice(0, 32).forEach((child, i) => visit(child, `${path}/${i}`, depth + 1)); return;
    }
    for (const [key, child] of Object.entries(item)) visit(child, `${path}/${key}`, depth + 1);
  };
  visit(value, '', 0); return out;
}

/** Recognize only the native derived edge-projection profile; imported markup is never rendered. */
export function facilityProjection(artifact: Json): FacilityPreview | null {
  try {
    if (!previewRecord(artifact) || artifact.contract !== 'facility.render-brief.receipt.v1'
      || typeof artifact.tenantId !== 'string' || !ID.test(artifact.tenantId) || artifact.sourceLinkage !== 'DECLARED_REFERENCES'
      || artifact.standing !== 'UNADMITTED' || artifact.authoritative !== false
      || artifact.measurementSupportEstablished !== false || artifact.executionAuthorized !== false
      || typeof artifact.partial !== 'boolean' || !stringList(artifact.sourceObservationIds)
      || artifact.sourceObservationIds.length === 0 || !previewRecord(artifact.result)) return null;
    const result = artifact.result;
    if (result.projection !== 'ORTHOGRAPHIC_ALL_TRIANGLE_EDGES_NO_OCCLUSION'
      || !previewList(result.views, 1, 3)) return null;
    const views: FacilityProjectionView[] = [], ids = new Set<string>();
    for (const value of result.views) {
      if (!previewRecord(value) || !previewKeys(value, ['id','plane','axes','frame','coordinateUnit','bounds','segments'])) return null;
      const plane = value.plane;
      if (plane !== 'XY' && plane !== 'XZ' && plane !== 'YZ' || value.id !== `view-${plane.toLowerCase()}` || ids.has(String(value.id))) return null;
      ids.add(String(value.id));
      const expectedAxes = plane.toLowerCase().split('');
      if (!previewList(value.axes, 2, 2) || value.axes.some((axis, index) => axis !== expectedAxes[index])
        || typeof value.frame !== 'string' || value.frame.length > 128 || !ID.test(value.frame)
        || !['m','cm','mm','ft'].includes(String(value.coordinateUnit))
        || !previewRecord(value.bounds) || !previewKeys(value.bounds, ['min','max'])
        || !previewPoint(value.bounds.min) || !previewPoint(value.bounds.max)
        || !previewList(value.segments, 1, 4096)) return null;
      const min = value.bounds.min as [number, number], max = value.bounds.max as [number, number];
      if (min.some((number,index)=>number>max[index]) || ![max[0]-min[0], max[1]-min[1]].every(Number.isFinite)) return null;
      const segments: FacilityProjectionView['segments'] = [], edgeIds = new Set<string>();
      for (const item of value.segments) {
        if (!previewRecord(item) || !previewKeys(item, ['id','from','to','sourceFaceIds'])
          || typeof item.id !== 'string' || !ID.test(item.id) || edgeIds.has(item.id)
          || !previewPoint(item.from) || !previewPoint(item.to)
          || !stringList(item.sourceFaceIds) || item.sourceFaceIds.length === 0) return null;
        if ([item.from, item.to].some(point => point.some((number, index) => number < min[index] || number > max[index]))) return null;
        edgeIds.add(item.id);
        segments.push({id:item.id,from:[...item.from],to:[...item.to],sourceFaceIds:[...item.sourceFaceIds]});
      }
      views.push({id:String(value.id), plane, axes:[...expectedAxes] as [string, string],frame:value.frame,
        coordinateUnit:value.coordinateUnit as FacilityProjectionView['coordinateUnit'],bounds:{min:[...min],max:[...max]},segments});
    }
    return {partial:artifact.partial,sourceObservationIds:[...artifact.sourceObservationIds],views};
  } catch { return null; }
}

function previewRecord(value: Json): value is JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.getOwnPropertySymbols(value).length !== 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(descriptor => Object.hasOwn(descriptor, 'value') && descriptor.enumerable);
}
function previewKeys(value: JsonRecord, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function previewList(value: Json, minimum: number, maximum: number): value is Json[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length < minimum || value.length > maximum
    || Object.getOwnPropertySymbols(value).length !== 0 || Object.getOwnPropertyNames(value).length !== value.length+1) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Array.from({length:value.length},(_, index)=>descriptors[String(index)]).every(descriptor => descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable);
}
function previewPoint(value: Json): value is [number, number] {
  return previewList(value, 2, 2) && value.every(number => typeof number === 'number' && Number.isFinite(number) && Math.abs(number) <= 1e9);
}

/** Playback only recognizes an explicitly oscillator-labelled retained result with ordered sample times. */
export function oscillatorTrace(artifact: Json): TracePoint[] {
  if (artifact === null || typeof artifact !== 'object' || Array.isArray(artifact) || artifact.contract !== 'simulation.oscillator.receipt.v1') return [];
  const body = artifact.result && typeof artifact.result === 'object' && !Array.isArray(artifact.result) ? artifact.result : artifact;
  const units = body.units;
  if (!units || typeof units !== 'object' || Array.isArray(units) || units.time !== 's' || !Array.isArray(units.state) || units.state.length !== 2 || units.state[0] !== 'm' || units.state[1] !== 'm/s') return [];
  if (Array.isArray(body.timeSeconds) && Array.isArray(body.q) && Array.isArray(body.v)) {
    const times = body.timeSeconds, q = body.q, v = body.v;
    if (times.length < 2 || times.length > 4096 || q.length !== times.length || v.length !== times.length) return [];
    if (!times.every((t, i) => typeof t === 'number' && Number.isFinite(t) && (!i || t > (times[i-1] as number))) || !q.every(x => typeof x === 'number' && Number.isFinite(x)) || !v.every(x => typeof x === 'number' && Number.isFinite(x))) return [];
    if (!Number.isFinite((times[times.length-1] as number)-(times[0] as number))) return [];
    return times.map((t, i) => ({ timeS: t as number, values: [q[i] as number, v[i] as number] }));
  }
  const rows = body.trace ?? body.samples; if (!Array.isArray(rows) || rows.length < 2 || rows.length > 4096) return [];
  const points: TracePoint[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.timeS !== 'number' || !Number.isFinite(item.timeS)) return [];
    const raw = item.state ?? item.position ?? item.values;
    const values = typeof raw === 'number' ? [raw] : raw;
    if (!Array.isArray(values) || !values.length || values.length > 8 || !values.every(v => typeof v === 'number' && Number.isFinite(v)) || points.length && item.timeS <= points[points.length-1].timeS) return [];
    points.push({ timeS: item.timeS, values: values as number[] });
  }
  if (!Number.isFinite(points[points.length-1].timeS-points[0].timeS) || points.some(point=>point.values.length!==points[0].values.length)) return [];
  return points;
}

export function prepareDraft(spec: InstrumentSpec, payload: Json, tenantId: string, sources: LoadedSource[], idempotencyKey: string, requestObservationId: string): ComputeDraft {
  const input = record(payload), profile = requestProfile(spec); identifier(idempotencyKey); identifier(tenantId);
  if (profile.requiresRequestEvidence) identifier(requestObservationId);
  requireValue(input.tenantId === undefined || input.tenantId === tenantId, 'Request tenant must exactly match the authenticated workspace.');
  if (profile.payloadContract !== null) requireValue(input.contract === profile.payloadContract, 'Request schema must exactly match the selected operation profile.');
  if (profile.kind === 'OPERATIONAL' || profile.kind === 'CATALOG_INPUT') requireValue(input.tenantId === tenantId, 'Request schema and tenant must exactly match the selected operation.');
  if (profile.kind === 'CATALOG_INPUT') record(input.input);
  const sourceIds = draftSourceIds(profile, input), selected = sources.filter(source => source.selected);
  requireValue(selected.length <= 128 && new Set(selected.map(source => source.receipt.observationId)).size === selected.length && (profile.kind === 'SETTLEMENT' || selected.length > 0), 'Select unique retained evidence receipts.');
  requireValue(JSON.stringify(sourceIds) === JSON.stringify(selected.map(source => source.receipt.observationId).sort()), 'Selected receipts must exactly match request source identities.');
  if (profile.requiresRequestEvidence) requireValue(!sourceIds.includes(requestObservationId), 'The request observation must have its own distinct identity.');
  requireValue(new TextEncoder().encode(JSON.stringify(input)).length <= 58 * 1024, 'Request is too large for retained custody.');
  return { contractId: spec.id, contractVersion: spec.version, idempotencyKey, payload: structuredClone(input), requestObservationId, requiresRequestEvidence: profile.requiresRequestEvidence,
    sourceEvidence: selected.map(source => ({ observationId: source.receipt.observationId, observationDigest: source.receipt.observationDigest })) };
}

/** Syntax inspection does not replace source-specific extraction or qualify document claims. */
export function prepareAcquisitionDraft(input: {format: string; sourceId: string; documentJson: string; requestId: string; idempotencyKey: string; sourceReference: string; requestContextJson?: string; expectedUsdot?: string | null}): AcquisitionDraft {
  requireValue(input.format === 'USGS_GEOJSON' || input.format === 'NOAA_WATER_LEVEL' || input.format === 'DOT_SAFER_HTML', 'Select a supported source document format.');
  identifier(input.sourceId); identifier(input.requestId); identifier(input.idempotencyKey);
  requireValue(input.idempotencyKey.length <= 128, 'Acquisition idempotency keys are limited to 128 characters.');
  requireValue(input.sourceId !== input.requestId, 'Source and extraction request need distinct observation identities.');
  requireValue(typeof input.documentJson === 'string' && input.documentJson.length > 0, 'Load or paste a source document.');
  for (let i=0;i<input.documentJson.length;i++) {
    const code=input.documentJson.charCodeAt(i);
    if (code>=0xd800&&code<=0xdbff) { const next=input.documentJson.charCodeAt(++i); requireValue(next>=0xdc00&&next<=0xdfff, 'Raw source text contains an unpaired UTF-16 surrogate.'); }
    else requireValue(code<0xdc00||code>0xdfff, 'Raw source text contains an unpaired UTF-16 surrogate.');
  }
  requireValue(new TextEncoder().encode(input.documentJson).length <= ACQUISITION_MAX_BYTES, 'Source document exceeds the 40 KiB acquisition size limit.');
  if (input.format !== 'DOT_SAFER_HTML') record(parseBoundedJson(input.documentJson, ACQUISITION_MAX_BYTES));
  requireValue(input.sourceReference.length <= 2048 && !/[\u0000-\u001f\u007f]/.test(input.sourceReference), 'The declared source reference must be bounded text without control characters.');
  const draft: AcquisitionDraft = {format: input.format, sourceId: input.sourceId, documentJson: input.documentJson, requestId: input.requestId, idempotencyKey: input.idempotencyKey, sourceReference: input.sourceReference || null};
  requireValue(input.expectedUsdot === undefined || input.format === 'DOT_SAFER_HTML', 'Expected USDOT identity is supported only for SAFER HTML documents.');
  if (input.format === 'DOT_SAFER_HTML') {
    const expected = input.expectedUsdot ?? '';
    requireValue(typeof expected === 'string' && (expected === '' || /^[1-9][0-9]{0,8}$/.test(expected)), 'Expected USDOT must be a canonical positive identifier of one to nine digits, or unknown.');
    draft.expectedUsdot = expected || null;
  }
  if (input.requestContextJson?.trim()) {
    requireValue(input.format === 'NOAA_WATER_LEVEL', 'Request context is supported only for NOAA documents.');
    const raw = record(parseBoundedJson(input.requestContextJson, 4096));
    const fields = ['stationId','datum','units','timeZone','product','window'];
    requireValue(Object.keys(raw).length === fields.length && Object.keys(raw).every(key=>fields.includes(key)), 'NOAA context requires exactly stationId, datum, units, timeZone, product and window; use null for unknown fields.');
    for (const key of ['stationId','datum']) requireValue(raw[key] === null || typeof raw[key] === 'string' && (raw[key] as string).length > 0 && (raw[key] as string).length <= 128 && !/[\u0000-\u001f\u007f]/.test(raw[key] as string), 'NOAA station and datum declarations must be bounded text or null.');
    requireValue(raw.units === null || raw.units === 'metric' || raw.units === 'english', 'NOAA units must be metric, english or null.');
    requireValue(raw.timeZone === null || ['gmt','lst','lst_ldt'].includes(String(raw.timeZone)), 'NOAA timeZone must be gmt, lst, lst_ldt or null.');
    requireValue(raw.product === null || raw.product === 'water_level', 'NOAA product must be water_level or null.');
    if (raw.window !== null) {
      const window = record(raw.window);
      requireValue(Object.keys(window).length === 2 && Object.hasOwn(window,'start') && Object.hasOwn(window,'end') && typeof window.start === 'string' && typeof window.end === 'string' && window.start.length > 0 && window.end.length > 0 && window.start.length <= 128 && window.end.length <= 128 && !/[\u0000-\u001f\u007f]/.test(window.start+window.end), 'NOAA window must contain explicit bounded start/end labels or be null.');
      requireValue(noaaCalendarLabel(window.start) && noaaCalendarLabel(window.end), 'NOAA window labels must be valid YYYY-MM-DD HH:mm calendars in the declared timeZone; no UTC conversion is inferred.');
    }
    draft.requestContext = structuredClone(raw) as unknown as NoaaRequestContext;
  }
  return draft;
}

function noaaCalendarLabel(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(value); if (!match) return false;
  const [year,month,day,hour,minute] = match.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month-1] && hour <= 23 && minute <= 59;
}

export function validateRequestProfile(value: Json, spec: JsonRecord): void {
  const profile = record(value);
  requireValue(Object.keys(profile).length === 4 && profile.contract === 'pilot.compute-request-profile.v1' && ['OPERATIONAL','CATALOG_INPUT','COVARIANCE','AFFINE','GRAPH','SETTLEMENT'].includes(String(profile.kind)), 'Unsupported compute request profile.');
  requireValue(profile.requiresRequestEvidence === (profile.kind === 'OPERATIONAL' || profile.kind === 'CATALOG_INPUT'), 'Invalid request custody profile.');
  const schema = profile.kind === 'CATALOG_INPUT' ? 'pilot.catalog-input.v1' : profile.kind === 'GRAPH' || profile.kind === 'SETTLEMENT' ? null : spec.inputSchema;
  requireValue(profile.payloadContract === schema, 'Request profile schema differs from its declared shape.');
}
export function draftSourceIds(profile: RequestProfile, payload: JsonRecord): string[] {
  if (profile.kind === 'SETTLEMENT') return [];
  const list = (value: Json | undefined): string[] => {
    requireValue(Array.isArray(value) && value.length > 0 && value.length <= 1000, 'Request needs bounded source observation identities.');
    return value.map(identifier);
  };
  let ids: string[];
  if (profile.kind === 'OPERATIONAL' || profile.kind === 'CATALOG_INPUT') {
    ids = list(payload.inputObservationIds);
    requireValue(new Set(ids).size === ids.length, 'Request needs unique inputObservationIds.');
  } else if (profile.kind === 'COVARIANCE') ids = list(record(payload.input).sourceObservationIds);
  else if (profile.kind === 'AFFINE') {
    requireValue(Array.isArray(payload.constraints), 'Affine constraints must be a collection.');
    ids = [...list(record(payload.covariance).sourceObservationIds), ...payload.constraints.flatMap(row => list(record(row).sourceObservationIds))];
  } else {
    const graph = record(payload.graph);
    requireValue(Array.isArray(graph.nodes) && Array.isArray(graph.edges), 'Graph nodes and edges must be collections.');
    ids = [...graph.nodes, ...graph.edges].flatMap(row => list(record(row).sourceObservationIds));
    if (payload.binding !== undefined) ids.push(...list(record(payload.binding).sourceObservationIds));
  }
  return [...new Set(ids)].sort();
}
