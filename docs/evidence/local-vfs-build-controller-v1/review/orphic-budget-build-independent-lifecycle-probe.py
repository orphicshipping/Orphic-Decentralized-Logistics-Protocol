import importlib.machinery,importlib.util,subprocess,signal,json
from unittest.mock import patch
loader=importlib.machinery.SourceFileLoader('c','/tmp/orphic-budget-build-bin/docker');spec=importlib.util.spec_from_loader(loader.name,loader);c=importlib.util.module_from_spec(spec);loader.exec_module(c)
class Child:
 pid=123456789
 def poll(self):return None
 def wait(self,timeout=None):raise subprocess.TimeoutExpired('owned-child',timeout)
results=[]
for case in ['operator-interrupt','low-space-child-ignores-INT-TERM']:
 signals=[]
 def interrupted(_):raise KeyboardInterrupt()
 with patch.object(c.subprocess,'Popen',lambda *a,**kw:Child()),patch.object(c,'capacity',lambda: c.FLOOR+1 if case=='operator-interrupt' else 0),patch.object(c,'event',lambda _:None),patch.object(c.os,'killpg',lambda pid,sig:signals.append(int(sig))),patch.object(c.time,'sleep',interrupted):
  try:c.guarded_build(['compose','build','app'])
  except BaseException as e:outcome=type(e).__name__
 results.append({'case':case,'exception':outcome,'signals':signals,'SIGKILLSent':int(signal.SIGKILL) in signals})
assert results[0]['signals']==[] and results[0]['exception']=='KeyboardInterrupt'
assert results[1]['signals']==[int(signal.SIGINT),int(signal.SIGTERM)] and results[1]['exception']=='TimeoutExpired'
print(json.dumps({'scope':'Pure in-memory owned-child lifecycle failure reproductions; no Docker invocation or real child launched.','results':results},indent=2))
