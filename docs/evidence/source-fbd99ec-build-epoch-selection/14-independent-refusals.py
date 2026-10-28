import types,pathlib,json,os,subprocess,tempfile,unittest,hashlib
from unittest.mock import patch
controllerPath=pathlib.Path('/tmp/orphic-budget-build-bin-fbd99ec4d266/docker')
c=types.ModuleType('selected_controller');exec(compile(controllerPath.read_bytes(),str(controllerPath),'exec'),c.__dict__)
statePath=pathlib.Path('/tmp/orphic-budget-build-state-fbd99ec4d266/state.json');original=statePath.read_bytes();state=json.loads(original); seed=c.SEED.read_bytes()
tripwires=[]
def forbidden(*a,**kw):tripwires.append(str(a[0]) if a else 'empty');raise AssertionError('Actual process/exec is forbidden')
class RefusalTests(unittest.TestCase):
 def test_wrong_cwd_refuses_before_source_or_docker_calls(self):
  with patch.dict(os.environ,{'PILOT_RELEASE':c.RELEASE},clear=True),patch.object(c.Path,'cwd',return_value=pathlib.Path('/wrong')),patch.object(c.subprocess,'check_output',forbidden):
   with self.assertRaises(AssertionError):c.main(['compose','build','app'])
 def test_wrong_release_refuses_before_source_or_docker_calls(self):
  with patch.dict(os.environ,{'PILOT_RELEASE':'wrong'},clear=True),patch.object(c.Path,'cwd',return_value=c.ROOT),patch.object(c.subprocess,'check_output',forbidden):
   with self.assertRaises(AssertionError):c.main(['compose','build','app'])
 def prepared(self,case):
  with tempfile.TemporaryDirectory(prefix='orphic-selected-refusal-') as directory:
   base=pathlib.Path(directory);base.chmod(0o700);s=base/'state.json';s.write_bytes(original);se=base/'seed';se.write_bytes(seed);se.chmod(0o400)
   env={k:v for k,v in state['buildSettings'].items() if k in c.INPUTS}
   env.update({'PILOT_RELEASE':c.RELEASE,'PILOT_BUILD_SOURCE_COMMIT':c.COMMIT,'PILOT_TENANT_ID':'pilot-huron-south'})
   events=[]
   def git(args,**kw):return c.COMMIT+'\n' if 'rev-parse' in args else ''
   with patch.object(c,'DIRECTORY',base),patch.object(c,'STATE',s),patch.object(c,'SEED',se),patch.object(c.Path,'cwd',return_value=c.ROOT),patch.object(c.subprocess,'check_output',git),patch.dict(os.environ,env,clear=True),patch.object(c,'event',events.append):
    case(s,se,events)
 def test_changed_source_identity_refuses(self):
  def case(s,se,events):
   with patch.dict(os.environ,{'PILOT_BUILD_SOURCE_COMMIT':'0'*40}):
    with self.assertRaises(AssertionError):c.main(['compose','build','app'])
  self.prepared(case)
 def test_changed_pinned_input_refuses(self):
  def case(s,se,events):
   with patch.dict(os.environ,{'PILOT_NODE_BASE_IMAGE':'node:latest'}):
    with self.assertRaises(AssertionError):c.main(['compose','build','app'])
  self.prepared(case)
 def test_changed_seed_refuses(self):
  def case(s,se,events):
   se.chmod(0o600);se.write_bytes(seed+b'changed');se.chmod(0o400)
   with self.assertRaises(AssertionError):c.main(['compose','build','app'])
  self.prepared(case)
 def test_changed_protected_baseline_refuses(self):
  def case(s,se,events):
   wrong=s.parent/'baseline';wrong.write_text('{}\n')
   with patch.object(c,'BASELINE',wrong):
    with self.assertRaises(AssertionError):c.main(['compose','build','app'])
  self.prepared(case)
 def test_low_capacity_withholds_before_any_actual_build_and_state_write(self):
  def case(s,se,events):
   before=s.read_bytes();calls=[]
   with patch.object(c,'capacity',lambda:4_000_000_000),patch.object(c,'prune_owned',lambda target:calls.append(target)):
    with self.assertRaisesRegex(RuntimeError,'Insufficient'):c.main(['compose','build','app'])
   self.assertEqual(calls,[4_500_000_000]);self.assertEqual(s.read_bytes(),before);self.assertEqual(len(events),1);self.assertEqual(events[0]['operation'],'withhold-build-insufficient-reserve')
  self.prepared(case)
with patch.object(c.subprocess,'Popen',forbidden),patch.object(c.subprocess,'run',forbidden),patch.object(c.os,'execv',forbidden),patch.object(c.os,'fork',forbidden),patch.object(c.os,'system',forbidden),patch.object(c.os,'killpg',forbidden):
 suite=unittest.defaultTestLoader.loadTestsFromTestCase(RefusalTests);result=unittest.TextTestRunner(verbosity=2).run(suite)
assert result.wasSuccessful() and result.testsRun==7 and not tripwires
assert statePath.read_bytes()==original and json.loads(statePath.read_bytes())['completed']=={}
print(json.dumps({'contract':'orphic.selected-controller-independent-refusals.v1','tests':result.testsRun,'pass':result.testsRun,'fail':0,'skipped':0,'actualProcessTripwires':tripwires,'originalSelectedStateSha256':hashlib.sha256(original).hexdigest(),'selectedStateUnchanged':True,'completedRoles':0}))
