/** Presentation metadata from the fixed local server; not an evidence-admission decision. */
import type {ReviewProjection} from './types.ts';
export type VerificationScope = 'NOT_REPORTED' | 'ARTIFACT_ONLY' | 'RETAINED_BYTES_AND_DIRECT_BINDINGS';
export type NumericState = 'FRESH' | 'STALE' | 'NO_NUMERIC_OBSERVATIONS' | 'CLOCK_ERROR';
export interface DeliveryInspection {
  scope: VerificationScope;
  inspectionDigest: string | null;
  serverFreshness: Exclude<NumericState, 'CLOCK_ERROR'> | null;
  serverObservationAgeMs: number | null;
}
export function numericObservationSummary(data: ReviewProjection) {
  const rows = data.water.samples;
  const numeric = rows.filter(row => row.valueM !== null);
  return {latestRowAt: rows.at(-1)?.time ?? null, latestNumericAt: numeric.at(-1)?.time ?? null,
    rowCount: rows.length, numericCount: numeric.length, missingCount: rows.length - numeric.length};
}
/** Browser-clock display arithmetic over a validated projection, never a new observation. */
export function measurementFreshness(data: ReviewProjection, nowMs: number): {
  state: NumericState; ageMs: number | null; retrievalAgeMs: number | null;
} {
  if (!Number.isSafeInteger(nowMs) || nowMs < Date.parse(data.water.retrievedAt)) {
    return {state: 'CLOCK_ERROR', ageMs: null, retrievalAgeMs: null};
  }
  const latest = numericObservationSummary(data).latestNumericAt;
  const retrievalAgeMs = nowMs - Date.parse(data.water.retrievedAt);
  if (latest === null) return {state: 'NO_NUMERIC_OBSERVATIONS', ageMs: null, retrievalAgeMs};
  const ageMs = nowMs - Date.parse(latest);
  return {state: ageMs <= data.water.staleAfterMs ? 'FRESH' : 'STALE', ageMs, retrievalAgeMs};
}
export function scopeRank(scope: VerificationScope): number {
  return ['NOT_REPORTED', 'ARTIFACT_ONLY', 'RETAINED_BYTES_AND_DIRECT_BINDINGS'].indexOf(scope);
}
const digest = (value: string | null): value is string => value !== null && /^sha256:[a-f0-9]{64}$/.test(value);
function check(ok: unknown): asserts ok {if (!ok) throw new Error('INVALID_DELIVERY_METADATA');}
/** Only report what the server actually supplied. An unlabelled static package is not reinspected evidence. */
export function parseDeliveryInspection(headers: Headers, artifactDigest: string, data?: ReviewProjection): DeliveryInspection {
  const scope = headers.get('X-Evidence-Verification');
  const ref = headers.get('X-Inspection-Digest');
  const state = headers.get('X-Observation-Freshness');
  const age = headers.get('X-Observation-Age-Ms');
  const artifact = headers.get('X-Artifact-Digest');
  check(artifact === null || artifact === artifactDigest);
  if (scope === null) {
    check(ref === null && state === null && age === null);
    return {scope: 'NOT_REPORTED', inspectionDigest: null, serverFreshness: null, serverObservationAgeMs: null};
  }
  check(artifact === artifactDigest);
  if (scope === 'ARTIFACT_ONLY') {
    check(ref === null && state === null && age === null);
    return {scope, inspectionDigest: null, serverFreshness: null, serverObservationAgeMs: null};
  }
  check(scope === 'RETAINED_BYTES_AND_DIRECT_BINDINGS' && digest(ref));
  check(state === 'FRESH' || state === 'STALE' || state === 'NO_NUMERIC_OBSERVATIONS');
  let numericAge: number | null = null;
  if (state === 'NO_NUMERIC_OBSERVATIONS') check(age === 'unknown');
  else {
    check(age !== null && /^(0|[1-9][0-9]{0,15})$/.test(age));
    numericAge = Number(age);check(Number.isSafeInteger(numericAge));
  }
  if (data) {
    const latest = numericObservationSummary(data).latestNumericAt;
    check((latest === null) === (state === 'NO_NUMERIC_OBSERVATIONS'));
    if (numericAge !== null) check(state === (numericAge <= data.water.staleAfterMs ? 'FRESH' : 'STALE'));
  }
  return {scope, inspectionDigest: ref, serverFreshness: state, serverObservationAgeMs: numericAge};
}
