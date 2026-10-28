import subprocess,json,hashlib,tarfile,io,tempfile,pathlib,os,yaml
root=pathlib.Path('/workspace/orphic-node-supervisor-boundary')
base='e118d596bc12a074d626d50b715049f9b39bf835'
head='2aed33d4a95fd13ad940edccad530a512198faa0'
prefix='platform/industrial-data-platform/'
def git(*args): return subprocess.check_output(['git',*args],cwd=root)
def blob(rev,path): return git('show',rev+':'+path)
def sha(data): return hashlib.sha256(data).hexdigest()
assert git('rev-parse','HEAD').decode().strip()==head
assert not git('status','--porcelain').strip()
freeze=json.loads((root/prefix/'docs/evidence/node-supervisor-boundary-v1/author/source-freeze.json').read_bytes())
for item in freeze['files']:
 data=blob(head,item['path']); assert data==(root/item['path']).read_bytes(); assert sha(data)==item['sha256'] and len(data)==item['bytes']
# Independent parsed YAML comparison resolves aliases; normalize only declared changes.
old=yaml.safe_load(blob(base,prefix+'deploy/pilot/compose.yml')); new=yaml.safe_load(blob(head,prefix+'deploy/pilot/compose.yml'))
normalized=yaml.safe_load(blob(head,prefix+'deploy/pilot/compose.yml'))
serviceChecks=[]
for runtime in ['python','rust','julia']:
 worker='worker-'+runtime; kernel='kernel-'+runtime
 assert 'build' not in new['services'][worker]
 assert new['services'][worker]['image']==new['services']['worker-node']['image']
 assert new['services'][kernel]['build']==old['services'][worker]['build']
 assert new['services'][kernel]['image']==old['services'][kernel]['image']
 assert new['services'][kernel]['network_mode']=='none'
 assert not new['services'][kernel].get('secrets')
 for name in [worker,kernel]:
  for key in ['environment','volumes','depends_on','secrets','networks','network_mode','command','user','restart','stop_grace_period','pids_limit','cpus','mem_limit','read_only','tmpfs','init','security_opt','cap_drop','cap_add','healthcheck']:
   assert new['services'][name].get(key)==old['services'][name].get(key),(name,key)
  normalized['services'][name]=old['services'][name]
 serviceChecks.append({'runtime':runtime,'physicalSupervisorImage':'node','nativeKernelBuildAndImagePreserved':True,'custodyIsolationAndBudgetEqual':True})
assert normalized==old,'parsed unrelated configuration drift'
# Every payload source is compared from committed Git objects, not author evidence.
paths=git('ls-tree','-r','--name-only',base,*[prefix+p for p in ['src','python','julia','rust','native','deploy/pilot/workers']]).decode().splitlines()
excluded={prefix+p for p in ['src/scaling/contracts.ts','src/scaling/attempt-history.ts','src/pilot/release-image-map.ts','src/pilot/julia-guardian-build.ts']}
unchanged=[]
for path in paths:
 if path in excluded: continue
 a=blob(base,path); b=blob(head,path); assert a==b,path
 unchanged.append({'path':path,'sha256':sha(b)})
# Independently compute base catalog from original tracked tree in disposable tmp.
with tempfile.TemporaryDirectory(prefix='orphic-supervisor-independent-baseline-') as directory:
 temp=pathlib.Path(directory)
 archive=git('archive',base,*[prefix+p for p in ['src','python','julia','rust','native','deploy/pilot/workers','tsconfig.json','package.json']])
 with tarfile.open(fileobj=io.BytesIO(archive)) as tf: tf.extractall(temp,filter='data')
 backend=temp/prefix
 (backend/'node_modules').symlink_to('/tmp/orphic-backend-cache-20261028/node_modules',target_is_directory=True)
 command=['node','--import','tsx','-e',"const {scalingTransformationCatalog}=require('./src/scaling/catalog.ts');process.stdout.write(JSON.stringify(scalingTransformationCatalog(process.cwd())))"]
 a=subprocess.check_output(command,cwd=backend)
 b=subprocess.check_output(command,cwd=root/prefix)
 assert json.loads(a)==json.loads(b),'full catalog mismatch'
 catalog=json.loads(b); assert len(catalog)==100 and len(set(v['id'] for v in catalog))==100
 assert {runtime:sum(v['runtime']==runtime for v in catalog) for runtime in ['node','python','rust','julia']}=={'node':96,'python':1,'rust':1,'julia':2}
 assert all(v['resources']['gpuCount']==0 for v in catalog)
 catalogInfo={'count':len(catalog),'fullSpecFieldsEqual':True,'serializedSha256':sha(b),'runtimeCounts':{'node':96,'python':1,'rust':1,'julia':2},'allGpuCountZero':True}
# Verify every author retained artifact against committed Git bytes.
inv=json.loads((root/prefix/'docs/evidence/node-supervisor-boundary-v1/author/artifact-inventory.json').read_bytes())
for item in inv['files']:
 path=prefix+'docs/evidence/node-supervisor-boundary-v1/author/'+item['retained']
 data=blob(head,path); assert sha(data)==item['sha256'] and len(data)==item['bytes'],path
 assert data==(root/path).read_bytes(),path
assert (root/prefix/'docs/evidence/node-supervisor-boundary-v1/author/.gitattributes').read_text()=='* -text -whitespace\n'
print(json.dumps({'authorArtifactGitBlobsVerified':len(inv['files'])}))
report={'contract':'orphic.node-supervisor-independent-source-check.v1','base':base,'commit':head,'freezeSha256':sha((root/prefix/'docs/evidence/node-supervisor-boundary-v1/author/source-freeze.json').read_bytes()),'declaredSourceFilesVerified':len(freeze['files']),'authorArtifactGitBlobsVerified':len(inv['files']),'unchangedPayloadSources':unchanged,'unchangedPayloadSourceCount':len(unchanged),'services':serviceChecks,'wholeParsedComposeEqualAfterSixServiceReversal':True,'catalog':catalogInfo,'workingTreeClean':not git('status','--porcelain').strip(),'limits':'Source and CPU JavaScript catalog evaluation only. No Docker, image/container build, native provider, external service, GPU, capacity or physical qualification.'}
pathlib.Path('/tmp/orphic-node-supervisor-independent-source-check.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'result':'PASS','sourceFiles':len(freeze['files']),'unchangedSources':len(unchanged),'catalog':catalogInfo,'services':len(serviceChecks)}))
