/** Real browser acceptance of the installed, byte-pinned industrial review. */
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const root=resolve('dist-industrial');await mkdir('artifacts/industrial',{recursive:true});
const server=createServer(async(req,res)=>{try{const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(!path.startsWith(root+sep)){res.writeHead(403).end();return;}
 const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json'};res.setHeader('Content-Type',mime[extname(path)]??'application/octet-stream');res.end(await readFile(path));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
const url=`http://127.0.0.1:${server.address().port}/industrial.html`,errors=[],outbound=[],scenarios=[];
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}});page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin===new URL(url).origin)await route.continue();else{outbound.push(u.origin);await route.abort();}});
 await page.goto(url);await page.waitForFunction(()=>window.industrialReview!==undefined,undefined,{timeout:30000});await page.waitForTimeout(500);
 const result=await page.evaluate(()=>window.industrialReview.inspect());assert.equal(result.status,'UNADMITTED_SOURCE_REVIEW');assert.equal(result.sourceCount,5);assert.equal(result.canonicalAdmission,false);assert.equal(result.release,null);assert(result.readings>0);assert.equal(result.gridCells,16641);assert(result.triangles>0);assert(result.maximumM>result.minimumM);scenarios.push('real captured series and terrain render without synthetic substitution');
 assert((await page.locator('#authority').textContent()).includes('UNADMITTED'));assert((await page.locator('#water-value').textContent()).includes('NAVD88'));await page.screenshot({path:'artifacts/industrial/terrain-desktop.png'});
 const slider=page.getByRole('slider',{name:'Observed water-level sample'});await slider.focus();await slider.press('Home');const earliest=await page.locator('time').textContent();assert(earliest);await slider.press('End');assert.notEqual(await page.locator('time').textContent(),earliest);scenarios.push('observation-time slider selects supplied samples, preserving unit and datum');
 await page.getByRole('button',{name:'Wireframe',exact:true}).click();await page.waitForTimeout(100);await page.getByRole('button',{name:'Wireframe',exact:true}).click();await page.getByRole('button',{name:'Reset terrain',exact:true}).click();scenarios.push('mesh wireframe and reset controls execute');
 const terrainSample=await page.evaluate(()=>window.industrialReview.sample(-122.45,37.82));assert(Number.isFinite(terrainSample.heightM));assert.equal(await page.evaluate(()=>window.industrialReview.sample(0,0)),null);assert.equal(await page.evaluate(()=>window.industrialReview.observationAt(0)),null);scenarios.push('grid sampling is bounded; missing temporal support is not fabricated');
 await page.mouse.click(650,450);await page.waitForTimeout(150);const picked=await page.locator('#terrain-sample').textContent();assert.match(picked??'',/^-?\d+\.\d{3} m NAVD88 · row \d+, column \d+/);scenarios.push('screen picking resolves loaded mesh rather than a network request');
 for(const width of [768,390,320]){await page.setViewportSize({width,height:900});await page.waitForTimeout(100);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const badge=await page.locator('#authority').boundingBox();assert(badge&&badge.x>=0&&badge.x+badge.width<=width);await page.screenshot({path:`artifacts/industrial/terrain-${width}.png`});}scenarios.push('mobile review keeps source/admission status visible without overflow');
 // Tampering must refuse the entire transfer, not substitute or partially display.
 const rejected=await browser.newPage();await rejected.route('**/industrial-data/review-*.json',async route=>{const response=await route.fetch();const text=await response.text();await route.fulfill({response,body:text.replace('NAVD88','FORGED')});});
 await rejected.goto(url);await rejected.waitForFunction(()=>document.querySelector('#loading')?.textContent?.includes('REVIEW_HASH_MISMATCH'));assert.equal(await rejected.evaluate(()=>window.industrialReview),undefined);await rejected.close();scenarios.push('altered review bytes fail before rendering; no synthetic fallback');
 await page.evaluate(()=>window.industrialReview.dispose());scenarios.push('terrain and frame hooks dispose');assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);
 await writeFile('artifacts/industrial/browser-results.json',JSON.stringify({result,terrainSample,picked,scenarios,errors,outbound},null,2));
}catch(error){await writeFile('artifacts/industrial/browser-results.json',JSON.stringify({scenarios,errors,outbound,failure:String(error)},null,2));throw error;}
finally{await browser.close();await new Promise(r=>server.close(r));}
