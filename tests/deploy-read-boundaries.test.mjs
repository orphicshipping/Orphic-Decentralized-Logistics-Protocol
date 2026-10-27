import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const gateway = read('deploy/twin/nginx.conf');
const include = read('deploy/twin/instrument-api.inc');
const compose = read('platform/industrial-data-platform/deploy/pilot/compose.yml');
const fixture = read('platform/industrial-data-platform/src/app/api/[...path]/route.ts');
const service = (name) => {
  const match = compose.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:)`, 'm'));
  assert.ok(match, `Missing Compose service ${name}`);
  return match[1];
};

for (const path of ['/api/pilot/read', '/api/pilot/review/read', '/api/pilot/mcp']) {
  test(`${path} is an exact POST-only authenticated gateway route`, () => {
    const escaped = path.replaceAll('/', '\\/');
    assert.match(gateway, new RegExp(`location = ${escaped} \\{\\s*limit_except POST \\{ deny all; \\}\\s*include /etc/nginx/instrument-api.inc;\\s*\\}`));
    assert.match(include, /auth_request \/_internal\/oauth2\/auth;/);
    assert.match(include, /client_max_body_size 256k;/);
    assert.match(include, /if \(\$http_origin != \$instrument_required_origin\) \{ return 403; \}/);
    assert.match(include, /if \(\$instrument_json_allowed = 0\) \{ return 415; \}/);
  });
}

test('only the two exact reviewer routes may select its isolated upstream', () => {
  const map = gateway.match(/map \$uri \$instrument_api_upstream \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(map);
  const entries = map.trim().split('\n').map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(entries.sort(), [
    'default http://app:4317;',
    '/api/pilot/review http://reviewer:4318;',
    '/api/pilot/review/read http://reviewer:4318;',
  ].sort());
  assert.match(include, /set \$platform_api \$instrument_api_upstream;/);
  assert.match(gateway, /location \^~ \/api\/ \{ return 404; \}/);
  assert.doesNotMatch(gateway, /location\s+(?:~[^\n]*|\/[\w/-]*)\s*\{[^}]*proxy_pass[^}]*\/api\//);
});

test('browser identity tokens and cookies never supply API identity', () => {
  assert.match(include, /proxy_set_header Authorization "Bearer \$session_access_token";/);
  for (const header of ['Cookie', 'X-Forwarded-Access-Token', 'X-Auth-Request-Access-Token',
    'X-Auth-Request-User', 'X-Auth-Request-Email', 'X-Auth-Request-Groups', 'X-Auth-Request-Preferred-Username',
    'X-Forwarded-User', 'X-Forwarded-Email', 'X-Forwarded-Groups', 'X-Forwarded-Preferred-Username',
    'X-Forwarded-Authorization', 'Proxy-Authorization']) {
    assert.ok(include.includes(`proxy_set_header ${header} "";`), header);
  }
  assert.doesNotMatch(include, /proxy_set_header Authorization[^;]*\$http_/);
  assert.match(include, /proxy_set_header X-Read-Purpose \$http_x_read_purpose;/);
});

test('direct app and reviewer ports remain host-loopback only', () => {
  for (const [name, port] of [['app', 4317], ['reviewer', 4318]]) {
    const ports = service(name).match(/^    ports: (.+)$/m)?.[1];
    assert.equal(ports, `["127.0.0.1:${port}:${port}"]`, name);
  }
});

test('reviewer retains the deployed fixture fence and its sole database identity', () => {
  const reviewer = service('reviewer');
  assert.match(reviewer, /^      PILOT_DEPLOYMENT: "true"$/m);
  assert.match(reviewer, /^      PILOT_REVIEWER_DATABASE_URL_FILE: \/run\/secrets\/postgres_reviewer_url$/m);
  assert.match(reviewer, /^    secrets: \[postgres_reviewer_url\]$/m);
  assert.doesNotMatch(reviewer, /PILOT_OBJECT_|object_access_key|object_secret_key|postgres_api_url|postgres_admin_url|pilot-environment/);
  assert.match(fixture, /if \(process\.env\.PILOT_DEPLOYMENT === "true"\) \{\s*return Response\.json\([\s\S]*?\{ status: 404 \}\)\s*\}/);
  assert.ok(fixture.indexOf('PILOT_DEPLOYMENT') < fixture.indexOf('return handleRequest('));
});
