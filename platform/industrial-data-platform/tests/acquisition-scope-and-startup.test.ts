import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { generateKeyPair, SignJWT } from "jose"
import { authenticatePilotRequest } from "../src/pilot/auth"
import { FoundationError } from "../src/foundation/canonical"
import { repoRoot } from "./support"

test("signed acquisition scopes are bounded explicit identities; null, empty, non-string and malformed claims cannot become unscoped reads",async()=>{
  const {privateKey,publicKey}=await generateKeyPair("RS256"),config={issuer:"https://identity.example.test",audience:"orphic-local",jwksUrl:"https://identity.example.test/keys",tenantClaim:"tenant_id",rolesClaim:"roles"}
  for(const scope of [undefined,"synthetic-huron-usgs","",null,123,[],"../../etc","x".repeat(129)]){
    const token=await new SignJWT({tenant_id:"tenant-a",roles:["pilot:acquisition-read"],client_id:"acquisition-controller",...(scope===undefined?{}:{acquisition_plan:scope})}).setProtectedHeader({alg:"RS256"}).setSubject("controller").setIssuer(config.issuer).setAudience(config.audience).setIssuedAt().setExpirationTime("10m").sign(privateKey)
    const request=new Request("https://api.example.test/api/pilot/acquisition?planId=synthetic-huron-usgs",{headers:{authorization:`Bearer ${token}`,"x-tenant-id":"tenant-a"}})
    if(scope===undefined||scope==="synthetic-huron-usgs")assert.equal((await authenticatePilotRequest(request,config,["pilot:acquisition-read"],publicKey)).acquisitionPlanId,scope)
    else await assert.rejects(authenticatePilotRequest(request,config,["pilot:acquisition-read"],publicKey),(error:unknown)=>error instanceof FoundationError&&error.code==="identity-scope")
  }
})
test("actual controller entry exits promptly on invalid API/token/tenant configuration even after opening its owned loopback fixture",()=>{
  const base:NodeJS.ProcessEnv={NODE_ENV:"test",PATH:process.env.PATH,PILOT_LOCAL_REHEARSAL:"true",PILOT_ACQUISITION_SYNTHETIC:"true",PILOT_ACQUISITION_BUILTIN_FIXTURE:"true",PILOT_ACQUISITION_API:"https://gateway.example.test/api/pilot/acquisition",PILOT_ACQUISITION_TOKEN_FILE:"/tmp/unused-controller-test.jwt",PILOT_ACQUISITION_PLAN_ID:"synthetic-huron-usgs",PILOT_TENANT_ID:"tenant-a"}
  for(const field of ["PILOT_ACQUISITION_API","PILOT_ACQUISITION_TOKEN_FILE","PILOT_TENANT_ID"]){
    const env={...base};delete env[field]
    const result=spawnSync(process.execPath,["--import","tsx","scripts/run-acquisition-controller.ts"],{cwd:repoRoot,env,encoding:"utf8",timeout:4000,killSignal:"SIGKILL",maxBuffer:8192})
    assert.equal(result.error,undefined,`The owned fixture leaked a handle after invalid ${field}.`);assert.equal(result.status,1);assert.equal(result.signal,null);assert.match(result.stderr,/configuration failed closed/)
  }
})
