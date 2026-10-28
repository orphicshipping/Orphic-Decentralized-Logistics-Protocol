import subprocess, pathlib, hashlib, json, re
root=pathlib.Path('/workspace/orphic-node-supervisor-boundary')
backend=root/'platform/industrial-data-platform'
base='e118d596bc12a074d626d50b715049f9b39bf835'
prefix='platform/industrial-data-platform/'
def old(path): return subprocess.check_output(['git','show',base+':'+prefix+path],cwd=root)
def sha(data): return hashlib.sha256(data).hexdigest()
files=subprocess.check_output(['git','ls-tree','-r','--name-only',base,prefix+'src',prefix+'python',prefix+'julia',prefix+'rust',prefix+'native',prefix+'deploy/pilot/workers'],cwd=root,text=True).splitlines()
changed_comments={'src/scaling/contracts.ts','src/scaling/attempt-history.ts'}
unchanged=[]
for file in files:
    relative=file[len(prefix):]
    if relative in changed_comments or relative in {'src/pilot/release-image-map.ts','src/pilot/julia-guardian-build.ts'}: continue
    previous=old(relative); current=(root/file).read_bytes()
    assert previous==current,relative
    unchanged.append({'path':file,'sha256':sha(current)})
source=old('deploy/pilot/compose.yml').decode(); current=(backend/'deploy/pilot/compose.yml').read_text()
def block(text,name): return re.search(r'^  '+name+r':\n([\s\S]*?)(?=^  [A-Za-z][\w-]*:|^\S|\Z)',text,re.M).group(1)
def build(text):
    match=re.search(r'^    build:.*\n(?:^      .*\n)*',text,re.M)
    return match.group(0) if match else ''
def stripped(text): return re.sub(r'^    image:.*\n','',text.replace(build(text),''),flags=re.M)
service_checks=[]
for runtime in ['python','rust','julia']:
    worker='worker-'+runtime; kernel='kernel-'+runtime
    assert build(block(source,worker))==build(block(current,kernel)),runtime+' exact moved build'
    assert not build(block(current,worker)),runtime+' worker build must be absent'
    for name in [worker,kernel]:
        assert stripped(block(source,name))==stripped(block(current,name)),name+' runtime/custody/isolation drift'
        service_checks.append({'service':name,'nonImageNonBuildSha256':sha(stripped(block(current,name)).encode())})
# Every other Compose byte remains unchanged after reversing precisely these changes.
reversed=current
for runtime in ['python','rust','julia']:
    for name in ['worker-'+runtime,'kernel-'+runtime]:
        reversed=reversed.replace('  '+name+':\n'+block(reversed,name),'  '+name+':\n'+block(source,name))
assert reversed==source,'unrelated Compose changes'
a=pathlib.Path('/tmp/orphic-node-supervisor-baseline-catalog.json').read_bytes(); b=pathlib.Path('/tmp/orphic-node-supervisor-current-catalog.json').read_bytes()
assert json.loads(a)==json.loads(b),'full catalog drift'
catalog=json.loads(b); assert len(catalog)==100 and len({s['id'] for s in catalog})==100
out={'contract':'orphic.node-supervisor-source-comparison.v1','base':base,'unchangedRuntimeAndNativeFiles':unchanged,'unchangedRuntimeAndNativeFileCount':len(unchanged),'serviceBindingsAndIsolationPreserved':service_checks,'exactNativeBuildBlocksMoved':True,'allOtherComposeBytesUnchanged':True,'catalog':{'implementations':100,'allFieldsEqualIncludingVersionsSchemasSourceDigestsResources':True,'baselineSha256':sha(a),'currentSha256':sha(b)},'scope':'Source comparison only; no physical images/runtime/capacity qualification.'}
pathlib.Path('/tmp/orphic-node-supervisor-source-comparison.json').write_text(json.dumps(out,indent=2)+'\n')
print(json.dumps({'unchangedFiles':len(unchanged),'catalogEqual':True,'services':len(service_checks)}))
