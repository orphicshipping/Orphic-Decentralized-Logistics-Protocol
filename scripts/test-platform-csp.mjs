import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const origin=new URL(process.env.ORPHIC_CSP_ORIGIN??'http://127.0.0.1:4357');
assert.equal(origin.protocol,'http:');assert.equal(origin.hostname,'127.0.0.1');
assert.equal(origin.pathname,'/');assert.ok(origin.port);assert.ok(!origin.username&&!origin.password&&!origin.search&&!origin.hash);
const checks=[],responses=[];
for(let i=0;i<2;i++){
  const response=await fetch(origin,{headers:{'x-nonce':'attacker-controlled','content-security-policy':"script-src * 'unsafe-inline'"},signal:AbortSignal.timeout(15_000)});
  assert.equal(response.status,200);const policy=response.headers.get('content-security-policy');assert.ok(policy);
  const script=policy.split(';').find(s=>s.trim().startsWith('script-src '));assert.ok(!script.includes('unsafe-inline')&&!script.includes('unsafe-eval'));
  const nonce=script.match(/'nonce-([^']+)'/)[1];assert.equal(Buffer.from(nonce,'base64').length,16);assert.notEqual(nonce,'attacker-controlled');
  const html=await response.text();let inline=0;
  for(const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)){
    if(/\bsrc=|\btype="application\/(json|ld\+json)"/.test(match[1]))continue;
    inline++;assert.ok(match[1].includes(`nonce="${nonce}"`),'framework inline script lacks the response nonce');
  }
  assert.ok(inline>0);responses.push({nonce,inline,policy});
}
assert.notEqual(responses[0].nonce,responses[1].nonce);checks.push('fresh nonces replace supplied headers and bind all framework inline scripts');
for(const path of ['/desk','/retrieve','/path','/api/reset','/api/unknown/nested']){
  for(const method of (path.startsWith('/api/')?['GET','POST']:['GET'])){
    const response=await fetch(new URL(path,origin),{method,signal:AbortSignal.timeout(15_000)});assert.equal(response.status,404,`${method} ${path}`);
  }
}
checks.push('production refuses fixture pages and GET/POST catch-all paths despite explicit fixture opt-in');
const browser=await chromium.launch({headless:true,executablePath:process.env.ORPHIC_BROWSER_EXECUTABLE,args:['--disable-gpu','--no-sandbox']});
try{
  const page=await browser.newPage();const errors=[],external=[],navigations=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{if(r.isNavigationRequest()&&r.frame()===page.mainFrame())navigations.push(r.url());});
  await page.route('**/*',async route=>{if(new URL(route.request().url()).origin===origin.origin)await route.continue();else{external.push(route.request().url());await route.abort();}});
  await page.goto(origin.href,{waitUntil:'networkidle'});
  const before=navigations.length;
  await page.getByRole('navigation',{name:'Workbench'}).getByRole('link',{name:'Construction',exact:true}).click();
  await page.waitForURL('**/construction');
  await page.waitForFunction(()=>document.querySelector('a[href="/construction"]')?.getAttribute('aria-current')==='page');
  assert.equal(navigations.length,before,'navigation fell back to an unhydrated full document load');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);checks.push('real Chromium hydrates and navigates without CSP page errors or external requests');
  const blocked=await page.evaluate(async()=>{
    window.__orphicInlineRan=false;window.__orphicEventRan=false;const violations=[];
    document.addEventListener('securitypolicyviolation',e=>violations.push(e.effectiveDirective));
    const script=document.createElement('script');script.textContent='window.__orphicInlineRan=true';document.body.appendChild(script);
    const button=document.createElement('button');button.setAttribute('onclick','window.__orphicEventRan=true');document.body.appendChild(button);button.click();
    await new Promise(resolve=>setTimeout(resolve,100));
    return {inlineRan:window.__orphicInlineRan,eventRan:window.__orphicEventRan,violations};
  });
  assert.equal(blocked.inlineRan,false);assert.equal(blocked.eventRan,false);
  assert.ok(blocked.violations.includes('script-src-elem'));assert.ok(blocked.violations.includes('script-src-attr'));
  checks.push('browser refuses injected non-nonced inline script and event handler');
  await mkdir('artifacts',{recursive:true});
  const result={contract:'orphic.local-platform-csp-browser-check.v1',result:'PASS',origin:origin.origin,node:process.version,checks,blocked,headers:responses,limits:['Host build and installed Chromium; not a packaged image or hosted CI qualification.','No GPU, provider acquisition, customer data, production identity or physical action used.']};
  await writeFile('artifacts/platform-csp.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:'PASS',checks}));
}finally{await browser.close();}
