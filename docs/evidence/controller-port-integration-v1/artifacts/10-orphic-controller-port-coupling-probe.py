from pathlib import Path
import yaml,re,json,hashlib
base=Path('/workspace/orphic-real-time-system/platform/industrial-data-platform');raw=(base/'deploy/pilot/compose.yml').read_text();doc=yaml.safe_load(raw);app=doc['services']['app'];docker=(base/'Dockerfile').read_text();port=re.findall(r'^\s*PORT=(\d+)\s*$',docker,re.M);assert len(port)==1;port=port[0];assert re.search(r'^EXPOSE '+port+r'\s*$',docker,re.M);assert any(str(p).endswith(':'+port) for p in app['ports']);flags=['PILOT_LOCAL_REHEARSAL','PILOT_ACQUISITION_SYNTHETIC','PILOT_WORKFLOW_LOCAL'];env=(base/'deploy/pilot/.env.pilot.example').read_text();defaults={}
for key in flags:
 assert app['environment'][key]=='${'+key+':-false}'
 matches=re.findall('^'+key+r'=(.*)$',env,re.M);assert matches==['false'];defaults[key]='false'
endpoints={}
for name,variable,path in [('acquisition-controller','PILOT_ACQUISITION_API','/api/pilot/acquisition'),('workflow-controller','PILOT_WORKFLOW_API','/api/pilot/workflows')]:
 actual=doc['services'][name]['environment'][variable];assert actual=='http://app:'+port+path;endpoints[name]={'variable':variable,'api':actual};assert doc['services'][name]['environment']['PILOT_LOCAL_REHEARSAL']=='true'
report={'contract':'pilot.controller-listener-independent-yaml-probe.v1','result':'passed-pure-source-coupling','applicationPort':port,'endpoints':endpoints,'applicationFlagDefaults':defaults,'dockerfileSha256':hashlib.sha256(docker.encode()).hexdigest(),'composeSha256':hashlib.sha256(raw.encode()).hexdigest(),'scope':'Actual PyYAML merged Compose service maps and Dockerfile source, no Compose engine/container/HTTP claim.'};Path('/tmp/orphic-controller-port-coupling-evidence.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
