/** Local browser → compiled API/reviewer → PostgreSQL/S3 → isolated Node rehearsal.
 * Run from the backend directory with its tsx loader and disposable fixture settings.
 * This is not the cookie/session gateway or a production deployment qualification.
 */
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withProductFixture } from '../platform/industrial-data-platform/tests/product-test-fixture';
import { scalingTransformationCatalog } from '../platform/industrial-data-platform/src/scaling/catalog';
import { operationsRehearsalCases } from '../platform/industrial-data-platform/src/pilot/operations-rehearsal';
import { PILOT_APPROVALS } from '../platform/industrial-data-platform/src/pilot/approval';
import { createOperationsRequestObservation, computeResultObjectKey, retainedComputeResultDigest } from '../platform/industrial-data-platform/src/pilot/governed-compute';
import { PilotObjectStore } from '../platform/industrial-data-platform/src/pilot/object-store';
import { loadObjectStoreConfig } from '../platform/industrial-data-platform/src/pilot/config';
import { TransformationRegistry } from '../platform/industrial-data-platform/src/scaling/contracts';
import { ComputeWorker } from '../platform/industrial-data-platform/src/scaling/worker';
import { executeNodeTransformationIsolated } from '../platform/industrial-data-platform/src/pilot/node-kernel-process';
import { validateTransformationResult } from '../platform/industrial-data-platform/src/pilot/runtime-handlers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'platform/industrial-data-platform');
const output = path.resolve(process.argv[2] || path.join(root, 'docs/evidence/local-control-browser-2026-10-27.json'));
const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT;
assert.ok(database && endpoint, 'Disposable local PostgreSQL/S3 settings are required.');
assert.equal(process.env.ORPHIC_CONTROL_REHEARSAL, 'true', 'Set ORPHIC_CONTROL_REHEARSAL=true for this disposable local rehearsal.');
process.chdir(backend);
process.env.CLOSURE_PRODUCT_HTTP = 'true';
const moduleName = process.env.ORPHIC_BROWSER_MODULE || 'playwright-core';
const playwright = await import(path.isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName);
const cases: { case: string; result: 'passed' }[] = [], pageErrors: string[] = [];
let lastAction = 'initialization';
const requests: { path: string; method: string; status: number; purpose: string | null }[] = [];
const check = (label: string) => { cases.push({ case: label, result: 'passed' }); console.log(label); };
const sha = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
const sourceFiles = ['src/controlPanel/main.ts','src/controlPanel/model.ts','src/controlPanel/api.ts','src/controlPanel/embedded.ts','src/controlPanel/panel.css','src/instrumentWorkbench/model.ts','src/instrumentWorkbench/main.ts','index.html','twin.html','scripts/rehearse-control-panel.ts'];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, sha(await readFile(path.join(root,file)))])));
let delayedCatalog: { reached: () => void; wait: Promise<void> } | null = null;
let failMessage: string | null = null;
try {
  await withProductFixture(database!, endpoint!, async fixture => {
    const roles = ['pilot:compute-read','pilot:compute','pilot:observation-retain','pilot:state-read','pilot:state-write','pilot:package-write','pilot:package-govern','pilot:package-read','pilot:package-ack'];
    const operator = await fixture.sign('browser-operator', roles);
    const reviewer = await fixture.sign('browser-reviewer', ['pilot:review']);
    const noRole = await fixture.sign('browser-operator', []);
    const serve = createServer((req,res) => { void handle(req,res).catch(() => { if (!res.headersSent) res.writeHead(500, {'content-type':'application/json'}); if (!res.destroyed) res.end(JSON.stringify({error:'rehearsal-proxy-failed'})); }); });
    async function handle(req: IncomingMessage, res: ServerResponse) {
      const url = new URL(req.url || '/', 'http://local.test');
      if (url.pathname.startsWith('/api/pilot/') || url.pathname === '/health') {
        const chunks: Buffer[]=[];let size=0;for await(const part of req){const chunk=Buffer.from(part);size+=chunk.length;assert.ok(size<=256*1024,'Browser proxy request bound');chunks.push(chunk);}
        const route = url.pathname === '/health' ? '/api/pilot/health' : url.pathname;
        if (route === '/api/pilot/instruments' && delayedCatalog) { const gate=delayedCatalog;delayedCatalog=null;gate.reached();await gate.wait; }
        const headers = new Headers();for(const [name,value]of Object.entries(req.headers))if(value!==undefined&&name!=='host'&&name!=='connection'&&name!=='content-length')headers.set(name,Array.isArray(value)?value.join(','):value);
        const response=await fixture.invoke(async()=>{throw new Error('Compiled HTTP fixture was required.');},new Request(`http://local.test${route}${url.search}`,{method:req.method,headers,...(size?{body:Buffer.concat(chunks)}:{})}),route==='/api/pilot/review');
        requests.push({path:`${route}${url.search}`,method:req.method||'GET',status:response.status,purpose:headers.get('x-read-purpose')});
        const bytes = new Uint8Array(await response.arrayBuffer());if(res.destroyed)return;
        res.writeHead(response.status,Object.fromEntries([...response.headers].filter(([key])=>!['transfer-encoding','content-encoding','content-length'].includes(key))));res.end(bytes);return;
      }
      const name = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const target=path.resolve(root,'dist',`.${name}`),dist=path.resolve(root,'dist');
      if(!target.startsWith(dist+path.sep)){res.writeHead(404);res.end();return;}
      try{if(!(await stat(target)).isFile())throw new Error('not a file');const type:Record<string,string>={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.svg':'image/svg+xml','.png':'image/png'};res.writeHead(200,{'content-type':type[path.extname(target)]||'application/octet-stream','cache-control':'no-store'});res.end(await readFile(target));}catch{res.writeHead(404);res.end();}
    }
    await new Promise<void>(resolve=>serve.listen(0,'127.0.0.1',resolve));const address=serve.address();assert.ok(address&&typeof address==='object');const origin=`http://127.0.0.1:${address.port}`;
    let activePage:any=null, browser:any=null;
    try { browser=await playwright.chromium.launch({executablePath:process.env.ORPHIC_CHROMIUM || '/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
      const context=await browser.newContext({viewport:{width:1440,height:1050}});const page=await context.newPage();activePage=page;page.setDefaultTimeout(15_000);page.on('pageerror',(error:Error)=>pageErrors.push(error.message));
      await page.addInitScript({content:'globalThis.__name = (fn) => fn; if (globalThis.parent === globalThis) globalThis.orphicRuntimeAuthentication = { getAccessToken: () => '+JSON.stringify(operator)+' };'});
      await page.goto(`${origin}/?tenant=tenant-a&provider=synthetic&projection=browser-projection`);await page.getByRole('heading',{name:'Control panel',exact:true}).waitFor();
      assert.equal(requests.length,0);check('Opening built control panel performs no backend calls');
      const run=async(text:string,expectedPath?:string,expectedStatus=200)=>{lastAction='command '+text;console.log(lastAction);await page.getByLabel('Query or application command',{exact:true}).fill(text);const waiting=expectedPath?page.waitForResponse((r:any)=>new URL(r.url()).pathname===expectedPath&&r.status()===expectedStatus):null;await page.getByRole('button',{name:'Run',exact:true}).click({timeout:40_000});if(waiting)await waiting;await page.waitForFunction(()=>!(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled);};
      const read=async()=>JSON.parse(await page.getByLabel('Exact response JSON',{exact:true}).innerText());
      const useToken=async(token:string)=>page.evaluate((value:string)=>{(window as any).orphicRuntimeAuthentication={getAccessToken:()=>value};},token);
      const stage=async(target:string,body:unknown,confirm=true,expectedStatus=201)=>{
        await page.locator('nav [data-view="operations"]').click();if(!await page.locator('.os-editor').evaluate((node:HTMLDetailsElement)=>node.open))await page.locator('.os-editor summary').click();
        await page.getByLabel('Request target',{exact:true}).selectOption(target);await page.getByLabel('Exact request JSON',{exact:true}).fill(JSON.stringify(body));
        const before=requests.length;await page.getByRole('button',{name:'Review exact request…',exact:true}).click();await page.getByRole('dialog').waitFor();
        assert.equal(requests.length,before,'Preview does not send an API request');
        if(!confirm){await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(requests.length,before);return null;}
        const routes:Record<string,string>={observation:'observations',state:'state',package:'packages',review:'review',compute:'compute'};
        const waiting=page.waitForResponse((r:any)=>new URL(r.url()).pathname===`/api/pilot/${routes[target]}`&&r.request().method()==='POST'&&r.status()===expectedStatus);
        await page.getByRole('button',{name:'Confirm this exact request',exact:true}).click();await waiting;await page.getByRole('dialog').waitFor({state:'detached'});return expectedStatus<400?read():null;
      };
      await run('catalog','/api/pilot/instruments');const catalog=await read();assert.equal(catalog.transformations.length,scalingTransformationCatalog(backend).length);assert.ok(catalog.transformations.length>=97);check('Actual compiled catalog API exposes every current registered method with read custody');
      assert.ok((await page.locator('.os-inspector dl').innerText()).includes('Read receipt'));
      await run('health','/health');assert.equal((await read()).status,'ready');check('Gateway health command observes actual database and object-store readiness');
      await run('method acquisition.extract-usgs');const instruments=page.frameLocator('iframe[title="Instruments"]');await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).waitFor();assert.equal(await instruments.getByLabel('Tenant ID',{exact:true}).getAttribute('readonly'),'');
      await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).click();await instruments.getByRole('heading',{name:'acquisition.extract-usgs',exact:true}).waitFor();check('Selected method opens preserved instrument workbench and inherits parent runtime identity');
      await useToken(noRole);await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).click();await instruments.getByRole('status').filter({hasText:'HTTP 403'}).waitFor();
      await page.evaluate(()=>{delete(window as any).orphicRuntimeAuthentication;});
      assert.equal(await instruments.locator('body').evaluate(async()=>{try{await(window as any).orphicRuntimeAuthentication.getAccessToken();return false;}catch{return true;}}),true);await useToken(operator);check('Embedded identity resolves parent bridge per request and refuses removed identity');
      await stage('observation',{observation:{id:'cancelled-browser-source',value:0}},false);assert.equal((await fixture.owner.pool.query('SELECT count(*)::int AS n FROM scale_runtime.temporal_claim')).rows[0].n,0);check('Exact request preview and cancel make no API request');
      const item=operationsRehearsalCases().find(item=>item.transformationId==='acquisition.extract-usgs')!;
      const payload={...(item.payload as Record<string,unknown>),tenantId:'tenant-a'};const sourceId=(payload.inputObservationIds as string[])[0];
      const literal='<img src=x onerror="window.__untrustedExecuted=true">';
      const source=await stage('observation',{observation:{id:sourceId,synthetic:true,partial:true,amount:null,zero:0,rawDocumentJson:payload.rawDocumentJson,note:literal}});assert.equal(source.observationId,sourceId);check('Confirmed browser request retains actual encrypted source observation with zero/null');
      const references=[{observationId:source.observationId,observationDigest:source.observationDigest}];
      const claim=await stage('state',{id:'claim-browser',entityId:'shipment-browser',predicate:'eta',value:{eta:null,zero:0,note:literal},valid:{from:'2026-10-26T00:00:00.000Z',to:null},sourceEvidence:references,corrects:null,status:'ASSERTED'});assert.equal(claim.claim.id,'claim-browser');
      await run(`state shipment-browser 2026-10-27T12:00:00.000Z ${new Date(Date.now()+1000).toISOString()}`,'/api/pilot/state');const state=await read();assert.equal(state.state.claims[0].value.zero,0);assert.equal(state.state.claims[0].value.eta,null);assert.equal(await page.evaluate(()=>(window as any).__untrustedExecuted===true),false);assert.equal(await page.locator('.os-inspector img').count(),0);check('State terminal reconstructs actual temporal rows and renders untrusted strings as literal JSON');
      const original=scalingTransformationCatalog(backend).find(spec=>spec.id===item.transformationId)!;
      const spec=(await fixture.owner.registerTransformation({...original,deployment:'immutable-image',imageDigest:`sha256:${'8'.repeat(64)}`})).spec;
      await fixture.owner.replaceWorkerContractBindings([spec]);const registry=new TransformationRegistry();registry.register(spec);
      const requestObservation=createOperationsRequestObservation('browser-compute-request','tenant-a',payload);
      const retained=await stage('observation',{observation:requestObservation});
      const submitted=await stage('compute',{contractId:spec.id,contractVersion:spec.version,idempotencyKey:'browser-source-computation',payload,sourceEvidence:references,requestEvidence:{observationId:retained.observationId,observationDigest:retained.observationDigest}},true,202);
      const jobId=submitted.job.id;await run(`status ${jobId}`,'/api/pilot/compute');assert.equal((await read()).job.state,'queued');
      const objects=new PilotObjectStore(loadObjectStoreConfig()),workerId='pilot-worker-node:control-browser';
      const worker=new ComputeWorker({lease:()=>fixture.worker.lease(workerId,{runtime:'node',transformations:[spec],leaseMs:30_000}),heartbeat:(id,owner,token)=>fixture.worker.heartbeat(id,owner,token,{leaseMs:30_000}),complete:(id,owner,token,output)=>fixture.worker.completeWithAudit(id,owner,token,output,{serviceId:'pilot-worker-node',runtime:'node',resultKey:computeResultObjectKey(id,output.digest)}),fail:(id,owner,token,error)=>fixture.worker.failWithAudit(id,owner,token,error,{serviceId:'pilot-worker-node',runtime:'node'})},registry,workerId);
      worker.register(spec.id,spec.version,async({job,spec,signal})=>{const result=validateTransformationResult(job,spec,await executeNodeTransformationIsolated(job,spec,signal));const envelope={jobId:job.id,contractId:spec.id,contractVersion:spec.version,imageDigest:spec.imageDigest,admission:'UNADMITTED',value:result.value};const digest=retainedComputeResultDigest(envelope),stored=await objects.putJson('tenant-a',computeResultObjectKey(job.id,digest),envelope);return{digest:stored.digest,observationIds:result.observationIds,artifactIds:result.artifactIds};});
      assert.equal((await worker.runOnce()).status,'succeeded');await run(`result ${jobId}`,'/api/pilot/compute');const completed=await read();assert.equal(completed.job.state,'succeeded');check('Browser computation request passes real queue, isolated Node kernel, supervisor and encrypted retained result');
      const dossier=await stage('package',{operation:'create',draft:{id:'browser-dossier',version:'1',members:[{id:'evidence',dependsOn:[],source:{kind:'observation',...references[0]}},{id:'estimate',dependsOn:['evidence'],source:{kind:'compute-result',jobId,outputDigest:completed.job.outputDigest}},{id:'claim',dependsOn:['evidence'],source:{kind:'temporal-claim',entityId:'shipment-browser',claimId:claim.claim.id,claimDigest:claim.claim.digest}}]}});assert.equal(dossier.package.members.length,3);
      await run('package browser-dossier 1','/api/pilot/packages');assert.equal((await read()).package.members.length,3);check('One browser-created immutable dossier binds observation, computed result and temporal claim');
      const grant=await stage('package',{operation:'propose-grant',draft:{id:'browser-grant',packageId:'browser-dossier',version:'1',recipientId:'browser-operator',purpose:'browser-inspection',expiresAt:new Date(Date.now()+600_000).toISOString(),evidence:references[0]}});assert.equal(grant.deliveryAuthorized,false);
      const beforeDelivery=requests.length;await run('delivery browser-grant browser-delivery browser-inspection');await page.getByRole('dialog').waitFor();assert.equal(requests.length,beforeDelivery);await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(requests.length,beforeDelivery);check('Side-effecting delivery GET requires explicit preview and cancel creates no release');
      await run('delivery browser-grant browser-delivery browser-inspection');const denied=page.waitForResponse((r:any)=>new URL(r.url()).pathname==='/api/pilot/packages'&&r.status()===403);await page.getByRole('button',{name:'Confirm this release',exact:true}).click();await denied;await page.getByRole('dialog').waitFor({state:'detached'});assert.equal((await fixture.owner.pool.query('SELECT count(*)::int AS n FROM scale_runtime.product_delivery')).rows[0].n,0);check('Unreviewed release is denied by actual backend without writing a delivery');
      await useToken(reviewer);await run(`reviews ${grant.action.actionDigest}`,'/api/pilot/review');assert.equal((await read()).ready,false);
      for(const kind of PILOT_APPROVALS)await stage('review',{operation:'review',actionDigest:grant.action.actionDigest,kind,decision:'APPROVED',evidenceDigest:source.observationDigest.slice(7),expiresAt:new Date(Date.now()+300_000).toISOString()});
      await run(`reviews ${grant.action.actionDigest}`,'/api/pilot/review');assert.equal((await read()).ready,true);check('Four exact review kinds flow through separate compiled reviewer service');
      await useToken(operator);await run('delivery browser-grant browser-delivery browser-inspection');const released=page.waitForResponse((r:any)=>new URL(r.url()).pathname==='/api/pilot/packages'&&r.status()===200);await page.getByRole('button',{name:'Confirm this release',exact:true}).click();await released;await page.getByRole('dialog').waitFor({state:'detached'});const delivery=await read();assert.equal(delivery.bundle.artifacts.length,3);assert.equal(delivery.receipt.recipientId,'browser-operator');check('Reviewed package release returns exact retained bundle and recipient custody');
      await stage('package',{operation:'acknowledge-delivery',deliveryId:'browser-delivery',receiptDigest:delivery.receipt.digest});
      await stage('package',{operation:'correct',draft:{id:'browser-correction',packageId:'browser-dossier',version:'1',correctedMemberIds:['evidence'],replacementPackage:null,evidence:references[0]}});
      await run('correction browser-correction','/api/pilot/packages');assert.equal((await read()).notificationClosure.closed,false);
      await run('notice browser-correction browser-delivery','/api/pilot/packages');const notice=await read();await stage('package',{operation:'acknowledge-correction',correctionId:'browser-correction',deliveryId:'browser-delivery',noticeDigest:notice.notice.digest});
      await run('correction browser-correction','/api/pilot/packages');assert.equal((await read()).notificationClosure.closed,true);check('Original delivery acknowledgement does not close a later correction; exact notice acknowledgement does');
      let releaseGate!:()=>void, reachedGate!:()=>void;const reached=new Promise<void>(resolve=>{reachedGate=resolve;});const gate=new Promise<void>(resolve=>{releaseGate=resolve;});delayedCatalog={reached:reachedGate,wait:gate};
      await page.getByLabel('Query or application command',{exact:true}).fill('catalog');await page.getByRole('button',{name:'Run',exact:true}).click();await reached;
      await page.getByLabel('Workspace tenant',{exact:true}).fill('tenant-b');await page.getByLabel('Workspace tenant',{exact:true}).fill('tenant-a');releaseGate();await page.waitForFunction(()=>!(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled);await page.waitForTimeout(150);
      assert.equal((await page.getByLabel('Exact response JSON',{exact:true}).innerText()).includes('instrumentation.local-catalog.v1'),false);assert.equal(await page.locator('iframe').count(),0);check('A→B→A tenant switch cancels/discards delayed actual API response and clears embedded scopes');
      await run('open twin');const twin=page.frameLocator('iframe[title="Geographic twin"]');await page.waitForFunction(()=>{const frame=document.querySelector('iframe[title="Geographic twin"]')as HTMLIFrameElement;return !!(frame?.contentWindow as any)?.payloadEarth?.api;},undefined,{timeout:40_000});
      const twinUrl=await page.locator('iframe[title="Geographic twin"]').getAttribute('src');assert.ok(twinUrl?.includes('provider=synthetic')&&twinUrl.includes('projection=browser-projection'));
      await run('twin find Toronto');assert.ok((await page.getByRole('log').innerText()).includes('TORONTO'));await page.locator('nav [data-view="operations"]').click();await run('open twin');assert.equal(await page.locator('iframe[title="Geographic twin"]').getAttribute('src'),twinUrl);check('Existing geographic engine, source/projection selection and command grammar survive workspace switching');
      await twin.getByRole('link',{name:'Open the shared Orphic control panel'}).click();await page.waitForFunction(()=>document.querySelector('[data-view="overview"]')?.getAttribute('aria-current')==='page');check('Same-origin child navigation returns to shared shell instead of nesting another control panel');
      await page.keyboard.press('Control+k');assert.equal(await page.getByLabel('Query or application command',{exact:true}).evaluate((node:HTMLElement)=>node===document.activeElement),true);check('Keyboard shortcut focuses shared terminal');
      await page.setViewportSize({width:375,height:860});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));await page.screenshot({path:'/tmp/orphic-control-mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1050});await page.screenshot({path:'/tmp/orphic-control-desktop.png',fullPage:true});check('375px responsive layout has no document overflow');
      // Independent empty-tenant page must not inherit a deployment default tenant.
      const empty=await context.newPage();await empty.goto(`${origin}/?provider=platform`);const emptyBefore=requests.length;await empty.locator('nav [data-view="twin"]').click();await empty.getByRole('status').filter({hasText:'identifier'}).waitFor();assert.equal(await empty.locator('iframe').count(),0);assert.equal(requests.length,emptyBefore);await empty.close();check('Platform twin with blank global tenant makes no frame or backend call');
      assert.equal(await page.evaluate(()=>Object.keys(localStorage).length+Object.keys(sessionStorage).length),0);check('Control session stores no tokens, request drafts or responses in browser storage');
      assert.deepEqual(pageErrors,[]);check('No uncaught browser page errors in the exercised workflow');
      await context.close();
    } catch(error) { if(activePage){await activePage.screenshot({path:'/tmp/orphic-control-failure.png',fullPage:true,timeout:5000}).catch(()=>{});console.log(JSON.stringify({lastAction,state:await activePage.evaluate(()=>({disabled:(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled,dialog:!!document.querySelector('dialog[open]'),status:document.querySelector('.os-status')?.textContent,frameCount:document.querySelectorAll('iframe').length})).catch(()=>null)}));}throw error;} finally { await browser?.close();serve.closeAllConnections();await new Promise<void>((resolve,reject)=>serve.close(error=>error?reject(error):resolve())); }
  });
} catch(error) { failMessage=lastAction+': '+(error instanceof Error?error.message:'Browser rehearsal failed.'); }
const receipt={contract:'orphic.control-panel-browser-rehearsal.v1',generatedAt:new Date().toISOString(),result:failMessage?'failed':'passed',cases,checkCount:cases.length,pageErrors,requests,sourceHashes,frontendEntrySha256:sha(await readFile(path.join(root,'dist/index.html'))),scope:'Built frontend in Chromium with a loopback bearer bridge to actual compiled API/reviewer, disposable PostgreSQL and encrypted S3-compatible storage; actual isolated Node kernel for one retained computation. Gateway cookie/session/CSRF routing is a separate qualification. Synthetic fixtures and image digest do not establish deployed image identity, data rights, model accuracy, GPU availability or operational authority.',limitations:['Browser API traffic uses a local bearer-preserving proxy, not the deployed cookie/session gateway.','One earlier 15-second headless SwiftShader click-actionability timeout did not reproduce in the completed workflow; this frozen harness bounds it to 40 seconds. WebGL responsiveness and hardware rendering performance remain unqualified.','Earlier harness-only bootstrap and shared-cluster role-install concurrency failures were corrected by parent-only runtime identity bootstrap and sequential fixture setup.'],failure:failMessage};
await mkdir(path.dirname(output),{recursive:true});await writeFile(output,JSON.stringify(receipt,null,2)+'\n');
if(failMessage)throw new Error(failMessage);console.log(JSON.stringify({result:'passed',checks:cases.length,output}));
