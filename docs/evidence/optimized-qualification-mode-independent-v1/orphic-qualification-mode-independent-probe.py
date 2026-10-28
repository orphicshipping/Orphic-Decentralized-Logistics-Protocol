from pathlib import Path
import json,os,subprocess,sys,tempfile
script=Path('/workspace/orphic-qualification-optimize-gate/scripts/verify-instrument-gateway.py')
rows=[]
with tempfile.TemporaryDirectory(prefix='orphic-independent-optimize-') as temporary:
 directory=Path(temporary);marker=directory/'tripwire';receipt=directory/'receipt.json';docker=directory/'docker';docker.write_text('#!/bin/sh\nprintf touched > "$INDEPENDENT_GATE_TRIPWIRE"\nexit 93\n');docker.chmod(0o700)
 base={**os.environ,'PATH':str(directory),'INDEPENDENT_GATE_TRIPWIRE':str(marker)};base.pop('PYTHONOPTIMIZE',None)
 cases=[('isolated-and-optimized',[sys.executable,'-I','-O',str(script),'--output',str(receipt)],{},False),('ignored-environment-does-not-strip-assertions',[sys.executable,'-E',str(script),'--help'],{'PYTHONOPTIMIZE':'2'},True),('imported-main-optimized',[sys.executable,'-O','-c','import runpy,sys; sys.argv=sys.argv[1:]; values=runpy.run_path(sys.argv[0],run_name="independent_gate_module"); values["main"]()',str(script),'--output',str(receipt)],{},False)]
 for name,argv,extra,success in cases:
  result=subprocess.run(argv,env={**base,**extra},text=True,capture_output=True,timeout=5)
  if (result.returncode==0)!=success:raise RuntimeError(name+' returned wrong status')
  if not success and ('requires assertions' not in result.stderr or result.stdout):raise RuntimeError(name+' did not refuse cleanly')
  if success and '--output' not in result.stdout:raise RuntimeError(name+' changed ordinary help')
  if marker.exists() or receipt.exists():raise RuntimeError(name+' reached side effect')
  rows.append({'case':name,'passed':True,'exitCode':result.returncode,'dockerTripwireReached':False,'receiptPublished':False})
out=Path('/tmp/orphic-qualification-mode-independent-probe.json');out.write_text(json.dumps({'contract':'orphic.qualification-mode-independent-invocation-probes.v1','result':'passed','cases':rows,'limitations':['Private fake Docker command only; no daemon, HTTP, providers, native computation, GPU or physical action.','Does not execute or qualify the full Nginx gateway harness.']},indent=2)+'\n');out.chmod(0o600);print(json.dumps({'additionalIndependentInvocationCases':len(rows),'passed':True,'tripwiresReached':0}))
