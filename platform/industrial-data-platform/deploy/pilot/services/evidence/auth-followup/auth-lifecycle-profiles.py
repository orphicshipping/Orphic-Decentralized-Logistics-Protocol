import pathlib,json,subprocess,os,hashlib,datetime
root=pathlib.Path('/workspace/orphic-auxiliary-runtime-images');service=root/'platform/industrial-data-platform/deploy/pilot/services';out=pathlib.Path('/tmp/orphic-seaweed-security-repair');base=['docker','--host','unix:///var/run/docker.sock'];env=dict(os.environ)
for k in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']:env.pop(k,None)
def volumes():return sorted(subprocess.run(base+['volume','ls','-q'],env=env,check=True,capture_output=True,text=True).stdout.split())
before=volumes();proof={'contract':'orphic.owned-service-verifier-volume-lifecycle.v1','createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'before':before,'profiles':[],'scope':'Only owned ephemeral verifier containers; no historical/shared volume removal or prune.'};(out/'auth-volume-lifecycle.json').write_text(json.dumps(proof,indent=2)+'\n')
roles={'postgres':'sha256:60150e177955ef3cc628f25453639c7f373887c44583f84f7d1010b9304a7743','object':'sha256:cb97cea0578361f0fa0424197136830b2da2860565b605e4b4890205fd926f3d','metrics':'sha256:c411dfa1e6cde84b04b48c5ee5f2f8819e365492ed6feb8ae108974b1df5ae1d'}
for role,image in roles.items():
 receipt=out/(role+'-auth-lifecycle-qualified.json')
 with (out/(role+'-auth-lifecycle-qualified.log')).open('wb') as log:r=subprocess.run(['node',str(service/'verify-image.mjs'),'--role',role,'--image',image,'--source-dir',str(service),'--output',str(receipt)],cwd=root,stdout=log,stderr=subprocess.STDOUT,timeout=180)
 result=json.loads(receipt.read_text());proof['profiles'].append({'role':role,'imageId':image,'result':result['result'],'receipt':str(receipt),'receiptSha256':hashlib.sha256(receipt.read_bytes()).hexdigest(),'cleanup':result.get('cleanup')});(out/'auth-volume-lifecycle.json').write_text(json.dumps(proof,indent=2)+'\n')
 assert r.returncode==0,role+' content/lifecycle profile failed'
 print(role+' passed',flush=True)
after=volumes();proof['after']=after;proof['added']=sorted(set(after)-set(before));proof['removed']=sorted(set(before)-set(after));proof['result']='passed' if after==before else 'failed';(out/'auth-volume-lifecycle.json').write_text(json.dumps(proof,indent=2)+'\n');assert after==before,'Verifier changed anonymous/historical volume census'
print('Exact Docker volume census unchanged before/after all3 profiles',len(before),flush=True)
