import assert from "node:assert/strict"
import { createServer } from "node:http"
import test from "node:test"
import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { authenticatePilotRequest, type PilotIdentityConfig } from "../src/pilot/auth"
import { isFoundationError } from "../src/foundation/canonical"

const refused = (status: number) => (error: unknown) => isFoundationError(error) && error.http === status
async function withIssuer(run: (fixture: {
  config: PilotIdentityConfig; count: () => number; rotate: () => void;
  sign: (index?: number) => Promise<string>;
}) => Promise<void>) {
  const pairs = await Promise.all([generateKeyPair("ES256"),generateKeyPair("ES256")])
  const keys = await Promise.all(pairs.map(async (pair,index)=>({...await exportJWK(pair.publicKey),kid:`key-${index}`,alg:"ES256"})))
  let selected = [keys[0]], count = 0
  const server = createServer((_request,response)=>{count++;response.writeHead(200,{"content-type":"application/json"});response.end(JSON.stringify({keys:selected}))})
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve))
  const address = server.address(); assert.ok(address && typeof address === "object")
  const issuer = `http://127.0.0.1:${address.port}/`
  const config: PilotIdentityConfig = {issuer,audience:"orphic-pilot",jwksUrl:`${issuer}jwks`,tenantClaim:"tenant_id",rolesClaim:"roles"}
  try {
    await run({config,count:()=>count,rotate:()=>{selected=[keys[1]]},sign:(index=0)=>new SignJWT({tenant_id:"tenant-a",roles:["pilot:compute-read"]}).setProtectedHeader({alg:"ES256",kid:`key-${index}`}).setIssuer(issuer).setAudience(config.audience).setSubject("reader").setIssuedAt().setExpirationTime("5m").sign(pairs[index].privateKey)})
  } finally { server.closeAllConnections(); await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())) }
}
function request(token: string,tenant="tenant-a") {return new Request("https://pilot.test/api/pilot/instruments",{headers:{authorization:`Bearer ${token}`,"x-tenant-id":tenant}})}

test("parallel and invalid-token requests reuse a bounded remote key resolver without caching authorization",async()=>{
  await withIssuer(async fixture=>{
    const token = await fixture.sign()
    const principals = await Promise.all(Array.from({length:12},()=>authenticatePilotRequest(request(token),fixture.config,["pilot:compute-read"])))
    assert.ok(principals.every(item=>item.subject==="reader"))
    assert.equal(fixture.count(),1,"Concurrent verification must share the JWKS fetch.")
    const invalid = `${token.slice(0,token.lastIndexOf(".")+1)}${"A".repeat(86)}`
    for(let index=0;index<4;index++) await assert.rejects(authenticatePilotRequest(request(invalid),fixture.config,[]),refused(401))
    await assert.rejects(authenticatePilotRequest(request(token),{...fixture.config,audience:"another-audience"},[]),refused(401))
    await assert.rejects(authenticatePilotRequest(request(token),{...fixture.config,issuer:"https://other-issuer.test/"},[]),refused(401))
    await assert.rejects(authenticatePilotRequest(request(token,"tenant-b"),fixture.config,[]),refused(403))
    await assert.rejects(authenticatePilotRequest(request(token),fixture.config,["pilot:review"]),refused(403))
    assert.equal(fixture.count(),1,"Rejected signatures and claims cannot amplify key-server requests.")
  })
})

test("cached remote keys retain cooldown and refresh on a declared issuer key rotation",async context=>{
  context.mock.timers.enable({apis:["Date"],now:Date.now()})
  try {
    await withIssuer(async fixture=>{
      const original = await fixture.sign(),rotated = await fixture.sign(1)
      await authenticatePilotRequest(request(original),fixture.config,[])
      fixture.rotate()
      await assert.rejects(authenticatePilotRequest(request(rotated),fixture.config,[]),refused(401))
      assert.equal(fixture.count(),1,"Unknown keys respect jose's cooldown.")
      context.mock.timers.tick(31_000)
      assert.equal((await authenticatePilotRequest(request(rotated),fixture.config,[])).subject,"reader")
      assert.equal(fixture.count(),2,"The cached resolver must refresh after cooldown.")
      await assert.rejects(authenticatePilotRequest(request(original),fixture.config,[]),refused(401))
      assert.equal(fixture.count(),2)
    })
  } finally { context.mock.timers.reset() }
})

test("a process retains at most sixteen configured remote resolver identities",async()=>{
  await withIssuer(async fixture=>{
    const token=await fixture.sign(),config=(index:number)=>({...fixture.config,jwksUrl:`${fixture.config.jwksUrl}?identity=${index}`})
    for(let index=0;index<17;index++) await authenticatePilotRequest(request(token),config(index),[])
    assert.equal(fixture.count(),17)
    await authenticatePilotRequest(request(token),config(0),[])
    assert.equal(fixture.count(),18,"Evicted metadata must be fetched again rather than retained without a bound.")
    await authenticatePilotRequest(request(token),config(0),[])
    assert.equal(fixture.count(),18)
  })
})
