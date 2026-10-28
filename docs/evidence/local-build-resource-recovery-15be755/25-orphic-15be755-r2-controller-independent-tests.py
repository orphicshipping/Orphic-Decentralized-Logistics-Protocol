import contextlib,copy,itertools,hashlib,importlib.machinery,importlib.util,json,os,signal,subprocess,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
loader=importlib.machinery.SourceFileLoader('c','/tmp/orphic-budget-build-bin-15be755-r2/docker');spec=importlib.util.spec_from_loader(loader.name,loader);c=importlib.util.module_from_spec(spec);loader.exec_module(c)
class Review(unittest.TestCase):
 def setup_fixture(self,stack):
  directory=Path(stack.enter_context(tempfile.TemporaryDirectory()));directory.chmod(0o700)
  state=copy.deepcopy(json.loads(Path('/tmp/orphic-15be755-build-controller-config.json').read_text())['initialState']);assert state['completed']=={};state['completed']['app']={'imageId':'sha256:'+'a'*64,'operation':'actual-build-completed'};statefile=directory/'state.json';statefile.write_text(json.dumps(state));seed=directory/'seed.log';seed.write_bytes(Path('/tmp/orphic-budget-build-state-15be755/seed-build.log').read_bytes());baseline=directory/'baseline';baseline.write_bytes(Path('/tmp/orphic-b50ae22-build-cache-before.jsonl').read_bytes())
  env={k:v for k,v in state['buildSettings'].items() if k in c.INPUTS};env.update({'PILOT_RELEASE':c.RELEASE,'PILOT_BUILD_SOURCE_COMMIT':state['sourceCommit'],'PILOT_TENANT_ID':state['buildSettings']['tenantId'],'PILOT_TWIN_PROJECTION_ID':state['buildSettings']['projectionId']})
  for key,field in [('PILOT_NPM_REGISTRY','npmRegistry'),('PILOT_NPM_REPLACE_REGISTRY_HOST','npmReplaceRegistryHost')]:env[key]=state['buildSettings'][field]
  stack.enter_context(patch.dict(os.environ,env,clear=True));stack.enter_context(patch.object(c,'ROOT',Path.cwd()));stack.enter_context(patch.object(c,'DIRECTORY',directory));stack.enter_context(patch.object(c,'STATE',statefile));stack.enter_context(patch.object(c,'SEED',seed));stack.enter_context(patch.object(c,'BASELINE',baseline));stack.enter_context(patch.object(c,'event',lambda _:None));stack.enter_context(patch.object(c.subprocess,'check_output',lambda args,**kw:state['sourceCommit']+'\n' if 'rev-parse'in args else ''))
  stack.enter_context(patch.object(c,'docker',lambda *args:json.dumps([{'Id':state['completed']['app']['imageId']}])));return state,statefile,seed,baseline
 def test_seed_positive_and_independent_negative_custody(self):
  with contextlib.ExitStack() as stack:
   state,statefile,seed,baseline=self.setup_fixture(stack);self.assertEqual(c.main(['compose','build','app']),0)
   for kind in ['image-rebind','seed-byte','baseline-byte','source-env','tenant','projection','registry','node-pin']:
    with self.subTest(kind=kind),contextlib.ExitStack() as inner:
     originalSeed=seed.read_bytes();originalBase=baseline.read_bytes()
     if kind=='image-rebind':inner.enter_context(patch.object(c,'docker',lambda *a:json.dumps([{'Id':'sha256:'+'f'*64}])))
     elif kind=='seed-byte':seed.write_bytes(originalSeed+b'changed');inner.callback(seed.write_bytes,originalSeed)
     elif kind=='baseline-byte':baseline.write_bytes(originalBase+b'changed');inner.callback(baseline.write_bytes,originalBase)
     else:
      key={'source-env':'PILOT_BUILD_SOURCE_COMMIT','tenant':'PILOT_TENANT_ID','projection':'PILOT_TWIN_PROJECTION_ID','registry':'PILOT_NPM_REGISTRY','node-pin':'PILOT_NODE_BASE_IMAGE'}[kind];inner.enter_context(patch.dict(os.environ,{key:'unexpected'}))
     with self.assertRaises((AssertionError,RuntimeError)):c.main(['compose','build','app'])
 def test_failed_build_never_records_or_inspects_a_result(self):
  with contextlib.ExitStack() as stack:
   state,statefile,seed,baseline=self.setup_fixture(stack);before=statefile.read_bytes();called=[];stack.enter_context(patch.object(c,'capacity',lambda:c.READY));stack.enter_context(patch.object(c,'prune_owned',lambda target:called.append(target)));stack.enter_context(patch.object(c,'guarded_build',lambda args:75));stack.enter_context(patch.object(c,'docker',lambda *a:self.fail('failed build must not inspect result')))
   self.assertEqual(c.main(['compose','build','worker-python']),75);self.assertEqual(statefile.read_bytes(),before);self.assertNotIn('worker-python',json.loads(statefile.read_text())['completed'])
 def test_low_ready_reserve_never_starts_build(self):
  with contextlib.ExitStack() as stack:
   self.setup_fixture(stack);stack.enter_context(patch.object(c,'capacity',lambda:c.READY-1));stack.enter_context(patch.object(c,'prune_owned',lambda target:None));stack.enter_context(patch.object(c,'guarded_build',lambda args:self.fail('insufficient reserve launched build')))
   with self.assertRaises(RuntimeError):c.main(['compose','build','worker-python'])
 def test_interrupt_and_stubborn_child_group_are_stopped(self):
  for cause in ['keyboard','reserve']:
   with self.subTest(cause=cause):
    signals=[];ticks=itertools.count(0,6)
    class Child:
     pid=123456789
     def poll(self):return -9 if signal.SIGKILL in signals else None
     def wait(self,timeout=None):
      if signal.SIGKILL in signals:return -9
      raise subprocess.TimeoutExpired('owned-stubborn-child',timeout)
    sleepCalls=[]
    def interrupted(_):
     sleepCalls.append(1)
     if cause=='keyboard' and len(sleepCalls)==1:raise KeyboardInterrupt()
    old={s:signal.getsignal(s) for s in [signal.SIGINT,signal.SIGTERM]}
    with patch.object(c.subprocess,'Popen',lambda *a,**kw:Child()),patch.object(c,'capacity',lambda:c.FLOOR+1 if cause=='keyboard' else 0),patch.object(c,'event',lambda _:None),patch.object(c.os,'killpg',lambda pid,sig:signals.append(sig) if sig else None),patch.object(c.time,'sleep',interrupted),patch.object(c.time,'monotonic',lambda:next(ticks)),patch.object(c,'owned_group_live',lambda pid:signal.SIGKILL not in signals):
     if cause=='keyboard':
      with self.assertRaises(KeyboardInterrupt):c.guarded_build(['compose','build','app'])
     else:self.assertEqual(c.guarded_build(['compose','build','app']),75)
    self.assertIn(signal.SIGKILL,signals);self.assertEqual({s:signal.getsignal(s) for s in old},old)
 def test_reaped_leader_does_not_hide_living_owned_group(self):
  signals=[];ticks=itertools.count(0,6)
  class Child:
   pid=123456789
   def poll(self):return 0
   def wait(self,timeout=None):return 0
  with patch.object(c,'owned_group_live',lambda pid:signal.SIGKILL not in signals),patch.object(c.os,'killpg',lambda pid,sig:signals.append(sig)),patch.object(c.time,'monotonic',lambda:next(ticks)),patch.object(c.time,'sleep',lambda _:None):c.terminate_owned(Child())
  self.assertEqual(signals,[signal.SIGINT,signal.SIGTERM,signal.SIGKILL])
 def test_cache_cleanup_is_exact_new_leaf_only_and_detects_baseline_loss(self):
  for loseBaseline in [False,True]:
   with self.subTest(loseBaseline=loseBaseline),tempfile.TemporaryDirectory() as directory:
    baseline=Path(directory)/'base';baseline.write_text(json.dumps({'ID':'protected'})+'\n');selected=[]
    def row(id,**kw):return {'ID':id,'Parents':[],'Reclaimable':True,'Shared':False,'Type':'regular',**kw}
    rows=[row('protected'),row('new-parent'),row('new-child',Parents=['new-parent']),row('shared',Shared=True),row('active',Reclaimable=False)]
    def prune(args,**kw):
     self.assertEqual(args,[c.REAL,'buildx','prune','--all','--filter','id=new-child','--force','--verbose']);selected.append('new-child');rows[:]=[r for r in rows if r['ID'] not in (['new-child','protected'] if loseBaseline else ['new-child'])];return type('Reply',(),{'returncode':0})()
    with patch.object(c,'BASELINE',baseline),patch.object(c,'cache',lambda:rows.copy()),patch.object(c,'capacity',lambda:5 if selected else 0),patch.object(c.subprocess,'run',prune),patch.object(c,'event',lambda _:None):
     if loseBaseline:
      with self.assertRaises(AssertionError):c.prune_owned(5)
     else:c.prune_owned(5)
    self.assertEqual(selected,['new-child'])
 def test_linux_owned_group_selector_excludes_zombies_and_foreign_sessions(self):
  for state,pgrp,session,expected in [('S',123,123,True),('Z',123,123,False),('S',124,123,False),('S',123,124,False)]:
   class Entry:
    name='456'
    def __truediv__(self,_):return self
    def read_text(self):return f'456 (build (plugin)) {state} 100 {pgrp} {session} 0 0'
   class Proc:
    def iterdir(self):return [Entry()]
   with self.subTest(state=state,pgrp=pgrp,session=session),patch.object(c,'Path',lambda _:Proc()),patch.object(c.os,'killpg',lambda *a:None):self.assertEqual(c.owned_group_live(123),expected)
  with patch.object(c.os,'killpg',side_effect=ProcessLookupError):self.assertEqual(c.owned_group_live(123),False)
if __name__=='__main__':unittest.main()
