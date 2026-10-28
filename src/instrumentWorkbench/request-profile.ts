import type { InstrumentSpec, RequestProfile } from './types';

/** Older descriptive catalogs predate profile metadata and used only the operational editor. */
export function requestProfile(spec: InstrumentSpec): RequestProfile {
  return spec.requestProfile ?? { contract:'pilot.compute-request-profile.v1',kind:'OPERATIONAL',payloadContract:spec.inputSchema,requiresRequestEvidence:true };
}
