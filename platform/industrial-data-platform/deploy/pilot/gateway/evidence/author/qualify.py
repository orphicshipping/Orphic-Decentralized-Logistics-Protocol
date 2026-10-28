import subprocess,json,os,pathlib,importlib.util
r=pathlib.Path('/tmp/orphic-gateway-jose-maintenance');base=pathlib.Path('/workspace/orphic-gateway-maintenance/platform/industrial-data-platform');sdk=pathlib.Path('/tmp/orphic-service-go1.26.10-ccfe7ae822d2');modules=pathlib.Path('/tmp/orphic-gateway-source-build/gomodcache');runtime='gcr.io/distroless/cc-debian13:nonroot@sha256:3ee00291cf386ec52a552e6a858d555debd74776eb4bfa53fa3df2cd6677515e'
env=os.environ.copy()
for k in ['DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH']:env.pop(k,None)
cli=['docker','--host','unix:///var/run/docker.sock']
p=subprocess.run(cli+['create','--entrypoint','/bin/true',runtime],env=env,capture_output=True,text=True,check=True);cid=p.stdout.strip();status=r/'status.d'
try:
 subprocess.run(cli+['cp',cid+':/var/lib/dpkg/status.d',str(status)],env=env,check=True,capture_output=True)
finally:subprocess.run(cli+['rm',cid],env=env,check=True,capture_output=True)
(r/'share').mkdir(exist_ok=True)
a=cli+['run','--rm','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--cpus=2','--memory=1g','--pids-limit=128','--user=1000:1000','--tmpfs','/tmp:rw,nosuid,nodev,size=256m,mode=1777']
for k,v in {'PATH':str(sdk/'bin')+':/usr/bin:/bin','GOMODCACHE':str(modules),'GOROOT':str(sdk),'GOCACHE':'/tmp/gocache','CGO_ENABLED':'0','GOTOOLCHAIN':'local','GOWORK':'off','GOMAXPROCS':'2','GOFLAGS':'-mod=readonly','GOPROXY':'off','GOSUMDB':'off','HOME':'/tmp'}.items():a+=['-e',k+'='+v]
for src,dst,ro in [(r,'/out',False),(sdk,str(sdk),True),(modules,str(modules),True),(base/'vendor/oauth2-proxy','/source',True)]:a+=['--mount',f'type=bind,src={src},dst={dst}'+(',readonly' if ro else '')]
a+=['--workdir','/source','--entrypoint','/out/bin/build-helper','sha256:6a2e324ebe59af6031c4c1cd96c1d5072c2ebc36563d2196365e43b8297c062d','qualify','--source','/source','--binary','/out/bin/oauth2-proxy','--output','/out/share','--runtime-inventory','/out/status.d','--runtime-image',runtime,'--verified-host-sdk']
p=subprocess.run(a,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=180);(r/'qualification.log').write_bytes(p.stdout);print(p.returncode,p.stdout.decode()[-1500:]);p.check_returncode()
