from pathlib import Path
import os, json, tempfile, shutil, subprocess, hashlib
source=Path('/workspace/orphic-release-gates/platform/industrial-data-platform')
repo_source=source.parent.parent
retained=['package.json','tsconfig.json','scripts/build-pilot-images.sh','scripts/write-image-lock.ts','scripts/release-build-plan.ts','src/foundation/canonical.ts','src/pilot/release-source.ts','src/pilot/release-image-map.ts','src/pilot/release-inventory.ts','src/pilot/release-readiness.ts','src/pilot/release-bundle.ts','src/pilot/build-image-inputs.ts','Dockerfile','deploy/pilot/workers/Dockerfile.python','deploy/pilot/workers/Dockerfile.rust','deploy/pilot/workers/Dockerfile.julia','deploy/pilot/gateway/Dockerfile','src/pilot/local-docker.ts','src/pilot/strict-json.ts']
critical=['platform/industrial-data-platform/deploy/pilot/compose.yml','platform/industrial-data-platform/deploy/pilot/postgres/010-runtime-roles.sh','platform/industrial-data-platform/deploy/pilot/postgres/healthcheck.sh','platform/industrial-data-platform/deploy/pilot/prometheus/prometheus.yml','platform/industrial-data-platform/deploy/pilot/prometheus/alerts.yml','deploy/twin/nginx.conf','deploy/twin/Dockerfile']
contents={p:(source/p).read_bytes() for p in retained}
critical_contents={p:(repo_source/p).read_bytes() for p in critical}
node=shutil.which('node')
work=Path(tempfile.mkdtemp(prefix='orphic-release-builder-probe-'))
roles={'app':('app','idp-pilot-app'), 'node':('worker-node','idp-pilot-worker-node'), 'python':('worker-python','idp-pilot-worker-python'), 'rust':('worker-rust','idp-pilot-worker-rust'), 'julia':('worker-julia','idp-pilot-worker-julia'), 'twin':('twin','orphic-real-time-twin'), 'gateway':('twin-auth','idp-pilot-gateway'), 'object':('minio','idp-pilot-object'), 'metrics':('prometheus','idp-pilot-metrics'), 'postgres':('postgres','idp-pilot-postgres')}
results={}
try:
 for mode in ['previous-unpinned','current-fixed']:
  root=work/mode/'repo'; backend=root/'platform/industrial-data-platform';bin=work/mode/'bin';bin.mkdir(parents=True);backend.mkdir(parents=True)
  for p,raw in contents.items():
   if p=='scripts/build-pilot-images.sh' and mode=='previous-unpinned':
    raw=b'\n'.join(line for line in raw.split(b'\n') if not any(line.startswith(('export '+key+'=').encode()) for key in ['PILOT_POSTGRES_IMAGE','PILOT_OBJECT_SERVER_IMAGE','PILOT_METRICS_IMAGE']))
   dest=backend/p;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(raw);shutil.copymode(source/p,dest)
  for p,raw in critical_contents.items():
   dest=root/p;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(raw);shutil.copymode(repo_source/p,dest)
  (root/'.gitignore').write_text('/platform/industrial-data-platform/node_modules\n/platform/industrial-data-platform/deploy/pilot/reports/\n/platform/industrial-data-platform/deploy/pilot/.image-digests.env\n/platform/industrial-data-platform/deploy/pilot/compose.images.yml\n/platform/industrial-data-platform/deploy/pilot/image-lock.json\n')
  (backend/'node_modules').symlink_to(source/'node_modules',target_is_directory=True)
  env=os.environ.copy()
  for k in list(env):
   if k.startswith('GIT_') or k in ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','PILOT_BUILD_SOURCE_COMMIT']:env.pop(k,None)
  def git(*args):return subprocess.run(['git','-C',str(root),'-c','core.hooksPath=/dev/null','-c','user.name=Independent release probe','-c','user.email=probe@example.invalid',*args],env=env,check=True,capture_output=True,text=True).stdout.strip()
  git('init','--initial-branch=main');git('add','.');git('commit','--no-gpg-sign','-m','Retain synthetic builder boundary')
  state=work/mode/'images.json';calls=work/mode/'calls.jsonl'
  state.write_text(json.dumps({tag+':reused':{'Id':'sha256:'+format(i+1,'064x'),'Os':'linux','Architecture':'amd64'} for i,(service,tag) in enumerate(roles.values())}))
  docker_stub='''#!NODE
const fs=require('node:fs'),a=process.argv.slice(2),state=JSON.parse(fs.readFileSync(process.env.PROBE_IMAGES)),roles=JSON.parse(process.env.PROBE_ROLES);
if(a.shift()!=='--host=unix:///var/run/docker.sock')process.exit(90);
fs.appendFileSync(process.env.PROBE_CALLS,JSON.stringify({args:a,metrics:process.env.PILOT_METRICS_IMAGE,postgres:process.env.PILOT_POSTGRES_IMAGE,object:process.env.PILOT_OBJECT_SERVER_IMAGE})+'\\n');
if(a[0]==='compose'&&a.includes('build')){const service=a.at(-1),entry=Object.entries(roles).find(([r,[s]])=>s===service);if(!entry)process.exit(91);const [role,[_,tag]]=entry,key={gateway:'PILOT_TWIN_AUTH_IMAGE',metrics:'PILOT_METRICS_IMAGE',postgres:'PILOT_POSTGRES_IMAGE',object:'PILOT_OBJECT_SERVER_IMAGE'}[role],target=key?process.env[key]??tag+':reused':tag+':reused';state[target]={Id:'sha256:'+(100+Object.keys(roles).indexOf(role)).toString(16).padStart(64,'0'),Os:'linux',Architecture:'amd64'};fs.writeFileSync(process.env.PROBE_IMAGES,JSON.stringify(state));}
else if(a[0]==='pull'){}
else if(a[0]==='image'&&a[1]==='inspect'){const ref=a.at(-1);if(ref.startsWith('docker.io/library/redis@'))console.log(JSON.stringify([{Id:'sha256:'+'b'.repeat(64),Os:'linux',Architecture:'amd64',RepoDigests:[ref]}]));else if(state[ref])console.log(JSON.stringify([state[ref]]));else process.exit(92);}
else process.exit(93);
'''.replace('NODE',node)
  (bin/'docker').write_text(docker_stub);(bin/'docker').chmod(0o700)
  (bin/'python3').write_text('#!/bin/sh\nprintf \'{"contextPath":"%s"}\\n\' "$PROBE_CONTEXT"\n');(bin/'python3').chmod(0o700)
  env.update(PATH=str(bin)+os.pathsep+env['PATH'],PROBE_IMAGES=str(state),PROBE_CALLS=str(calls),PROBE_ROLES=json.dumps(roles),PROBE_CONTEXT=str(backend/'deploy/pilot'),PILOT_RELEASE='reused',PILOT_METRICS_IMAGE='different-output:tag',PILOT_POSTGRES_IMAGE='different-postgres:tag',PILOT_OBJECT_SERVER_IMAGE='different-object:tag',PILOT_BUILD_ATTEMPTS='1',PILOT_BUILD_RETRY_SECONDS='0')
  proc=subprocess.run(['bash','scripts/build-pilot-images.sh'],cwd=backend,env=env,text=True,capture_output=True,timeout=30)
  if proc.returncode:raise RuntimeError(mode+': '+proc.stderr[-4000:])
  lock=json.loads((backend/'deploy/pilot/image-lock.json').read_text());images=json.loads(state.read_text());expected=images['idp-pilot-metrics:reused']['Id'];fresh='sha256:'+format(100+list(roles).index('metrics'),'064x')
  assert lock['images']['metrics']==expected
  results[mode]={'exit':proc.returncode,'lockMetricsId':lock['images']['metrics'],'freshMetricsId':fresh,'sealedFreshMetrics':lock['images']['metrics']==fresh,'metricsBuildTarget':next(x for x in map(json.loads,calls.read_text().splitlines()) if x['args'][-1:] == ['prometheus'])['metrics'],'lockSourceMatchesFixture':lock['source']['commit']==git('rev-parse','HEAD')}
 assert results['previous-unpinned']['sealedFreshMetrics'] is False
 assert results['current-fixed']['sealedFreshMetrics'] is True
 report={'contract':'pilot.release-builder-independent-stub-probe.v1','result':'passed-reproduction-and-fixed-positive-control','actualDockerInvoked':False,'networkInvoked':False,'currentBuilderSha256':hashlib.sha256(contents['scripts/build-pilot-images.sh']).hexdigest(),'previousVariant':'Current retained builder with only the3new infrastructure output exportlines removed, matching reviewed prior condition.','runs':results,'limitations':'Docker build/inspect behavior is a bounded explicit stub; proves shell environment and actual lock-writer tag selection, not real image construction or qualification.'}
 Path('/tmp/orphic-release-current-builder-evidence.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
finally:shutil.rmtree(work)
