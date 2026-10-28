import hashlib,json,os,subprocess,time
from pathlib import Path
D='/tmp/orphic-release-bin/docker'
plan=json.loads(Path('/tmp/orphic-15be755-proposed-cache-transition.json').read_text())
statefile=Path('/tmp/orphic-budget-build-state-15be755/state.json')
newbase=Path('/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl')
newstatefile=Path('/tmp/orphic-15be755-proposed-cache-transition-state.json')
order=['fr9vy01a6et0ffdojzklxse11','25897isfwu3qoyl56ydyacj8h','5birstyfp0ogmjrt682s3c43h','kk93yw84y2vjbj6pswhdp2ssv']
assert set(order)==set(plan['removedFromProtection'])
def docker(*args):return subprocess.check_output([D,*args],text=True)
def cache():return {r['ID']:r for r in map(json.loads,docker('buildx','du','--format','json').splitlines())}
def available():s=os.statvfs('/workspace');return s.f_bavail*s.f_frsize
def inventory():return {'images':sorted(docker('image','ls','-aq','--no-trunc').split()),'containers':sorted(docker('ps','-aq','--no-trunc').split()),'volumes':sorted(docker('volume','ls','-q').split())}
def digest(v):return hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()
assert hashlib.sha256(statefile.read_bytes()).hexdigest()==plan['stateBeforeSha256']
assert hashlib.sha256(newbase.read_bytes()).hexdigest()==plan['protectedBaselineSha256']
state=json.loads(statefile.read_text());proposed=json.loads(newstatefile.read_text());assert proposed['cacheBaselineSha256']==plan['protectedBaselineSha256'];assert {k:v for k,v in state.items() if k!='cacheBaselineSha256'}=={k:v for k,v in proposed.items() if k!='cacheBaselineSha256'}
protected={json.loads(l)['ID'] for l in newbase.read_text().splitlines()};assert len(protected)==91
rows=cache();assert protected.issubset(rows) and set(order).issubset(rows)
assert rows['moytnclr6mkxz8amdzha9lsk9']['Shared'] is True
for i,identity in enumerate(order):
 r=rows[identity];assert r['Mutable'] is False and r['Reclaimable'] and not r['Shared']
 children={k for k,v in rows.items() if identity in (v.get('Parents') or [])};assert children==(set() if i==0 else {order[i-1]})
for role,v in state['completed'].items():assert json.loads(docker('image','inspect',v['imageId']))[0]['Id']==v['imageId']
assert subprocess.run([D,'image','inspect','sha256:784716837c48d3f33ad649bbe5a924d3ef4f6c292df7fb467983be21a2bcd6c4'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode!=0
before=inventory();record={'contract':'orphic.exact-owned-prototype-cache-retirement.v1','sourceCommit':state['sourceCommit'],'beforeFreeBytes':available(),'inventoryBefore':{k:{'count':len(v),'sha256':digest(v)} for k,v in before.items()},'transition':plan,'completedBuildsPreserved':state['completed'],'retirements':[],'status':'STARTED'}
output=Path('/tmp/orphic-15be755-prototype-cache-retirement.json')
def save():output.write_text(json.dumps(record,indent=2)+'\n');output.chmod(0o600)
assert not output.exists();save()
# The independent review must be frozen before this script is invoked.
review=Path('/tmp/orphic-15be755-cache-transition-independent-review.json');assert review.is_file(), 'Independent final review receipt is required.'
record['independentReviewSha256']=hashlib.sha256(review.read_bytes()).hexdigest();save()
temp=statefile.with_name('state-cache-protection-transition.json');temp.write_bytes(newstatefile.read_bytes());temp.chmod(0o600);temp.replace(statefile)
for identity in order:
 rows=cache();r=rows[identity];assert protected.issubset(rows);assert r['Mutable'] is False and r['Reclaimable'] and not r['Shared'];assert not any(identity in (v.get('Parents') or []) for v in rows.values())
 free=available();result=subprocess.run([D,'buildx','prune','--all','--filter','id='+identity,'--force','--verbose'],capture_output=True,text=True);remaining=cache()
 record['retirements'].append({'id':identity,'row':r,'exitCode':result.returncode,'removed':identity not in remaining,'freeBefore':free,'freeAfter':available()});save()
 assert result.returncode==0 and identity not in remaining and protected.issubset(remaining);assert set(remaining)==set(rows)-{identity}
 assert inventory()==before
assert statefile.read_bytes()==newstatefile.read_bytes()
record.update({'status':'COMPLETED','protectedSurvivors':91,'allImagesContainersVolumesUnchanged':True,'afterFreeBytes':available(),'actualReclaimedBytes':available()-record['beforeFreeBytes'],'qualification':'NONE_BUILD_CAPACITY_ONLY'});save();print(json.dumps({k:record[k] for k in ['status','actualReclaimedBytes','afterFreeBytes','protectedSurvivors','allImagesContainersVolumesUnchanged']}))
