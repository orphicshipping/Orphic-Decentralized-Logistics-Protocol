export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonRecord = { [key: string]: Json };
export type InstrumentSpec = {
  id: string; version: string; runtime: string; inputSchema: string; outputSchema: string;
  sourceDigest: string; entrypoint: string; outputAdmission: 'UNADMITTED'; network: string;
  resources: JsonRecord; libraries: JsonRecord;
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
  requestObservationId: string;
};
export type ReadResult = { value: Json; readReceiptHash: string | null; resultDigest: string | null };
