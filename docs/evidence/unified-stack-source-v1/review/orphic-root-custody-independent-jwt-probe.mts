import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,webcrypto} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {authenticatePilotRequest} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/auth';
import {requireAcquisitionController} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/acquisition-control';
import {requireWorkflowController} from '/workspace/orphic-real-time-system/platform/industrial-data-platform/src/pilot/durable-workflow';
const origin='https://orphic-stack.test:4443',corridorPlanId='abstract-corridor-plan',ACQUISITION_REHEARSAL_PLAN_ID='synthetic-huron-usgs';
const pair=generateKeyPairSync('rsa',{modulusLength:2048});
  const issueControllerToken = (service: 'workflow-controller' | 'acquisition-controller') => {
    const issuedAt = Math.floor(Date.now() / 1000), workflow = service === 'workflow-controller';
    const claims = { iss: `${origin}/oidc`, aud: 'orphic-local-pilot', sub: `synthetic-${service}`, tenant_id: 'pilot-huron-south', client_id: service, ...(workflow ? { workflow_plan: corridorPlanId } : { acquisition_plan: ACQUISITION_REHEARSAL_PLAN_ID }), roles: workflow ? ['pilot:workflow-run', 'pilot:workflow-read'] : ['pilot:acquisition-run', 'pilot:acquisition-read'], iat: issuedAt, exp: issuedAt + 900 };
    const body = [JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'synthetic-local-1' }), JSON.stringify(claims)].map(value => Buffer.from(value).toString('base64url')).join('.');
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), pair.privateKey).toString('base64url')}`;
  };
const key=await webcrypto.subtle.importKey('spki',pair.publicKey.export({format:'der',type:'spki'}),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
const config={issuer:origin+'/oidc',audience:'orphic-local-pilot',jwksUrl:origin+'/oidc/jwks',tenantClaim:'tenant_id',rolesClaim:'roles'};
let accepted=0,refused=0;
for(const service of ['workflow-controller','acquisition-controller'] as const){
 const token=issueControllerToken(service), workflow=service==='workflow-controller',role=workflow?'pilot:workflow-run':'pilot:acquisition-run';
 const request=(token:string,tenant='pilot-huron-south')=>new Request('http://app:4317/api/pilot/'+(workflow?'workflows':'acquisition'),{headers:{authorization:'Bearer '+token,'x-tenant-id':tenant}});
 const principal=await authenticatePilotRequest(request(token),config,[role],key as CryptoKey);assert.equal(principal.serviceId,service);
 const guard=workflow?requireWorkflowController:requireAcquisitionController,plan=workflow?corridorPlanId:ACQUISITION_REHEARSAL_PLAN_ID;assert.equal(guard(principal,plan),service);accepted++;
 assert.throws(()=>guard(principal,'wrong-plan'));refused++;
 await assert.rejects(()=>authenticatePilotRequest(request(token,'foreign'),config,[role],key as CryptoKey));refused++;
 await assert.rejects(()=>authenticatePilotRequest(request(token),config,[workflow?'pilot:acquisition-run':'pilot:workflow-run'],key as CryptoKey));refused++;
 const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());assert.equal(claims.exp-claims.iat,900);claims.iat-=960;claims.exp=Math.floor(Date.now()/1000)+900;
 const body=[token.split('.')[0],Buffer.from(JSON.stringify(claims)).toString('base64url')].join('.'),old=body+'.'+sign('RSA-SHA256',Buffer.from(body),pair.privateKey).toString('base64url');
 await assert.rejects(()=>authenticatePilotRequest(request(old),config,[role],key as CryptoKey));refused++;
}
const result={scope:'Actual driver factory extracted verbatim into isolated pure probe. Ephemeral RSA key and in-memory production authentication verification; no network/services/retained tokens.',accepted,refused};
writeFileSync('/tmp/orphic-root-custody-independent-jwt-probe.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
