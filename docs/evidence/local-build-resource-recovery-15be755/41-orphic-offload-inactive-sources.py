import hashlib,json,os,shutil,stat,subprocess,time
from pathlib import Path
plan=json.loads(Path('/tmp/orphic-local-scratch-offload-plan.json').read_text())
base=Path('/tmp/orphic-inactive-source-cache-20261028');base.mkdir(mode=0o700)
record={'contract':'orphic.reversible-local-source-cache-offload.v1','scope':'Inactive clean worktrees and downloaded references; active main/application and all Docker/data volumes unchanged','entries':[]}
report=Path('/tmp/orphic-local-scratch-offload-result.json')
def snapshot(root):
 out=[]
 for current,dirs,files in os.walk(root,followlinks=False):
  for name in sorted(dirs+files):
   p=Path(current)/name;s=p.lstat();r={'path':str(p.relative_to(root)),'mode':stat.S_IMODE(s.st_mode)}
   if stat.S_ISLNK(s.st_mode):r.update(type='symlink',target=os.readlink(p))
   elif stat.S_ISDIR(s.st_mode):r.update(type='directory')
   elif stat.S_ISREG(s.st_mode):
    h=hashlib.sha256()
    with p.open('rb') as f:
     for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
    r.update(type='file',bytes=s.st_size,sha256=h.hexdigest())
   else:raise RuntimeError('Unexpected special file in inactive cache')
   out.append(r)
 return sorted(out,key=lambda x:x['path'])
def available(root):s=os.statvfs(root);return s.f_bavail*s.f_frsize
required=sum(r['bytes'] for r in plan['worktrees']+plan['references']);assert available('/tmp')>required+800_000_000
record['rootFreeBefore']=available('/workspace');record['scratchFreeBefore']=available('/tmp')
for item in plan['worktrees']+plan['references']:
 src=Path(item['path']);isgit=item in plan['worktrees'];assert src.parent==Path('/workspace') and src.is_dir() and not src.is_symlink();assert src not in [Path('/workspace/orphic-real-time-system'),Path('/workspace/orphic-release-julia')]
 if isgit:
  assert not subprocess.check_output(['git','status','--porcelain'],cwd=src,text=True).strip()
  head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=src,text=True).strip()
 identity=(src.stat().st_dev,src.stat().st_ino);before=snapshot(src);dst=base/src.name;assert not dst.exists()
 shutil.copytree(src,dst,symlinks=True,copy_function=shutil.copy2);assert snapshot(dst)==before and snapshot(src)==before;assert (src.stat().st_dev,src.stat().st_ino)==identity
 manifest=base/(src.name+'.manifest.json');data=json.dumps(before,sort_keys=True,separators=(',',':')).encode();manifest.write_bytes(data);manifest.chmod(0o600)
 if isgit:
  subprocess.run(['git','worktree','repair',str(dst)],cwd='/workspace/orphic-real-time-system',check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
  assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=dst,text=True).strip()==head
  assert not subprocess.check_output(['git','status','--porcelain'],cwd=dst,text=True).strip()
 # The complete ordinary-file and symlink trees match before any old bytes go.
 shutil.rmtree(src);src.symlink_to(dst,target_is_directory=True);assert snapshot(src)==before
 entry={'original':str(src),'retained':str(dst),'bytes':item['bytes'],'entries':len(before),'allBytesModesAndSymlinkTargetsVerified':True,'manifestSha256':hashlib.sha256(data).hexdigest(),'gitCommit':head if isgit else None}
 record['entries'].append(entry);report.write_text(json.dumps(record,indent=2)+'\n');report.chmod(0o600);print(json.dumps({'moved':str(src),'verified':True,'rootFreeBytes':available('/workspace')}),flush=True)
for root in ['/workspace/orphic-real-time-system','/workspace/orphic-release-julia']:assert not subprocess.check_output(['git','status','--porcelain'],cwd=root,text=True).strip()
record.update(rootFreeAfter=available('/workspace'),scratchFreeAfter=available('/tmp'),status='COMPLETED',activeSourceClean=True);report.write_text(json.dumps(record,indent=2)+'\n');print(json.dumps({'status':'COMPLETED','count':len(record['entries']),'rootFreeBytes':record['rootFreeAfter'],'scratchFreeBytes':record['scratchFreeAfter']}),flush=True)
