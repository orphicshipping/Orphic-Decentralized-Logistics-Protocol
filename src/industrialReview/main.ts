import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {Engine} from '../core/engine';
import {latLonToVec3} from '../geo/projection';
import {IndustrialTerrainLayer} from './terrainLayer';
import {loadLocalReviewTransfer,terrainSample,observationAt} from './contract';
import {ReviewSession} from './session';
import {measurementFreshness} from './delivery';
import {mountAccessPanel} from './accessPanel';
import './review.css';
const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text='')=>{const e=document.createElement(tag);e.textContent=text;return e;};
async function start(){
  const transfer=await loadLocalReviewTransfer({signal:AbortSignal.timeout(15000)}),data=transfer.data;
  const session=new ReviewSession(transfer),canvas=document.getElementById('scene') as HTMLCanvasElement;
  const engine=new Engine(canvas),terrain=new IndustrialTerrainLayer(data.terrain);
  engine.scene.add(terrain.group,new THREE.HemisphereLight(0xe8f4ff,0x142b35,2));const sun=new THREE.DirectionalLight(0xffffff,3);sun.position.copy(terrain.origin).add(new THREE.Vector3(1,1,1));engine.scene.add(sun);
  const stationUp=latLonToVec3(data.station.latitude,data.station.longitude);
  const markerPosition=stationUp.clone().multiplyScalar(1+(data.terrain.maximumM+150)/6371000);
  const marker=new THREE.Mesh(new THREE.SphereGeometry(70/6371000,10,8),new THREE.MeshBasicMaterial({color:0xffd286}));marker.position.copy(markerPosition);engine.scene.add(marker);
  const markerNote=el('div','NOAA 9414290 · approximate horizontal marker');markerNote.className='station-marker';document.body.append(markerNote);
  const controls=new OrbitControls(engine.camera,canvas);controls.target.copy(terrain.origin);controls.enableDamping=true;controls.minDistance=.00005;controls.maxDistance=.02;controls.maxPolarAngle=Math.PI*.49;
  engine.camera.up.copy(terrain.origin.clone().normalize());
  const north=new THREE.Vector3(0,1,0).addScaledVector(terrain.origin,-terrain.origin.y).normalize();
  const reset=()=>{controls.target.copy(terrain.origin);engine.camera.position.copy(terrain.origin).addScaledVector(terrain.origin,.0036).addScaledVector(north,-.003);engine.camera.lookAt(terrain.origin);};reset();
  engine.camera.near=.000002;engine.camera.far=5;engine.camera.updateProjectionMatrix();
  const shell=document.getElementById('review')!,heading=el('header');heading.append(el('small','NOTATION SYSTEMS / GEOGRAPHIC SOURCE REVIEW'),el('h1','Port water levels + real elevation'));
  const badge=el('strong','REAL SOURCE CAPTURE · INTERNAL · UNADMITTED');badge.id='authority';heading.append(badge);shell.append(heading);
  const container=el('section');container.className='panel';shell.append(container);
  const access=mountAccessPanel(container,session,data);
  const panel=el('div');panel.id='review-data';container.append(panel);
  panel.append(el('h2','NOAA CO-OPS · San Francisco 9414290'));
  const value=el('output');value.id='water-value';const time=el('time'),quality=el('p'),fresh=el('p');fresh.id='freshness';panel.append(value,time,quality,fresh);
  const samples=data.water.samples;let index=Math.max(0,samples.length-1);
  const slider=el('input');slider.type='range';slider.min='0';slider.max=String(Math.max(0,samples.length-1));slider.step='1';slider.value=String(index);slider.setAttribute('aria-label','Observed water-level sample');slider.disabled=!samples.length;
  panel.append(slider);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 400 100');svg.setAttribute('role','img');svg.setAttribute('aria-label','Observed water levels; gaps are not interpolated');panel.append(svg);
  const usable=samples.filter(s=>s.valueM!==null),min=Math.min(...usable.map(s=>s.valueM!)),max=Math.max(...usable.map(s=>s.valueM!));
  const first=Date.parse(samples[0]?.time??data.compiledAt),last=Date.parse(samples.at(-1)?.time??data.compiledAt);
  for(const s of usable){const circle=document.createElementNS(svg.namespaceURI,'circle');circle.setAttribute('cx',String(8+384*(Date.parse(s.time)-first)/Math.max(1,last-first)));circle.setAttribute('cy',String(90-80*(s.valueM!-min)/Math.max(.001,max-min)));circle.setAttribute('r','1.2');svg.append(circle);}
  panel.append(el('p','Location marker height is chosen for visibility, not a measured station altitude.'));
  panel.append(el('p','Dots are returned observations, not interpolated tides. Sigma describes 1-second samples; it is not total measurement uncertainty.'));
  const update=()=>{const s=samples[index];value.textContent=s&&s.valueM!==null?s.valueM.toFixed(3)+' m NAVD88':'No measured value';time.textContent=s?.time??'No observations';quality.textContent=s?`${s.quality.toUpperCase()} · flags ${s.flags} · first flag: ${s.firstFlagRole} · sigma ${s.sigmaM??'unknown'} m`:'';
    const f=measurementFreshness(data,Date.now());fresh.textContent=`Numeric observation ${f.state} · latest numeric age ${f.ageMs===null?'unknown':(f.ageMs/60000).toFixed(1)+' min'} · browser clock, 18-minute display threshold; not an accuracy assessment`;fresh.dataset.state=f.state;access.update();};slider.oninput=()=>{index=Number(slider.value);update();};update();
  panel.append(el('h2','USGS 3DEP · terrain grid'));
  panel.append(el('p',`${data.terrain.width} × ${data.terrain.height} samples · ${data.terrain.minimumM.toFixed(2)} to ${data.terrain.maximumM.toFixed(2)} m · ${data.terrain.missingCells} nodata cells`));
  panel.append(el('p','Horizontal: NAD83 / EPSG:4269. Vertical: NAVD88. Nearest-neighbour provider grid; cell centres. Survey date unknown.'));
  const sampleOut=el('output','Click the mesh to inspect a retained elevation sample.');sampleOut.id='terrain-sample';panel.append(sampleOut);
  const buttons=el('div');buttons.className='buttons';const resetButton=el('button','Reset terrain');resetButton.onclick=reset;const wire=el('button','Wireframe');let wireframe=false;wire.onclick=()=>terrain.setWireframe(wireframe=!wireframe);buttons.append(resetButton,wire);panel.append(buttons);
  const detail=el('details');detail.append(el('summary','Evidence and execution references'));detail.append(el('pre',JSON.stringify({capture:data.captureManifestDigest,esmReview:data.esmReviewDigest,operation:data.operation,execution:data.executionId,compiledAt:data.compiledAt,sources:data.sources},null,2)));panel.append(detail);
  const note=el('footer','Raw heights are drawn on GSV’s spherical display, with 1× vertical scale. No geoid/ellipsoid conversion, bathymetry, flood surface, navigation clearance, or ESM release is asserted. NOAA station horizontal datum is undeclared; no precise station/terrain alignment is claimed.');shell.append(note);
  // Mouse picking measures the loaded grid only; no geocoding, provider request or state write.
  let down:{x:number;y:number}|null=null;
  const pointerDown=(e:PointerEvent)=>{down={x:e.clientX,y:e.clientY};};
  const pointerUp=(e:PointerEvent)=>{if(!down||Math.hypot(e.clientX-down.x,e.clientY-down.y)>4){down=null;return;}down=null;const rect=canvas.getBoundingClientRect();const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height),engine.camera);
    if(!available())return;
    const hit=ray.intersectObject(terrain.mesh)[0];if(!hit){sampleOut.textContent='No terrain sample at this view location.';return;}
    const p=hit.point,lat=Math.asin(p.y/p.length())*180/Math.PI,lon=Math.atan2(-p.z,p.x)*180/Math.PI,s=terrainSample(data.terrain,lon,lat);
    sampleOut.textContent=s?`${s.heightM.toFixed(3)} m NAVD88 · row ${s.row}, column ${s.column} · nearest retained cell`:'Nodata or outside coverage — no elevation invented.';};
  canvas.addEventListener('pointerdown',pointerDown);canvas.addEventListener('pointerup',pointerUp);
  const available=()=>session.inspect().state==='READY';
  session.onChange=()=>{const ready=available();panel.hidden=!ready;terrain.group.visible=ready;marker.visible=ready;markerNote.hidden=!ready;controls.enabled=ready;slider.disabled=!ready||!samples.length;access.update();if(ready)update();};
  const removeFrame=engine.onFrame(()=>{if(!available())return;controls.update();const p=markerPosition.clone().project(engine.camera),rect=canvas.getBoundingClientRect();markerNote.style.transform=`translate(${(p.x+1)*rect.width/2}px,${(1-p.y)*rect.height/2}px)`;markerNote.hidden=p.z<0||p.z>1||Math.abs(p.x)>1||Math.abs(p.y)>1;}),ticker=setInterval(()=>{access.update();if(available())update();},10000);engine.start();
  Object.assign(window,{industrialReview:{access:()=>session.inspect(),recheck:()=>session.recheck(),view:()=>({position:engine.camera.position.toArray(),quaternion:engine.camera.quaternion.toArray(),sampleIndex:index,wireframe}),inspect:()=>available()?({schema:data.schema,status:data.status,sourceCount:data.sources.length,readings:samples.length,gridCells:data.terrain.heights.length,triangles:terrain.drawnTriangles,minimumM:data.terrain.minimumM,maximumM:data.terrain.maximumM,canonicalAdmission:false,release:null,freshness:measurementFreshness(data,Date.now()),esmReviewDigest:data.esmReviewDigest}):({status:'REVIEW_UNAVAILABLE',canonicalAdmission:false,release:null,readings:0,gridCells:0}),
    sample:(lon:number,lat:number)=>available()?terrainSample(data.terrain,lon,lat):null,observationAt:(ms:number)=>available()?observationAt(data,ms):null,
    dispose:()=>{session.dispose();access.dispose();removeFrame();clearInterval(ticker);controls.dispose();canvas.removeEventListener('pointerdown',pointerDown);canvas.removeEventListener('pointerup',pointerUp);engine.scene.remove(terrain.group,marker);terrain.dispose();marker.geometry.dispose();(marker.material as THREE.Material).dispose();markerNote.remove();shell.replaceChildren();}}});
  document.getElementById('loading')?.remove();
}
void start().catch((error:unknown)=>{const loading=document.getElementById('loading');if(loading)loading.textContent='REVIEW UNAVAILABLE — '+(error instanceof Error&&/^[A-Z_]+$/.test(error.message)?error.message:'LOCAL_DATA_OR_RENDERER_FAILURE')+'. No synthetic fallback loaded.';});
import '../controlPanel/embedded';
