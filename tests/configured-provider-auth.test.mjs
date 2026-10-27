import assert from 'node:assert/strict';
import test from 'node:test';

import { configuredProvider } from '../src/data/configuredProvider.ts';
import { runtimePlatformAccessTokenProvider } from '../src/data/platform/accessToken.ts';

test('platform provider configuration fails closed without a runtime authentication bridge', () => {
  assert.throws(
    () => configuredProvider('', { VITE_TWIN_PROVIDER: 'platform', VITE_TWIN_TENANT_ID: 'tenant-a' }, undefined),
    /runtime access-token provider/,
  );
});

test('runtime authentication bridge exposes only its token callback', async () => {
  const getAccessToken = async () => 'fresh-session-token';
  const provider = runtimePlatformAccessTokenProvider({
    orphicRuntimeAuthentication: { getAccessToken },
  });
  assert.equal(await provider(), 'fresh-session-token');
  assert.throws(
    () => runtimePlatformAccessTokenProvider({ orphicRuntimeAuthentication: { getAccessToken: 'token-value' } }),
    /authentication bridge is invalid/,
  );
});

test('synthetic provider does not require authentication', () => {
  const provider = configuredProvider('', { VITE_TWIN_PROVIDER: 'synthetic' }, undefined);
  assert.equal(provider.id, 'synthetic:demo');
});

test('platform provider defaults to the deployed same-origin twin route', () => {
  const provider = configuredProvider('', { VITE_TWIN_PROVIDER: 'platform', VITE_TWIN_TENANT_ID: 'tenant-a' }, () => 'runtime-token');
  assert.equal(provider.id, 'platform:tenant-a:current');
  assert.equal(provider.config.endpoint, '/api/pilot/twin');
});

test('deployed gateway session mode needs no JavaScript token callback', () => {
  const provider = configuredProvider('', {
    VITE_TWIN_PROVIDER: 'platform',
    VITE_TWIN_TENANT_ID: 'tenant-a',
    VITE_TWIN_SESSION_MODE: 'gateway-session',
  });
  assert.equal(provider.id, 'platform:tenant-a:current');
  assert.equal(provider.config.gatewaySession, true);
  assert.equal(provider.config.accessToken, undefined);
  assert.throws(
    () => configuredProvider('', { VITE_TWIN_PROVIDER: 'platform', VITE_TWIN_TENANT_ID: 'tenant-a', VITE_TWIN_SESSION_MODE: 'unknown' }),
    /Unsupported platform authentication mode/,
  );
});
