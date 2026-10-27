import type { SpatialDataProvider } from './provider.ts';
import { GovernedPlatformProvider } from './platform/provider.ts';
import { runtimePlatformAccessTokenProvider, type PlatformAccessTokenProvider } from './platform/accessToken.ts';
import { SyntheticProvider } from './synthetic/provider.ts';

export function configuredProvider(
  search: string,
  env: Record<string, string | undefined> = import.meta.env,
  tokenProvider?: PlatformAccessTokenProvider,
): SpatialDataProvider {
  const query = new URLSearchParams(search);
  const mode = query.get('provider') ?? env.VITE_TWIN_PROVIDER ?? 'synthetic';
  if (mode === 'synthetic') return new SyntheticProvider();
  if (mode !== 'platform') throw new Error(`Unsupported twin provider: ${mode}`);
  const endpoint = env.VITE_PLATFORM_TWIN_URL?.trim() || '/api/pilot/twin';
  const tenantId = query.get('tenant')?.trim() || env.VITE_TWIN_TENANT_ID?.trim() || '';
  const projectionId = query.get('projection')?.trim() || env.VITE_TWIN_PROJECTION_ID?.trim() || 'current';
  if (!tenantId) throw new Error('Platform twin mode requires VITE_TWIN_TENANT_ID or a tenant query parameter.');
  const authenticationMode = env.VITE_TWIN_SESSION_MODE?.trim() || 'runtime-token';
  if (authenticationMode === 'gateway-session') {
    return new GovernedPlatformProvider({ endpoint, tenantId, projectionId, gatewaySession: true });
  }
  if (authenticationMode !== 'runtime-token') throw new Error(`Unsupported platform authentication mode: ${authenticationMode}`);
  const accessToken = tokenProvider ?? runtimePlatformAccessTokenProvider();
  if (!accessToken) throw new Error('Platform twin mode requires a runtime access-token provider from the authenticated session.');
  return new GovernedPlatformProvider({ endpoint, tenantId, projectionId, accessToken });
}
