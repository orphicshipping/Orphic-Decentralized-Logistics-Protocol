import concurrent.futures, datetime, hashlib, json, pathlib, re, ssl, time, urllib.request, urllib.error
from html.parser import HTMLParser
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

ROOT=pathlib.Path('/tmp/orphic-public-sources-http'); ROOT.mkdir(exist_ok=True,mode=0o700)
MAX=512*1024
class Page(HTMLParser):
 def __init__(self):super().__init__();self.parts=[];self.links=[];self.hidden=0;self.anchor=None
 def handle_starttag(self,tag,attrs):
  if tag in ('script','style'):self.hidden+=1
  if tag=='a':self.anchor=[dict(attrs).get('href',''),'']
 def handle_endtag(self,tag):
  if tag in ('script','style'):self.hidden=max(0,self.hidden-1)
  if tag=='a' and self.anchor:self.links.append(self.anchor);self.anchor=None
 def handle_data(self,data):
  if not self.hidden:self.parts.append(data)
  if self.anchor:self.anchor[1]+=data
def fetch(item):
 identity,url=item;start=time.monotonic();body=b'';headers={};status=None;final=url;error=None
 try:
  request=urllib.request.Request(url,headers={'User-Agent':'Orphic-Systems-source-documentation-review/1.0','Accept':'text/html,application/json,text/plain;q=0.8'})
  try: response=urllib.request.urlopen(request,timeout=20,context=ssl.create_default_context())
  except urllib.error.HTTPError as e: response=e
  with response:
   status=response.status;final=response.url;headers={k:v for k,v in response.headers.items() if k.lower() in ['content-type','last-modified','etag','content-length','location']}
   while len(body)<=MAX:
    if time.monotonic()-start>20:raise TimeoutError('Research page exceeded20second bound')
    block=response.read(min(16384,MAX+1-len(body)))
    if not block:break
    body+=block
 except Exception as e:error=type(e).__name__+': '+str(e)
 truncated=len(body)>MAX;body=body[:MAX];(ROOT/(identity+'.body')).write_bytes(body)
 text=body.decode('utf-8','replace');parser=Page()
 try:parser.feed(text);plain=re.sub(r'\s+',' ',' '.join(parser.parts));links=[{'url':urljoin(final,href),'text':re.sub(r'\s+',' ',label).strip()} for href,label in parser.links if href]
 except Exception:plain=text;links=[]
 record={'id':identity,'requestedUrl':url,'finalUrl':final,'httpStatus':status,'headers':headers,'sha256':hashlib.sha256(body).hexdigest(),'bytes':len(body),'truncated':truncated,'elapsedSeconds':round(time.monotonic()-start,3),'error':error,'fetchedAt':datetime.datetime.now(ZoneInfo('America/Toronto')).isoformat(),'body':str(ROOT/(identity+'.body')),'text':plain,'links':links}
 (ROOT/(identity+'.json')).write_text(json.dumps(record,indent=2)+'\n');return {k:record[k] for k in ['id','httpStatus','finalUrl','bytes','truncated','elapsedSeconds','error']}
if __name__=='__main__':
 import sys
 items=json.loads(pathlib.Path(sys.argv[1]).read_text())
 with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
  for result in pool.map(fetch,[(x['id'],x['url']) for x in items]):print(json.dumps(result),flush=True)
