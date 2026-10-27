import type { SpatialDataProvider } from './provider.ts';
import { GovernedPlatformProvider } from './platform/provider.ts';
import { SyntheticProvider } from './synthetic/provider.ts';

export function configuredProvider(search: string, env: Record<string, string | undefined> = import.meta.env): SpatialDataProvider {
  const query = new URLSearchParams(search);
  const mode = query.get('provider') ?? env.VITE_TWIN_PROVIDER ?? 'synthetic';
  if (mode === 'synthetic') return new SyntheticProvider();
  if (mode !== 'platform') throw new Error(`Unsupported twin provider: ${mode}`);
  const endpoint = env.VITE_PLATFORM_TWIN_URL?.trim() || '/api/twin/projection';
  const tenantId = query.get('tenant')?.trim() || env.VITE_TWIN_TENANT_ID?.trim() || '';
  const projectionId = query.get('projection')?.trim() || env.VITE_TWIN_PROJECTION_ID?.trim() || 'current';
  if (!tenantId) throw new Error('Platform twin mode requires VITE_TWIN_TENANT_ID or a tenant query parameter.');
  return new GovernedPlatformProvider({ endpoint, tenantId, projectionId });
}
