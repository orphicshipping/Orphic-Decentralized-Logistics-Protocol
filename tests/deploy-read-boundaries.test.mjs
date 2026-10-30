import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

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

for (const path of ['/api/pilot/read', '/api/pilot/review/read', '/api/pilot/mcp', '/api/pilot/alerts']) {
  test(`${path} is an exact POST-only authenticated gateway route`, () => {
    const escaped = path.replaceAll('/', '\\/');
    assert.match(gateway, new RegExp(`location = ${escaped} \\{\\s*limit_except POST \\{ deny all; \\}\\s*include /etc/nginx/instrument-api.inc;\\s*\\}`));
    assert.match(include, /auth_request \/_internal\/oauth2\/auth;/);
    assert.match(include, /client_max_body_size 256k;/);
    assert.match(include, /if \(\$http_origin != \$instrument_required_origin\) \{ return 403; \}/);
    assert.match(include, /if \(\$instrument_json_allowed = 0\) \{ return 415; \}/);
  });
}

test('the exact observation route admits reads and writes through the existing authenticated boundary', () => {
  assert.match(gateway, /location = \/api\/pilot\/observations \{\s*limit_except GET POST \{ deny all; \}\s*include \/etc\/nginx\/instrument-api.inc;\s*\}/);
  assert.match(include, /auth_request \/_internal\/oauth2\/auth;/);
  assert.match(include, /proxy_set_header X-Read-Purpose \$http_x_read_purpose;/);
});

test('the session-check endpoint and its suffixes are unavailable on the public identity proxy', () => {
  assert.match(gateway, /location = \/oauth2\/auth \{ return 404; \}/);
  assert.match(gateway, /location \^~ \/oauth2\/auth\/ \{ return 404; \}/);
  const internal = gateway.match(/location = \/_internal\/oauth2\/auth \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(internal);
  assert.match(internal, /\binternal;/);
  assert.match(internal, /proxy_pass \$identity_gateway\/oauth2\/auth;/);
  assert.match(include, /auth_request_set \$session_access_token \$upstream_http_x_auth_request_access_token;/);
});

test('public identity responses discard credential headers while retaining session cookies', () => {
  const publicIdentity = gateway.match(/location \/oauth2\/ \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(publicIdentity);
  for (const header of ['Authorization', 'Proxy-Authorization', 'X-Auth-Request-Access-Token',
    'X-Forwarded-Access-Token', 'X-Auth-Request-Authorization', 'X-Forwarded-Authorization']) {
    assert.ok(publicIdentity.includes(`proxy_hide_header ${header};`), header);
  }
  assert.doesNotMatch(publicIdentity, /proxy_hide_header Set-Cookie;/i);
  assert.match(publicIdentity, /proxy_pass \$identity_gateway;/);
});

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

});

// Root-only CI does not install backend dependencies. Execute the actual pure
// policy declaration with the root TypeScript compiler, not a copied predicate.
test('fixture application is fenced before dispatch and its policy requires explicit nonproduction opt-in',()=>{
  assert.match(fixture,/if \(!fixtureDeskEnabled\(\)\) \{/);
  assert.ok(fixture.indexOf('if (!fixtureDeskEnabled())')<fixture.indexOf('await context.params'));
  const source=ts.createSourceFile('fixture-policy.ts',read('platform/industrial-data-platform/src/foundation/fixture-policy.ts'),ts.ScriptTarget.Latest,true);
  const declaration=source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='fixtureDeskEnabled');
  assert.ok(declaration);
  const code=ts.transpileModule(declaration.getText(source).replace(/^export\s+/,''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
  const enabled=vm.runInNewContext(`${code};fixtureDeskEnabled`,{process:{env:{}}});
  const allowed=new Set(['development/undefined/true','development/false/true','test/undefined/true','test/false/true']);
  for(const mode of [undefined,'production','development','test','invalid'])for(const pilot of [undefined,'false','true'])for(const optIn of [undefined,'false','true']){
    assert.equal(enabled({NODE_ENV:mode,PILOT_DEPLOYMENT:pilot,ORPHIC_FIXTURE_API:optIn}),allowed.has(`${mode}/${pilot}/${optIn}`),`${mode}/${pilot}/${optIn}`);
  }
});
