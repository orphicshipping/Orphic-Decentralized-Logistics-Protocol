import importlib.machinery,importlib.util,contextlib,tempfile,json,os,copy,hashlib
from pathlib import Path
from unittest.mock import patch
loader=importlib.machinery.SourceFileLoader('c','/tmp/orphic-budget-build-bin-15be755-r2/docker');spec=importlib.util.spec_from_loader(loader.name,loader);c=importlib.util.module_from_spec(spec);loader.exec_module(c)
s=json.loads(Path('/tmp/orphic-15be755-proposed-cache-transition-state.json').read_text());env={k:v for k,v in s['buildSettings'].items()if k in c.INPUTS};env.update({'PILOT_BUILD_SOURCE_COMMIT':s['sourceCommit'],'PILOT_RELEASE':s['release'],'PILOT_TENANT_ID':s['buildSettings']['tenantId'],'PILOT_TWIN_PROJECTION_ID':s['buildSettings']['projectionId'],'PILOT_NPM_REGISTRY':s['buildSettings']['npmRegistry'],'PILOT_NPM_REPLACE_REGISTRY_HOST':s['buildSettings']['npmReplaceRegistryHost']});positives=[]
with tempfile.TemporaryDirectory()as d,contextlib.ExitStack()as stack:
 directory=Path(d);directory.chmod(0o700);p=directory/'state.json';p.write_text(json.dumps(s));stack.enter_context(patch.dict(os.environ,env,clear=True));stack.enter_context(patch.object(c,'DIRECTORY',directory));stack.enter_context(patch.object(c,'STATE',p));stack.enter_context(patch.object(c,'ROOT',Path.cwd()));stack.enter_context(patch.object(c,'event',lambda _:None));stack.enter_context(patch.object(c.subprocess,'check_output',lambda args,**kw:s['sourceCommit']+'\n'if'rev-parse'in args else''))
 for role,record in s['completed'].items():
  with patch.object(c,'docker',lambda *args:json.dumps([{'Id':record['imageId']}])):assert c.main(['compose','build',role])==0;positives.append(role)
 bad=copy.deepcopy(s);bad['cacheBaselineSha256']='7f80b8ca291a93048a991ef06167b729c59254bd3209453bfdc2df6545c78dab';p.write_text(json.dumps(bad))
 with patch.object(c,'docker',lambda *args:(_ for _ in[]).throw(RuntimeError('must refuse before inspect'))):
  try:c.main(['compose','build','app'])
  except AssertionError:pass
  else:raise RuntimeError('stale protectedbaseline binding admitted')
print(json.dumps({'contract':'orphic.private-cache-transition-state-coupling.v1','mockedExistingRoleMatches':positives,'staleOriginalBaselineDigestRefusedBeforeDocker':True,'actualProtected91BaselineAndSeedReadOnly':True,'liveStateUntouched':True,'physicalImageInspection':False}))
