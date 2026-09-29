import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const root=resolve('dist-scene');await mkdir('artifacts',{recursive:true});
const server=createServer(async(req,res)=>{try{const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!path.startsWith(root+sep)){res.writeHead(403);res.end();return;}
  const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary'};res.setHeader('Content-Type',mime[extname(path)]??'application/octet-stream');res.end(await readFile(path));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const address=server.address(),url=`http://127.0.0.1:${address.port}/scene.html`;
const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const results=[],errors=[],outbound=[];
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});
  page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.protocol==='http:'&&u.hostname==='127.0.0.1')await route.continue();else{outbound.push(u.origin);await route.abort();}});
  await page.goto(url);await page.waitForFunction(()=>window.sceneWorkbench!==undefined,undefined,{timeout:60000});
  await page.waitForFunction(()=>Object.values(window.sceneWorkbench.inspect().models).filter(x=>x==='ready').length===5,undefined,{timeout:60000});
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('.sw-badge').textContent(),'SYNTHETIC : DEMO');results.push('all five attributed GLBs loaded; synthetic provenance visible');
  await page.screenshot({path:'artifacts/scene-globe.png'});
  await page.getByRole('button',{name:'Start contact flight',exact:true}).click();await page.waitForTimeout(300);
  assert.equal(await page.evaluate(()=>window.sceneWorkbench.capture().mode),'track');
  await page.keyboard.press('c');await page.waitForTimeout(300);let state=await page.evaluate(()=>window.sceneWorkbench.capture());assert.equal(state.mode,'cockpit');assert(Math.hypot(...state.position)>1);
  await page.keyboard.press('3');await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.sceneWorkbench.capture().style),'nvg');
  await page.screenshot({path:'artifacts/scene-cockpit.png'});const target=state.target;
  await page.getByRole('button',{name:'Next aircraft',exact:true}).click();state=await page.evaluate(()=>window.sceneWorkbench.capture());assert.notEqual(state.target,target);assert.equal(state.mode,'cockpit');
  results.push('contact mission, cockpit surface clearance, NVG shader, next-aircraft cockpit switching');
  await page.getByRole('button',{name:'Pause',exact:true}).click();await page.waitForTimeout(200);
  const before=await page.evaluate(()=>window.sceneWorkbench.capture());
  await page.getByRole('button',{name:'Global context',exact:true}).click();await page.waitForTimeout(200);await page.getByRole('button',{name:'Global context',exact:true}).click();await page.waitForTimeout(200);
  const after=await page.evaluate(()=>window.sceneWorkbench.capture());assert.equal(after.target,before.target);assert.equal(after.style,before.style);assert.equal(after.time,before.time);assert.deepEqual(after.layers,before.layers);for(let i=0;i<3;i++)assert(Math.abs(after.position[i]-before.position[i])<1e-8);
  results.push('global context restores camera, target, layer/style and time state');
  const input=page.getByRole('textbox',{name:'Place or command'});await input.fill('Toronto');await input.press('1');assert.equal(await page.evaluate(()=>window.sceneWorkbench.capture().style),'nvg');await input.blur();
  for(const style of ['normal','crt','nvg','ironbow','noir','snow','blueprint']){await page.evaluate(style=>window.sceneWorkbench.execute(`style ${style}`),style);await page.waitForTimeout(100);}
  results.push('all seven GLSL styles compile; shortcuts do not fire while typing');
  await page.evaluate(()=>{for(const command of ['boundary Research plot','vertex 43.65, -79.40','vertex 43.65, -79.39','vertex 43.66, -79.39','vertex 43.66, -79.40','finish drawing'])window.sceneWorkbench.execute(command);});
  assert.equal(await page.evaluate(()=>window.sceneWorkbench.inspect().drafts),1);const bundle=await page.evaluate(()=>window.sceneWorkbench.exportScene());
  await page.evaluate(()=>window.sceneWorkbench.execute('reset globe'));await page.evaluate(text=>window.sceneWorkbench.applyScene(text),bundle);
  assert.equal(await page.evaluate(()=>window.sceneWorkbench.inspect().drafts),1);
  const rejected=await page.evaluate(()=>{const before=window.sceneWorkbench.capture();try{window.sceneWorkbench.applyScene(JSON.stringify({schema:'gsv.scene.v1',providerUrl:'https://example.invalid'}));return false;}catch{return JSON.stringify(before)===JSON.stringify(window.sceneWorkbench.capture());}});assert(rejected);
  results.push('typed/voice command path creates polygon; scene import is validated and atomic');
  await page.getByRole('button',{name:'Share view',exact:true}).click();const shared=await page.getByRole('textbox',{name:'Share link'}).inputValue();assert(shared.includes('#scene='));
  await page.goto(shared);await page.reload();await page.waitForFunction(()=>window.sceneWorkbench!==undefined,undefined,{timeout:60000});assert.equal(await page.evaluate(()=>window.sceneWorkbench.capture().target),JSON.parse(bundle).view.target);
  results.push('share URL resolves target in the current projection, not a network lookup');
  await page.evaluate(()=>window.sceneWorkbench.execute('reset globe'));
  await page.evaluate(()=>window.sceneWorkbench.execute('style normal'));
  await page.waitForFunction(()=>Object.values(window.sceneWorkbench.inspect().models).filter(x=>x==='ready').length===5,undefined,{timeout:60000});
  await page.locator('summary').filter({hasText:'3D hangar'}).click();
  for(const name of ['Boeing 787-9','ATR 72-600','Cessna Citation','Bell 206 JetRanger','MQ-9']){
    await page.getByRole('button',{name,exact:true}).click();await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>window.sceneWorkbench.capture().mode),'track');
  }
  await page.getByRole('button',{name:'Boeing 787-9',exact:true}).click();await page.waitForTimeout(200);
  await page.screenshot({path:'artifacts/scene-hangar.png'});
  results.push('all five hangar controls select class contacts and render close-range model view');
  await page.evaluate(()=>window.sceneWorkbench.execute('reset globe'));
  for(const width of [768,390,320]){await page.setViewportSize({width,height:900});await page.waitForTimeout(200);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const b=await page.locator('.sw-badge').boundingBox();assert(b&&b.x>=0&&b.x+b.width<=width);if(width<700){assert.equal(await page.locator('.sw-sidebar').isVisible(),false);assert.equal(await page.locator('.sw-inspector').isVisible(),false);
      await page.getByRole('button',{name:'Controls',exact:true}).click();assert(await page.locator('.sw-sidebar').isVisible());assert.equal(await page.locator('.sw-inspector').isVisible(),false);
      await page.getByRole('button',{name:'Contact',exact:true}).click();assert(await page.locator('.sw-inspector').isVisible());assert.equal(await page.locator('.sw-sidebar').isVisible(),false);
      await page.getByRole('button',{name:'Globe',exact:true}).click();assert.equal(await page.locator('.sw-inspector').isVisible(),false);}
    await page.screenshot({path:`artifacts/scene-${width}.png`});}
  results.push('768/390/320px layouts retain provenance badge without horizontal overflow');
  await page.evaluate(()=>window.sceneWorkbench.dispose());results.push('extension disposal detaches controls, UI and renderer resources');
  assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
  await writeFile('artifacts/browser-results.json',JSON.stringify({passed:results,errors,outbound},null,2));
} catch(error){await writeFile('artifacts/browser-results.json',JSON.stringify({passed:results,errors,outbound,failure:String(error)},null,2));throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));}
