/**
 * Runtime-only bridge from the host identity session to platform API clients.
 *
 * The host page installs a function, never a token value. API clients call the
 * function for every request so rotation and expiry remain owned by the OIDC
 * integration. Tokens are neither persisted nor accepted from Vite variables,
 * URLs, localStorage, or sessionStorage.
 */
export type PlatformAccessTokenProvider = () => string | Promise<string>;

export type OrphicRuntimeAuthentication = {
  getAccessToken: PlatformAccessTokenProvider;
};

declare global {
  // Installed by the deployment's OIDC/session bootstrap before main.ts runs.
  // eslint-disable-next-line no-var
  var orphicRuntimeAuthentication: OrphicRuntimeAuthentication | undefined;
}

export function runtimePlatformAccessTokenProvider(
  runtime: typeof globalThis = globalThis,
): PlatformAccessTokenProvider | undefined {
  const authentication = (runtime as typeof globalThis & {
    orphicRuntimeAuthentication?: unknown;
  }).orphicRuntimeAuthentication;
  if (authentication === undefined) return undefined;
  if (!plain(authentication) || typeof authentication.getAccessToken !== 'function') {
    throw new Error('The platform authentication bridge is invalid.');
  }
  return authentication.getAccessToken.bind(authentication) as PlatformAccessTokenProvider;
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
