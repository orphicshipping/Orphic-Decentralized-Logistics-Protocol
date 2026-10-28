import { writeFileSync } from 'node:fs';
import { validateAcquisitionReleaseCustody } from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/acquisition-release-custody';
import { acquisitionReleaseFixture } from '/workspace/orphic-real-time-system/platform/industrial-data-platform/tests/fixtures/acquisition-release';
const policy={sourceCommit:'a'.repeat(40),tenantId:'unit-tenant',image:'sha256:'+'b'.repeat(64),sourceDigest:'c'.repeat(64),applicationModules:{'/unit/acquisition-control.ts':'d'.repeat(64),'/unit/acquisition-plans.ts':'e'.repeat(64)}};
const outcomes=[];
for(const [name,mutate] of [
  ['child-export-resultDigest-unbound',(r:any)=>{r.children[0].export={...r.children[0].export,resultDigest:'f'.repeat(64)}}],
  ['source-request-alias',(r:any)=>{r.children[0].request={...r.children[0].source}}],
] as const){const row=acquisitionReleaseFixture(policy);mutate(row);try{validateAcquisitionReleaseCustody(row,policy);outcomes.push({name,accepted:true});}catch(e){outcomes.push({name,accepted:false,error:String(e)});}}
writeFileSync('/tmp/orphic-root-custody-independent-probe.json',JSON.stringify({scope:'Pure contract-shaped unit document mutations only, no live stack claim.',outcomes},null,2)+'\n');
console.log(JSON.stringify(outcomes));
