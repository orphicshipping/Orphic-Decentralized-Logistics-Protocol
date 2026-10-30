import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import test from "node:test"
import { CreateBucketCommand, DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3"
import { POST as submitComputeRoute, GET as readComputeRoute } from "../src/app/api/pilot/compute/route"
import { POST as retainObservationRoute } from "../src/app/api/pilot/observations/route"
import { GET as readCatalogRoute } from "../src/app/api/pilot/instruments/route"
import { estimateMaximumCostMicrousd } from "../src/pilot/cost-control"
import { loadObjectStoreConfig } from "../src/pilot/config"
import { computeResultObjectKey, retainedComputeResultDigest, type RetainedObservationReceipt } from "../src/pilot/governed-compute"
import { PilotObjectStore } from "../src/pilot/object-store"
import { executeNodeTransformationIsolated } from "../src/pilot/node-kernel-process"
import { executeTransformation, validateTransformationResult } from "../src/pilot/runtime-handlers"
import { TransformationRegistry } from "../src/scaling/contracts"
import { PostgresComputeStore } from "../src/scaling/postgres"
import { ComputeWorker } from "../src/scaling/worker"
import { withProductFixture } from "./product-test-fixture"
import { ids, setup } from "./catalog-public-fixture"
import { loadCurrentDockerRelease, preflightDockerFixtureCapacity } from "./current-release-docker-fixture"

const enabled=process.env.PILOT_CATALOG_PUBLIC_DOCKER==="true"
const dockerEnv={...process.env}
for(const key of["DOCKER_HOST","DOCKER_CONTEXT","DOCKER_TLS","DOCKER_TLS_VERIFY","DOCKER_CERT_PATH"]) delete dockerEnv[key]
function docker(args:string[],input?:string):string { return execFileSync("docker",["--host=unix:///var/run/docker.sock",...args],{input,env:dockerEnv,encoding:"utf8",stdio:["pipe","pipe","pipe"],maxBuffer:8*1024*1024}) }
function port(name:string,containerPort:string):string {
  const spec=JSON.parse(docker(["inspect",name]))[0]
  const binding=spec.NetworkSettings.Ports[`${containerPort}/tcp`][0]
  assert.equal(binding.HostIp,"127.0.0.1")
  return binding.HostPort
}

test(`six newly public methods execute via signed ${process.env.PILOT_CATALOG_PUBLIC_COMPILED==="true"?"compiled host HTTP":"source handler"} API, separate runtime DB roles, native processes, encrypted custody and governed reads`,{skip:!enabled,timeout:240_000},async t=>{
  const release=(await loadCurrentDockerRelease(enabled))!,{postgres:postgresImage,object:objectImage}=release.lock.images
  const capacityPreflight=preflightDockerFixtureCapacity(docker,release.lock.images,{postgres:1,object:1})
  t.diagnostic(`Docker fixture capacity: ${JSON.stringify(capacityPreflight)}`)
  const nonce=randomUUID().replaceAll("-",""),prefix=`orphic-catalog-public-${nonce}`,work=fs.mkdtempSync(path.join(os.tmpdir(),"orphic-catalog-public-"))
  const pgName=`${prefix}-pg`,objectsName=`${prefix}-s3`,network=`${prefix}-net`,created:string[]=[]
  const password=randomBytes(24).toString("hex"),accessKey=`catalog-${nonce}`,secretKey=randomBytes(24).toString("hex")
  const priorEnv={...process.env};let networkCreated=false,passed=false
  try {
    for(const image of Object.values(release.lock.images)) assert.equal(docker(["image","inspect",image,"--format","{{.Id}}"]).trim(),image)
    docker(["network","create",network]);networkCreated=true
    docker(["run","--detach","--rm","--name",pgName,"--network",network,"--publish","127.0.0.1::5432","--env",`POSTGRES_PASSWORD=${password}`,"--mount","type=tmpfs,destination=/var/lib/postgresql/data",postgresImage]);created.push(pgName)
    const pgStorage=JSON.parse(docker(["inspect",pgName]))[0] as {Config:{Env:string[]};HostConfig:{Mounts:{Type:string;Target:string}[]};Mounts:{Type:string}[]}
    assert.equal(pgStorage.Config.Env.find(value=>value.startsWith("PGDATA=")),"PGDATA=/var/lib/postgresql/data")
    assert.deepEqual(pgStorage.HostConfig.Mounts.filter(mount=>mount.Target==="/var/lib/postgresql/data").map(mount=>mount.Type),["tmpfs"],"Owned PostgreSQL data must use the exact tmpfs mount.")
    assert.equal(pgStorage.Mounts.some(mount=>mount.Type==="volume"),false,"Owned PostgreSQL must not create anonymous data volumes.")
    let ready=false
    for(let attempt=0;attempt<100;attempt++) {try {docker(["exec",pgName,"pg_isready","--host","127.0.0.1","--username","postgres"]);ready=true;break}catch{await delay(100)}}
    assert.equal(ready,true,"Owned disposable PostgreSQL must become ready.")
    const roles=["pilot_worker_node","pilot_worker_python","pilot_worker_rust","pilot_worker_julia","pilot_publisher","pilot_metrics","pilot_api","pilot_reviewer"]
    docker(["exec","-i",pgName,"psql","--username","postgres","--set","ON_ERROR_STOP=1"],`CREATE ROLE pilot_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n${roles.map(role=>`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;`).join("\n")}`)
    const authFile=path.join(work,"s3.json")
    fs.writeFileSync(authFile,JSON.stringify({identities:[{name:"catalog-public",credentials:[{accessKey,secretKey}],actions:["Admin","Read","Write","List","Tagging"]}]}),{mode:0o644})
    docker(["run","--detach","--rm","--name",objectsName,"--network",network,"--publish","127.0.0.1::8333","--tmpfs","/data:mode=1777","--tmpfs","/tmp","--mount",`type=bind,src=${authFile},dst=/run/s3.json,readonly`,objectImage,"server","-ip=127.0.0.1","-ip.bind=0.0.0.0","-dir=/data","-s3","-s3.port=8333","-s3.config=/run/s3.json","-master.volumeSizeLimitMB=1","-volume.max=128"]);created.push(objectsName)
    const pgUrl=`postgres://postgres:${password}@127.0.0.1:${port(pgName,"5432")}/postgres`,endpoint=`http://127.0.0.1:${port(objectsName,"8333")}`
    const client=new S3Client({endpoint,region:"us-east-1",forcePathStyle:true,maxAttempts:1,credentials:{accessKeyId:accessKey,secretAccessKey:secretKey}})
    const readinessBucket=`catalog-ready-${nonce}`;let objectReady=false
    try {
      for(let attempt=0;attempt<300;attempt++) {try{await client.send(new CreateBucketCommand({Bucket:readinessBucket}),{abortSignal:AbortSignal.timeout(1000)});objectReady=true;break}catch{await delay(100)}}
      assert.equal(objectReady,true,"Owned disposable object server must become ready.")
      await client.send(new DeleteBucketCommand({Bucket:readinessBucket}))
    } finally {client.destroy()}
    Object.assign(process.env,{CLOSURE_RUNTIME_ROLE_PASSWORD:password,CLOSURE_E2E_S3_ACCESS_KEY:accessKey,CLOSURE_E2E_S3_SECRET_KEY:secretKey,CLOSURE_PRODUCT_HTTP:process.env.PILOT_CATALOG_PUBLIC_COMPILED==="true"?"true":"false"})
    process.env.PILOT_RUST_BIN ||= path.resolve("rust/spatial-index/target/debug/evidence-spatial-index")
    assert.equal(fs.existsSync(process.env.PILOT_RUST_BIN),true,"Actual Rust binary is required for this enabled qualification.")
    await withProductFixture(pgUrl,endpoint,async f=>{
      const submitCompute=(request:Request)=>f.invoke(submitComputeRoute,request)
      const readCompute=(request:Request)=>f.invoke(readComputeRoute,request)
      const retainObservation=(request:Request)=>f.invoke(retainObservationRoute,request)
      const readCatalog=(request:Request)=>f.invoke(readCatalogRoute,request)
      const token=await f.sign("catalog-operator",["pilot:compute","pilot:compute-read","pilot:observation-retain"]),foreign=await f.sign("catalog-foreign",["pilot:compute-read"],"tenant-b")
      const headers={authorization:`Bearer ${token}`,"x-tenant-id":"tenant-a","content-type":"application/json"}
      const objects=new PilotObjectStore(loadObjectStoreConfig())
      const specs=[]
      for(const id of ids){const {candidate}=setup(id);specs.push((await f.owner.registerTransformation({...candidate,imageDigest:release.lock.images[candidate.runtime],deployment:"immutable-image"})).spec)}
      await f.owner.replaceWorkerContractBindings(specs)
      const catalogResponse=await readCatalog(new Request("http://local.test/api/pilot/instruments",{headers:{...headers,"x-read-purpose":"instrumentation-catalog-inspection"}}))
      assert.equal(catalogResponse.status,200)
      const manifest=await catalogResponse.json();assert.equal(manifest.transformations.length,118)
      assert.ok(manifest.transformations.every((spec:{requestProfile?:unknown})=>spec.requestProfile))
      for(const [spec,zeroVolume] of [...specs.map(spec=>[spec,false] as const),[specs.find(spec=>spec.id==="cost.volume-breakpoint")!,true] as const]) await t.test(`${spec.id}${zeroVolume?":zero-volume":""}`,async()=>{
        const base=setup(spec.id),payload={...base.payload,tenantId:"tenant-a"},sourceReferences=[]
        if(zeroVolume) payload.input.volume=0
        for(const source of base.submissionInput.sourceEvidence){
          const envelope=base.objects.get(`observations/by-digest/${source.observationDigest.slice(7)}.json`)!
          const observation={...envelope.observation,tenantId:"tenant-a"}
          const response=await retainObservation(new Request("http://local.test/api/pilot/observations",{method:"POST",headers,body:JSON.stringify({observation})}))
          assert.ok([200,201].includes(response.status),JSON.stringify(await response.clone().json()))
          const retained=await response.json() as RetainedObservationReceipt
          sourceReferences.push({observationId:retained.observationId,observationDigest:retained.observationDigest})
        }
        const requestId=`public-request-${spec.id}${zeroVolume?"-zero":""}`
        const retainedRequest=await retainObservation(new Request("http://local.test/api/pilot/observations",{method:"POST",headers,body:JSON.stringify({observation:{id:requestId,contract:"pilot.operational-request.v1",tenantId:"tenant-a",request:payload}})}))
        assert.equal(retainedRequest.status,201)
        const receipt=await retainedRequest.json() as RetainedObservationReceipt
        const body={contractId:spec.id,contractVersion:spec.version,idempotencyKey:`public-${spec.id}${zeroVolume?"-zero":""}`,payload,sourceEvidence:sourceReferences,requestEvidence:{observationId:receipt.observationId,observationDigest:receipt.observationDigest}}
        const request=(value:unknown)=>new Request("http://local.test/api/pilot/compute",{method:"POST",headers,body:JSON.stringify(value)})
        const submitted=await submitCompute(request(body)),submittedBody=await submitted.json()
        assert.equal(submitted.status,202,JSON.stringify(submittedBody))
        assert.equal(submittedBody.job.admission,"UNADMITTED")
        const duplicate=await submitCompute(request(body));assert.equal(duplicate.status,200)
        assert.equal((await duplicate.json()).job.id,submittedBody.job.id)
        const changed=structuredClone(body);changed.payload.input.auditDifferentClaim=true;changed.idempotencyKey+="-tampered"
        const refused=await submitCompute(request(changed));assert.equal(refused.status,409,await refused.text())
        const changedTenant=await submitCompute(new Request("http://local.test/api/pilot/compute",{method:"POST",headers:{...headers,"x-tenant-id":"tenant-b"},body:JSON.stringify(body)}));assert.equal(changedTenant.status,403)
        const runtimeUrl=new URL(process.env.PILOT_DATABASE_URL!);runtimeUrl.username=`pilot_worker_${spec.runtime}`
        const runtime=new PostgresComputeStore(runtimeUrl.href),registry=new TransformationRegistry();registry.register(spec)
        const workerId=`pilot-worker-${spec.runtime}:public-profile`
        try {
          assert.equal((await runtime.pool.query("SELECT session_user AS role")).rows[0].role,`pilot_worker_${spec.runtime}`)
          const worker=new ComputeWorker({lease:async()=>{const job=await runtime.lease(workerId,{runtime:spec.runtime,transformations:[spec],leaseMs:90_000});if(job)await runtime.recordCost({tenantId:job.tenantId,jobId:job.id,attempt:job.attempt,workerId:job.leaseOwner!,leaseToken:job.leaseToken!,runtime:spec.runtime,estimatedMicrousd:estimateMaximumCostMicrousd(spec)});return job},heartbeat:(id,owner,leaseToken)=>runtime.heartbeat(id,owner,leaseToken,{leaseMs:90_000}),complete:(id,owner,leaseToken,out)=>runtime.completeWithAudit(id,owner,leaseToken,out,{serviceId:`pilot-worker-${spec.runtime}`,runtime:spec.runtime,resultKey:computeResultObjectKey(id,out.digest)}),fail:(id,owner,leaseToken,failure)=>runtime.failWithAudit(id,owner,leaseToken,failure,{serviceId:`pilot-worker-${spec.runtime}`,runtime:spec.runtime})},registry,workerId)
          worker.register(spec.id,spec.version,async({job,spec:registered,signal})=>{
            const raw=registered.runtime==="node"?await executeNodeTransformationIsolated(job,registered,signal):await executeTransformation(job,registered,signal)
            const output=validateTransformationResult(job,registered,raw)
            const envelope={jobId:job.id,contractId:registered.id,contractVersion:registered.version,imageDigest:registered.imageDigest,admission:"UNADMITTED",value:output.value}
            const digest=retainedComputeResultDigest(envelope),retained=await objects.putJson(job.tenantId,computeResultObjectKey(job.id,digest),envelope,new Date(),signal)
            assert.equal(retained.digest,digest)
            return{digest,observationIds:output.observationIds,artifactIds:output.artifactIds}
          })
          const result=await worker.runOnce();assert.equal(result.status,"succeeded",JSON.stringify(result))
          const read=await readCompute(new Request(`http://local.test/api/pilot/compute?jobId=${submittedBody.job.id}&include=result`,{headers:{...headers,"x-read-purpose":"compute-result-inspection"}}))
          assert.equal(read.status,200,JSON.stringify(await read.clone().json()));assert.match(read.headers.get("x-read-receipt-hash")??"",/^[a-f0-9]{64}$/)
          const readBody=await read.json();assert.equal(readBody.result.contractId,spec.id);assert.equal(readBody.job.admission,"UNADMITTED");assert.equal(readBody.job.state,"succeeded")
          if(zeroVolume){assert.equal(readBody.result.value.volume,0);assert.equal(readBody.result.value.amount,0);assert.deepEqual(readBody.result.value.sourceObservationIds,[]);assert.equal(readBody.job.inputObservationIds.length,2)}
          assert.equal(readBody.result.admission,"UNADMITTED");assert.deepEqual(readBody.job.inputObservationIds,[...payload.inputObservationIds].sort())
          const noRole=await f.sign("no-reader",[])
          for(const authorization of[foreign,noRole]) {const no=await readCompute(new Request(`http://local.test/api/pilot/compute?jobId=${submittedBody.job.id}&include=result`,{headers:{authorization:`Bearer ${authorization}`,"x-tenant-id":authorization===foreign?"tenant-b":"tenant-a","x-read-purpose":"compute-result-inspection"}}));assert.ok([403,404].includes(no.status),await no.text())}
        } finally {await runtime.close()}
      })
      assert.equal(Number((await f.owner.pool.query("SELECT count(*) FROM scale_runtime.compute_job WHERE state='succeeded'")).rows[0].count),7)
      assert.equal(Number((await f.owner.pool.query("SELECT count(*) FROM scale_runtime.compute_outbox")).rows[0].count),7)
    })
    // Database/object services use the selected release images. Transformations
    // still execute the clean checkout's host processes; compiled mode starts
    // the host Next build, not the app container. This is not image rehearsal.
    release.validate()
    passed=true
  } finally {
    for(const key of Object.keys(process.env)) if(!(key in priorEnv)) delete process.env[key]
    Object.assign(process.env,priorEnv)
    for(const name of created.reverse()) {const result=spawnSync("docker",["--host=unix:///var/run/docker.sock","rm","--force","--volumes",name],{env:dockerEnv,encoding:"utf8"});assert.equal(result.status,0,result.stderr)}
    if(networkCreated) docker(["network","rm",network])
    fs.rmSync(work,{recursive:true,force:true})
  }
  assert.equal(passed,true)
})
