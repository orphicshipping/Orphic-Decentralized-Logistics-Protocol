import datetime, hashlib, json, os, pathlib, subprocess, tempfile
BASE=['docker','--host','unix:///var/run/docker.sock']
ENV=dict(os.environ)
for key in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']:ENV.pop(key,None)
SCANNER='aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c'
CACHE=pathlib.Path('/tmp/orphic-aux-trivy076-cache')
OUT=pathlib.Path('/tmp/orphic-gateway-jose-maintenance/scans');OUT.mkdir(exist_ok=True)
IMAGES={'gateway':{'imageId':'sha256:1a4fee58f6485bb6fa6ece09aca0da24a4abb8e55d459971c2b6deb8691684ea','osFamily':'debian','osVersion':'13.7','architecture':'amd64'}}

def sha(p):
 h=hashlib.sha256()
 with p.open('rb') as stream:
  for data in iter(lambda:stream.read(1024*1024),b''):h.update(data)
 return h.hexdigest()
def identity():
 return {'metadata':json.loads((CACHE/'db/metadata.json').read_text()),'metadataSha256':sha(CACHE/'db/metadata.json'),'databaseSha256':sha(CACHE/'db/trivy.db'),'databaseBytes':(CACHE/'db/trivy.db').stat().st_size}
def image_id(image):return json.loads(subprocess.run(BASE+['image','inspect',image],env=ENV,check=True,text=True,stdout=subprocess.PIPE).stdout)[0]['Id']
scanner_id=image_id(SCANNER)
assert scanner_id=='sha256:ac7fdaf3e1f1442ec467a00d1ec900bc8dc20f694d172b11ff43d32f83162fb6'
before=identity();meta=before['metadata'];now=datetime.datetime.now(datetime.timezone.utc)
updated=datetime.datetime.fromisoformat(meta['UpdatedAt'].replace('Z','+00:00'));next_update=datetime.datetime.fromisoformat(meta['NextUpdate'].replace('Z','+00:00'))
assert meta['Version']==2 and datetime.timedelta(0)<=now-updated<datetime.timedelta(hours=48) and next_update>now
receipt={'contract':'orphic.gateway-jose-image-scans.v1','createdAt':now.isoformat(),'scanner':{'reference':SCANNER,'imageId':scanner_id},'databaseBefore':before,'directory':str(OUT),'images':IMAGES,'runs':[],'result':'running'}
(OUT/'proof.json').write_text(json.dumps(receipt,indent=2)+'\n')
print('REPORT_DIRECTORY='+str(OUT),flush=True)
for role,expected in IMAGES.items():
 assert image_id(expected['imageId'])==expected['imageId']
 for fmt,ending in [('json','vulnerabilities'),('cyclonedx','cdx')]:
  free=os.statvfs('/workspace').f_bavail*os.statvfs('/workspace').f_frsize
  assert free>=int(2.5*1024**3),'Insufficient guarded disk reserve for scanner container'
  target=role+'.'+ending+'.json';name='orphic-aux-scan-'+role+'-'+ending
  cmd=BASE+['run','--rm','--name',name,'--network','none','--read-only','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges:true','--tmpfs','/tmp:rw,nosuid,nodev,size=1g,uid=1000,gid=1000','--volume','/var/run/docker.sock:/var/run/docker.sock','--volume',str(CACHE)+':/cache','--volume',str(OUT)+':/reports',SCANNER,'image','--cache-dir','/cache','--skip-db-update','--skip-java-db-update','--offline-scan','--scanners','vuln','--ignorefile','/dev/null','--ignore-unfixed=false','--list-all-pkgs','--format',fmt,'--output','/reports/'+target]
  if fmt=='json':cmd+=['--severity','HIGH,CRITICAL']
  cmd+=[expected['imageId']]
  with (OUT/(role+'.'+ending+'.log')).open('wb') as log:
   result=subprocess.run(cmd,env=ENV,stdout=log,stderr=subprocess.STDOUT,timeout=240)
  receipt['runs'].append({'role':role,'format':fmt,'exitCode':result.returncode,'sha256':sha(OUT/target) if (OUT/target).is_file() else None,'freeBeforeBytes':free})
  (OUT/'proof.json').write_text(json.dumps(receipt,indent=2)+'\n')
  assert result.returncode==0, 'Scanner invocation failed: '+role+' '+fmt
  print(role+' '+fmt+' retained',flush=True)
receipt['databaseAfter']=identity();assert receipt['databaseAfter']==before,'Advisory DB changed';assert image_id(SCANNER)==scanner_id
receipt['result']='reports_generated_pending_strict_validation';(OUT/'proof.json').write_text(json.dumps(receipt,indent=2)+'\n')
