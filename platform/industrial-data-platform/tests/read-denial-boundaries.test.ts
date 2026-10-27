import assert from "node:assert/strict"
import test from "node:test"
import { GET as catalog } from "../src/app/api/pilot/instruments/route"
import { POST as read } from "../src/app/api/pilot/read/route"
import { GET as review } from "../src/app/api/pilot/review/route"
import { POST as mcp } from "../src/app/api/pilot/mcp/route"
import { POST as retain } from "../src/app/api/pilot/observations/route"
import { hashCanonical } from "../src/foundation/canonical"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { withProductFixture, type ProductFixture } from "./product-test-fixture"

const database=process.env.CLOSURE_PRODUCT_PG_URL,endpoint=process.env.CLOSURE_E2E_S3_ENDPOINT
const denied=(error:unknown)=>!!error&&typeof error==="object"&&"code"in error&&error.code==="42501"
type Attempt={surface:string;path:string;purpose:string;body?:unknown;handler:(request:Request)=>Promise<Response>;token:string;route:string;http:number;status:number}
function request(attempt:Attempt,tenant="tenant-a",headers:Record<string,string>={}) {
  return new Request(`http://local.test/api/pilot/${attempt.path}`,{method:attempt.body===undefined?"GET":"POST",headers:{authorization:`Bearer ${attempt.token}`,"x-tenant-id":tenant,"x-read-purpose":attempt.purpose,"content-type":"application/json",...headers},...(attempt.body===undefined?{}:{body:JSON.stringify(attempt.body)})})
}
async function count(fixture:ProductFixture,table:"read_receipt"|"audit_log") {
  return Number((await fixture.owner.pool.query(`SELECT count(*) AS n FROM scale_runtime.${table}`)).rows[0].n)
}
async function refused(fixture:ProductFixture,response:Response,attempt:Attempt,subject="boundary-reader") {
  const body=await response.clone().json()
  assert.equal(response.status,attempt.http,JSON.stringify(body))
  if(attempt.http===200) assert.equal(body.result.isError,true)
  const receiptHash=response.headers.get("x-denied-read-receipt-hash"),auditHash=response.headers.get("x-denied-read-audit-hash")
  assert.match(receiptHash??"",/^[a-f0-9]{64}$/);assert.match(auditHash??"",/^[a-f0-9]{64}$/)
  assert.equal(response.headers.get("x-denied-read-scope"),attempt.route)
  assert.equal(response.headers.get("x-denied-read-surface"),attempt.surface)
  assert.equal(response.headers.get("x-read-receipt-hash"),null)
  assert.equal(response.headers.get("x-result-digest"),null)
  assert.equal(response.headers.get("cache-control"),"no-store")
  const receipt=(await fixture.owner.pool.query("SELECT * FROM scale_runtime.read_receipt WHERE receipt_hash=$1",[receiptHash])).rows[0]
  assert.equal(receipt.tenant_id,"tenant-a");assert.equal(receipt.subject,subject)
  assert.equal(receipt.surface,attempt.surface);assert.equal(receipt.decision,"DENIED")
  assert.equal(receipt.result_digest,null);assert.equal(receipt.result_count,null)
  assert.match(receipt.resource,/^read-requests\/[a-f0-9]{64}$/)
  const audit=(await fixture.owner.pool.query("SELECT * FROM scale_runtime.audit_log WHERE event_hash=$1",[auditHash])).rows[0]
  assert.equal(audit.actor_id,subject);assert.equal(audit.action,"read.denied");assert.equal(audit.outcome,"denied")
  assert.equal(audit.resource,receipt.resource);assert.equal(audit.detail.readReceiptHash,receiptHash)
  assert.equal(audit.detail.route,attempt.route);assert.equal(audit.detail.status,attempt.status);assert.equal(audit.detail.surface,attempt.surface)
  assert.equal(receipt.resource,`read-requests/${audit.detail.requestDigest}`)
  assert.equal(receipt.purpose,`read-denied:${attempt.route}:${attempt.status}:${audit.detail.errorCode}`)
  assert.deepEqual(Object.keys(audit.detail).sort(),["errorCode","readReceiptHash","requestDigest","route","status","surface"])
  assert.equal(receipt.receipt_hash,hashCanonical({tenantId:receipt.tenant_id,subject:receipt.subject,surface:receipt.surface,purpose:receipt.purpose,resource:receipt.resource,decision:receipt.decision,resultDigest:null,resultCount:null,previousHash:receipt.previous_hash,occurredAt:receipt.occurred_at.toISOString()}))
  assert.equal(audit.event_hash,hashCanonical({tenantId:audit.tenant_id,actorId:audit.actor_id,serviceId:audit.service_id,action:audit.action,resource:audit.resource,outcome:audit.outcome,detail:audit.detail,previousHash:audit.previous_hash,occurredAt:audit.occurred_at.toISOString()}))
  return {receipt,audit}
}

test("actual public read refusals preserve exact surface custody, privacy and atomic failure behavior",{skip:!database||!endpoint,timeout:120_000},async context=>{
  await withProductFixture(database!,endpoint!,async fixture=>{
    const reader=await fixture.sign("boundary-reader",[]),agent=await fixture.sign("boundary-reader",["pilot:agent-read"])
    const writer=await fixture.sign("writer",["pilot:observation-retain"])
    const privateValue="RAW_SOURCE_VALUE_MUST_NOT_ENTER_DENIAL_CUSTODY"
    const retainedResponse=await fixture.invoke(retain,new Request("http://local.test/api/pilot/observations",{method:"POST",headers:{authorization:`Bearer ${writer}`,"x-tenant-id":"tenant-a","content-type":"application/json"},body:JSON.stringify({observation:{id:"private-source-reference",partial:true,amount:null,privateValue}})}))
    assert.equal(retainedResponse.status,201,JSON.stringify(await retainedResponse.clone().json()))
    const retained=await retainedResponse.json(),source={kind:"observation",observationId:retained.observationId,observationDigest:retained.observationDigest}
    const attempts:Attempt[]=[
      {surface:"api",path:`instruments?untrusted=${privateValue}`,purpose:"instrumentation-catalog-inspection",handler:catalog,token:reader,route:"instruments",http:403,status:403},
      {surface:"ui",path:"read",purpose:"read-surface:ui",body:{surface:"ui",source:{kind:"catalog"}},handler:read,token:reader,route:"read",http:403,status:403},
      {surface:"export",path:"read",purpose:"read-surface:export",body:{surface:"export",source},handler:read,token:reader,route:"read",http:403,status:403},
      {surface:"dossier",path:"read",purpose:"read-surface:dossier",body:{surface:"dossier",source:{kind:"package",mode:"manifest",packageId:"private-package",version:"1"}},handler:read,token:reader,route:"read",http:403,status:403},
      {surface:"object",path:"read",purpose:"read-surface:object",body:{surface:"object",source},handler:read,token:reader,route:"read",http:403,status:403},
      {surface:"graph",path:"read",purpose:"read-surface:graph",body:{surface:"graph",source:{kind:"compute",jobId:"private-job",include:"result"}},handler:read,token:reader,route:"read",http:403,status:403},
      {surface:"mcp",path:"mcp",purpose:"read-surface:mcp",body:{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"inspect_retained",arguments:{source}}},handler:mcp,token:agent,route:"mcp",http:200,status:403},
    ]

    await context.test("all seven surfaces append one digest-only denial and its matching audit, including internal-source failures",async()=>{
      const before=await count(fixture,"read_receipt")
      let previousHash="0".repeat(64)
      for(const attempt of attempts){
        const n=await count(fixture,"read_receipt")
        const response=await fixture.invoke(attempt.handler,request(attempt,"tenant-a",{"x-internal-read":"true","x-denied-read-scope":attempt.route,"x-denied-read-surface":attempt.surface}))
        const {receipt,audit}=await refused(fixture,response,attempt)
        assert.equal(await count(fixture,"read_receipt"),n+1,"An internal GET failure must not create a duplicate API denial.")
        assert.equal(receipt.previous_hash,previousHash);previousHash=receipt.receipt_hash
        const wire=JSON.stringify({receipt,audit})
        for(const forbidden of[privateValue,reader,agent,retained.observationDigest,"private-source-reference","private-package","private-job","Bearer ","x-internal-read"]){assert.equal(wire.includes(forbidden),false,"Denied custody must not copy input bytes, tokens or output identities.")}
      }
      assert.equal(await count(fixture,"read_receipt"),before+7)
      assert.equal((await fixture.owner.pool.query("SELECT 1 FROM scale_runtime.read_receipt WHERE decision='ALLOWED'")).rowCount,0)
    })

    await context.test("anonymous, invalid-token and foreign-header requests cannot write custody into any selected surface",async()=>{
      const before=await count(fixture,"read_receipt"),auditBefore=await count(fixture,"audit_log")
      for(const attempt of attempts){
        const anonymous=request(attempt);anonymous.headers.delete("authorization")
        const invalid=request(attempt);invalid.headers.set("authorization","Bearer local.untrusted")
        for(const candidate of[anonymous,invalid,request(attempt,"tenant-b")]){
          const response=await fixture.invoke(attempt.handler,candidate)
          assert.ok([401,403].includes(response.status),JSON.stringify(await response.clone().json()))
          assert.equal(response.headers.get("x-denied-read-receipt-hash"),null)
          assert.equal(response.headers.get("x-denied-read-audit-hash"),null)
          assert.equal(response.headers.get("x-result-digest"),null)
        }
      }
      assert.equal(await count(fixture,"read_receipt"),before)
      assert.equal(await count(fixture,"audit_log"),auditBefore)
    })

    await context.test("reviewer denial capabilities stay in their own service and workers cannot access public or private append paths",async()=>{
      const reviewerToken=await fixture.sign("reviewer",["pilot:review"])
      const attempt:Attempt={surface:"api",path:`review?actionDigest=${"c".repeat(64)}`,purpose:"wrong-purpose",handler:review,token:reviewerToken,route:"review",http:403,status:403}
      const response=await fixture.invoke(review,request(attempt),true),{audit}=await refused(fixture,response,attempt,"reviewer")
      assert.equal(audit.service_id,"pilot-reviewer")
      const api=new PostgresComputeStore(process.env.PILOT_DATABASE_URL!),reviewerStore=new PostgresComputeStore(process.env.PILOT_REVIEWER_DATABASE_URL!)
      const input={tenantId:"tenant-a",subject:"boundary-reader",surface:"api"as const,route:"instruments",requestDigest:"a".repeat(64),status:403,errorCode:"forbidden"}
      try{
        await assert.rejects(api.recordDeniedRead({...input,route:"review"}),denied)
        await assert.rejects(reviewerStore.recordDeniedRead(input),denied)
        for(const role of["pilot_api","pilot_reviewer","pilot_worker_node","pilot_worker_python","pilot_worker_rust","pilot_worker_julia","pilot_publisher","pilot_metrics"]){
          const privilege=await fixture.owner.pool.query("SELECT has_function_privilege($1,'scale_runtime.append_read_receipt_v1(text,text,text,text,text,text,text,integer,timestamptz)','EXECUTE') AS allowed",[role])
          assert.equal(privilege.rows[0].allowed,false,`${role} cannot invoke private receipt append.`)
          if(role==="pilot_api"||role==="pilot_reviewer") continue
          const url=new URL(process.env.PILOT_DATABASE_URL!);url.username=role
          const service=new PostgresComputeStore(url.href)
          try{assert.equal((await service.pool.query("SELECT session_user AS role")).rows[0].role,role);await assert.rejects(service.recordDeniedRead(input),denied)}finally{await service.close()}
        }
        const client=await api.pool.connect()
        try{
          await client.query("BEGIN");await client.query("SELECT set_config('app.tenant_id','tenant-a',true)")
          const scope=["tenant-a","boundary-reader","object","read-denied:observations:403:forbidden",`read-requests/${"b".repeat(64)}`]
          await client.query("SELECT set_config('app.read_denial_witness',$1,true)",[hashCanonical(scope)])
          await assert.rejects(client.query("SELECT scale_runtime.record_read_receipt_v1($1,$2,$3,$4,$5,'DENIED',NULL,NULL,NULL)",scope),denied)
        }finally{await client.query("ROLLBACK");client.release()}
      }finally{await api.close();await reviewerStore.close()}
    })

    await context.test("exhausted actual denial budgets propagate 429 and retry timing through ordinary and MCP reads",async()=>{
      const token=await fixture.sign("bounded-agent",["pilot:agent-read"]),api=new PostgresComputeStore(process.env.PILOT_DATABASE_URL!)
      try{
        const input={tenantId:"tenant-a",subject:"bounded-agent",surface:"mcp"as const,route:"mcp",requestDigest:"d".repeat(64),status:403,errorCode:"forbidden"}
        for(let index=0;index<120;index++) await api.recordDeniedRead(input)
        const receipts=await count(fixture,"read_receipt"),audits=await count(fixture,"audit_log")
        for(const attempt of attempts.filter(item=>item.surface==="object"||item.surface==="mcp")){
          const response=await fixture.invoke(attempt.handler,request({...attempt,token})),wire=await response.text()
          assert.equal(response.status,429,wire)
          assert.equal(response.headers.get("retry-after"),"60")
          assert.equal(response.headers.get("x-denied-read-receipt-hash"),null)
          assert.equal(response.headers.get("x-result-digest"),null)
          assert.equal(wire.includes(privateValue),false)
        }
        assert.equal(await count(fixture,"read_receipt"),receipts);assert.equal(await count(fixture,"audit_log"),audits)
      }finally{await api.close()}
    })

    await context.test("a denied read returns 503 without source bytes when denial persistence is unavailable or its audit cannot commit",async()=>{
      const objectAttempt=attempts.find(attempt=>attempt.surface==="object")!,mcpAttempt=attempts.find(attempt=>attempt.surface==="mcp")!
      const unchanged=async(attempt:Attempt)=>{
        const receipts=await count(fixture,"read_receipt"),audits=await count(fixture,"audit_log")
        const response=await fixture.invoke(attempt.handler,request(attempt)),wire=await response.text()
        assert.equal(response.status,503,wire)
        for(const forbidden of[privateValue,retained.observationDigest,"private-source-reference"]){assert.equal(wire.includes(forbidden),false)}
        assert.equal(response.headers.get("x-read-receipt-hash"),null);assert.equal(response.headers.get("x-result-digest"),null)
        assert.equal(response.headers.get("x-denied-read-receipt-hash"),null)
        assert.equal(await count(fixture,"read_receipt"),receipts);assert.equal(await count(fixture,"audit_log"),audits)
      }
      await fixture.owner.pool.query("REVOKE EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) FROM pilot_api")
      try{await unchanged(objectAttempt);await unchanged(mcpAttempt)}finally{await fixture.owner.pool.query("GRANT EXECUTE ON FUNCTION scale_runtime.record_read_denial_v1(text,text,text,text,text,integer,text) TO pilot_api")}
      // This fault exists only in the disposable fixture database. It forces
      // audit insertion to fail after the denial receipt's private append.
      await fixture.owner.pool.query("ALTER TABLE scale_runtime.audit_log ADD CONSTRAINT read_denial_atomic_probe CHECK (action<>'read.denied') NOT VALID")
      try{await unchanged(objectAttempt)}finally{await fixture.owner.pool.query("ALTER TABLE scale_runtime.audit_log DROP CONSTRAINT read_denial_atomic_probe")}
    })
  })
})
