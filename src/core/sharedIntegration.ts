/**
 * Configuration for projects shared with this system. Adopted entries are
 * original boundaries already in the twin. Held entries are not imported.
 */

export type SharedProjectId =
  | 'three-geospatial'
  | 'world-explorer-3d'
  | 'optiload'
  | 'realistic-earth'
  | 'three-digital-twin';

export type SharedCapability =
  | 'wgs84-local-frame'
  | 'bounded-location'
  | 'transport-sandbox'
  | 'declared-load-fit'
  | 'twilight-tint'
  | 'worker-render'
  | 'remote-earth-textures'
  | 'donor-packer'
  | 'osm-facility-query';

type Row = {
  id: SharedProjectId;
  rights: string;
  adopted: readonly SharedCapability[];
  held: readonly SharedCapability[];
};

export const SHARED_PROJECTS: readonly Row[] = [
  { id: 'three-geospatial', rights: 'MIT', adopted: ['wgs84-local-frame'], held: ['remote-earth-textures'] },
  { id: 'world-explorer-3d', rights: 'no-derivative', adopted: ['bounded-location', 'transport-sandbox'], held: ['osm-facility-query'] },
  { id: 'optiload', rights: 'no-license-in-archive', adopted: ['declared-load-fit'], held: ['donor-packer'] },
  { id: 'realistic-earth', rights: 'textures-not-redistributed', adopted: ['twilight-tint'], held: ['remote-earth-textures'] },
  { id: 'three-digital-twin', rights: 'MIT', adopted: [], held: ['worker-render'] },
];

const HELD = new Set(SHARED_PROJECTS.flatMap((row) => row.held));

export function capabilityEnabled(capability: SharedCapability): boolean {
  if (HELD.has(capability)) return false;
  if (!SHARED_PROJECTS.some((row) => row.adopted.includes(capability))) return false;
  return true;
}

export function assertConfigurable(capability: SharedCapability): void {
  if (HELD.has(capability)) throw new Error(`${capability} is held and is not configured.`);
  if (!capabilityEnabled(capability)) throw new Error(`${capability} is not an adopted shared capability.`);
}

export function sharedConfigurationSummary(): { adopted: number; held: number } {
  return {
    adopted: new Set(SHARED_PROJECTS.flatMap((row) => row.adopted)).size,
    held: HELD.size,
  };
}
