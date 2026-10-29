/** Fixed synthetic LOCAL identity provider and TLS terminator for the real stack.
 * It has no database, object store or executor credentials. Never deploy it.
 */
import assert from 'node:assert/strict';
import { createServer as createHttpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, timingSafeEqual } from 'node:crypto';

assert.equal(process.env.ORPHIC_LOCAL_FIXTURE, 'synthetic-only');
const port = Number(process.env.LOCAL_TLS_PORT);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const origin = process.env.LOCAL_PUBLIC_ORIGIN;
assert.equal(origin, `https://orphic-stack.test:${port}`);
const issuer = `${origin}/oidc`;
const clientId = 'orphic-local-control';
const clientSecret = readFileSync('/run/secrets/twin_oidc_client_secret', 'utf8').trim();
const key = createPrivateKey(readFileSync('/local-tls/signing-key.pem'));
const publicJwk = { ...createPublicKey(key).export({ format: 'jwk' }), kid: 'synthetic-local-1', use: 'sig', alg: 'RS256' };
const codes = new Map();
const issued = new Map();
let nextNonceMismatch = false;
const counters = { discovery: 0, jwks: 0, authorize: 0, token: 0, userinfo: 0, proxied: 0, mismatchedNonceTokens: 0 };
const roles = ['pilot:compute-read', 'pilot:compute', 'pilot:observation-retain', 'pilot:observation-read', 'pilot:state-read', 'pilot:state-write', 'pilot:package-write', 'pilot:package-govern', 'pilot:package-read', 'pilot:package-ack', 'pilot:export', 'pilot:review', 'pilot:agent-read', 'pilot:twin-read', 'pilot:workflow-manage', 'pilot:workflow-start', 'pilot:workflow-read', 'pilot:acquisition-manage', 'pilot:acquisition-read', 'pilot:alerts-manage', 'pilot:alerts-read'];
const subject = 'local-stack-operator';
const user = { sub: subject, email: 'operator@synthetic.orphic.test', email_verified: true, preferred_username: subject, name: 'Synthetic local stack operator', tenant_id: 'pilot-huron-south', roles };
function json(res, code, value) { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); }
function equal(a, b) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
function jwt(claims) {
  const body = [Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: publicJwk.kid })).toString('base64url'), Buffer.from(JSON.stringify(claims)).toString('base64url')].join('.');
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}
async function body(req) {
  const chunks = []; let n = 0;
  for await (const part of req) { n += part.length; if (n > 16_384) throw new Error('oversized identity request'); chunks.push(part); }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
function clean() {
  const now = Date.now();
  for (const [id, entry] of codes) if (entry.expires <= now) codes.delete(id);
  for (const [id, entry] of issued) if (entry.expires <= now) issued.delete(id);
  assert.ok(codes.size < 100 && issued.size < 100, 'bounded synthetic identity state');
}
const server = createHttpsServer({ key: readFileSync('/local-tls/server-key.pem'), cert: readFileSync('/local-tls/server-cert.pem'), minVersion: 'TLSv1.2' }, (req, res) => {
  void handle(req, res).catch(() => { if (!res.headersSent) json(res, 400, { error: 'invalid_local_fixture_request' }); else res.destroy(); });
});
async function handle(req, res) {
  clean();
  const url = new URL(req.url || '/', origin);
  if (url.pathname === '/local-fixture/health') { json(res, 200, { synthetic: true, ready: true }); return; }
  if (url.pathname === '/local-fixture/counters') { json(res, 200, counters); return; }
  // One fixed synthetic fault, never part of the deployed application or IdP.
  if (url.pathname === '/local-fixture/nonce-mismatch-once') {
    assert.equal(req.method, 'POST'); assert.equal(nextNonceMismatch, false);
    nextNonceMismatch = true; json(res, 200, { syntheticNonceMismatchQueued: true }); return;
  }
  if (url.pathname === '/oidc/.well-known/openid-configuration') {
    counters.discovery++;
    json(res, 200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'], code_challenge_methods_supported: ['S256'], scopes_supported: ['openid', 'profile', 'email'] }); return;
  }
  if (url.pathname === '/oidc/jwks') { counters.jwks++; json(res, 200, { keys: [publicJwk] }); return; }
  if (url.pathname === '/oidc/authorize') {
    counters.authorize++;
    assert.equal(req.method, 'GET'); assert.equal(url.searchParams.get('client_id'), clientId); assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('redirect_uri'), `${origin}/oauth2/callback`); assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const challenge = url.searchParams.get('code_challenge'); assert.match(challenge || '', /^[A-Za-z0-9_-]{43}$/);
    const state = url.searchParams.get('state'); assert.ok(state && state.length <= 2048);
    const nonce = url.searchParams.get('nonce'); assert.ok(nonce && nonce.length <= 1024);
    const code = randomBytes(24).toString('base64url');
    codes.set(code, { challenge, nonce, mismatch: nextNonceMismatch, expires: Date.now() + 60_000, redirect: `${origin}/oauth2/callback` }); nextNonceMismatch = false;
    res.writeHead(302, { location: `${origin}/oauth2/callback?${new URLSearchParams({ code, state })}`, 'cache-control': 'no-store' }); res.end(); return;
  }
  if (url.pathname === '/oidc/token') {
    counters.token++; assert.equal(req.method, 'POST'); const form = await body(req);
    let suppliedId = form.get('client_id'), suppliedSecret = form.get('client_secret');
    if (req.headers.authorization?.startsWith('Basic ')) {
      const [id, secret] = Buffer.from(req.headers.authorization.slice(6), 'base64').toString().split(':'); suppliedId = decodeURIComponent(id); suppliedSecret = decodeURIComponent(secret);
    }
    assert.equal(suppliedId, clientId); assert.ok(equal(suppliedSecret || '', clientSecret)); assert.equal(form.get('grant_type'), 'authorization_code');
    const code = form.get('code'), entry = codes.get(code); codes.delete(code); assert.ok(entry && entry.expires > Date.now());
    assert.equal(form.get('redirect_uri'), entry.redirect); assert.equal(createHash('sha256').update(form.get('code_verifier') || '').digest('base64url'), entry.challenge);
    const now = Math.floor(Date.now() / 1000); const common = { ...user, iss: issuer, iat: now, exp: now + 600 };
    const access = jwt({ ...common, aud: 'orphic-local-pilot' }); issued.set(access, { expires: Date.now() + 600_000 });
    if (entry.mismatch) counters.mismatchedNonceTokens++;
    json(res, 200, { access_token: access, id_token: jwt({ ...common, aud: clientId, nonce: entry.mismatch ? `wrong-${entry.nonce}` : entry.nonce }), token_type: 'Bearer', expires_in: 600, scope: 'openid profile email' }); return;
  }
  if (url.pathname === '/oidc/userinfo') {
    counters.userinfo++; assert.ok(issued.has((req.headers.authorization || '').replace(/^Bearer /, ''))); json(res, 200, user); return;
  }
  if (url.pathname.startsWith('/oidc/')) { json(res, 404, { error: 'unknown_fixture_identity_route' }); return; }
  // The only reverse-proxy destination is the real pinned twin container.
  counters.proxied++;
  const headers = { ...req.headers, host: new URL(origin).host, 'x-forwarded-proto': 'https', 'x-forwarded-host': new URL(origin).host };
  delete headers['proxy-authorization']; delete headers['x-forwarded-access-token']; delete headers['x-auth-request-access-token'];
  const upstream = httpRequest({ hostname: 'twin', port: 8080, path: req.url, method: req.method, headers, timeout: 45_000 }, incoming => {
    res.writeHead(incoming.statusCode || 502, incoming.headers); incoming.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('local upstream timeout')));
  upstream.on('error', () => { if (!res.headersSent) json(res, 502, { error: 'local_twin_unavailable' }); else res.destroy(); });
  req.on('aborted', () => upstream.destroy()); req.pipe(upstream);
}
server.requestTimeout = 60_000; server.headersTimeout = 10_000;
server.listen(port, '0.0.0.0', () => console.log(JSON.stringify({ contract: 'orphic.synthetic-local-identity.v1', origin, secureCookieGateway: true })));
process.once('SIGTERM', () => server.close()); process.once('SIGINT', () => server.close());
