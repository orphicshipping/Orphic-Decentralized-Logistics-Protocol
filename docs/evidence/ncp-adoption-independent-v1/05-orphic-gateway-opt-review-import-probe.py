from pathlib import Path
import ast
import hashlib
import json
import os
import subprocess
import sys
import tempfile

root = Path('/workspace/orphic-qualification-optimize-gate')
script = root / 'scripts/verify-instrument-gateway.py'
base = subprocess.check_output(['git', '-C', str(root), 'show', '0c18980:scripts/verify-instrument-gateway.py'], text=True)
current = script.read_text()
before = ast.parse(base)
after = ast.parse(current)
main = next(node for node in after.body if isinstance(node, ast.FunctionDef) and node.name == 'main')
guard = main.body.pop(0)
if not isinstance(guard, ast.If) or 'sys.flags.optimize' not in ast.unparse(guard.test) or '__debug__' not in ast.unparse(guard.test):
    raise RuntimeError('Missing first executable assertion-mode check.')
if ast.dump(before, include_attributes=False) != ast.dump(after, include_attributes=False):
    raise RuntimeError('Other gateway behavior changed.')
workflow = (root / '.github/workflows/ci.yml').read_text()
workflow_base = subprocess.check_output(['git', '-C', str(root), 'show', '0c18980:.github/workflows/ci.yml'], text=True)
insertion = '      - name: Refuse optimized Python qualification before side effects\n        run: python3 -m unittest discover -s ../../scripts/tests -p test_qualification_execution_mode.py -v\n'
if workflow.count(insertion) != 1 or workflow.replace(insertion, '') != workflow_base:
    raise RuntimeError('Unexpected CI change.')
if not (workflow.index('actions/setup-python@') < workflow.index(insertion) < workflow.index('julia-actions/setup-julia@')):
    raise RuntimeError('Python qualification CI ordering changed.')
results = []
program = '''import pathlib,runpy,sys,subprocess,urllib.request
script,marker,receipt,compiled=sys.argv[1:]
if compiled == 'yes':
    namespace={'__name__':'independent_import','__file__':script}
    exec(compile(pathlib.Path(script).read_text(),script,'exec',optimize=2),namespace)
else:
    namespace=runpy.run_path(script,run_name='independent_import')
def tripwire(*args,**kwargs):
    pathlib.Path(marker).write_text('external-side-effect-attempt')
    raise RuntimeError('private side-effect tripwire')
subprocess.run=tripwire
urllib.request.build_opener=tripwire
sys.argv=[script,'--output',receipt]
namespace['main']()
'''
cases = [
    ('optimized imported main', ['-O'], {}, False, True),
    ('isolated optimized imported main', ['-I', '-O'], {}, False, True),
    ('environment optimized imported main', [], {'PYTHONOPTIMIZE':'2'}, False, True),
    ('optimized compiled imported main, ordinary interpreter', [], {}, True, True),
    ('ignored optimization environment keeps ordinary preflight', ['-E'], {'PYTHONOPTIMIZE':'1'}, False, False),
]
for name, options, extra, compiled, refused in cases:
    with tempfile.TemporaryDirectory(prefix='orphic-gateway-independent-import-') as directory:
        temporary = Path(directory); marker = temporary/'marker'; receipt = temporary/'receipt.json'
        env = dict(os.environ); env.pop('PYTHONOPTIMIZE', None); env.update(extra)
        result = subprocess.run([sys.executable, *options, '-c', program, str(script), str(marker), str(receipt), 'yes' if compiled else 'no'], env=env, text=True, capture_output=True, timeout=5)
        if result.returncode == 0 or receipt.exists() or result.stdout:
            raise RuntimeError(name + ': unexpected successful execution or receipt/stdout publication')
        if refused:
            if marker.exists() or 'requires assertions' not in result.stderr:
                raise RuntimeError(name + ': optimization reached an external operation')
        elif not marker.exists() or 'requires assertions' in result.stderr or 'private side-effect tripwire' not in result.stderr:
            raise RuntimeError(name + ': legitimate ordinary execution was changed')
        results.append({'case':name, 'result':'passed', 'externalSideEffectTripwire':marker.exists(), 'receiptPublished':False})
report = {'contract':'orphic.gateway-optimization-independent-import-probes.v1','sourceSha256':hashlib.sha256(script.read_bytes()).hexdigest(),'guardOnlyAstDelta':True,'ciOnlyTwoLineInsertion':True,'pythonVersion':sys.version.split()[0],'cases':results,'actualDockerHttpNetworkServiceCalls':0,'result':'passed','limits':['Private Python subprocess/import checks only; normal-path tripwire proves preflight is reached without invoking Docker or HTTP.','No actual gateway, native provider, image, service, GPU, physical or production qualification.']}
Path('/tmp/orphic-gateway-opt-review-import-probe.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'independentCases':len(results),'result':'passed','actualExternalCalls':0}))
