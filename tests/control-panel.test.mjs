import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, stageRequest, freshExportRequest, WorkspaceSession, framePath } from '../src/controlPanel/model.ts';
import { ControlApi } from '../src/controlPanel/api.ts';
import { parseBoundedJson } from '../src/instrumentWorkbench/model.ts';

const hash='a'.repeat(64), origin='https://orphic.example', tenantId='tenant-a';
test('terminal maps explicit time, recipient and exact action scopes to bounded existing APIs',()=>{
  const state=parseCommand('state shipment-1 2026-10-27T12:00:00Z 2026-10-27T13:00:00.000Z');
  const url=new URL(state.request.path,origin);
  assert.equal(url.pathname,'/api/pilot/state');assert.equal(url.searchParams.get('knownAt'),'2026-10-27T13:00:00.000Z');assert.equal(state.request.purpose,'temporal-state-inspection');
  assert.equal(parseCommand(`reviews ${hash.toUpperCase()}`).request.purpose,'review-action-status');
  for(const command of ['status job-1','result job-1','package dossier 1','correction correction-1','notice correction-1 delivery-1'])assert.equal(parseCommand(command).request.effect,'inspect');
  const delivery=parseCommand('delivery grant-1 delivery-1 margin-review').request;
  assert.equal(delivery.method,'GET');assert.equal(delivery.effect,'release');assert.equal(delivery.purpose,'margin-review');
  assert.equal(framePath('twin'),'twin.html');assert.equal(framePath('world'),'twin.html');assert.equal(framePath('state'),null);
  assert.deepEqual(parseCommand('open world'),{kind:'open',view:'world'});
});
test('terminal refuses ambiguous dates, extra arguments, arbitrary URLs and shell dispatch',()=>{
  for(const command of ['rm -rf /','curl https://bad.invalid','https://bad.invalid','open ../../etc','status job-1 extra','reviews xyz','delivery grant delivery','state id 2026-02-30T00:00:00Z 2026-10-27T00:00:00Z','help\nopen twin'])assert.throws(()=>parseCommand(command),command);
  assert.deepEqual(parseCommand('OPEN TWIN'),{kind:'open',view:'twin'});
  assert.deepEqual(parseCommand('twin find Rotterdam'),{kind:'twin',text:'find Rotterdam'});
  assert.deepEqual(parseCommand('scene help'),{kind:'scene',text:'help'});
});
test('staged requests preserve zero/null/absence and refuse duplicate or foreign tenant data',()=>{
  const request=stageRequest('state','{"value":{"known":0,"unknown":null},"id":"claim-1"}',tenantId);
  assert.equal(request.path,'/api/pilot/state');assert.equal(request.effect,'change');assert.deepEqual(JSON.parse(JSON.stringify(request.body)),{value:{known:0,unknown:null},id:'claim-1'});
  assert.equal(Object.hasOwn(request.body.value,'missing'),false);
  for(const body of ['{"id":1,"id":2}','{"value":1e-9999}','{"tenantId":"tenant-b"}','{"payload":{"tenantId":"tenant-b"}}'])assert.throws(()=>stageRequest('compute',body,tenantId));
  assert.throws(()=>stageRequest('__proto__','{}',tenantId));
});
test('tenant epochs abort pending work and reject even an A→B→A response',()=>{
  const session=new WorkspaceSession();session.change(tenantId);const captured=session.capture();session.change('tenant-b');session.change(tenantId);
  assert.equal(captured.signal.aborted,true);assert.throws(captured.assertCurrent,/Tenant changed/);assert.equal(session.capture().tenantId,tenantId);
});
test('constructing and staging a control client makes no requests; actual requests rotate identity and bind purpose',async()=>{
  const calls=[];let tokens=0;
  const api=new ControlApi({origin,tenantId,accessToken:()=>`fixture-${++tokens}`,fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json({tenantId,value:0,absent:null},{headers:{'x-read-receipt-hash':hash,'x-result-digest':hash}});}});
  const staged=stageRequest('state','{"id":"claim-1"}',tenantId);assert.equal(calls.length,0);
  await api.request(parseCommand('status job-1').request);await api.request(staged);
  assert.equal(calls[0].options.headers['x-read-purpose'],'compute-status');assert.equal(calls[1].options.method,'POST');assert.equal(calls[1].options.headers.authorization,'Bearer fixture-2');
  for(const call of calls){assert.equal(new URL(call.url).origin,origin);assert.equal(call.options.credentials,'same-origin');assert.equal(call.options.redirect,'error');assert.equal(call.options.cache,'no-store');}
});
test('client refuses unsafe destinations, hidden read bodies, delivery without release intent and foreign responses',async()=>{
  let calls=0;const api=new ControlApi({origin,tenantId,fetcher:async()=>{calls++;return Response.json({tenantId:'tenant-b'});}});
  for(const path of ['https://outside.invalid/api/pilot/state','/api/pilot/metrics','/api/pilot/compute/extra','/oauth2/callback'])await assert.rejects(()=>api.request({path,method:'GET',effect:'inspect',purpose:null}));
  await assert.rejects(()=>api.request({...parseCommand('delivery grant delivery purpose').request,effect:'inspect'}),/release/);
  await assert.rejects(()=>api.request({...parseCommand('status job').request,body:{hidden:true}}),/hidden/);
  assert.equal(calls,0);await assert.rejects(()=>api.request(parseCommand('status job').request),/Response tenant/);
});
test('delivery inspection accepts its bounded payload while other views retain smaller limits and error sessions stay explicit',async()=>{
  const delivery=parseCommand('delivery grant delivery exact-purpose').request;
  const document={tenantId,bundle:{tenantId,values:Array(6000).fill(0),text:'x'.repeat(100_000)},unknown:null};
  const api=new ControlApi({origin,tenantId,fetcher:async()=>Response.json(document)});
  const response=await api.request(delivery);assert.equal(response.value.bundle.values.length,6000);assert.equal(response.value.unknown,null);
  assert.throws(()=>parseBoundedJson(JSON.stringify(document)),/collection|text field/);
  const refused=new ControlApi({origin,tenantId,fetcher:async()=>Response.json({error:'unauthenticated'},{status:401})});
  await assert.rejects(()=>refused.request(delivery),/HTTP 401/);
  const html=new ControlApi({origin,tenantId,fetcher:async()=>new Response('<html>Sign in</html>',{headers:{'content-type':'text/html'}})});
  await assert.rejects(()=>html.request(delivery),/non-JSON/);
});

test('fresh exports retain the exact inspected scope and recipient purpose without sending cached results',()=>{
  const cases=[
    ['status job-1',{kind:'compute',jobId:'job-1',include:'status'}],
    ['result job-1',{kind:'compute',jobId:'job-1',include:'result'}],
    ['state shipment-1 2026-10-27T12:00:00Z 2026-10-27T13:00:00Z',{kind:'state',entityId:'shipment-1',validAt:'2026-10-27T12:00:00Z',knownAt:'2026-10-27T13:00:00Z'}],
    ['package dossier 1',{kind:'package',mode:'manifest',packageId:'dossier',version:'1'}],
    ['delivery grant-1 delivery-1 margin-review',{kind:'package',mode:'delivery',grantId:'grant-1',deliveryId:'delivery-1',purpose:'margin-review'}],
    ['correction case-1',{kind:'package',mode:'correction',correctionId:'case-1'}],
    ['notice case-1 delivery-1',{kind:'package',mode:'notice',correctionId:'case-1',deliveryId:'delivery-1'}],
    [`reviews ${hash}`,{kind:'review',actionDigest:hash}],
  ];
  for(const [command,source]of cases){
    const plan=freshExportRequest(parseCommand(command).request);
    assert.deepEqual(plan,{path:source.kind==='review'?'/api/pilot/review/read':'/api/pilot/read',method:'POST',purpose:'read-surface:export',effect:'change',body:{surface:'export',source}});
  }
  assert.deepEqual(freshExportRequest({path:'/api/pilot/instruments',method:'GET',effect:'inspect',purpose:'instrumentation-catalog-inspection'}).body.source,{kind:'catalog'});
  assert.equal(freshExportRequest(stageRequest('compute','{"id":"request-1"}',tenantId)),null);
  assert.equal(freshExportRequest({path:'/health',method:'GET',effect:'inspect',purpose:null}),null);
  const original=stageRequest('read','{"surface":"ui","source":{"kind":"catalog"}}',tenantId),copy=freshExportRequest(original);
  original.body.source.kind='changed';assert.equal(copy.body.source.kind,'catalog');
});

test('export confirmation performs a new authenticated read and refuses newly revoked access',async()=>{
  const calls=[];let token=0,allowed=true;
  const api=new ControlApi({origin,tenantId,accessToken:()=>`identity-${++token}`,fetcher:async(url,options)=>{
    calls.push({url:String(url),options});
    return allowed?Response.json({tenantId,value:'fresh'},{headers:{'x-read-receipt-hash':hash,'x-source-read-receipt-hash':'b'.repeat(64),'x-read-surface':'export','x-response-canonical-digest':'c'.repeat(64)}}):Response.json({error:'forbidden'},{status:403});
  }});
  const inspected=parseCommand('result job-1').request;
  await api.request(inspected);
  const exportPlan=freshExportRequest(inspected);assert.equal(calls.length,1,'Staging makes no request.');
  const current=await api.request(exportPlan);assert.equal(current.surface,'export');assert.equal(current.sourceReadReceiptHash,'b'.repeat(64));assert.equal(current.responseCanonicalDigest,'c'.repeat(64));
  assert.equal(calls[1].options.headers.authorization,'Bearer identity-2');assert.equal(calls[1].options.headers['x-read-purpose'],'read-surface:export');
  assert.deepEqual(JSON.parse(calls[1].options.body),{surface:'export',source:{kind:'compute',jobId:'job-1',include:'result'}});
  allowed=false;await assert.rejects(()=>api.request(exportPlan),/HTTP 403/);assert.equal(token,3);
});

test('read and MCP staging bind explicit purposes and MCP responses retain tenant checks',async()=>{
  assert.equal(stageRequest('read','{"surface":"dossier","source":{"kind":"package"}}',tenantId).purpose,'read-surface:dossier');
  assert.equal(stageRequest('review-read','{"surface":"export","source":{"kind":"review"}}',tenantId).path,'/api/pilot/review/read');
  const request=stageRequest('mcp','{"jsonrpc":"2.0","id":1,"method":"tools/list"}',tenantId);assert.equal(request.purpose,'read-surface:mcp');
  assert.throws(()=>stageRequest('read','{"surface":"raw","source":{}}',tenantId));
  const api=new ControlApi({origin,tenantId,fetcher:async()=>Response.json({jsonrpc:'2.0',id:1,result:{structuredContent:{job:{tenantId:'tenant-b'}}}})});
  await assert.rejects(()=>api.request(request),/Response tenant/);
});

test('observation commands and fresh exports retain exact immutable identity without storage paths',async()=>{
  const inspected=parseCommand(`observation partial-source sha256:${hash}`).request,url=new URL(inspected.path,origin);
  assert.equal(url.pathname,'/api/pilot/observations');assert.equal(url.searchParams.get('observationId'),'partial-source');assert.equal(url.searchParams.get('observationDigest'),`sha256:${hash}`);assert.equal(inspected.purpose,'observation-inspection');
  const exported=freshExportRequest(inspected);assert.deepEqual(exported.body,{surface:'export',source:{kind:'observation',observationId:'partial-source',observationDigest:`sha256:${hash}`}});
  for(const command of ['observation partial-source','observation partial-source latest',`observation ../foreign sha256:${hash}`,`observation partial-source sha256:${hash} objectKey`])assert.throws(()=>parseCommand(command));
  const calls=[],api=new ControlApi({origin,tenantId,fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json({tenantId,observation:{amount:0,capacity:null}});}});
  const reply=await api.request(inspected);assert.equal(reply.value.observation.amount,0);assert.equal(reply.value.observation.capacity,null);assert.equal(calls[0].options.method,'GET');
});

test('a refused read reports its bounded custody reference without accepting a header as permission',async()=>{
  const api=new ControlApi({origin,tenantId,fetcher:async()=>Response.json({error:'forbidden'},{status:403,headers:{'x-denied-read-receipt-hash':hash}})});
  await assert.rejects(()=>api.request(parseCommand('status job-1').request),error=>error.message.includes('HTTP 403')&&error.message.includes(`Refused-read receipt ${hash}`));
});


test('acquisition control stays inside exact staged writes and purpose-bound plan inspection',async()=>{
  const command=parseCommand('acquisition synthetic-huron-usgs').request;
  assert.equal(command.path,'/api/pilot/acquisition?planId=synthetic-huron-usgs');assert.equal(command.purpose,'acquisition-status-inspection');assert.equal(command.method,'GET');
  const staged=stageRequest('acquisition','{"operation":"configure","expectedRevision":1,"control":{"plan":{"enabled":false}}}',tenantId);
  assert.equal(staged.path,'/api/pilot/acquisition');assert.equal(staged.effect,'change');assert.deepEqual(freshExportRequest(command).body.source,{kind:'acquisition',planId:'synthetic-huron-usgs'});
  const calls=[];const api=new ControlApi({origin,tenantId,fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json({tenantId,checkpoint:null},{headers:{'x-read-receipt-hash':hash}})}});
  assert.equal(calls.length,0);await api.request(command);await api.request(staged);
  assert.equal(calls[0].options.headers['x-read-purpose'],'acquisition-status-inspection');assert.equal(calls[1].options.method,'POST');assert.equal(calls[1].options.credentials,'same-origin');
  for(const text of ['acquisition ../../etc','acquisition plan extra'])assert.throws(()=>parseCommand(text));
});

test('fixed workflows are exposed as staged exact controls and purpose-bound plan/run inspection',async()=>{
  const plan=parseCommand('workflow mass-plan').request,run=parseCommand('workflow-run mass-plan run-1').request;
  assert.equal(plan.path,'/api/pilot/workflows?planId=mass-plan');assert.equal(run.path,'/api/pilot/workflows?planId=mass-plan&runId=run-1');assert.equal(run.purpose,'workflow-inspection');
  assert.deepEqual(freshExportRequest(plan).body.source,{kind:'workflow',mode:'plan',planId:'mass-plan'});assert.deepEqual(freshExportRequest(run).body.source,{kind:'workflow',mode:'run',planId:'mass-plan',runId:'run-1'});
  const staged=stageRequest('workflow','{"operation":"start","planId":"mass-plan","expectedRevision":2,"idempotencyKey":"exact-start"}',tenantId);assert.equal(staged.path,'/api/pilot/workflows');assert.equal(staged.method,'POST');assert.equal(staged.effect,'change');
  const calls=[],api=new ControlApi({origin,tenantId,fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json({tenantId,standing:'UNADMITTED'},{headers:{'x-read-receipt-hash':hash}})}});
  assert.equal(calls.length,0);await api.request(plan);await api.request(run);await api.request(staged);assert.equal(calls[1].options.headers['x-read-purpose'],'workflow-inspection');assert.equal(calls[2].options.method,'POST');assert.equal(calls[2].options.credentials,'same-origin');
  for(const command of['workflow ../foreign','workflow plan extra','workflow-run run-1','workflow-run plan run extra'])assert.throws(()=>parseCommand(command));
});


test('alert control stages one bounded authenticated route without inventing acknowledgement',async()=>{
  assert.deepEqual(parseCommand('stage alerts'),{kind:'stage',target:'alerts'});
  const calls=[],api=new ControlApi({origin,tenantId,accessToken:()=> 'test-session',fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json({state:'UNKNOWN',physicalActionAuthorized:false});}});
  const staged=stageRequest('alerts',JSON.stringify({operation:'status',ruleId:'cold-chain'}),tenantId);
  assert.equal(calls.length,0);
  const received=await api.request(staged);assert.equal(received.value.state,'UNKNOWN');assert.equal(received.value.physicalActionAuthorized,false);
  assert.equal(calls[0].url,origin+'/api/pilot/alerts');assert.equal(calls[0].options.method,'POST');assert.equal(calls[0].options.headers.authorization,'Bearer test-session');
  await assert.rejects(api.request({...staged,method:'GET',effect:'inspect',body:undefined}),/Unsupported application/);
  assert.throws(()=>stageRequest('alerts',JSON.stringify({value:'x'.repeat(16384)}),tenantId));
});
