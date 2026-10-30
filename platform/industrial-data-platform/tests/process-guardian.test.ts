import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { runTerminableJsonProcess } from "../src/pilot/node-kernel-process"
import { FoundationError } from "../src/foundation/canonical"
import { executeTransformationViaKernelExecutor, startKernelExecutor } from "../src/pilot/kernel-executor"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { registerTransformation } from "../src/scaling/contracts"
import type { ComputeJob } from "../src/scaling/queue"

function surviving(pid: number): boolean {
  try { process.kill(pid,0); return true } catch { return false }
}
function doubleFork(file: string, keepParent: boolean): string {
  const leaf = `require('node:fs').writeFileSync(${JSON.stringify(file)},String(process.pid));setTimeout(()=>{},5000)`
  const middle = `const p=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(leaf)}],{detached:true,stdio:'ignore'});p.unref()`
  return `const fs=require('node:fs');const p=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(middle)}],{detached:true,stdio:'ignore'});p.unref();const until=Date.now()+2000;while(!fs.existsSync(${JSON.stringify(file)})&&Date.now()<until){};${keepParent ? "setInterval(()=>{},1000)" : "process.stdout.write('{}')"}`
}
async function fixture(run: (file: string, pids: number[]) => Promise<void>) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"orphic-guardian-test-")),file=path.join(directory,"descendant.pid"),pids:number[]=[]
  try { await run(file,pids) }
  finally {
    if(fs.existsSync(file)) pids.push(Number(fs.readFileSync(file,"utf8")))
    for(const pid of new Set(pids)) if(Number.isSafeInteger(pid)&&pid>1) {
      try { process.kill(-pid,"SIGKILL") } catch { try { process.kill(pid,"SIGKILL") } catch { /* Already reaped. */ } }
    }
    fs.rmSync(directory,{recursive:true,force:true})
  }
}

test("a successful kernel reaps its detached double-fork descendants before returning", {skip:process.platform!=="linux",timeout:20_000}, async()=>fixture(async(file,pids)=>{
  assert.deepEqual(await runTerminableJsonProcess({file:process.execPath,args:["-e",doubleFork(file,false)],input:{},signal:new AbortController().signal}),{})
  assert.ok(fs.existsSync(file),"The detached grandchild must actually have started.")
  const pid=Number(fs.readFileSync(file,"utf8"));pids.push(pid)
  assert.equal(surviving(pid),false,"A successful result cannot leave a detached grandchild behind.")
}))

test("cancellation waits for detached double-fork descendants to be reaped", {skip:process.platform!=="linux",timeout:20_000}, async()=>fixture(async(file,pids)=>{
  const controller=new AbortController(),result=runTerminableJsonProcess({file:process.execPath,args:["-e",doubleFork(file,true)],input:{},signal:controller.signal})
  const until=Date.now()+4000
  while(!fs.existsSync(file)&&Date.now()<until) await delay(10)
  assert.ok(fs.existsSync(file),"The detached grandchild must actually have started.")
  const pid=Number(fs.readFileSync(file,"utf8"));pids.push(pid);controller.abort()
  await assert.rejects(result,(error:unknown)=>!!error&&typeof error==="object"&&"code"in error&&error.code==="worker-aborted")
  assert.equal(surviving(pid),false,"Cancelled work must not leave a detached grandchild behind.")
}))

test("the native deadline kills and reaps detached descendants without caller cancellation", {skip:process.platform!=="linux",timeout:20_000}, async()=>fixture(async(file,pids)=>{
  await assert.rejects(runTerminableJsonProcess({file:process.execPath,args:["-e",doubleFork(file,true)],input:{},signal:new AbortController().signal,timeoutMs:1000}),
    (error:unknown)=>error instanceof FoundationError&&error.code==="worker-timeout")
  assert.ok(fs.existsSync(file),"The detached grandchild must start before the deadline.")
  const pid=Number(fs.readFileSync(file,"utf8"));pids.push(pid)
  assert.equal(surviving(pid),false)
}))

function freshHost(source:string):unknown {
  const moduleURL=pathToFileURL(path.resolve("src/pilot/node-kernel-process.ts")).href
  const result=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`import {runTerminableJsonProcess} from ${JSON.stringify(moduleURL)};${source}`],{cwd:process.cwd(),encoding:"utf8",timeout:20_000,maxBuffer:64*1024})
  assert.equal(result.status,0,result.stderr)
  return JSON.parse(result.stdout)
}

test("inherited native restrictions protect the guardian and refuse process-parent/namespace escapes", {skip:process.platform!=="linux",timeout:25_000},()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"orphic-guardian-native-probe-"))
  try {
    const source=path.join(directory,"probe.c"),binary=path.join(directory,"probe")
    fs.writeFileSync(source,`#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/sched.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <sys/ptrace.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <unistd.h>
static int denied(long result){return result==-1&&errno==EPERM;}
static void *thread(void *unused){(void)unused;return NULL;}
int main(void){
  pid_t parent=getppid(); errno=0;int protected=denied(kill(parent,SIGKILL));
  errno=0;int ptrace=denied(syscall(SYS_ptrace,PTRACE_ATTACH,parent,0,0));
  errno=0;int async=denied(fcntl(1,F_SETOWN,parent));
  int sockets[2];if(socketpair(AF_UNIX,SOCK_STREAM,0,sockets)!=0)return 2;
  errno=0;int socket_owner=denied(ioctl(sockets[0],0x8901U,&parent));
  errno=0;int socket_group=denied(ioctl(sockets[0],0x8902U,&parent));close(sockets[0]);close(sockets[1]);
  char control[80];snprintf(control,sizeof(control),"/proc/%ld/fd/3",(long)parent);
  errno=0;int control_fd=open(control,O_WRONLY),private_status=control_fd==-1&&(errno==EACCES||errno==EPERM);if(control_fd>=0)close(control_fd);
  char byte;struct iovec local={&byte,1},remote={(void*)0x1000,1};
  errno=0;int memory=denied(syscall(SYS_process_vm_readv,parent,&local,1,&remote,1,0));
  errno=0;long cloned=syscall(SYS_clone,CLONE_PARENT|SIGCHLD,0,0,0,0);if(cloned==0)_exit(0);int clone=denied(cloned);
  errno=0;int namespace=denied(syscall(SYS_unshare,CLONE_NEWUSER));
  pthread_t created;int threaded=pthread_create(&created,NULL,thread,NULL)==0;if(threaded)pthread_join(created,NULL);
  printf("{\\"parentSignalBlocked\\":%s,\\"ptraceBlocked\\":%s,\\"asyncSignalBlocked\\":%s,\\"socketOwnerBlocked\\":%s,\\"socketGroupBlocked\\":%s,\\"privateStatusPipe\\":%s,\\"processMemoryBlocked\\":%s,\\"cloneParentBlocked\\":%s,\\"namespaceBlocked\\":%s,\\"nativeThreadsWork\\":%s}",protected?"true":"false",ptrace?"true":"false",async?"true":"false",socket_owner?"true":"false",socket_group?"true":"false",private_status?"true":"false",memory?"true":"false",clone?"true":"false",namespace?"true":"false",threaded?"true":"false");
  return 0;
}`)
    const compiled=spawnSync("cc",["-std=c11","-O2","-pthread",source,"-o",binary],{encoding:"utf8",timeout:10_000})
    assert.equal(compiled.status,0,compiled.stderr)
    const result=freshHost(`const result=await runTerminableJsonProcess({file:${JSON.stringify(binary)},args:[],input:{},signal:new AbortController().signal});console.log(JSON.stringify(result));`)
    const expected={parentSignalBlocked:true,ptraceBlocked:true,asyncSignalBlocked:true,socketOwnerBlocked:true,socketGroupBlocked:true,privateStatusPipe:true,processMemoryBlocked:true,cloneParentBlocked:true,namespaceBlocked:true,nativeThreadsWork:true}
    // PR_SET_DUMPABLE makes /proc/<pid> root-owned. uid 0 still opens it; an unprivileged executor does not.
    if (process.geteuid()===0) expected.privateStatusPipe=false
    assert.deepEqual(result,expected)
  } finally {fs.rmSync(directory,{recursive:true,force:true})}
})

test("loss of the guardian's private completion attestation quarantines future launches", {skip:process.platform!=="linux",timeout:25_000},()=>{
  const moduleURL=pathToFileURL(path.resolve("src/pilot/node-kernel-process.ts")).href
  const source=`import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{setTimeout as delay}from'node:timers/promises';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'orphic-guardian-fault-')),marker=path.join(directory,'pid'),next=path.join(directory,'next');let child;
try{const code="const p=require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},5000)'],{detached:true,stdio:'ignore'});p.unref();require('node:fs').writeFileSync("+JSON.stringify(marker)+",JSON.stringify({guardian:process.ppid,descendant:p.pid}));setInterval(()=>{},1000)";
const work=runTerminableJsonProcess({file:process.execPath,args:['-e',code],input:{},signal:new AbortController().signal});for(let n=0;n<200&&!fs.existsSync(marker);n++)await delay(10);if(!fs.existsSync(marker))throw new Error('No fault fixture.');child=JSON.parse(fs.readFileSync(marker,'utf8'));process.kill(child.guardian,'SIGKILL');let first=null,second=null;try{await work}catch(e){first=e.code}try{await runTerminableJsonProcess({file:process.execPath,args:['-e',"require('node:fs').writeFileSync("+JSON.stringify(next)+",'unexpected')"],input:{},signal:new AbortController().signal})}catch(e){second=e.code}console.log(JSON.stringify({first,second,newKernelStarted:fs.existsSync(next)}));}
finally{if(child){try{process.kill(-child.descendant,'SIGKILL')}catch{}}fs.rmSync(directory,{recursive:true,force:true});}`
  const output=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`import{runTerminableJsonProcess}from${JSON.stringify(moduleURL)};${source}`],{encoding:"utf8",timeout:20_000,maxBuffer:64*1024})
  assert.equal(output.status,0,output.stderr)
  assert.deepEqual(JSON.parse(output.stdout),{first:"worker-containment",second:"worker-containment",newKernelStarted:false})
})

test("a lost-custody executor refuses subsequent RPC work and invokes its restart boundary", {skip:process.platform!=="linux",timeout:20_000},async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"orphic-executor-quarantine-")),socketPath=path.join(directory,"kernel.sock")
  const candidate=scalingTransformationCatalog(process.cwd()).find(spec=>spec.runtime==="node")!
  const spec=registerTransformation({...candidate,deployment:"immutable-image",imageDigest:`sha256:${"a".repeat(64)}`})
  const job={id:"quarantine-test",tenantId:"tenant-a",contractId:spec.id,contractVersion:spec.version,leaseToken:null,payload:{}} as ComputeJob
  let executions=0,restarts=0
  const executor=await startKernelExecutor({socketPath,runtime:"node",specs:[spec],execute:async()=>{executions++;throw new FoundationError("worker-containment","Synthetic lost guardian custody.",503)},onContainmentFailure:()=>{restarts++}})
  try {
    await assert.rejects(executeTransformationViaKernelExecutor(job,spec,new AbortController().signal,socketPath))
    await assert.rejects(executeTransformationViaKernelExecutor(job,spec,new AbortController().signal,socketPath))
    assert.equal(executions,1);assert.equal(restarts,1)
  } finally {await executor.close();fs.rmSync(directory,{recursive:true,force:true})}
})
