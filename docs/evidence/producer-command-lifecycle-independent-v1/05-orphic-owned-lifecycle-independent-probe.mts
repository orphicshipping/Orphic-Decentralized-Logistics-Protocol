import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {OwnedCommandRunner,OwnedCommandError} from '/workspace/orphic-producer-command-lifecycle/scripts/local-stack-rehearsal/owned-command.ts';
import {readNestedRestoreOwnership,reconcileRecoveryResources} from '/workspace/orphic-producer-command-lifecycle/scripts/local-stack-rehearsal/backup-recovery.ts';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'independent-owned-lifecycle-'));
const cases:any[]=[];
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const live=(pid:number)=>{try{const s=fs.readFileSync(`/proc/${pid}/stat`,'utf8');return !['Z','X'].includes(s.slice(s.lastIndexOf(')')+2)[0]);}catch{return false;}};
const runner=new OwnedCommandRunner();
const childFile=path.join(root,'child.cjs'),leaderFile=path.join(root,'leader.cjs'),ready=path.join(root,'ready'),late=path.join(root,'late');
const control=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});
const controlExit=new Promise<void>(resolve=>control.once('exit',()=>resolve()));
try{
 for(let i=0;i<40;i++){const r=await runner.run('/bin/true',[],{timeoutMs:3000});assert.equal(r.stdout.length,0);}cases.push({name:'40 fast exits preserve identity/reaping',passed:true});
 fs.writeFileSync(childFile,`const fs=require('node:fs');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(ready)},String(process.pid));setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},'late daemon request marker'),1400);setInterval(()=>{},1000);`);
 fs.writeFileSync(leaderFile,`require('node:child_process').spawn(process.execPath,[${JSON.stringify(childFile)}],{stdio:['ignore','inherit','inherit']});process.exit(0);`);
 const start=Date.now();await runner.run(process.execPath,[leaderFile],{timeoutMs:3000,terminationGraceMs:20});await runner.drain();
 if(fs.existsSync(ready))assert.equal(live(Number(fs.readFileSync(ready,'utf8'))),false);
 await pause(1500);assert.equal(fs.existsSync(late),false);assert.equal(live(control.pid!),true);cases.push({name:'leader exits with inherited pipes and descendant late work, all settle before return',passed:true,elapsedMs:Date.now()-start});
 const pending=runner.run(process.execPath,['-e','process.stdout.write(Buffer.from([0,255,128]));process.stderr.write("simultaneous");setInterval(()=>{},1000)'],{timeoutMs:5000}).then(()=>null,e=>e);
 await pause(150);await runner.drain();const error=await pending;assert.ok(error instanceof OwnedCommandError&&error.ownedProcessesQuiesced);assert.deepEqual(error.stdout,Buffer.from([0,255,128]));cases.push({name:'shared drain preserves binary witness on cancellation',passed:true});
 await assert.rejects(runner.run('/bin/true',[],{cwd:path.join(root,'missing')}));await runner.drain();cases.push({name:'cwd startup failure does not leave active ownership',passed:true});
 const images:any={postgres:'sha256:'+'b'.repeat(64),node:'sha256:'+'c'.repeat(64),object:'sha256:'+'d'.repeat(64)};
 const nonce='a'.repeat(32),owner='e'.repeat(32),project=`orphic-recovery-${nonce}`,file=path.join(root,'ownership.json'),nested={contract:'pilot.restore-owned-resources.v1',owner,postgresContainer:`idp-pilot-restore-pg-${owner}`,network:`idp-pilot-restore-${owner}`,postgresImage:images.postgres,cleanupCompleted:true};
 fs.writeFileSync(file,JSON.stringify(nested),{mode:0o600});
 for(const mode of ['foreign-image','foreign-owner','foreign-network','remove-fails','still-present']){
   let removes=0,attempts=0;
   const docker=async(args:string[])=>{const network=args[0]==='network',inspect=args.includes('inspect'),rm=args.includes('rm'),filter=args[args.indexOf('--filter')+1]??'';
     if(rm){removes++;if(mode==='remove-fails')throw Error('private removal failure');return '';}
     if(inspect)return JSON.stringify(network?{name:nested.network,owner:mode==='foreign-network'?'foreign':owner,internal:true}:{name:'/'+nested.postgresContainer,image:mode==='foreign-image'?images.node:images.postgres,owner:mode==='foreign-owner'?'foreign':owner});
     if(filter.startsWith('label='))return '';
     if(filter.includes(nested.postgresContainer)){attempts++;return mode==='foreign-network'?'':'1'.repeat(12);}
     if(filter.includes(nested.network))return mode==='foreign-network'?'2'.repeat(12):'';
     return '';
   };
   await assert.rejects(reconcileRecoveryResources({commands:runner,docker,project,nonce,server:`${project}-objects`,initializer:`${project}-init`,images,nestedOwnershipFile:file,pause:async()=>{}}));
   if(mode.startsWith('foreign'))assert.equal(removes,0);if(mode==='still-present')assert.ok(attempts>=14);assert.ok(fs.existsSync(file));cases.push({name:`independent exact nested cleanup refuses ${mode} and retains witness`,passed:true,removes,attempts});
 }
 const original=fs.readFileSync(file);fs.writeFileSync(file,JSON.stringify({...nested,extraAuthority:true}));assert.throws(()=>readNestedRestoreOwnership(file,images.postgres));fs.writeFileSync(file,original);cases.push({name:'unknown ownership fields refuse before resource selection',passed:true});
 assert.equal(live(control.pid!),true);await runner.drain();
 fs.writeFileSync('/tmp/orphic-owned-lifecycle-independent-probe.json',JSON.stringify({contract:'orphic.owned-lifecycle-independent-pure-probes.v1',hostNode:process.version,result:'passed',cases,limitations:['No Docker, database, S3, providers, GPU, native scientific worker or physical execution.','Only fresh owned detached sessions/groups and private fake resources; escaped sessions and async daemon work remain outside guarantee.']},null,2)+'\n',{mode:0o600});
 console.log(JSON.stringify({result:'passed',cases:cases.length}));
}finally{await runner.drain();control.kill('SIGKILL');await controlExit;fs.rmSync(root,{recursive:true,force:true});}
