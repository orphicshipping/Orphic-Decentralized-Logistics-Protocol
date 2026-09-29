import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture} from './fixtures/industrial-review.mjs';
import {loadLocalReview} from '../src/industrialReview/contract.ts';

async function transport(hostname,handler,run){
  const priorLocation=Object.getOwnPropertyDescriptor(globalThis,'location'),priorFetch=globalThis.fetch;
  Object.defineProperty(globalThis,'location',{configurable:true,value:{hostname,href:`http://${hostname}:8081/industrial.html`,origin:`http://${hostname}:8081`}});
  globalThis.fetch=handler;
  try{return await run();}finally{globalThis.fetch=priorFetch;if(priorLocation)Object.defineProperty(globalThis,'location',priorLocation);else delete globalThis.location;}
}
function capture(){const bytes=Buffer.from(JSON.stringify(fixture())),sha256='sha256:'+createHash('sha256').update(bytes).digest('hex');
  return {bytes,index:{schema:'gsc.industrial-review-index.v1',audience:'INTERNAL',file:`review-${sha256.slice(7)}.json`,sha256,bytes:bytes.length,canonicalAdmission:false,release:null}};}
test('only fixed loopback review requests carry same-origin session credentials',async()=>{
  const c=capture(),calls=[];
  await transport('127.0.0.1',async(url,init)=>{calls.push({url:String(url),init});return new Response(calls.length===1?JSON.stringify(c.index):c.bytes);},async()=>{
    const value=await loadLocalReview();assert.equal(value.canonicalAdmission,false);assert.equal(value.release,null);
  });
  assert.equal(calls.length,2);
  for(const c of calls){assert.equal(new URL(c.url).origin,'http://127.0.0.1:8081');assert.deepEqual(c.init,{cache:'no-store',redirect:'error',credentials:'same-origin'});}
});
test('authentication denial is unavailable, not an anonymous or synthetic retry',async()=>{
  let count=0;await transport('127.0.0.1',async()=>{count++;return new Response('denied',{status:401});},async()=>assert.rejects(()=>loadLocalReview(),/LOCAL_REVIEW_UNAVAILABLE/));assert.equal(count,1);
});
test('enabling local session transport never permits a remote installation',async()=>{
  let count=0;await transport('example.invalid',async()=>{count++;throw new Error('must not fetch');},async()=>assert.rejects(()=>loadLocalReview(),/INTERNAL_REVIEW_REQUIRES_LOOPBACK/));assert.equal(count,0);
});
test('an index cannot redirect authenticated retrieval to an external resource',async()=>{
  let count=0;const c=capture();c.index.file='https://example.invalid/secret';
  await transport('127.0.0.1',async()=>{count++;return new Response(JSON.stringify(c.index));},async()=>assert.rejects(()=>loadLocalReview(),/INVALID_REVIEW_PATH/));assert.equal(count,1);
});
