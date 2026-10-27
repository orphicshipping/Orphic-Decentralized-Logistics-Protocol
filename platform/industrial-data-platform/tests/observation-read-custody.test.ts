import assert from "node:assert/strict"
import test from "node:test"
import * as observationRoutes from "../src/app/api/pilot/observations/route"
import { POST as surfaceRead } from "../src/app/api/pilot/read/route"
import { POST as mcp } from "../src/app/api/pilot/mcp/route"
import { hashCanonical } from "../src/foundation/canonical"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { withProductFixture } from "./product-test-fixture"

const database=process.env.CLOSURE_PRODUCT_PG_URL, endpoint=process.env.CLOSURE_E2E_S3_ENDPOINT
const denied=(error:unknown)=>!!error&&typeof error==="object"&&"code"in error&&error.code==="42501"
const getObservation=(observationRoutes as unknown as {GET:(request:Request)=>Promise<Response>}).GET
function request(path:string,token:string,purpose:string,body?:unknown,tenant="tenant-a"){
  return new Request(`http://local.test/api/pilot/${path}`,{method:body===undefined?"GET":"POST",headers:{authorization:`Bearer ${token}`,"x-tenant-id":tenant,"x-read-purpose":purpose,"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})})
}
async function body(response:Response,status=200){const value=await response.json();assert.equal(response.status,status,JSON.stringify(value));return value}

test("exact retained observation reads preserve partial evidence and retain scoped read denials",{skip:!database||!endpoint,timeout:120_000},async context=>{
  await withProductFixture(database!,endpoint!,async fixture=>{
    assert.equal(typeof getObservation,"function","Exact-reference observation inspection must be an implemented API handler.")
    const writer=await fixture.sign("writer",["pilot:observation-retain"]),reader=await fixture.sign("reader",["pilot:observation-read","pilot:export","pilot:agent-read"])
    const noRead=await fixture.sign("no-read",[])
    const observation={id:"partial-source",tenantId:"tenant-a",amount:0,capacity:null,coverage:{status:"partial",fraction:0.25},valid:{from:"2026-10-27T12:00:00.000Z",to:"2026-10-27T13:00:00.000Z"},conflictsWith:["other-source"]}
    const retained=await body(await fixture.invoke(observationRoutes.POST,request("observations",writer,"source-retention",{observation})),201)
    const path=`observations?${new URLSearchParams({observationId:retained.observationId,observationDigest:retained.observationDigest})}`
    const source={kind:"observation",observationId:retained.observationId,observationDigest:retained.observationDigest}

    await context.test("read identity binds the actual envelope and keeps null, zero, interval, absence and conflicts",async()=>{
      const response=await fixture.invoke(getObservation,request(path,reader,"observation-inspection")),value=await body(response.clone())
      assert.deepEqual(value.observation,observation);assert.equal(value.standing,"UNADMITTED");assert.equal(value.authoritative,false)
      assert.equal(Object.hasOwn(value.observation,"unobserved"),false)
      assert.equal(response.headers.get("x-observation-digest"),retained.observationDigest)
      assert.equal(response.headers.get("x-result-digest"),retained.observationDigest.slice(7))
      assert.equal(response.headers.get("x-response-canonical-digest"),hashCanonical(value))
      const receipt=(await fixture.owner.pool.query("SELECT * FROM scale_runtime.read_receipt WHERE receipt_hash=$1",[response.headers.get("x-read-receipt-hash")])).rows[0]
      assert.equal(receipt.purpose,"observation-inspection");assert.equal(receipt.subject,"reader");assert.equal(receipt.decision,"ALLOWED")
    })

    await context.test("UI, object, export and MCP reopen the same exact reference under current roles",async()=>{
      for(const surface of ["ui","object","export"]){
        const response=await fixture.invoke(surfaceRead,request("read",reader,`read-surface:${surface}`,{surface,source}))
        assert.deepEqual((await body(response.clone())).observation,observation)
        assert.equal(response.headers.get("x-read-surface"),surface);assert.ok(response.headers.get("x-source-read-receipt-hash"))
      }
      const response=await fixture.invoke(mcp,request("mcp",reader,"read-surface:mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"inspect_retained",arguments:{source}}}))
      assert.deepEqual((await body(response)).result.structuredContent.observation,observation)
      const graph=await fixture.invoke(surfaceRead,request("read",reader,"read-surface:graph",{surface:"graph",source}))
      await body(graph.clone(),403);assert.ok(graph.headers.get("x-denied-read-receipt-hash"))
    })

    await context.test("authenticated failures append digest-only denied custody; anonymous/foreign identity cannot manufacture it",async()=>{
      for(const [selectedPath,token,purpose,status]of[
        [path,noRead,"observation-inspection",403],[path,reader,"other-purpose",403],
        [`${path}&observationId=other`,reader,"observation-inspection",400],
        [`${path}&objectKey=tenants/tenant-b/private`,reader,"observation-inspection",400],
        [path.replace("partial-source","different-source"),reader,"observation-inspection",409],
        [`observations?${new URLSearchParams({observationId:retained.observationId,observationDigest:"sha256:"+"f".repeat(64)})}`,reader,"observation-inspection",404],
      ]as const){
        const response=await fixture.invoke(getObservation,request(selectedPath,token,purpose));await body(response.clone(),status)
        const hash=response.headers.get("x-denied-read-receipt-hash");assert.match(hash??"",/^[a-f0-9]{64}$/)
        const record=(await fixture.owner.pool.query("SELECT * FROM scale_runtime.read_receipt WHERE receipt_hash=$1",[hash])).rows[0]
        assert.equal(record.tenant_id,"tenant-a");assert.equal(record.decision,"DENIED");assert.equal(record.result_digest,null);assert.equal(record.result_count,null)
        assert.match(record.resource,/^read-requests\/[a-f0-9]{64}$/);assert.match(record.purpose,/^read-denied:observations:/)
        const audit=(await fixture.owner.pool.query("SELECT detail FROM scale_runtime.audit_log WHERE action='read.denied' AND detail->>'readReceiptHash'=$1",[hash])).rows[0]
        assert.ok(audit);assert.deepEqual(Object.keys(audit.detail).sort(),["errorCode","readReceiptHash","requestDigest","route","status","surface"])
        assert.equal(JSON.stringify(audit.detail).includes("Bearer"),false);assert.equal(JSON.stringify(audit.detail).includes("objectKey"),false)
      }
      const before=Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='DENIED'")).rows[0].n)
      const anonymous=request(path,reader,"observation-inspection");anonymous.headers.delete("authorization")
      for(const attempt of[anonymous,request(path,reader,"observation-inspection",undefined,"tenant-b")]){
        const response=await fixture.invoke(getObservation,attempt);assert.ok([401,403].includes(response.status));assert.equal(response.headers.get("x-denied-read-receipt-hash"),null)
      }
      assert.equal(Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE decision='DENIED'")).rows[0].n),before)
    })

    await context.test("read denial caps cannot be used to create allowed receipts or amplify unbounded custody",async()=>{
      const api=new PostgresComputeStore(process.env.PILOT_DATABASE_URL!)
      try{
        await assert.rejects(api.recordReadReceipt({tenantId:"tenant-a",subject:"reader",surface:"object",purpose:"read-denied:observations:403:forbidden",resource:`read-requests/${"a".repeat(64)}`,decision:"DENIED"}),denied)
        const client=await api.pool.connect()
        try{
          await client.query("BEGIN")
          await client.query("SELECT set_config('app.tenant_id','tenant-a',true)")
          const scope=["tenant-a","reader","object","read-denied:observations:403:forbidden",`read-requests/${"a".repeat(64)}`]
          await client.query("SELECT set_config('app.read_denial_witness',$1,true)",[hashCanonical(scope)])
          await assert.rejects(client.query("SELECT scale_runtime.record_read_receipt_v1($1,$2,$3,$4,$5,'DENIED',NULL,NULL,NULL)",scope),denied,"A caller-set custom GUC cannot bypass the bounded denial capability.")
        }finally{await client.query("ROLLBACK");client.release()}
        const input={tenantId:"tenant-a",subject:"bounded-reader",surface:"api"as const,route:"observations",requestDigest:"b".repeat(64),status:403,errorCode:"forbidden"}
        for(let index=0;index<120;index++) await api.recordDeniedRead(input)
        await assert.rejects(api.recordDeniedRead(input),(error:unknown)=>!!error&&typeof error==="object"&&"code"in error&&error.code==="P2901")
        const n=Number((await fixture.owner.pool.query("SELECT count(*) AS n FROM scale_runtime.read_receipt WHERE subject='bounded-reader' AND decision='DENIED'")).rows[0].n)
        assert.equal(n,120)
        await assert.rejects(fixture.worker.recordDeniedRead(input),denied)
        const one=(await fixture.owner.pool.query("SELECT receipt_hash FROM scale_runtime.read_receipt WHERE subject='bounded-reader' ORDER BY seq LIMIT 1")).rows[0].receipt_hash
        await assert.rejects(api.projectReadReceipt({tenantId:"tenant-a",subject:"bounded-reader",sourceReadReceiptHash:one,surface:"export"}),denied)
      }finally{await api.close()}
    })
  })
})
