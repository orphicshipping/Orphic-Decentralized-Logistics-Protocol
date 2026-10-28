export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonRecord = { [key: string]: Json };
export type RequestProfile = {
  contract: 'pilot.compute-request-profile.v1';
  kind: 'OPERATIONAL' | 'CATALOG_INPUT' | 'COVARIANCE' | 'AFFINE' | 'GRAPH' | 'SETTLEMENT';
  payloadContract: string | null; requiresRequestEvidence: boolean;
};
export type InstrumentSpec = {
  id: string; version: string; runtime: string; inputSchema: string; outputSchema: string;
  sourceDigest: string; entrypoint: string; outputAdmission: 'UNADMITTED'; network: string;
  resources: JsonRecord; libraries: JsonRecord; requestProfile?: RequestProfile;
};
export type Catalog = {
  contract: 'instrumentation.local-catalog.v1'; tenantId: string;
  transformations: InstrumentSpec[]; systems: JsonRecord[]; sourceInventory: Json;
  authority: 'DESCRIPTIVE_MANIFEST'; executionAuthorized: false;
};
export type SourceReceipt = {
  observationId: string; observationDigest: string; objectKey: string;
  standing: 'UNADMITTED'; authoritative: false;
  retainedObjectDigest?: string; auditEventHash?: string;
};
export type LoadedSource = { receipt: SourceReceipt; observation: JsonRecord | null; origin: 'imported' | 'retention-response'; selected: boolean };
export type Job = {
  contract: 'pilot.governed-compute-job.v1'; id: string; tenantId: string;
  transformation: { id: string; version: string }; state: string; inputDigest: string;
  inputObservationIds: string[]; outputDigest: string | null; outputObservationIds: string[];
  outputArtifactIds: string[]; admission: 'UNADMITTED'; attempt: number; maxAttempts: number;
  errorCode: string | null; createdAt: string; updatedAt: string;
};
export type Inspection = {
  job: Job; artifact: Json; imageDigest: string | null;
  custody: { origin: 'gateway' | 'imported'; readReceiptHash: string | null; resultDigest: string | null };
};
export type TracePoint = { timeS: number; values: number[] };
export type NumericView = {
  scalars: { path: string; value: string; kind: string }[];
  matrices: { path: string; values: (number | null)[][] }[];
  tables: { path: string; columns: string[]; rows: JsonRecord[] }[];
};
export type ComputeDraft = {
  contractId: string; contractVersion: string; idempotencyKey: string; payload: JsonRecord;
  sourceEvidence: { observationId: string; observationDigest: string }[];
  requestObservationId: string; requiresRequestEvidence?: boolean;
};
export type ReadResult = { value: Json; readReceiptHash: string | null; resultDigest: string | null; sourceReadReceiptHash?: string | null; responseCanonicalDigest?: string | null; surface?: string | null };
export type NoaaRequestContext = {
  stationId: string | null; datum: string | null; units: 'metric' | 'english' | null;
  timeZone: 'gmt' | 'lst' | 'lst_ldt' | null; product: 'water_level' | null;
  window: { start: string; end: string } | null;
};
export type AcquisitionDraft = {
  format: 'USGS_GEOJSON' | 'NOAA_WATER_LEVEL' | 'DOT_SAFER_HTML'; sourceId: string; documentJson: string;
  requestId: string; idempotencyKey: string; sourceReference: string | null;
  requestContext?: NoaaRequestContext;
  expectedUsdot?: string | null;
};
export type AcquisitionResult = { source: SourceReceipt; request: SourceReceipt; job: Job; duplicate: boolean; rawUtf8Digest: string | null };
export type FacilityProjectionView = {
  id: string; plane: 'XY' | 'XZ' | 'YZ'; axes: [string, string]; frame: string;
  coordinateUnit: 'm' | 'cm' | 'mm' | 'ft'; bounds: {min: [number, number]; max: [number, number]};
  segments: {id: string; from: [number, number]; to: [number, number]; sourceFaceIds: string[]}[];
};
export type FacilityPreview = { partial: boolean; sourceObservationIds: string[]; views: FacilityProjectionView[] };
