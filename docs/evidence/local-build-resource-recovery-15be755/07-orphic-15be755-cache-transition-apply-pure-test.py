import pathlib,json,hashlib,tempfile,contextlib,subprocess,os,types,copy
from unittest.mock import patch
P=pathlib.Path;script=P('/tmp/orphic-15be755-apply-prototype-cache-retirement.py');raw=script.read_bytes();assert hashlib.sha256(raw).hexdigest()=='ece34b40b645402fa26a2fa3493ae7c96da683df34031828c273476eb101d1ef'
paths=['/tmp/orphic-15be755-proposed-cache-transition.json','/tmp/orphic-budget-build-state-15be755/state.json','/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl','/tmp/orphic-15be755-proposed-cache-transition-state.json','/tmp/orphic-15be755-cache-transition-independent-review.json'];sourceRows={r['ID']:r for r in [json.loads(l)for l in P('/tmp/orphic-15be755-cache-transition-independent-current-cache.jsonl').read_text().splitlines()]};expected=['fr9vy01a6et0ffdojzklxse11','25897isfwu3qoyl56ydyacj8h','5birstyfp0ogmjrt682s3c43h','kk93yw84y2vjbj6pswhdp2ssv'];results=[]
for scenario in ['valid','mutable-first-leaf','wrong-proposed-baseline-digest','collateral-cache-removal']:
 with tempfile.TemporaryDirectory()as d:
  directory=P(d);mapping={}
  for i,path in enumerate(paths):mapping[path]=directory/('input-'+str(i));mapping[path].write_bytes(P('/tmp/orphic-15be755-cache-transition-reviewed-stopped-state-before.json' if path=='/tmp/orphic-budget-build-state-15be755/state.json' else path).read_bytes())
  output='/tmp/orphic-15be755-prototype-cache-retirement.json';mapping[output]=directory/'output.json';stateBefore=mapping[paths[1]].read_bytes();rows=copy.deepcopy(sourceRows);pruned=[]
  if scenario=='mutable-first-leaf':rows[expected[0]]['Mutable']=True
  if scenario=='wrong-proposed-baseline-digest':
   bad=json.loads(mapping[paths[3]].read_text());bad['cacheBaselineSha256']='f'*64;mapping[paths[3]].write_text(json.dumps(bad))
  def mappedPath(path):
   assert str(path)in mapping,'Unexpected path '+str(path)
   return mapping[str(path)]
  def query(argv,**kwargs):
   assert argv[0]=='/tmp/orphic-release-bin/docker';a=argv[1:]
   if a==['buildx','du','--format','json']:return '\n'.join(json.dumps(r)for r in rows.values())+'\n'
   if a[:2]==['image','inspect']:return json.dumps([{'Id':a[2]}])
   if a==['image','ls','-aq','--no-trunc']:return 'synthetic-image-one\n'
   if a==['ps','-aq','--no-trunc']:return 'synthetic-container-one\n'
   if a==['volume','ls','-q']:return 'synthetic-volume-one\n'
   raise AssertionError('Unexpected Dockerargv '+str(a))
  def run(argv,**kwargs):
   a=argv[1:]
   if a==['image','inspect','sha256:784716837c48d3f33ad649bbe5a924d3ef4f6c292df7fb467983be21a2bcd6c4']:return types.SimpleNamespace(returncode=1)
   identity=expected[len(pruned)];assert a==['buildx','prune','--all','--filter','id='+identity,'--force','--verbose'];assert not any(identity in(r.get('Parents')or[])for r in rows.values());del rows[identity];pruned.append(identity)
   if scenario=='collateral-cache-removal':
    protected={json.loads(l)['ID']for l in mapping[paths[2]].read_text().splitlines()};extra=next(id for id in rows if id not in protected and id not in expected);del rows[extra]
   return types.SimpleNamespace(returncode=0)
  outcome=None
  with patch.object(pathlib,'Path',mappedPath),patch.object(subprocess,'check_output',query),patch.object(subprocess,'run',run),patch.object(os,'statvfs',lambda _:types.SimpleNamespace(f_bavail=1000000,f_frsize=4096)):
   try:exec(compile(raw,str(script),'exec'),{'__name__':'__pure_test__'})
   except AssertionError:outcome='refused'
   else:outcome='completed'
  if scenario=='valid':assert outcome=='completed'and pruned==expected and json.loads(mapping[output].read_text())['status']=='COMPLETED'
  else:
   assert outcome=='refused'
   if scenario!='collateral-cache-removal':assert pruned==[] and mapping[paths[1]].read_bytes()==stateBefore
   else:assert len(pruned)==1
  results.append({'scenario':scenario,'outcome':outcome,'mockPrunedIds':pruned})
P('/tmp/orphic-15be755-cache-transition-apply-pure-evidence.json').write_text(json.dumps({'contract':'orphic.private-cache-transition-apply-independent-pure.v1','scriptSha256':hashlib.sha256(raw).hexdigest(),'cases':results,'scope':'All Docker calls mocked; every Path remapped to disposable copies. No real state/controller/cache/service mutation. Physical inventory and reclaim are synthetic.'},indent=2)+'\n');print(json.dumps({'pureApplyCases':len(results),'result':'PASS'}))
