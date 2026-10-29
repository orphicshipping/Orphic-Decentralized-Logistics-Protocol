import assert from "node:assert/strict"
import test from "node:test"
import { execFileSync } from "node:child_process"
import { PilotProbeStores } from "../src/pilot/probe-stores"
import type { PostgresComputeStore } from "../src/scaling/postgres"

function fixture() {
  const made: { url: string; closes: number; store: PostgresComputeStore }[] = []
  const registry = new PilotProbeStores(url => {
    const item = {url, closes:0, store: null as unknown as PostgresComputeStore}
    item.store = {close:async () => {item.closes++}} as PostgresComputeStore
    made.push(item)
    return item.store
  })
  return {registry,made}
}

test("concurrent probes reuse one store per purpose without sharing role slots",async () => {
  const {registry,made}=fixture()
  const stores=await Promise.all(Array.from({length:32},()=>registry.get("health","same-credentials")))
  assert.ok(stores.every(s=>s===stores[0]));assert.equal(made.length,1)
  assert.notEqual(await registry.get("metrics","same-credentials"),stores[0]);assert.equal(made.length,2)
  await registry.close();assert.deepEqual(made.map(x=>x.closes),[1,1])
  await assert.rejects(registry.get("health","same-credentials"),/draining/)
})

test("credential rotation closes its predecessor once before concurrent replacements",async () => {
  const {registry,made}=fixture();const old=await registry.get("health","old-credentials")
  let release!:()=>void
  made[0].store.close=()=>new Promise<void>(resolve=>{made[0].closes++;release=resolve})
  const a=registry.get("health","new-credentials"),b=registry.get("health","new-credentials")
  await Promise.resolve();assert.equal(made.length,1);assert.equal(made[0].closes,1)
  release();const [first,second]=await Promise.all([a,b]);assert.equal(first,second);assert.notEqual(first,old);assert.equal(made.length,2)
  await registry.close();assert.deepEqual(made.map(x=>x.closes),[1,1])
})

test("failed close stays quarantined and cannot allocate a replacement",async () => {
  const {registry,made}=fixture();await registry.get("health","old")
  made[0].store.close=async()=>{throw new Error("controlled-close-failure")}
  await assert.rejects(registry.get("health","new"),/controlled-close-failure/)
  await assert.rejects(registry.get("health","newer"),/controlled-close-failure/)
  assert.equal(made.length,1)
  await assert.rejects(registry.close(),/controlled-close-failure/)
})

test("drain during credential rotation cannot resurrect a new pool",async () => {
  const {registry,made}=fixture();await registry.get("health","old")
  let release!:()=>void;made[0].store.close=()=>new Promise<void>(r=>{release=r})
  const pending=registry.get("health","new"),closed=registry.close();release()
  await closed;await assert.rejects(pending,/draining/);assert.equal(made.length,1)
})

test("real PostgreSQL probe pools reuse connections and enforce the two-client ceiling",{skip:process.env.ORPHIC_PROBE_PG_TEST!=="true"||!process.env.CLOSURE_PRODUCT_PG_URL},async()=>{
  const registry=new PilotProbeStores();const held: {release:()=>void}[]=[]
  try {
    const db=process.env.CLOSURE_PRODUCT_PG_URL!
    const health=await registry.get("health",db),metrics=await registry.get("metrics",db)
    const pid=()=>health.pool.query<{pid:number}>("SELECT pg_backend_pid() AS pid")
    const first=(await pid()).rows[0].pid
    for(let i=0;i<8;i++)assert.equal((await pid()).rows[0].pid,first)
    assert.notEqual((await metrics.pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid,first)
    held.push(await health.pool.connect(),await health.pool.connect())
    await assert.rejects(health.pool.connect(),/timeout|exceeded/i)
    assert.equal(health.pool.totalCount,2)
  } finally {held.forEach(c=>c.release());await registry.close()}
})

test("process drain closes cached PostgreSQL pools once and refuses new probes",{skip:process.env.ORPHIC_PROBE_PG_TEST!=="true"||!process.env.CLOSURE_PRODUCT_PG_URL},()=>{
  const source=`
    const assert=require('node:assert/strict');
    const {getPilotProbeStore}=require('./src/pilot/probe-stores.ts');
    const {registerPilotDrainCleanup,isPilotDraining}=require('./src/pilot/lifecycle.ts');
    (async()=>{
      const store=await getPilotProbeStore('health',process.env.CLOSURE_PRODUCT_PG_URL);
      const client=await store.pool.connect(); let calls=0;
      const signalled=new Promise(resolve=>registerPilotDrainCleanup(async()=>{calls++;resolve();}));
      process.kill(process.pid,'SIGTERM');await signalled;client.release();
      assert.equal(isPilotDraining(),true);
      await assert.rejects(getPilotProbeStore('health',process.env.CLOSURE_PRODUCT_PG_URL),/draining/);
      process.kill(process.pid,'SIGINT');
      const until=Date.now()+2000;
      while(!store.pool.ended&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
      await new Promise(r=>setImmediate(r));
      assert.equal(store.pool.ended,true);assert.equal(calls,1);
      console.log('probe-pools-drained-and-reopen-refused');
    })().catch(()=>process.exit(1));
  `
  assert.equal(execFileSync(process.execPath,["--import","tsx","-e",source],{cwd:process.cwd(),encoding:"utf8",timeout:10_000}).trim(),"probe-pools-drained-and-reopen-refused")
})
