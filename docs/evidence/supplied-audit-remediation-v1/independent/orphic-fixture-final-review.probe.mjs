import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import React from '/workspace/orphic-real-time-system/platform/industrial-data-platform/node_modules/react/index.js';
const root = process.cwd();
const source = relative => pathToFileURL(path.join(root, relative)).href;
const route = await import(source('src/app/api/[...path]/route.ts'));
const desk = await import(source('src/foundation/desk.ts'));
const { observePath } = await import(source('src/architecture/observe.ts'));
const { isFoundationError } = await import(source('src/foundation/canonical.ts'));
const { fixtureDeskEnabled } = await import(source('src/foundation/fixture-policy.ts'));
const pages = await Promise.all(['desk','retrieve','path'].map(name => import(source(`src/app/${name}/page.tsx`))));
const key = Symbol.for('huron.desk');
const oldSlot = Reflect.get(globalThis, key), oldReact = globalThis.React;
const names = ['NODE_ENV','PILOT_DEPLOYMENT','ORPHIC_FIXTURE_API'];
const old = Object.fromEntries(names.map(name => [name, process.env[name]]));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'orphic-fixture-independent-review-'));
const mode = (nodeEnv, pilot, optIn) => {
  for (const [name,value] of names.map((name,index) => [name,[nodeEnv,pilot,optIn][index]])) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
};
const request = (method, segment, token = 'local.ada') => new Request(`http://fixture.test/api/${segment}`, {
  method, headers: token ? {authorization:`Bearer ${token}`,'content-type':'application/json'} : {},
  ...(method === 'POST' ? {body:JSON.stringify({token,text:'PE-HD-4360'})} : {})
});
const dispatch = (method, segment, token) => route[method](request(method,segment,token), {params:Promise.resolve({path:[segment]})});
try {
  // These directories contain source-controlled synthetic fixture inputs only.
  // All mutable desk state and reset side effects are confined to temporary/data.
  for (const name of ['governance','fixtures','owners']) fs.symlinkSync(path.join(root,name),path.join(temporary,name),'dir');
  process.chdir(temporary); Reflect.deleteProperty(globalThis,key); globalThis.React = React;
  for (const enabled of ['development','test']) {
    mode(enabled,undefined,'true');
    assert.equal(fixtureDeskEnabled(),true);
    const foundation = desk.getDesk();
    assert.ok(foundation.head().seq > 0);
    assert.equal(desk.getDesk(),foundation);
    for (const method of ['GET','POST']) {
      for (const segment of ['desk','query','assess']) {
        const response = await dispatch(method,segment);
        assert.equal(response.status,200,`${enabled}/${method}/${segment}: ${await response.text()}`);
      }
      assert.equal((await dispatch(method,'desk','')).status,401);
      assert.equal((await dispatch(method,'desk','local.ben')).status,403);
      assert.equal((await dispatch(method,'unknown')).status,404);
      const marker = path.join(temporary,'data','reset-marker'); fs.writeFileSync(marker,'temporary-only');
      assert.equal((await dispatch(method,'reset')).status,200);
      assert.equal(fs.existsSync(marker),false);
      assert.ok(desk.getDesk().head().seq > 0);
    }
    for (let index=0;index<pages.length;index++) assert.ok(pages[index].default(),`${enabled}/page/${index}`);
    assert.equal(typeof observePath().localFixtureAdmitted,'number');
    console.log(`${enabled}: real initialization, cached reuse, GET/POST reads/reset, missing-session 401, reader 403, unknown 404, and three pages passed`);
  }
  const cached = desk.getDesk();
  const sentinel = path.join(temporary,'data','deny-marker'); fs.writeFileSync(sentinel,'keep');
  for (const [nodeEnv,pilot,optIn] of [
    ['production',undefined,undefined],['production',undefined,'true'],['production','false','true'],
    [undefined,undefined,'true'],['invalid',undefined,'true'],['development',undefined,undefined],
    ['test',undefined,'false'],['test','true','true'],['development','true','true'],
    ['development',undefined,'TRUE'],['development',undefined,' true ']
  ]) {
    mode(nodeEnv,pilot,optIn); assert.equal(fixtureDeskEnabled(),false);
    for (const access of [desk.getDesk,desk.resetDesk,desk.loadDeskView,observePath]) assert.throws(access,error => isFoundationError(error) && error.code === 'fixture-disabled' && error.http === 404);
    for (const page of pages) assert.throws(page.default,error => error.message.includes('NEXT_HTTP_ERROR_FALLBACK;404'));
    for (const method of ['GET','POST']) for (const segment of ['reset','desk','query','%72eset','reset/extra']) {
      const incoming = request(method,segment); let parsed = false;
      incoming.json = async () => { parsed = true; throw new Error('must not parse'); };
      const response = await route[method](incoming,{get params(){throw new Error('must not inspect route');}});
      assert.equal(response.status,404); assert.equal(response.headers.get('cache-control'),'no-store'); assert.equal(parsed,false);
    }
    assert.equal(Reflect.get(globalThis,key).foundation,cached);
    assert.equal(fs.readFileSync(sentinel,'utf8'),'keep');
  }
  console.log('11 denied modes: cached/indirect access, reset sentinel, aliases, GET/POST pre-parse rejection, and three pages passed');
  const dockerfile = fs.readFileSync(path.join(root,'Dockerfile'),'utf8');
  assert.match(dockerfile,/ENV NODE_ENV=production\s*\\\s*PILOT_DEPLOYMENT=true/);
  console.log('standalone runtime Dockerfile pins NODE_ENV=production and PILOT_DEPLOYMENT=true');
} finally {
  process.chdir(root);
  for (const name of names) { if(old[name] === undefined) delete process.env[name]; else process.env[name] = old[name]; }
  if(oldSlot === undefined) Reflect.deleteProperty(globalThis,key); else Reflect.set(globalThis,key,oldSlot);
  if(oldReact === undefined) delete globalThis.React; else globalThis.React = oldReact;
  fs.rmSync(temporary,{recursive:true,force:true});
}
