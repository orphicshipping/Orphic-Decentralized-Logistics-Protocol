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
import { withProductFixture, verifyProductFixtureRemoved } from '../platform/industrial-data-platform/tests/product-test-fixture';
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
import { hostProtocolEnvironment, rehearseUnifiedCompute } from './local-stack-rehearsal/unified-compute';
import { installBrowserResponseCapture } from './local-stack-rehearsal/browser-response-capture';
import type { WriteTarget } from '../src/controlPanel/model';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'platform/industrial-data-platform');
const output = path.resolve(process.argv[2] || path.join(root, 'docs/evidence/local-observation-browser-2026-10-27.json'));
assert.equal(await stat(output).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}),false,'Use a fresh browser receipt path; historical evidence is never overwritten.');
const unified = process.env.ORPHIC_UNIFIED_ACCEPTANCE === 'true';
if (unified) Object.assign(process.env, hostProtocolEnvironment());
const database = process.env.CLOSURE_PRODUCT_PG_URL, endpoint = process.env.CLOSURE_E2E_S3_ENDPOINT;
assert.ok(database && endpoint, 'Disposable local PostgreSQL/S3 settings are required.');
assert.equal(process.env.ORPHIC_CONTROL_REHEARSAL, 'true', 'Set ORPHIC_CONTROL_REHEARSAL=true for this disposable local rehearsal.');
process.chdir(backend);
process.env.CLOSURE_PRODUCT_HTTP = 'true';
const moduleName = unified?'playwright-core':process.env.ORPHIC_BROWSER_MODULE || 'playwright-core';
const driverUrl=path.isAbsolute(moduleName)?pathToFileURL(moduleName).href:import.meta.resolve(moduleName);
const playwright = await import(driverUrl);
const driverVersion=JSON.parse(await readFile(new URL('./package.json',driverUrl),'utf8')).version as string;
const expectedBrowserVersion=unified?JSON.parse(await readFile(new URL('./browsers.json',driverUrl),'utf8')).browsers.find((b:{name:string})=>b.name==='chromium-headless-shell').browserVersion:null;
const cases: { case: string; result: 'passed' }[] = [], pageErrors: string[] = [];
const refusedReads: { scope:string; surface:string; status:number; receiptHash:string; auditEventHash:string }[] = [];
let browserVersion: string | null = null;
let observedMethodCount: number | null = null, downloads=0;
let lastAction = 'initialization';
const requests: { path: string; method: string; status: number; purpose: string | null }[] = [];
const check = (label: string) => { cases.push({ case: label, result: 'passed' }); console.log(label); };
const sha = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
const sourceFiles = ['src/core/engine.ts','src/controlPanel/main.ts','src/controlPanel/model.ts','src/controlPanel/api.ts','src/controlPanel/embedded.ts','src/controlPanel/panel.css','src/instrumentWorkbench/model.ts','src/instrumentWorkbench/main.ts','index.html','twin.html','scripts/rehearse-control-panel.ts',
  ...['src/pilot/surface-read.ts','src/pilot/read-policy.ts','src/governance/surface-schema.ts','src/scaling/postgres.ts','src/app/api/pilot/read/route.ts','src/app/api/pilot/review/read/route.ts','src/app/api/pilot/mcp/route.ts',
    'src/app/api/pilot/observations/route.ts','src/pilot/read-denial.ts','src/governance/read-denial-schema.ts','src/governance/observation-read-schema.ts','src/pilot/auth.ts','src/pilot/strict-json.ts','src/pilot/node-kernel-process.ts','src/pilot/process-guardian.ts','native/process-guardian.c','native/build-process-guardian.sh'].map(file=>`platform/industrial-data-platform/${file}`),
  ...(unified?['scripts/local-stack-rehearsal/unified-compute.ts','scripts/local-stack-rehearsal/alerts.ts','scripts/local-stack-rehearsal/host-kernel.ts','platform/industrial-data-platform/tests/fixtures/native-capability.ts','platform/industrial-data-platform/tests/product-test-fixture.ts','platform/industrial-data-platform/scripts/run-pilot-worker.ts','platform/industrial-data-platform/scripts/run-outbox-publisher.ts']:[])];
const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, sha(await readFile(path.join(root,file)))])));
let delayedCatalog: { reached: () => void; wait: Promise<void> } | null = null;
let delayedRead: { reached: () => void; wait: Promise<void>; completed: () => void } | null = null;
let failMessage: string | null = null;
let unifiedCase: Awaited<ReturnType<typeof rehearseUnifiedCompute>> | null = null;
let inactiveWorkspaceRendering: { before: number; after: number; paused: boolean; resumed: boolean } | null = null;
let responseCapture: Awaited<ReturnType<typeof installBrowserResponseCapture>> | null = null;
let originalResponseCapture: ReturnType<Awaited<ReturnType<typeof installBrowserResponseCapture>>['metadata']> | null = null;
try {
  await withProductFixture(database!, endpoint!, async fixture => {
    const roles = ['pilot:compute-read','pilot:compute','pilot:observation-retain','pilot:observation-read','pilot:state-read','pilot:state-write','pilot:package-write','pilot:package-govern','pilot:package-read','pilot:package-ack','pilot:export',...(unified?['pilot:workflow-read','pilot:workflow-manage','pilot:workflow-start','pilot:alerts-manage','pilot:alerts-read']:[])];
    const operator = await fixture.sign('browser-operator', roles);
    const reviewer = await fixture.sign('browser-reviewer', ['pilot:review','pilot:export']);
    const noRole = await fixture.sign('browser-operator', []);
    const noExport = await fixture.sign('browser-operator', roles.filter(role=>role!=='pilot:export'));
    const noObservation = await fixture.sign('browser-operator',roles.filter(role=>role!=='pilot:observation-read'));
    const foreignIdentity = await fixture.sign('browser-foreign',['pilot:observation-read'],'tenant-b');
    const agent = await fixture.sign('browser-agent', ['pilot:agent-read','pilot:compute-read','pilot:observation-read']);
    const agentOnly = await fixture.sign('browser-agent', ['pilot:agent-read']);
    const serve = createServer((req,res) => { void handle(req,res).catch(() => { if (!res.headersSent) res.writeHead(500, {'content-type':'application/json'}); if (!res.destroyed) res.end(JSON.stringify({error:'rehearsal-proxy-failed'})); }); });
    async function handle(req: IncomingMessage, res: ServerResponse) {
      const url = new URL(req.url || '/', 'http://local.test');
      if (url.pathname.startsWith('/api/pilot/') || url.pathname === '/health') {
        const chunks: Buffer[]=[];let size=0;for await(const part of req){const chunk=Buffer.from(part);size+=chunk.length;assert.ok(size<=256*1024,'Browser proxy request bound');chunks.push(chunk);}
        const route = url.pathname === '/health' ? '/api/pilot/health' : url.pathname;
        if (route === '/api/pilot/instruments' && delayedCatalog) { const gate=delayedCatalog;delayedCatalog=null;gate.reached();await gate.wait; }
        let readGate: typeof delayedRead = null;
        if (route === '/api/pilot/read' && delayedRead) { readGate=delayedRead;delayedRead=null;readGate.reached();await readGate.wait; }
        const headers = new Headers();for(const [name,value]of Object.entries(req.headers))if(value!==undefined&&name!=='host'&&name!=='connection'&&name!=='content-length')headers.set(name,Array.isArray(value)?value.join(','):value);
        const response=await fixture.invoke(async()=>{throw new Error('Compiled HTTP fixture was required.');},new Request(`http://local.test${route}${url.search}`,{method:req.method,headers,...(size?{body:Buffer.concat(chunks)}:{})}),route==='/api/pilot/review'||route==='/api/pilot/review/read');
        requests.push({path:`${route}${url.search}`,method:req.method||'GET',status:response.status,purpose:headers.get('x-read-purpose')});
        readGate?.completed();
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
    try { browser=await playwright.chromium.launch({...(unified||process.env.ORPHIC_CHROMIUM==='bundled'?{}:{executablePath:process.env.ORPHIC_CHROMIUM || '/usr/bin/chromium'}),headless:true,args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});browserVersion=await browser.version();if(unified)assert.equal(browserVersion,expectedBrowserVersion,'Unified acceptance requires the locked driver/browser pairing.');
      const context=await browser.newContext({viewport:{width:1440,height:1050},acceptDownloads:true});responseCapture=await installBrowserResponseCapture(context,origin);const page=await context.newPage();activePage=page;page.setDefaultTimeout(15_000);page.on('pageerror',(error:Error)=>pageErrors.push(error.message));
      page.on('download',()=>downloads++);
      await page.addInitScript({content:'globalThis.__name = (fn) => fn; if (globalThis.parent === globalThis) globalThis.orphicRuntimeAuthentication = { getAccessToken: () => '+JSON.stringify(operator)+' };'});
      await page.goto(`${origin}/?tenant=tenant-a&provider=synthetic&projection=browser-projection`);await page.getByRole('heading',{name:'Control panel',exact:true}).waitFor();
      assert.equal(requests.length,0);check('Opening built control panel performs no backend calls');
      const run=async(text:string,expectedPath?:string,expectedStatus=200)=>{lastAction='command '+text;console.log(lastAction);await page.getByLabel('Query or application command',{exact:true}).fill(text);const waiting=expectedPath?page.waitForResponse((r:any)=>new URL(r.url()).pathname===expectedPath&&r.status()===expectedStatus):null;await page.getByRole('button',{name:'Run',exact:true}).click({timeout:40_000});const response=waiting?await waiting:null;await page.waitForFunction(()=>!(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled);return response;};
      const read=async()=>JSON.parse(await page.getByLabel('Exact response JSON',{exact:true}).innerText());
      const useToken=async(token:string)=>page.evaluate((value:string)=>{(window as any).orphicRuntimeAuthentication={getAccessToken:()=>value};},token);
      const stage=async(target:string,body:unknown,confirm=true,expectedStatus=201)=>{
        lastAction='stage '+target;console.log(lastAction);await page.locator('nav [data-view="operations"]').click();await page.locator('nav [data-view="operations"][aria-current="page"]').waitFor();assert.equal(await page.locator('iframe[hidden]').evaluateAll((frames:HTMLIFrameElement[])=>frames.every(frame=>getComputedStyle(frame).display==='none')),true,'Inactive workspaces must be visually hidden.');if(!await page.locator('.os-editor').evaluate((node:HTMLDetailsElement)=>node.open))await page.locator('.os-editor summary').click();
        await page.getByLabel('Request target',{exact:true}).selectOption(target);await page.getByLabel('Exact request JSON',{exact:true}).fill(JSON.stringify(body));
        const before=requests.length;await page.getByRole('button',{name:'Review exact request…',exact:true}).click();await page.getByRole('dialog').waitFor();
        assert.equal(requests.length,before,'Preview does not send an API request');
        if(!confirm){await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(requests.length,before);return null;}
        const routes:Record<WriteTarget,string>={observation:'observations',disposition:'observations',alerts:'alerts',state:'state',package:'packages',review:'review',shadow:'shadow',compute:'compute',replay:'replay',acquire:'acquire',acquisition:'acquisition',workflow:'workflows',read:'read','review-read':'review/read',mcp:'mcp'};
        assert.ok(Object.hasOwn(routes,target),'Every staged target needs an explicit expected API route.');
        const waiting=page.waitForResponse((r:any)=>new URL(r.url()).pathname===`/api/pilot/${routes[target as WriteTarget]}`&&r.request().method()==='POST');
        await page.getByRole('button',{name:'Confirm this exact request',exact:true}).click();const response=await waiting;assert.equal(response.status(),expectedStatus,`Unexpected API status for ${target}`);await page.getByRole('dialog').waitFor({state:'detached'});return expectedStatus<400?read():null;
      };
      const inspectRefusal=async(response:any,scope:string,surface:string,forbiddenValues:string[]=[],capturedBody?:any)=>{
        const headers=response.headers(),receiptHash=headers['x-denied-read-receipt-hash'],auditEventHash=headers['x-denied-read-audit-hash'];
        assert.match(receiptHash??'',/^[a-f0-9]{64}$/);assert.match(auditEventHash??'',/^[a-f0-9]{64}$/);
        assert.equal(headers['x-denied-read-scope'],scope);assert.equal(headers['x-denied-read-surface'],surface);assert.equal(headers['x-read-receipt-hash'],undefined);assert.equal(headers['x-result-digest'],undefined);
        const receipt=(await fixture.owner.pool.query('SELECT * FROM scale_runtime.read_receipt WHERE receipt_hash=$1',[receiptHash])).rows[0];
        assert.equal(receipt.tenant_id,'tenant-a');assert.equal(receipt.subject,'browser-operator');assert.equal(receipt.decision,'DENIED');assert.equal(receipt.surface,surface);assert.equal(receipt.result_digest,null);assert.equal(receipt.result_count,null);assert.match(receipt.resource,/^read-requests\/[a-f0-9]{64}$/);
        const audit=(await fixture.owner.pool.query('SELECT * FROM scale_runtime.audit_log WHERE event_hash=$1',[auditEventHash])).rows[0];
        assert.equal(audit.action,'read.denied');assert.equal(audit.outcome,'denied');assert.equal(audit.tenant_id,'tenant-a');assert.equal(audit.actor_id,'browser-operator');assert.equal(audit.detail.readReceiptHash,receiptHash);assert.equal(audit.detail.route,scope);assert.equal(audit.detail.surface,surface);assert.equal(audit.detail.status,response.status());assert.equal(audit.resource,receipt.resource);
        assert.deepEqual(Object.keys(audit.detail).sort(),['errorCode','readReceiptHash','requestDigest','route','status','surface']);assert.equal(receipt.resource,`read-requests/${audit.detail.requestDigest}`);
        const custody=JSON.stringify({receipt,audit});for(const value of [...forbiddenValues,'Bearer ',operator,noObservation])assert.equal(custody.includes(value),false,'Denied custody cannot retain raw request/source bytes or tokens.');
        const body=capturedBody??await responseCapture!.json(response);assert.equal(body.observation,undefined);assert.equal(body.bundle,undefined);assert.equal(body.result,undefined);
        assert.ok((await page.getByRole('status').innerText()).includes(`Refused-read receipt ${receiptHash}.`),'The control terminal exposes the durable refusal reference.');
        refusedReads.push({scope,surface,status:response.status(),receiptHash,auditEventHash});return receiptHash;
      };
      const exportInspection=async(options:{cancel?:boolean;status?:number;path?:string}={})=>{
        lastAction='fresh export';const before=requests.length,beforeDownloads=downloads;
        await page.getByRole('button',{name:'Review fresh export…',exact:true}).click();await page.getByRole('dialog').waitFor();
        assert.equal(requests.length,before,'Export preview is local.');assert.equal(downloads,beforeDownloads);
        if(options.cancel){await page.getByRole('button',{name:'Cancel',exact:true}).click();await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(requests.length,before);assert.equal(downloads,beforeDownloads);return null;}
        const status=options.status??200,route=options.path??'/api/pilot/read';
        // Capture the HTTP bytes before the subsequent blob download can make
        // Chromium discard its network-resource identifier.
        const waiting=page.waitForResponse((r:any)=>new URL(r.url()).pathname===route&&r.request().method()==='POST'&&r.status()===status).then(async(response:any)=>({response,payload:await responseCapture!.json(response)}));
        const download=status<400?page.waitForEvent('download'):null;
        await page.getByRole('button',{name:'Confirm this exact request',exact:true}).click();const {response,payload}=await waiting;await page.getByRole('dialog').waitFor({state:'detached'});
        assert.equal(response.request().headers()['x-read-purpose'],'read-surface:export');
        const body=response.request().postDataJSON();assert.deepEqual(Object.keys(body).sort(),['source','surface']);assert.equal(body.surface,'export');
        if(status>=400){assert.equal(downloads,beforeDownloads,'A refused fresh read cannot download cached bytes.');await inspectRefusal(response,route==='/api/pilot/review/read'?'review-read':'read','export',[],payload);return null;}
        const file=await download;assert.equal(await file.failure(),null);assert.equal(file.suggestedFilename(),'orphic-inspection.json');
        const filename=await file.path();assert.ok(filename);const value=JSON.parse(await readFile(filename,'utf8'));assert.deepEqual(value,payload,'Downloaded bytes represent this fresh server response, not the prior result pane.');
        const custody=response.headers();assert.match(custody['x-read-receipt-hash'],/^[a-f0-9]{64}$/);assert.match(custody['x-source-read-receipt-hash'],/^[a-f0-9]{64}$/);
        assert.notEqual(custody['x-read-receipt-hash'],custody['x-source-read-receipt-hash']);assert.equal(custody['x-read-surface'],'export');
        assert.equal(downloads,beforeDownloads+1);return{value,source:body.source,custody};
      };
      const catalogResponse=await run('catalog','/api/pilot/instruments');const catalog=await read();assert.equal(catalog.transformations.length,scalingTransformationCatalog(backend).length);assert.ok(catalog.transformations.length>=97);observedMethodCount=catalog.transformations.length;check('Actual compiled catalog API exposes every current registered method with read custody');
      assert.ok((await page.locator('.os-inspector dl').innerText()).includes('Read receipt'));
      await exportInspection({cancel:true});check('Fresh export preview and cancel neither query the API nor create a download');
      await useToken(noExport);await exportInspection({status:403});assert.equal((await fixture.owner.pool.query("SELECT count(*)::int AS n FROM scale_runtime.read_receipt WHERE surface='export' AND decision='ALLOWED'")).rows[0].n,0);check('Current explicit export role is required even when an inspection is already cached');
      await useToken(operator);const exportedCatalog=await exportInspection();assert.ok(exportedCatalog);assert.equal(exportedCatalog.value.transformations.length,catalog.transformations.length);assert.deepEqual(exportedCatalog.source,{kind:'catalog'});assert.notEqual(exportedCatalog.custody['x-source-read-receipt-hash'],catalogResponse.headers()['x-read-receipt-hash'],'Export reopens the source instead of projecting the cached inspection witness.');check('Confirmed browser export downloads a fresh scoped API response with linked source and export custody');
      await useToken(agent);const initialized=await stage('mcp',{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',clientInfo:{name:'local-browser-rehearsal',version:'1'},capabilities:{}}},true,200);assert.equal(initialized.result.protocolVersion,'2025-06-18');
      const tools=await stage('mcp',{jsonrpc:'2.0',id:2,method:'tools/list'},true,200);assert.deepEqual(tools.result.tools.map((tool:{name:string})=>tool.name),['inspect_retained']);
      const agentRead=await stage('mcp',{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'inspect_retained',arguments:{source:{kind:'catalog'}}}},true,200);assert.equal(agentRead.result.structuredContent.transformations.length,catalog.transformations.length);assert.equal(agentRead.result.isError,false);
      assert.ok((await page.locator('.os-inspector dl').innerText()).includes('read-surface:mcp'));check('Browser terminal reaches read-only MCP initialization, tool discovery and a fresh retained catalog inspection');
      await useToken(agentOnly);const missingResourceRole=await stage('mcp',{jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'inspect_retained',arguments:{source:{kind:'catalog'}}}},true,200);assert.equal(missingResourceRole.result.isError,true);assert.equal(missingResourceRole.result.structuredContent,undefined);
      await useToken(agent);const unknownTool=await stage('mcp',{jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'execute',arguments:{command:'anything'}}},true,200);assert.equal(unknownTool.error.code,-32602);assert.equal((await fixture.owner.pool.query('SELECT count(*)::int AS n FROM scale_runtime.compute_job')).rows[0].n,0);check('MCP permission supplements existing resource roles and cannot introduce an execution tool');await useToken(operator);
      await run('health','/health');assert.equal((await read()).status,'ready');check('Gateway health command observes actual database and object-store readiness');
      await run('method acquisition.extract-usgs');const instruments=page.frameLocator('iframe[title="Instruments"]');await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).waitFor();assert.equal(await instruments.getByLabel('Tenant ID',{exact:true}).getAttribute('readonly'),'');
      await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).click();await instruments.getByRole('heading',{name:'acquisition.extract-usgs',exact:true}).waitFor();check('Selected method opens preserved instrument workbench and inherits parent runtime identity');
      await useToken(noRole);await instruments.getByRole('button',{name:'Inspect catalog',exact:true}).click();await instruments.getByRole('status').filter({hasText:'HTTP 403'}).waitFor();
      await page.evaluate(()=>{delete(window as any).orphicRuntimeAuthentication;});
      assert.equal(await instruments.locator('body').evaluate(async()=>{try{await(window as any).orphicRuntimeAuthentication.getAccessToken();return false;}catch{return true;}}),true);await useToken(operator);check('Embedded identity resolves parent bridge per request and refuses removed identity');
      await stage('observation',{observation:{id:'cancelled-browser-source',value:0}},false);assert.equal((await fixture.owner.pool.query('SELECT count(*)::int AS n FROM scale_runtime.temporal_claim')).rows[0].n,0);check('Exact request preview and cancel make no API request');
      const item=operationsRehearsalCases().find(item=>item.transformationId==='acquisition.extract-usgs')!;
      const payload:Record<string,unknown>={...(item.payload as Record<string,unknown>),tenantId:'tenant-a'};const sourceId=(payload.inputObservationIds as string[])[0];
      const literal='<img src=x onerror="window.__untrustedExecuted=true">';
      const partialObservation={id:sourceId,tenantId:'tenant-a',synthetic:true,partial:true,amount:null,zero:0,capacity:null,coverage:{status:'partial',fraction:0.25},valid:{from:'2026-10-27T12:00:00.000Z',to:'2026-10-27T13:00:00.000Z'},conflictsWith:['competing-browser-source'],rawDocumentJson:payload.rawDocumentJson,note:literal};
      const source=await stage('observation',{observation:partialObservation});assert.equal(source.observationId,sourceId);check('Confirmed browser request retains actual encrypted source observation with zero/null');
      const observationCommand=`observation ${source.observationId} ${source.observationDigest}`;
      const observationResponse=await run(observationCommand,'/api/pilot/observations'),observationEnvelope=await read();
      assert.deepEqual(observationEnvelope.observation,partialObservation);assert.equal(Object.hasOwn(observationEnvelope.observation,'unobserved'),false);assert.equal(observationEnvelope.standing,'UNADMITTED');assert.equal(observationEnvelope.authoritative,false);assert.equal(observationResponse.headers()['x-observation-digest'],source.observationDigest);assert.equal(observationResponse.headers()['x-result-digest'],source.observationDigest.slice(7));check('Observation command reads the exact retained digest and preserves partial coverage, zero, null, absence, interval and conflicts');
      const exportedObservation=await exportInspection();assert.ok(exportedObservation);assert.deepEqual(exportedObservation.value,observationEnvelope);assert.deepEqual(exportedObservation.source,{kind:'observation',observationId:source.observationId,observationDigest:source.observationDigest});assert.notEqual(exportedObservation.custody['x-source-read-receipt-hash'],observationResponse.headers()['x-read-receipt-hash']);check('Observation export reopens only its exact identity/digest selector and preserves the original partial evidence');
      await run('clear');await useToken(noObservation);
      const noObservationResponse=await run(observationCommand,'/api/pilot/observations',403);await inspectRefusal(noObservationResponse,'observations','api',[source.observationId,source.observationDigest,literal]);assert.equal(await page.getByLabel('Exact response JSON',{exact:true}).innerText(),'No inspection selected.');check('Missing observation-read role returns no source content and logs a digest-only durable refused-read receipt');
      await run('clear');await useToken(foreignIdentity);
      const beforeForeign=(await fixture.owner.pool.query('SELECT (SELECT count(*) FROM scale_runtime.read_receipt)::int AS receipts,(SELECT count(*) FROM scale_runtime.audit_log)::int AS audits')).rows[0];
      const foreignResponse=await run(observationCommand,'/api/pilot/observations',403),foreignBody=await foreignResponse.json();assert.equal(foreignBody.observation,undefined);assert.equal(foreignResponse.headers()['x-denied-read-receipt-hash'],undefined);assert.equal(foreignResponse.headers()['x-denied-read-audit-hash'],undefined);assert.equal(foreignResponse.headers()['x-read-receipt-hash'],undefined);assert.equal((await page.getByRole('status').innerText()).includes('Refused-read receipt'),false);assert.equal(await page.getByLabel('Exact response JSON',{exact:true}).innerText(),'No inspection selected.');
      const afterForeign=(await fixture.owner.pool.query('SELECT (SELECT count(*) FROM scale_runtime.read_receipt)::int AS receipts,(SELECT count(*) FROM scale_runtime.audit_log)::int AS audits')).rows[0];assert.deepEqual(afterForeign,beforeForeign);check('Mismatched tenant identity cannot return observation bytes or manufacture read/denial custody in either tenant');
      await run('clear');await useToken(operator);const wrongDigestResponse=await run(`observation ${source.observationId} sha256:${'f'.repeat(64)}`,'/api/pilot/observations',404);await inspectRefusal(wrongDigestResponse,'observations','api',[source.observationId,literal]);check('An unknown exact observation digest fails with retained refusal custody and no fallback to a same-id source');
      await useToken(agent);const agentObservation=await stage('mcp',{jsonrpc:'2.0',id:6,method:'tools/call',params:{name:'inspect_retained',arguments:{source:{kind:'observation',observationId:source.observationId,observationDigest:source.observationDigest}}}},true,200);assert.deepEqual(agentObservation.result.structuredContent.observation,partialObservation);assert.equal(agentObservation.result.isError,false);check('Read-only MCP reaches the same exact retained observation through its original observation role and custody boundary');await useToken(operator);
      const references=[{observationId:source.observationId,observationDigest:source.observationDigest}];
      const claim=await stage('state',{id:'claim-browser',entityId:'shipment-browser',predicate:'eta',value:{eta:null,zero:0,note:literal},valid:{from:'2026-10-26T00:00:00.000Z',to:null},sourceEvidence:references,corrects:null,status:'ASSERTED'});assert.equal(claim.claim.id,'claim-browser');
      await run(`state shipment-browser 2026-10-27T12:00:00.000Z ${new Date(Date.now()+1000).toISOString()}`,'/api/pilot/state');const state=await read();assert.equal(state.state.claims[0].value.zero,0);assert.equal(state.state.claims[0].value.eta,null);assert.equal(await page.evaluate(()=>(window as any).__untrustedExecuted===true),false);assert.equal(await page.locator('.os-inspector img').count(),0);check('State terminal reconstructs actual temporal rows and renders untrusted strings as literal JSON');
      const original=scalingTransformationCatalog(backend).find(spec=>spec.id===item.transformationId)!;
      const spec=(await fixture.owner.registerTransformation({...original,deployment:'immutable-image',imageDigest:process.env.PILOT_NODE_IMAGE_DIGEST||`sha256:${'8'.repeat(64)}`})).spec;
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
      const exportedReview=await exportInspection({path:'/api/pilot/review/read'});assert.ok(exportedReview);assert.equal(exportedReview.value.ready,true);assert.deepEqual(exportedReview.source,{kind:'review',actionDigest:grant.action.actionDigest});check('Reviewer export uses its separate compiled service and links an exact fresh action-status read');
      await useToken(operator);await run('delivery browser-grant browser-delivery browser-inspection');const released=page.waitForResponse((r:any)=>new URL(r.url()).pathname==='/api/pilot/packages'&&r.status()===200);await page.getByRole('button',{name:'Confirm this release',exact:true}).click();await released;await page.getByRole('dialog').waitFor({state:'detached'});const delivery=await read();assert.equal(delivery.bundle.artifacts.length,3);assert.equal(delivery.receipt.recipientId,'browser-operator');check('Reviewed package release returns exact retained bundle and recipient custody');
      const exportedDelivery=await exportInspection();assert.ok(exportedDelivery);assert.equal(exportedDelivery.value.bundle.artifacts.length,3);assert.deepEqual(exportedDelivery.source,{kind:'package',mode:'delivery',grantId:'browser-grant',deliveryId:'browser-delivery',purpose:'browser-inspection'});check('Delivered-package export preserves exact recipient, grant, delivery and original purpose');
      // Independent revocation models a custodian withdrawing access while the
      // recipient still has an earlier delivery response in the result pane.
      await fixture.owner.revokeProductGrant({tenantId:'tenant-a',subject:'independent-browser-custodian',grantId:'browser-grant',reason:'Synthetic permission withdrawn after inspection.'});
      assert.equal((await read()).bundle.artifacts.length,3,'The old response remains available to make this a cache-reuse regression.');
      await exportInspection({status:403});check('Revoked package grant prevents a fresh browser export despite an earlier cached bundle');
      await stage('package',{operation:'acknowledge-delivery',deliveryId:'browser-delivery',receiptDigest:delivery.receipt.digest});
      await stage('package',{operation:'correct',draft:{id:'browser-correction',packageId:'browser-dossier',version:'1',correctedMemberIds:['evidence'],replacementPackage:null,evidence:references[0]}});
      await run('correction browser-correction','/api/pilot/packages');assert.equal((await read()).notificationClosure.closed,false);
      await run('notice browser-correction browser-delivery','/api/pilot/packages');const notice=await read();await stage('package',{operation:'acknowledge-correction',correctionId:'browser-correction',deliveryId:'browser-delivery',noticeDigest:notice.notice.digest});
      await run('correction browser-correction','/api/pilot/packages');assert.equal((await read()).notificationClosure.closed,true);check('Original delivery acknowledgement does not close a later correction; exact notice acknowledgement does');
      let releaseGate!:()=>void, reachedGate!:()=>void;const reached=new Promise<void>(resolve=>{reachedGate=resolve;});const gate=new Promise<void>(resolve=>{releaseGate=resolve;});delayedCatalog={reached:reachedGate,wait:gate};
      await page.getByLabel('Query or application command',{exact:true}).fill('catalog');await page.getByRole('button',{name:'Run',exact:true}).click();await reached;
      await page.getByLabel('Workspace tenant',{exact:true}).fill('tenant-b');await page.getByLabel('Workspace tenant',{exact:true}).fill('tenant-a');releaseGate();await page.waitForFunction(()=>!(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled);await page.waitForTimeout(150);
      assert.equal((await page.getByLabel('Exact response JSON',{exact:true}).innerText()).includes('instrumentation.local-catalog.v1'),false);assert.equal(await page.locator('iframe').count(),0);assert.equal(await page.getByRole('status').evaluate((node:HTMLElement)=>node.classList.contains('os-error')),false);check('A→B→A tenant switch cancels/discards delayed actual API response and clears embedded scopes without stale error status');
      await run('catalog','/api/pilot/instruments');
      let releaseRead!:()=>void,reachedRead!:()=>void,completeRead!:()=>void;
      const readReached=new Promise<void>(resolve=>{reachedRead=resolve;}),readWait=new Promise<void>(resolve=>{releaseRead=resolve;}),readCompleted=new Promise<void>(resolve=>{completeRead=resolve;});
      delayedRead={reached:reachedRead,wait:readWait,completed:completeRead};const downloadsBeforeTenantChange=downloads;
      await page.getByRole('button',{name:'Review fresh export…',exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:'Confirm this exact request',exact:true}).click();await readReached;
      // A modal prevents ordinary outside clicks. Dispatch actual workspace
      // input events to model an independently initiated tenant replacement.
      await page.getByLabel('Workspace tenant',{exact:true}).evaluate((node:HTMLInputElement)=>{for(const tenant of ['tenant-b','tenant-a']){node.value=tenant;node.dispatchEvent(new Event('input',{bubbles:true}));}});releaseRead();await readCompleted;
      await page.waitForFunction(()=>!(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled);await page.waitForTimeout(150);
      assert.equal(downloads,downloadsBeforeTenantChange);assert.equal(await page.getByRole('button',{name:'Review fresh export…',exact:true}).isDisabled(),true);assert.ok((await page.getByLabel('Exact response JSON',{exact:true}).innerText()).includes('Tenant changed.'));assert.equal(await page.locator('iframe').count(),0);assert.equal(await page.getByRole('status').evaluate((node:HTMLElement)=>node.classList.contains('os-error')),false);check('Programmatic A→B→A workspace input aborts an in-flight fresh export without downloading old bytes or replacing the new tenant status with an old error');
      await run('open twin');const twin=page.frameLocator('iframe[title="Geographic twin"]');await page.waitForFunction(()=>{const frame=document.querySelector('iframe[title="Geographic twin"]')as HTMLIFrameElement;return !!(frame?.contentWindow as any)?.payloadEarth?.api;},undefined,{timeout:40_000});
      const twinUrl=await page.locator('iframe[title="Geographic twin"]').getAttribute('src');assert.ok(twinUrl?.includes('provider=synthetic')&&twinUrl.includes('projection=browser-projection'));
      await run('twin find Toronto');assert.ok((await page.getByRole('log').innerText()).includes('TORONTO'));await page.locator('nav [data-view="operations"]').click();await run('open twin');assert.equal(await page.locator('iframe[title="Geographic twin"]').getAttribute('src'),twinUrl);check('Existing geographic engine, source/projection selection and command grammar survive workspace switching');
      await page.locator('iframe[title="Geographic twin"]').scrollIntoViewIfNeeded();await twin.getByRole('link',{name:'Open the shared Orphic control panel'}).click();await page.waitForFunction(()=>document.querySelector('[data-view="overview"]')?.getAttribute('aria-current')==='page');check('Same-origin child navigation returns to shared shell instead of nesting another control panel');
      const readHiddenRender=()=>twin.locator('body').evaluate(()=>{const engine=(window as any).payloadEarth.api.engine;return{frames:engine.renderer.info.render.frame,finite:Number.isFinite(engine.camera.aspect)};});const hiddenBefore=await readHiddenRender();await page.waitForTimeout(250);const hiddenAfter=await readHiddenRender();assert.equal(hiddenAfter.frames,hiddenBefore.frames);assert.equal(hiddenAfter.finite,true);inactiveWorkspaceRendering={before:hiddenBefore.frames,after:hiddenAfter.frames,paused:true,resumed:false};check('Inactive twin stops rendering while its frame, camera and controls remain retained');
      await run('open twin');assert.equal(await page.locator('iframe[title="Geographic twin"]').getAttribute('src'),twinUrl);await page.waitForFunction((prior:number)=>{const frame=document.querySelector('iframe[title="Geographic twin"]')as HTMLIFrameElement;return (frame?.contentWindow as any)?.payloadEarth?.api?.engine.renderer.info.render.frame>prior;},hiddenAfter.frames,{timeout:10000});inactiveWorkspaceRendering.resumed=true;await page.locator('nav [data-view="overview"]').click();check('Reopening the retained twin resumes rendering without replacing its selected source or frame');
      // Hold the existing child's async command seam while replacing its scope.
      // The shared shell must discard success replies as well as stale errors.
      await page.evaluate(()=>{const frame=document.querySelector('iframe[title="Geographic twin"]')as HTMLIFrameElement;(frame.contentWindow as any).payloadEarth.api.runCommand=()=>new Promise(resolve=>{(window as any).__releaseOldTwin=()=>resolve({oldScopeMarker:'old-tenant-twin-reply'});});});
      await run('twin find Toronto');await page.waitForFunction(()=>typeof(window as any).__releaseOldTwin==='function');await page.getByLabel('Workspace tenant',{exact:true}).evaluate((node:HTMLInputElement)=>{for(const tenant of ['tenant-b','tenant-a']){node.value=tenant;node.dispatchEvent(new Event('input',{bubbles:true}));}(window as any).__releaseOldTwin();delete(window as any).__releaseOldTwin;});await page.waitForTimeout(150);assert.equal((await page.getByRole('log').innerText()).includes('old-tenant-twin-reply'),false);assert.equal(await page.getByRole('status').evaluate((node:HTMLElement)=>node.classList.contains('os-error')),false);check('A delayed embedded command cannot append its old tenant reply or error after a workspace change');
      await page.keyboard.press('Control+k');assert.equal(await page.getByLabel('Query or application command',{exact:true}).evaluate((node:HTMLElement)=>node===document.activeElement),true);check('Keyboard shortcut focuses shared terminal');
      await page.setViewportSize({width:375,height:860});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));if(!unified)await page.screenshot({path:output+'.mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1050});if(!unified)await page.screenshot({path:output+'.desktop.png',fullPage:true});check('375px responsive layout has no document overflow');
      // Independent empty-tenant page must not inherit a deployment default tenant.
      const empty=await context.newPage();await empty.goto(`${origin}/?provider=platform`);const emptyBefore=requests.length;await empty.locator('nav [data-view="twin"]').click();await empty.getByRole('status').filter({hasText:'identifier'}).waitFor();assert.equal(await empty.locator('iframe').count(),0);assert.equal(requests.length,emptyBefore);await empty.close();check('Platform twin with blank global tenant makes no frame or backend call');
      assert.equal(await page.evaluate(()=>Object.keys(localStorage).length+Object.keys(sessionStorage).length),0);check('Control session stores no tokens, request drafts or responses in browser storage');
      if(unified){await page.bringToFront();assert.equal(await page.evaluate(()=>document.visibilityState),'visible');await page.exposeBinding('__orphicAcceptanceAccessToken',()=>fixture.sign('browser-operator',roles));await page.evaluate(()=>{(window as any).orphicRuntimeAuthentication={getAccessToken:()=>(window as any).__orphicAcceptanceAccessToken()};});await stage('observation',{observation:{id:'post-resize-preview',tenantId:'tenant-a',value:null}},false);check('Shared request preview remains interactive after twin navigation, viewport changes and a second page closes');unifiedCase=await rehearseUnifiedCompute({fixture,backend,check,stage,run,read});}
      assert.deepEqual(pageErrors,[]);check('No uncaught browser page errors in the exercised workflow');
      await context.close();
    } catch(error) { if(activePage){await activePage.screenshot({path:'/tmp/orphic-control-failure.png',fullPage:true,timeout:5000}).catch(()=>{});console.log(JSON.stringify({lastAction,state:await activePage.evaluate(()=>({disabled:(document.querySelector('.os-command-form button')as HTMLButtonElement)?.disabled,dialog:!!document.querySelector('dialog[open]'),status:document.querySelector('.os-status')?.textContent,frameCount:document.querySelectorAll('iframe').length})).catch(()=>null)}));}throw error;} finally { if(responseCapture){responseCapture.close();originalResponseCapture=responseCapture.metadata();}await browser?.close();serve.closeAllConnections();await new Promise<void>((resolve,reject)=>serve.close(error=>error?reject(error):resolve())); }
  });
  if(unifiedCase) unifiedCase.fixtureCleanup=await verifyProductFixtureRemoved(database!,endpoint!,unifiedCase.resources);
} catch(error) { failMessage=lastAction+': '+(error instanceof Error?error.message:'Browser rehearsal failed.'); }
for(const [file,digest]of Object.entries(sourceHashes))if(sha(await readFile(path.join(root,file)))!==digest)failMessage=`Source changed during rehearsal: ${file}`;
const receipt={contract:'orphic.control-panel-browser-rehearsal.v3',generatedAt:new Date().toISOString(),result:failMessage?'failed':'passed',cases,checkCount:cases.length,pageErrors,observedMethodCount,downloads,refusedReads,requests,sourceHashes,frontendEntrySha256:sha(await readFile(path.join(root,'dist/index.html'))),backendBuildId:await readFile(path.join(backend,'.next/BUILD_ID'),'utf8'),browser:{chromium:process.env.ORPHIC_CHROMIUM||'/usr/bin/chromium',version:browserVersion,driver:'playwright-core',driverVersion},scope:'Built frontend in Chromium with a loopback bearer bridge to actual compiled API/reviewer, disposable PostgreSQL and encrypted S3-compatible storage; exact partial observation inspection/export, authenticated digest-only refusal/audit custody and mismatched-tenant non-attribution, actual guarded isolated Node computation, current permission/recipient grant checks, read-only MCP and tenant-generation cancellation. Gateway cookie/session/CSRF routing is a separate qualification. Synthetic fixtures and image digest do not establish deployed image identity, data rights, model accuracy, GPU availability or operational authority.',limitations:['Browser API traffic uses a local bearer-preserving proxy, not the deployed cookie/session gateway.','Headless SwiftShader responsiveness and hardware rendering performance remain unqualified.','Only the listed synthetic workflow and current local build are exercised; broader production workload, data-rights and operational acceptance remain separate.'],failure:failMessage};
await mkdir(path.dirname(output),{recursive:true});await writeFile(output,JSON.stringify({...receipt,browser:{...receipt.browser,chromium:unified?'bundled-headless-shell':receipt.browser.chromium,expectedBrowserVersion},visualCapture:unified?'SEPARATE_UNQUALIFIED_FULL_PAGE_WEBGL_CAPTURE':'LEGACY_SCREENSHOTS',inactiveWorkspaceRendering,unifiedCase,originalResponseCapture},null,2)+'\n',{flag:'wx'});
if(failMessage)throw new Error(failMessage);console.log(JSON.stringify({result:'passed',checks:cases.length,output}));
