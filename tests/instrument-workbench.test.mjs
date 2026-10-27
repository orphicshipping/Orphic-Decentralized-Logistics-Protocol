import test from 'node:test';
import assert from 'node:assert/strict';
import { InstrumentApi } from '../src/instrumentWorkbench/api.ts';
import { inspectNumeric, oscillatorTrace, parseBoundedJson, prepareDraft, validateCatalog, validateInspection, validateSource } from '../src/instrumentWorkbench/model.ts';

const tenant='pilot-huron-south',hash='a'.repeat(64),at='2026-10-27T12:00:00.000Z';
const spec={id:'simulation.oscillator',version:'simulation.oscillator.v1',runtime:'node',inputSchema:'simulation.oscillator.request.v1',outputSchema:'simulation.oscillator.receipt.v1',sourceDigest:hash,entrypoint:'src/scientific/oscillator.ts',outputAdmission:'UNADMITTED',network:'none',resources:{cpuMillis:100},libraries:{original:'v1'}};
const catalog=()=>({contract:'instrumentation.local-catalog.v1',tenantId:tenant,transformations:[structuredClone(spec)],systems:[],sourceInventory:{revision:hash},authority:'DESCRIPTIVE_MANIFEST',executionAuthorized:false});
const source=()=>({contract:'pilot.retained-observation.v1',tenantId:tenant,observationId:'obs-pilot-input',observationDigest:`sha256:${hash}`,objectKey:`observations/by-digest/${hash}.json`,standing:'UNADMITTED',authoritative:false,observation:{id:'obs-pilot-input',tenantId:tenant,value:null}});
const result=()=>({job:{contract:'pilot.governed-compute-job.v1',id:'job-original',tenantId:tenant,transformation:{id:spec.id,version:spec.version},state:'succeeded',inputDigest:hash,inputObservationIds:['obs-pilot-input'],outputDigest:hash,outputObservationIds:[],outputArtifactIds:['artifact-original'],admission:'UNADMITTED',attempt:1,maxAttempts:3,errorCode:null,createdAt:at,updatedAt:at},result:{jobId:'job-original',contractId:spec.id,contractVersion:spec.version,imageDigest:null,admission:'UNADMITTED',value:{contract:spec.outputSchema,tenantId:tenant,standing:'UNADMITTED',authoritative:false,result:{timeSeconds:[0,1,2],q:[1,0,-1],v:[0,-2,0],units:{time:'s',state:['m','m/s']},jointCovariance:[[1,.5],[.5,2]]}}}});

test('JSON import refuses duplicates, nonzero underflow, nonfinite and oversized/deep collections',()=>{
 assert.deepEqual(JSON.parse(JSON.stringify(parseBoundedJson('{"value":null,"text":"<img src=x onerror=alert(1)>","n":0}'))),{value:null,text:'<img src=x onerror=alert(1)>',n:0});
 for(const text of ['{"a":1,"a":2}','{"a":1e-10000}','{"a":1e10000}','[1,]','true false','{"a":01}'])assert.throws(()=>parseBoundedJson(text));
 assert.throws(()=>parseBoundedJson('['.repeat(26)+'0'+']'.repeat(26)),/structural/);
 assert.throws(()=>parseBoundedJson(JSON.stringify(Array(4097).fill(0))),/collection/);
 assert.throws(()=>parseBoundedJson('"'+'x'.repeat(100)+'"',20),/size/);
});

test('catalog/source/result identities remain tenant-bound and preserve missing values',()=>{
 assert.equal(validateCatalog(catalog(),tenant).transformations[0].id,spec.id);
 assert.throws(()=>validateCatalog(catalog(),'another'),/identity/);
 const duplicated=catalog();duplicated.transformations.push(structuredClone(spec));assert.throws(()=>validateCatalog(duplicated,tenant),/Duplicate/);
 const loaded=validateSource(source(),tenant);assert.equal(loaded.observation.value,null);assert.equal(loaded.origin,'imported');assert.equal(loaded.receipt.authoritative,false);
 assert.throws(()=>validateSource(source(),'another'),/another tenant/);
 assert.throws(()=>validateSource({...source(),objectKey:'https://example.invalid/data'},tenant),/exact digest/);
 const inspection=validateInspection(result(),tenant,{origin:'imported',readReceiptHash:null,resultDigest:null});assert.equal(inspection.job.id,'job-original');assert.equal(inspection.imageDigest,null);
 const swapped=result();swapped.result.jobId='another';assert.throws(()=>validateInspection(swapped,tenant,{origin:'gateway',readReceiptHash:null,resultDigest:null}),/does not match/);
 const promoted=result();promoted.result.value.authoritative=true;assert.throws(()=>validateInspection(promoted,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/authority/);
 for(const state of ['queued','leased','retry','dead-letter','cancelled']){const status=result();status.job.state=state;delete status.result;assert.equal(validateInspection(status,tenant,{origin:'gateway',readReceiptHash:hash,resultDigest:null}).job.state,state);}
});

test('typed inspector preserves covariance cross terms, absent values and literal untrusted text',()=>{
 const artifact=result().result.value;artifact.result.note='<script>fetch("https://evil.invalid")</script>';artifact.result.unknown=null;
 const view=inspectNumeric(artifact);
 assert.deepEqual(view.matrices.find(row=>row.path==='/result/jointCovariance').values,[[1,.5],[.5,2]]);
 assert.equal(view.scalars.find(row=>row.path==='/result/unknown').value,'Unknown / absent');
 assert.equal(view.scalars.find(row=>row.path==='/result/note').value,artifact.result.note);
});

test('oscillator playback uses actual retained samples and refuses missing/nonmonotonic traces',()=>{
 const artifact=result().result.value;
 assert.deepEqual(oscillatorTrace(artifact),[{timeS:0,values:[1,0]},{timeS:1,values:[0,-2]},{timeS:2,values:[-1,0]}]);
 artifact.result.q[1]=null;assert.deepEqual(oscillatorTrace(artifact),[]);
 artifact.result.q[1]=0;artifact.result.timeSeconds[1]=0;assert.deepEqual(oscillatorTrace(artifact),[]);
 artifact.result.timeSeconds[1]=1;artifact.result.units.state=['ft','ft/s'];assert.deepEqual(oscillatorTrace(artifact),[]);
 artifact.contract='some-other-receipt';assert.deepEqual(oscillatorTrace(artifact),[]);
});

test('advanced draft requires exact selected source union and request identity before any request',()=>{
 const retained=validateSource(source(),tenant),payload={contract:spec.inputSchema,tenantId:tenant,inputObservationIds:['obs-pilot-input']};
 const draft=prepareDraft(spec,payload,tenant,[retained],'compute-key','obs-request');assert.equal(draft.contractVersion,spec.version);assert.deepEqual(draft.sourceEvidence,[{observationId:'obs-pilot-input',observationDigest:`sha256:${hash}`}]);
 assert.throws(()=>prepareDraft(spec,payload,tenant,[],'key','obs-request'),/retained evidence/);
 assert.throws(()=>prepareDraft(spec,{...payload,inputObservationIds:['other']},tenant,[retained],'key','obs-request'),/exactly match/);
 assert.throws(()=>prepareDraft(spec,payload,tenant,[retained],'key','obs-pilot-input'),/distinct/);
});

test('API construction/import does not fetch; reads use exact purposes and same-origin credentials',async()=>{
 const calls=[];let tokenCalls=0;
 const api=new InstrumentApi({tenantId:tenant,origin:'https://workbench.example',accessToken:()=>{tokenCalls++;return 'runtime-value';},fetcher:async(url,options)=>{calls.push({url:String(url),options});return Response.json(String(url).includes('/instruments')?catalog():result(),{headers:{'x-read-receipt-hash':hash,'x-result-digest':hash}});}});
 assert.equal(calls.length,0);validateSource(source(),tenant);assert.equal(calls.length,0);
 await api.catalog();await api.inspect('job-original');assert.equal(tokenCalls,2);
 assert.equal(calls[0].options.headers['x-read-purpose'],'instrumentation-catalog-inspection');assert.equal(calls[1].options.headers['x-read-purpose'],'compute-result-inspection');
 for(const call of calls){assert.equal(call.options.credentials,'same-origin');assert.equal(call.options.redirect,'error');assert.equal(call.options.cache,'no-store');assert.equal(new URL(call.url).origin,'https://workbench.example');assert.equal(call.options.headers.authorization,'Bearer runtime-value');}
 assert.throws(()=>new InstrumentApi({tenantId:tenant,origin:'http://remote.example'}),/HTTPS/);
});

test('default browser fetch retains its global receiver instead of binding to InstrumentApi',async()=>{
 const original=globalThis.fetch;let calls=0;
 try{globalThis.fetch=async function(){assert.equal(this,globalThis,'Native Window.fetch requires its own global receiver');calls++;return Response.json(catalog());};
  const api=new InstrumentApi({tenantId:tenant,origin:'http://localhost'});await api.catalog();assert.equal(calls,1);
 }finally{globalThis.fetch=original;}
});

test('replay and compute are explicit writes and exact request retention precedes submission',async()=>{
 const calls=[];
 const api=new InstrumentApi({tenantId:tenant,origin:'http://127.0.0.1',fetcher:async(url,options)=>{const body=JSON.parse(options.body);calls.push({url:String(url),options,body});return Response.json(String(url).endsWith('/observations')?{...source(),observationId:body.observation.id,contract:undefined,observation:undefined}:{job:{id:'job-new'}});}});
 await api.replay('job-original','replay-key');assert.deepEqual(calls[0].body,{jobId:'job-original',idempotencyKey:'replay-key'});
 const draft=prepareDraft(spec,{contract:spec.inputSchema,tenantId:tenant,inputObservationIds:['obs-pilot-input']},tenant,[validateSource(source(),tenant)],'compute-key','obs-pilot-input-request');
 const receipt=await api.retainObservation({id:draft.requestObservationId,tenantId:tenant,contract:'pilot.operational-request.v1',request:draft.payload});
 await assert.rejects(()=>api.submit(draft,{...receipt,observationId:'wrong-request'}),/identity mismatch/);
 await api.submit(draft,receipt);
 assert.equal(calls[1].body.observation.contract,'pilot.operational-request.v1');assert.equal(calls[2].body.requestEvidence.observationId,draft.requestObservationId);
 assert.equal(calls[2].body.sourceEvidence[0].observationId,'obs-pilot-input');
 for(const call of calls){assert.equal(call.options.method,'POST');assert.equal(call.options.headers['content-type'],'application/json');}
});

test('API fails closed on expired session, non-JSON gateway and oversized responses',async()=>{
 const create=fetcher=>new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher});
 await assert.rejects(()=>create(async()=>Response.json({error:'unauthenticated'},{status:401})).catalog(),/authenticated session/);
 await assert.rejects(()=>create(async()=>new Response('<html>login</html>',{headers:{'content-type':'text/html'}})).catalog(),/non-JSON/);
 await assert.rejects(()=>create(async()=>new Response('x'.repeat(1_048_577),{headers:{'content-type':'application/json'}})).catalog(),/bounded inspection/);
 await assert.rejects(()=>create(async()=>Response.json(result(),{headers:{'x-result-digest':hash}})).inspect('different-requested-job'),/differs from the requested/);
 await assert.rejects(()=>create(async()=>Response.json(result(),{headers:{'x-result-digest':'b'.repeat(64)}})).inspect('job-original'),/header differs/);
});
