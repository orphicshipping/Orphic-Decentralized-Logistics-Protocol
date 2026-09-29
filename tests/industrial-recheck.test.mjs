import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture} from './fixtures/industrial-review.mjs';
import {measurementFreshness,numericObservationSummary,parseDeliveryInspection} from '../src/industrialReview/delivery.ts';
import {loadLocalReviewTransfer} from '../src/industrialReview/contract.ts';
import {ReviewSession} from '../src/industrialReview/session.ts';
const NOW=Date.parse('2026-09-29T06:05:00.000Z');
const HASH='sha256:'+'b'.repeat(64);
function capture(data=fixture()){
  const bytes=Buffer.from(JSON.stringify(data)),sha256='sha256:'+createHash('sha256').update(bytes).digest('hex');
  const index={schema:'gsc.industrial-review-index.v1',audience:'INTERNAL',file:`review-${sha256.slice(7)}.json`,sha256,bytes:bytes.length,canonicalAdmission:false,release:null};
  const headers=new Headers({'X-Artifact-Digest':sha256,'X-Evidence-Verification':'RETAINED_BYTES_AND_DIRECT_BINDINGS',
    'X-Inspection-Digest':HASH,'X-Observation-Freshness':'FRESH','X-Observation-Age-Ms':'660000'});
  return {data,index,headers,bytes};
}
function initial(){const c=capture();return {data:c.data,index:c.index,delivery:parseDeliveryInspection(c.headers,c.index.sha256,c.data),receivedAt:NOW};}
async function transport(handler,run){const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorFetch=globalThis.fetch;
 Object.defineProperty(globalThis,'location',{configurable:true,value:{hostname:'127.0.0.1',href:'http://127.0.0.1:8081/industrial.html'}});globalThis.fetch=handler;
 try{return await run();}finally{globalThis.fetch=priorFetch;if(priorLocation)Object.defineProperty(globalThis,'location',priorLocation);else delete globalThis.location;}}
const tick=()=>new Promise(r=>setTimeout(r,0));
test('trailing null row does not renew numeric age; zero remains measured',()=>{
 const d=fixture();d.water.samples[1].valueM=null;
 assert.deepEqual(numericObservationSummary(d),{latestRowAt:'2026-09-29T05:54:00.000Z',latestNumericAt:'2026-09-29T05:48:00.000Z',rowCount:2,numericCount:1,missingCount:1});
 assert.equal(measurementFreshness(d,Date.parse('2026-09-29T06:07:00.000Z')).state,'STALE');
 assert.equal(measurementFreshness(d,NOW).ageMs,17*60000);
});
for(const mode of ['empty','null'])test(`${mode} series has unknown numeric age`,()=>{
 const d=fixture();if(mode==='empty')d.water.samples=[];else d.water.samples.forEach(s=>s.valueM=null);
 const f=measurementFreshness(d,NOW);assert.equal(f.state,'NO_NUMERIC_OBSERVATIONS');assert.equal(f.ageMs,null);assert.equal(f.retrievalAgeMs,300000);
});
for(const now of [NaN,Infinity,-1,0,NOW+.5])test(`invalid/future relative clock ${now}`,()=>assert.equal(measurementFreshness(fixture(),now).state,'CLOCK_ERROR'));
test('numeric freshness retains the inclusive display threshold',()=>{
 const d=fixture(),last=Date.parse(d.water.samples.at(-1).time);assert.equal(measurementFreshness(d,last+1080000).state,'FRESH');assert.equal(measurementFreshness(d,last+1080001).state,'STALE');
});
test('static and server artifact-only reports never become retained verification',()=>{
 const c=capture();assert.equal(parseDeliveryInspection(new Headers(),c.index.sha256,c.data).scope,'NOT_REPORTED');
 assert.equal(parseDeliveryInspection(new Headers({'X-Evidence-Verification':'ARTIFACT_ONLY','X-Artifact-Digest':c.index.sha256}),c.index.sha256,c.data).scope,'ARTIFACT_ONLY');
});
test('server assertion has its own inspection identity and numeric age',()=>{
 const c=capture(),p=parseDeliveryInspection(c.headers,c.index.sha256,c.data);assert.deepEqual(p,{scope:'RETAINED_BYTES_AND_DIRECT_BINDINGS',inspectionDigest:HASH,serverFreshness:'FRESH',serverObservationAgeMs:660000});
 assert.equal(Object.hasOwn(p,'assessedAt'),false);
});
for(const [key,value] of [
 ['X-Artifact-Digest',HASH],['X-Inspection-Digest','PRIVATE_BAD_REFERENCE'],['X-Evidence-Verification','NATIVE_RELEASE'],
 ['X-Observation-Age-Ms','-1'],['X-Observation-Age-Ms','0.5'],['X-Observation-Age-Ms','1e4'],
 ['X-Observation-Age-Ms','9007199254740992'],['X-Observation-Age-Ms','001'],['X-Observation-Age-Ms','unknown'],
 ['X-Observation-Age-Ms','1200000'],['X-Observation-Freshness','STALE'],['X-Observation-Freshness','NO_NUMERIC_OBSERVATIONS'],
 ['X-Evidence-Verification','ARTIFACT_ONLY']])test(`reject contradictory metadata ${key}=${value}`,()=>{
 const c=capture();c.headers.set(key,value);assert.throws(()=>parseDeliveryInspection(c.headers,c.index.sha256,c.data),/^Error: INVALID_DELIVERY_METADATA$/);
});
for(const key of ['X-Artifact-Digest','X-Inspection-Digest','X-Evidence-Verification','X-Observation-Freshness','X-Observation-Age-Ms'])test(`partial retained header set cannot imply success: ${key}`,()=>{
 const c=capture();c.headers.delete(key);assert.throws(()=>parseDeliveryInspection(c.headers,c.index.sha256,c.data),/INVALID_DELIVERY_METADATA/);
});
test('all-null server report is consistent only with a nonnumeric series',()=>{
 const c=capture();c.data.water.samples.forEach(s=>s.valueM=null);c.headers.set('X-Observation-Freshness','NO_NUMERIC_OBSERVATIONS');c.headers.set('X-Observation-Age-Ms','unknown');assert.equal(parseDeliveryInspection(c.headers,c.index.sha256,c.data).serverObservationAgeMs,null);
});
test('same-origin actual loader retains metadata only after hash and schema validation',async()=>{
 const c=capture(),calls=[];await transport(async(url,init)=>{calls.push([String(url),init]);return new Response(calls.length===1?JSON.stringify(c.index):c.bytes,{headers:c.headers});},async()=>{
  const got=await loadLocalReviewTransfer();assert.equal(got.delivery.scope,'RETAINED_BYTES_AND_DIRECT_BINDINGS');assert.deepEqual(got.index,c.index);assert.deepEqual(got.data,c.data);
 });assert.equal(calls.length,2);assert(calls.every(c=>c[1].credentials==='same-origin'&&c[1].cache==='no-store'&&c[1].redirect==='error'));
});
test('pinned recheck fetches only the selected artifact, never a replacement index',async()=>{
 const c=capture(),calls=[];await transport(async(url)=>{calls.push(String(url));return new Response(c.bytes,{headers:c.headers});},async()=>{
  const got=await loadLocalReviewTransfer({pinned:c.index,minimumScope:'RETAINED_BYTES_AND_DIRECT_BINDINGS'});assert.equal(got.index.sha256,c.index.sha256);
 });assert.equal(calls.length,1);assert.equal(new URL(calls[0]).pathname,'/industrial-data/'+c.index.file);
});
test('index promise cannot be downgraded by the artifact response',async()=>{
 const c=capture();let count=0;await transport(async()=>new Response(++count===1?JSON.stringify(c.index):c.bytes,{headers:count===1?c.headers:{}}),async()=>assert.rejects(loadLocalReviewTransfer,/DELIVERY_VERIFICATION_DOWNGRADE/));
});
test('pinned retained recheck cannot downgrade to an unlabelled static response',async()=>{
 const c=capture();await transport(async()=>new Response(c.bytes),async()=>assert.rejects(()=>loadLocalReviewTransfer({pinned:c.index,minimumScope:'RETAINED_BYTES_AND_DIRECT_BINDINGS'}),/DELIVERY_VERIFICATION_DOWNGRADE/));
});
test('cancellation before loading makes no request',async()=>{
 let calls=0;const c=new AbortController();c.abort();await transport(async()=>{calls++;throw Error('network');},async()=>assert.rejects(()=>loadLocalReviewTransfer({signal:c.signal}),/REVIEW_REQUEST_ABORTED/));assert.equal(calls,0);
});
test('denial is not retried anonymously or followed by an index request',async()=>{
 let calls=0;const c=capture();await transport(async()=>{calls++;return new Response('',{status:401});},async()=>assert.rejects(()=>loadLocalReviewTransfer({pinned:c.index}),/LOCAL_REVIEW_UNAVAILABLE/));assert.equal(calls,1);
});
test('metadata cannot rescue modified artifact bytes',async()=>{
 const c=capture();await transport(async()=>new Response(c.bytes.toString().replace('NAVD88','FORGED'),{headers:c.headers}),async()=>assert.rejects(()=>loadLocalReviewTransfer({pinned:c.index}),/REVIEW_HASH_MISMATCH/));
});
test('pinned input rejects an external resource before transport',async()=>{
 let calls=0;const c=capture();c.index.file='https://example.invalid/private';await transport(async()=>{calls++;},async()=>assert.rejects(()=>loadLocalReviewTransfer({pinned:c.index}),/INVALID_REVIEW_PATH/));assert.equal(calls,0);
});
test('session coalesces rechecks and clears optimistic metadata while pending',async()=>{
 let resolve,calls=0;const seed=initial(),s=new ReviewSession(seed,options=>{calls++;assert.equal(options.pinned.sha256,seed.index.sha256);assert.equal(options.minimumScope,seed.delivery.scope);return new Promise(r=>resolve=r);});
 const first=s.recheck(),second=s.recheck();assert.equal(first,second);assert.equal(s.inspect().state,'CHECKING');assert.equal(s.inspect().delivery,null);await tick();assert.equal(calls,1);
 resolve({...seed,receivedAt:NOW+1});await first;assert.equal(s.inspect().state,'READY');assert.equal(s.inspect().receivedAt,NOW+1);s.dispose();
});
test('failed session hides delivery and permits only explicit retry',async()=>{
 let calls=0;const seed=initial(),s=new ReviewSession(seed,async()=>{if(++calls===1)throw Error('LOCAL_REVIEW_UNAVAILABLE');return seed;});await s.recheck();
 assert.equal(s.inspect().state,'UNAVAILABLE');assert.equal(s.inspect().delivery,null);await tick();assert.equal(calls,1);await s.recheck();assert.equal(s.inspect().state,'READY');s.dispose();
});
test('session timeout settles even an unresponsive adapter; late result cannot revive it',async()=>{
 let resolve;const s=new ReviewSession(initial(),()=>new Promise(r=>resolve=r),5);await s.recheck();assert.equal(s.inspect().state,'UNAVAILABLE');assert.equal(s.inspect().reason,'REVIEW_RECHECK_TIMEOUT');resolve(initial());await tick();assert.equal(s.inspect().state,'UNAVAILABLE');s.dispose();
});
test('dispose aborts pending request and late completion cannot republish',async()=>{
 let resolve,signal;const s=new ReviewSession(initial(),o=>{signal=o.signal;return new Promise(r=>resolve=r);});const p=s.recheck();await tick();s.dispose();await p;assert(signal.aborted);resolve(initial());await tick();assert.equal(s.inspect().state,'DISPOSED');assert.equal(s.inspect().delivery,null);
});
for(const mode of ['digest','downgrade','private-error'])test(`session rejects ${mode}`,async()=>{
 const s=new ReviewSession(initial(),async()=>{const next=initial();if(mode==='digest')next.index.sha256=HASH;else if(mode==='downgrade')next.delivery.scope='ARTIFACT_ONLY';else throw Error('PRIVATE_TOKEN_PATH');return next;});
 await s.recheck();assert.equal(s.inspect().state,'UNAVAILABLE');assert(!JSON.stringify(s.inspect()).includes('PRIVATE_TOKEN_PATH'));s.dispose();
});
