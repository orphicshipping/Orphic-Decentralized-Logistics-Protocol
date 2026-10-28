import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import { InstrumentApi } from '../src/instrumentWorkbench/api.ts';
import { ACQUISITION_MAX_BYTES, decodeAcquisitionDocument, facilityProjection, inspectNumeric, oscillatorTrace, parseBoundedJson, prepareAcquisitionDraft, prepareDraft, validateCatalog, validateInspection, validateSource } from '../src/instrumentWorkbench/model.ts';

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

const acquisitionInput=()=>({format:'USGS_GEOJSON',sourceId:'obs-pilot-input',requestId:'obs-pilot-acquisition-request',idempotencyKey:'acquire-same-key',sourceReference:'https://source.example.test/event?query=declared-only',documentJson:'{\r\n  "type": "Feature", "properties": {"mag": null}, "id": "synthetic"\r\n}\r\n'});
const acquisitionReply=(draft)=>{
 const receipt=id=>({observationId:id,observationDigest:`sha256:${hash}`,objectKey:`observations/by-digest/${hash}.json`,standing:'UNADMITTED',authoritative:false});
 const operation=draft.format==='USGS_GEOJSON'?'acquisition.extract-usgs':draft.format==='NOAA_WATER_LEVEL'?'acquisition.extract-noaa':'carrier.safer-extract';
 return {contract:'pilot.acquisition-capture.v1',tenantId:tenant,format:draft.format,rawUtf8Digest:`sha256:${createHash('sha256').update(draft.documentJson,'utf8').digest('hex')}`,standing:'UNADMITTED',authoritative:false,sourceAuthenticityEstablished:false,measurementSupportEstablished:false,executionAuthorized:false,source:receipt(draft.sourceId),request:receipt(draft.requestId),job:{...result().job,id:'job-acquisition',transformation:{id:operation,version:`${operation}.v1`},state:'queued',outputDigest:null,outputArtifactIds:[]},duplicate:false};
};

test('acquisition review preserves exact raw source text and explicit unknown NOAA context',()=>{
 const input=acquisitionInput(),draft=prepareAcquisitionDraft(input);
 assert.equal(draft.documentJson,input.documentJson);assert.equal(draft.documentJson.includes('\r\n'),true);assert.equal(draft.sourceReference,input.sourceReference);assert.equal(Object.hasOwn(draft,'requestContext'),false);
 const unknown={stationId:null,datum:null,units:null,timeZone:null,product:null,window:null};
 const noaa=prepareAcquisitionDraft({...input,format:'NOAA_WATER_LEVEL',documentJson:'{"metadata":{},"data":[]}',requestContextJson:JSON.stringify(unknown)});
 assert.deepEqual(JSON.parse(JSON.stringify(noaa.requestContext)),unknown);
 const context={...unknown,stationId:'9414290',datum:'NAVD88',units:'metric',timeZone:'lst_ldt',product:'water_level',window:{start:'2024-02-29 00:00',end:'2024-02-29 01:00'}};
 assert.deepEqual(JSON.parse(JSON.stringify(prepareAcquisitionDraft({...input,format:'NOAA_WATER_LEVEL',requestContextJson:JSON.stringify(context)}).requestContext)),context);
 assert.throws(()=>prepareAcquisitionDraft({...input,format:'NOAA_WATER_LEVEL',requestContextJson:JSON.stringify({...context,window:{start:'2024-02-30 00:00',end:'2024-03-01 00:00'}})}),/calendar/);
 assert.throws(()=>prepareAcquisitionDraft({...input,requestContextJson:JSON.stringify(unknown)}),/only for NOAA/);
 assert.throws(()=>prepareAcquisitionDraft({...input,format:'NOAA_WATER_LEVEL',requestContextJson:'{"units":"metric"}'}),/exactly/);
 assert.throws(()=>prepareAcquisitionDraft({...input,format:'NOAA_WATER_LEVEL',requestContextJson:JSON.stringify({...unknown,timeZone:'UTC'})}),/timeZone/);
});

test('raw acquisition rejects oversized, malformed and ambiguous input without coercing missing metadata',()=>{
 const input=acquisitionInput();assert.equal(ACQUISITION_MAX_BYTES,40960);
 for(const patch of [{format:'REMOTE_URL'},{sourceId:input.requestId},{documentJson:'{"a":1,"a":2}'},{documentJson:'[]'},{documentJson:'{"v":1e-10000}'},{documentJson:JSON.stringify({v:'é'.repeat(20500)})},{sourceReference:'https://source.example\nrequest'},{idempotencyKey:'a'.repeat(129)}])assert.throws(()=>prepareAcquisitionDraft({...input,...patch}));
 assert.throws(()=>prepareAcquisitionDraft({...input,documentJson:'{"v":"'+String.fromCharCode(0xd800)+'"}'}),/surrogate/);
});

test('source file decoding preserves BOM and CRLF bytes and refuses invalid UTF-8',()=>{
 const bytes=new Uint8Array([0xef,0xbb,0xbf,...new TextEncoder().encode(acquisitionInput().documentJson)]);
 const decoded=decodeAcquisitionDocument(bytes);assert.equal(decoded.charCodeAt(0),0xfeff);assert.equal(decoded.includes('\r\n'),true);assert.deepEqual(new TextEncoder().encode(decoded),bytes);
 assert.throws(()=>prepareAcquisitionDraft({...acquisitionInput(),documentJson:decoded}),/JSON value/,'Unsupported BOM is refused rather than stripped to create a different retained document.');
 assert.throws(()=>decodeAcquisitionDocument(new Uint8Array([0xc3,0x28])),/encoded data/);
});

test('acquisition uses the fixed same-origin write, binds receipts/extractor and leaves source references out of URLs',async()=>{
 const draft=prepareAcquisitionDraft(acquisitionInput()),calls=[];
 const api=new InstrumentApi({tenantId:tenant,origin:'https://workbench.example',fetcher:async(url,options)=>{calls.push({url:String(url),options,body:JSON.parse(options.body)});return Response.json(acquisitionReply(draft));}});
 assert.equal(calls.length,0);const reply=await api.acquire(draft);assert.equal(reply.job.id,'job-acquisition');assert.equal(reply.source.authoritative,false);
 assert.equal(calls[0].url,'https://workbench.example/api/pilot/acquire');assert.equal(new URL(calls[0].url).search,'');assert.equal(calls[0].body.documentJson,draft.documentJson);assert.equal(calls[0].body.sourceReference,draft.sourceReference);assert.equal(calls[0].options.credentials,'same-origin');assert.equal(calls[0].options.headers['content-type'],'application/json');assert.equal(calls[0].options.method,'POST');
 const create=edit=>new InstrumentApi({tenantId:tenant,origin:'https://workbench.example',fetcher:async()=>{const result=acquisitionReply(draft);edit(result);return Response.json(result);}});
 await assert.rejects(()=>create(reply=>reply.source.observationId='different').acquire(draft),/identities/);
 await assert.rejects(()=>create(reply=>reply.request.observationId='different').acquire(draft),/identities/);
 await assert.rejects(()=>create(reply=>reply.job.transformation.id='simulation.oscillator').acquire(draft),/extractor/);
 await assert.rejects(()=>create(reply=>reply.job.inputObservationIds.push('undeclared')).acquire(draft),/exact retained source/);
 await assert.rejects(()=>create(reply=>reply.job.tenantId='another-tenant').acquire(draft),/tenant/);
 await assert.rejects(()=>create(reply=>reply.tenantId='another-tenant').acquire(draft),/tenant/);
 await assert.rejects(()=>create(reply=>reply.format='NOAA_WATER_LEVEL').acquire(draft),/format/);
 await assert.rejects(()=>create(reply=>reply.rawUtf8Digest=`sha256:${hash}`).acquire(draft),/raw UTF-8 digest/);
 await assert.rejects(()=>create(reply=>reply.sourceAuthenticityEstablished=true).acquire(draft),/authority/);
});

test('acquisition transport bounds its escaped envelope separately and never assumes failed requests were rolled back',async()=>{
 const raw='{"v":"'+'\\\\'.repeat(19000)+'"}',draft=prepareAcquisitionDraft({...acquisitionInput(),documentJson:raw});
 let sentBytes=0;const api=new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher:async(_url,options)=>{sentBytes=new TextEncoder().encode(options.body).length;return Response.json(acquisitionReply(draft));}});
 await api.acquire(draft);assert.ok(sentBytes>64*1024&&sentBytes<128*1024,'Escaped40KiB text may exceed the other API64KiB cap; server still preflights60KiB retention.');
 const failure=new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher:async()=>Response.json({error:'source-retention-size'},{status:413})});
 await assert.rejects(()=>failure.acquire(draft),/HTTP 413/);
});


test('SAFER HTML capture preserves literal source bytes and explicit nullable carrier identity',()=>{
 const raw='\ufeff<!doctype html>\r\n<table><tr><th>USDOT Number</th><td>001234</td></tr></table><script>fetch("https://never-fetch.example")</script>\r\n';
 const draft=prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:raw,expectedUsdot:'1234'});
 assert.equal(draft.format,'DOT_SAFER_HTML');assert.equal(draft.documentJson,raw);assert.equal(draft.expectedUsdot,'1234');assert.equal(Object.hasOwn(draft,'requestContext'),false);
 const unknown=prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:raw,expectedUsdot:''});assert.equal(unknown.expectedUsdot,null);
 for(const expectedUsdot of ['123x','1 2','-1','0','001234','12345678901'])assert.throws(()=>prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:raw,expectedUsdot}));
 assert.throws(()=>prepareAcquisitionDraft({...acquisitionInput(),expectedUsdot:'1234'}),/SAFER/);
 assert.throws(()=>prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:raw,requestContextJson:'{}'}),/NOAA/);
 assert.throws(()=>prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:'é'.repeat(20500)}),/size|KiB/);
});

const facilityArtifact=()=>({contract:'facility.render-brief.receipt.v1',tenantId:tenant,sourceLinkage:'DECLARED_REFERENCES',standing:'UNADMITTED',authoritative:false,measurementSupportEstablished:false,executionAuthorized:false,partial:true,sourceObservationIds:['obs-pilot-facility'],result:{projection:'ORTHOGRAPHIC_ALL_TRIANGLE_EDGES_NO_OCCLUSION',views:[{id:'view-xy',plane:'XY',axes:['x','y'],frame:'facility-local',coordinateUnit:'m',bounds:{min:[0,0],max:[2,1]},segments:[{id:'edge-1-2',from:[0,0],to:[2,1],sourceFaceIds:['face-1']}]}]}});

test('facility preview retains bounded explicit orthographic geometry, frame and partial source context',()=>{
 const artifact=facilityArtifact(),preview=facilityProjection(artifact);assert.equal(preview.partial,true);assert.deepEqual(preview.sourceObservationIds,['obs-pilot-facility']);
 assert.deepEqual(preview.views,artifact.result.views);preview.views[0].segments[0].to[0]=99;assert.equal(artifact.result.views[0].segments[0].to[0],2);
 const vertical=facilityArtifact();vertical.result.views[0].bounds={min:[2,0],max:[2,1]};vertical.result.views[0].segments[0].from=[2,0];vertical.result.views[0].segments[0].to=[2,1];assert.ok(facilityProjection(vertical));
});

test('facility preview refuses unknown contracts, authority amplification, unsupported frames and malformed geometry',()=>{
 for(const edit of [
  a=>a.contract='another.receipt.v1',a=>delete a.tenantId,a=>a.sourceLinkage='VERIFIED',a=>a.authoritative=true,a=>a.executionAuthorized=true,a=>a.standing='ACCEPTED',a=>delete a.partial,
  a=>a.result.projection='PHOTOREALISTIC',a=>a.result.views[0].frame='<svg>',a=>a.result.views[0].coordinateUnit='degree',a=>a.result.views[0].axes=['y','x'],a=>a.result.views[0].id='view-xz',
  a=>a.result.views[0].bounds.min=[3,0],a=>a.result.views[0].segments[0].from=[0,2],a=>a.result.views[0].segments[0].to=[Infinity,1],
  a=>a.result.views[0].segments[0].href='https://never-fetch.example',a=>a.result.views.push(structuredClone(a.result.views[0])),
  a=>a.result.views[0].segments[0].sourceFaceIds=[],a=>a.result.views[0].segments.push(structuredClone(a.result.views[0].segments[0])),
 ]){const artifact=facilityArtifact();edit(artifact);assert.equal(facilityProjection(artifact),null);}
 assert.equal(facilityProjection(null),null);assert.equal(facilityProjection({}),null);
});


test('SAFER transport binds its actual extractor, exact HTML and expected USDOT without issuing provider requests',async()=>{
 const draft=prepareAcquisitionDraft({...acquisitionInput(),format:'DOT_SAFER_HTML',documentJson:'<!doctype html>\r\n<table><tr><th>USDOT Number</th><td>1234</td></tr></table>\r\n',expectedUsdot:'1234'}),calls=[];
 const api=new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher:async(url,options)=>{calls.push({url:String(url),body:JSON.parse(options.body)});return Response.json(acquisitionReply(draft));}});
 const reply=await api.acquire(draft);assert.equal(reply.job.transformation.id,'carrier.safer-extract');assert.equal(calls.length,1);assert.equal(calls[0].url,'http://localhost/api/pilot/acquire');
 assert.equal(calls[0].body.documentJson,draft.documentJson);assert.equal(calls[0].body.expectedUsdot,'1234');assert.equal(Object.hasOwn(calls[0].body,'requestContext'),false);
 const wrong=new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher:async()=>{const reply=acquisitionReply(draft);reply.job.transformation={id:'acquisition.extract-noaa',version:'acquisition.extract-noaa.v1'};return Response.json(reply);}});
 await assert.rejects(()=>wrong.acquire(draft),/reviewed extractor/);
});

test('facility projection refuses accessor/prototype and sparse collections without reading executable properties',()=>{
 let invoked=0;const accessor=facilityArtifact();Object.defineProperty(accessor.result.views[0],'frame',{enumerable:true,get(){invoked++;return 'facility-local';}});assert.equal(facilityProjection(accessor),null);assert.equal(invoked,0);
 const sparse=facilityArtifact();delete sparse.result.views[0].segments[0];assert.equal(facilityProjection(sparse),null);
 const extra=facilityArtifact();extra.result.views[0].segments.url='https://never-fetch.example';assert.equal(facilityProjection(extra),null);
 const custom=facilityArtifact();Object.setPrototypeOf(custom.result.views[0],{inherited:true});assert.equal(facilityProjection(custom),null);
 const symbol=facilityArtifact();symbol.result.views[0][Symbol('untrusted')]=true;assert.equal(facilityProjection(symbol),null);
 const large=facilityArtifact();large.result.views[0].bounds.max[0]=1e100;assert.equal(facilityProjection(large),null);
});

const profile=(kind,payloadContract,requiresRequestEvidence)=>({contract:'pilot.compute-request-profile.v1',kind,payloadContract,requiresRequestEvidence});
test('catalog input profiles preserve native data and exact selected source custody without imposing native root fields',()=>{
 const input={sourceDigest:'c'.repeat(64),feature:{id:'native-stac',properties:{amount:null,zero:0}}};
 const nativeSpec={...spec,id:'adapter.stac.pydantic',version:'1.0.0',runtime:'python',inputSchema:'stac.feature.v1',requestProfile:profile('CATALOG_INPUT','pilot.catalog-input.v1',true)};
 const payload={contract:'pilot.catalog-input.v1',tenantId:tenant,inputObservationIds:['obs-pilot-input'],input};
 const draft=prepareDraft(nativeSpec,payload,tenant,[validateSource(source(),tenant)],'native-key','native-request');
 assert.equal(draft.requiresRequestEvidence,true);assert.deepEqual(draft.payload.input,input);assert.equal('tenantId'in draft.payload.input,false);
 assert.equal('inputObservationIds'in draft.payload.input,false);assert.equal(draft.payload.input.feature.properties.zero,0);assert.equal(draft.payload.input.feature.properties.amount,null);
 assert.throws(()=>prepareDraft(nativeSpec,{...payload,contract:'stac.feature.v1'},tenant,[validateSource(source(),tenant)],'key','req'),/schema/);
 assert.throws(()=>prepareDraft(nativeSpec,{...payload,tenantId:'foreign'},tenant,[validateSource(source(),tenant)],'key','req'),/tenant/);
 const imported=catalog();imported.transformations=[nativeSpec];assert.equal(validateCatalog(imported,tenant).transformations[0].requestProfile.kind,'CATALOG_INPUT');
 nativeSpec.requestProfile.requiresRequestEvidence=false;assert.throws(()=>validateCatalog(imported,tenant),/custody/);
});

test('legacy covariance, affine and graph editors select their actual lineage and omit unsupported request custody',async()=>{
 const sources=[validateSource(source(),tenant)];
 for(const [id,kind,payload]of[
  ['uncertainty.covariance-propagate','COVARIANCE',{contract:'governed-covariance-propagation.request.v1',input:{sourceObservationIds:['obs-pilot-input']}}],
  ['reconciliation.affine-exact','AFFINE',{contract:'governed-affine-reconciliation.request.v1',covariance:{sourceObservationIds:['obs-pilot-input']},constraints:[{sourceObservationIds:['obs-pilot-input']}]}],
  ['graph.retrieve-bounded','GRAPH',{graph:{tenantId:tenant,nodes:[{sourceObservationIds:['obs-pilot-input']}],edges:[]},query:{}}],
  ['graph.kernel-eligibility','GRAPH',{graph:{tenantId:tenant,nodes:[{sourceObservationIds:['obs-pilot-input']}],edges:[]},binding:{sourceObservationIds:['obs-pilot-input']}}],
 ]){
   const legacySpec={...spec,id,inputSchema:payload.contract??`${id}.request.v1`,requestProfile:profile(kind,kind==='GRAPH'?null:payload.contract,false)};
   const draft=prepareDraft(legacySpec,payload,tenant,sources,'legacy-key','');assert.equal(draft.requiresRequestEvidence,false);
   let submitted;const api=new InstrumentApi({tenantId:tenant,origin:'http://localhost',fetcher:async(_url,options)=>{submitted=JSON.parse(options.body);return Response.json({job:{id:'job-legacy'}});}});
   await api.submit(draft);assert.equal(Object.hasOwn(submitted,'requestEvidence'),false);assert.deepEqual(submitted.payload,payload);
   await assert.rejects(()=>api.submit(draft,source()),/does not accept/);
 }
});

test('settlement editor retains the existing decision payload without inventing an external source list',()=>{
 const legacySpec={...spec,id:'decision.settlement-capture',requestProfile:profile('SETTLEMENT',null,false)};
 const payload={decision:{id:'case-1',observations:[{id:'embedded-source'}],admission:'UNADMITTED',production:'NO-GO'},settlement:{settlementId:'settlement-1'}};
 const draft=prepareDraft(legacySpec,payload,tenant,[],'settlement-key','');assert.deepEqual(draft.payload,payload);assert.deepEqual(draft.sourceEvidence,[]);assert.equal(draft.requiresRequestEvidence,false);
 assert.throws(()=>prepareDraft(legacySpec,payload,tenant,[validateSource(source(),tenant)],'settlement-key',''),/exactly match/);
});

test('opaque output identities preserve Unicode, slash, internal space and markup literally without becoming API selectors',async()=>{
 const outputIds=['cost/42','cost 42','coût-42','📦/yard-42','<img src=x onerror=alert(1)>','https://opaque.example.test/not-a-fetch','a'.repeat(512)];
 const reply=result();reply.job.outputArtifactIds=outputIds;reply.job.outputObservationIds=['obs/camera 42'];
 const inspected=validateInspection(reply,tenant,{origin:'gateway',readReceiptHash:hash,resultDigest:hash});
 assert.deepEqual(inspected.job.outputArtifactIds,outputIds);assert.deepEqual(inspected.job.outputObservationIds,['obs/camera 42']);
 const calls=[];const api=new InstrumentApi({tenantId:tenant,origin:'https://workbench.example',fetcher:async(url,options)=>{calls.push({url:String(url),method:options.method});return Response.json(reply,{headers:{'x-read-receipt-hash':hash,'x-result-digest':hash}});}});
 const loaded=await api.inspect('job-original');assert.deepEqual(loaded.job.outputArtifactIds,outputIds);
 assert.deepEqual(calls,[{url:'https://workbench.example/api/pilot/compute?jobId=job-original&include=result',method:'GET'}]);
 for(const invalidSelector of ['job/42','job 42','jób-42','<job>']){
   const wrong=result();wrong.job.id=invalidSelector;wrong.result.jobId=invalidSelector;
   assert.throws(()=>validateInspection(wrong,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/bounded identifier/);
   wrong.job.id='job-original';wrong.result.jobId='job-original';wrong.job.inputObservationIds=[invalidSelector];
   assert.throws(()=>validateInspection(wrong,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/identity list/);
 }
});

test('output identity collection bounds match the shared 1000-output backend contract',()=>{
 const reply=result();reply.job.outputArtifactIds=Array.from({length:1000},(_,i)=>`opaque/${i}`);
 assert.equal(validateInspection(reply,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}).job.outputArtifactIds.length,1000);
 reply.job.outputObservationIds=['one-more'];assert.throws(()=>validateInspection(reply,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/identity/);
 reply.job.outputArtifactIds=[];reply.job.outputObservationIds=[];assert.throws(()=>validateInspection(reply,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/identity/);
});

test('opaque output validation refuses duplicates, typed overlap, controls, whitespace padding and oversize values',()=>{
 const malformed=[['same','same'],[''],[' '],[' padded'],['padded '],['x'.repeat(513)],[null],[42]];
 for(let code=0;code<32;code++) malformed.push([`opaque${String.fromCharCode(code)}id`]);
 malformed.push(['opaque\u007fid']);
 for(const ids of malformed) for(const key of ['outputObservationIds','outputArtifactIds']){
   const reply=result();reply.job[key]=ids;
   assert.throws(()=>validateInspection(reply,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/identity/);
 }
 const overlap=result();overlap.job.outputObservationIds=['same-output'];overlap.job.outputArtifactIds=['same-output'];
 assert.throws(()=>validateInspection(overlap,tenant,{origin:'imported',readReceiptHash:null,resultDigest:null}),/identity/);
});
