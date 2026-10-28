import ast,hashlib,json,pathlib,stat,subprocess,re,datetime
root=pathlib.Path('/workspace/orphic-release-7b9a836'); backend=root/'platform/industrial-data-platform'
directory=pathlib.Path('/tmp/orphic-budget-build-state-7b9a8363e3ff'); binary=pathlib.Path('/tmp/orphic-budget-build-bin-7b9a8363e3ff')
configuration=directory/'selection.json'; controller=binary/'docker'; seed=directory/'seed-build.log'; statepath=directory/'state.json'
template=pathlib.Path('/tmp/orphic-budget-build-max-template/docker');baseline=pathlib.Path('/tmp/orphic-15be755-protected-cache-after-prototype-retirement.jsonl');selector=pathlib.Path('/tmp/orphic-select-fresh-build-epoch.py')
sha=lambda b:hashlib.sha256(b).hexdigest()
config=json.loads(configuration.read_bytes()); state=json.loads(statepath.read_bytes()); head='7b9a8363e3ffc018677941b3433ed1add43a2261'
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()==head
assert not subprocess.check_output(['git','status','--porcelain'],cwd=root).strip()
assert root.resolve()==root and backend.resolve()==backend
assert sha(selector.read_bytes())=='8abaecd8f2221cbfa0c14e32af4834fd4f6ed86b7918eabf4b1845dd9fb1e3cd'
assert sha(template.read_bytes())=='c7ac86c25fe2888a97f95b18a41ac123f6ed99c9e5c89a0530563ac8abb647e3'
assert sha(baseline.read_bytes())=='2c6dfc41c3ebd2ad5b320002e942921218528810d7177a30a87390e59fbabbeb'
assert len(set(json.loads(l)['ID'] for l in baseline.read_bytes().splitlines()))==91
for path,mode in [(directory,0o700),(binary,0o700),(controller,0o700),(seed,0o400),(statepath,0o600),(configuration,0o600),(directory/'controller-tests.py',0o600),(baseline,0o400)]:
 s=path.lstat();assert not path.is_symlink() and stat.S_IMODE(s.st_mode)==mode,(path,oct(s.st_mode));assert s.st_uid==pathlib.Path('/tmp/orphic-select-fresh-build-epoch.py').stat().st_uid
 if not stat.S_ISDIR(s.st_mode):assert stat.S_ISREG(s.st_mode) and s.st_nlink==1
before=template.read_text();after=controller.read_text();compile(after,str(controller),'exec')
configs={'ROOT':str(backend),'COMMIT':head,'RELEASE':'local-'+head[:12],'DIRECTORY':str(directory)}
def assignments(source):
 tree=ast.parse(source);values={}
 for n in tree.body:
  if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id in configs:
   val=n.value
   if isinstance(val,ast.Call):assert isinstance(val.func,ast.Name) and val.func.id=='Path' and len(val.args)==1;val=val.args[0]
   values[n.targets[0].id]=ast.literal_eval(val)
 return values
assert assignments(after)==configs
old=assignments(before);assert old=={'ROOT':'/tmp/orphic-unselected-build-source','COMMIT':'0000000','RELEASE':'unselected','DIRECTORY':'/tmp/orphic-unselected-build-state'}
expected=before
for k,v in configs.items():
 oldline=k+' = '+('Path('+repr(old[k])+')' if k in ['ROOT','DIRECTORY'] else repr(old[k]))
 newline=k+' = '+('Path('+repr(v)+')' if k in ['ROOT','DIRECTORY'] else repr(v))
 assert expected.count(oldline)==1;expected=expected.replace(oldline,newline)
assert after==expected,'Nonconfiguration text changed'
def strip(source):
 tree=ast.parse(source);tree.body=[n for n in tree.body if not(isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id in configs)];return ast.dump(tree)
assert strip(before)==strip(after)
assert sha(controller.read_bytes())==config['controllerSha256']=='b60982a750af07d652f72a8394ec31202b480dd134a942661480cb10f1d05f07'
assert config['sourceCommit']==head and config['sourceRoot']==str(root) and config['backendRoot']==str(backend)
assert config['initialState']==state and state['completed']=={} and state['completeImageLock'] is False
seeddata=json.loads(seed.read_bytes());assert seeddata['sourceCommit']==head and seeddata['release']==state['release']==configs['RELEASE'] and seeddata['completedRoles']==[]
assert state['seedBuildLogSha256']==sha(seed.read_bytes()) and state['cacheBaselineSha256']==sha(baseline.read_bytes())
assert set(directory.iterdir())=={seed,statepath,configuration,directory/'controller-tests.py'}
assert set(binary.iterdir())=={controller}
assert (directory/'controller-tests.py').read_text()==pathlib.Path('/tmp/orphic-budget-build-max-template-tests.py').read_text().replace(str(template),str(controller))
targets=ast.literal_eval(next(n.value for n in ast.parse(after).body if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='TARGETS'))
script="const {BUILT_IMAGE_TARGETS}=require('./src/pilot/release-image-map.ts');process.stdout.write(JSON.stringify(Object.fromEntries(Object.values(BUILT_IMAGE_TARGETS).map(x=>[x.service,x.tag]))))"
actual=json.loads(subprocess.check_output(['node','--import','tsx','-e',script],cwd=backend));assert targets==actual==config['buildTargetsMatchCanonicalSource'] and len(targets)==10
script="const {validateBuildImageInputs}=require('./src/pilot/build-image-inputs.ts');process.stdout.write(JSON.stringify(Object.fromEntries(Object.entries(validateBuildImageInputs(process.cwd(),{},()=>{throw Error('unexpected alias')}).references).map(([k,v])=>[k,v.reference]))))"
settings=json.loads(subprocess.check_output(['node','--import','tsx','-e',script],cwd=backend));assert len(settings)==8
settings.update({'tenantId':'pilot-huron-south','projectionId':'current','npmRegistry':'https://registry.npmjs.org/','npmReplaceRegistryHost':'never'});assert settings==state['buildSettings']
compose=(backend/'deploy/pilot/compose.yml').read_text()
for key,value in settings.items():
 variable={'tenantId':'PILOT_TENANT_ID','projectionId':'PILOT_TWIN_PROJECTION_ID','npmRegistry':'PILOT_NPM_REGISTRY','npmReplaceRegistryHost':'PILOT_NPM_REPLACE_REGISTRY_HOST'}.get(key,key)
 values=re.findall(r'\$\{'+variable+r':-([^}]+)\}',compose);assert values and set(values)=={value}
report={'contract':'orphic.selected-build-epoch-independent-check.v1','sourceCommit':head,'result':'PASS_CONFIGURATION_ONLY','configurationSha256':sha(configuration.read_bytes()),'controllerSha256':sha(controller.read_bytes()),'stateSha256':sha(statepath.read_bytes()),'seedSha256':sha(seed.read_bytes()),'onlyFourTextAndAstConfigurationConstantsChanged':True,'protectedBaselineSha256':sha(baseline.read_bytes()),'protectedBaselineIds':91,'completedRoles':0,'completeImageLock':False,'targets':targets,'buildSettings':settings,'privateOrdinarySingleLinkFilesAndModesVerified':True,'sourceClean':not subprocess.check_output(['git','status','--porcelain'],cwd=root).strip(),'scope':'No Docker/native/services/network/GPU, builds or image qualification.'}
pathlib.Path('/tmp/orphic-7b9a836-selected-epoch-independent-check.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'result':report['result'],'completedRoles':0,'targets':len(targets),'imagePins':8,'controllerSha256':report['controllerSha256']}))
