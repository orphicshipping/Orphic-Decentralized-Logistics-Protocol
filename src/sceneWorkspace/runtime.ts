import * as THREE from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {Engine} from '../core/engine';
import {latLonToVec3,vec3ToLatLon} from '../geo/projection';
import {visualStylePass,setStyle} from './styles.ts';
import {KINDS,STYLES,EARTH_M,rad,wrap,xyz,validateProjection,validateView,validateAnnotation,validateBundle,encodeView,decodeView,
  sampleAt,contactsNear,observedTrail,weatherAt,satellitePasses,localSearch,parseCommand,
  type Projection,type ProjectionBinding,type Contact,type Kind,type ViewState,type Annotation,type SceneBundle,type Point} from './model.ts';
import modelManifest from '../../scene-models.json';
export type SceneSurface={engine:Engine;setCameraOverride:(enabled:boolean)=>void};
export type TerrainBinding={id:string;datum:'WGS84-ellipsoid';mesh:THREE.Object3D;sampleHeightM:(lat:number,lon:number)=>number|null};
const COLOURS:Record<Kind,number>={aircraft:0x6ee7d0,vessel:0x67c8ff,fire:0xff8850,quake:0xffcf67,satellite:0xe2b7ff,datacenter:0x68c8d4,dam:0x98bcae,camera:0xd0e1eb,alpr:0xe29aad};
const el=<K extends keyof HTMLElementTagNameMap>(name:K,text='')=>{const e=document.createElement(name);e.textContent=text;return e;};
function disposeObject(object:THREE.Object3D){object.traverse(o=>{const m=o as THREE.Mesh;m.geometry?.dispose();const materials=Array.isArray(m.material)?m.material:[m.material];for(const mat of materials){if(mat){for(const value of Object.values(mat))if(value instanceof THREE.Texture)value.dispose();mat.dispose();}}});}
export class SceneWorkspace {
  readonly projection:Projection;
  readonly root:HTMLElement;
  readonly annotations:Annotation[]=[];
  readonly moves:SceneBundle['moves']=[];
  readonly modelStatus=new Map<string,string>();
  state:ViewState;
  playing=false;
  drawing:{kind:Annotation['kind'];label:string;points:[number,number][]}|null=null;
  status='Ready — read-only synthetic projection.';
  changed:()=>void=()=>{};
  private surface:SceneSurface;
  private controls:OrbitControls;
  private layer=new THREE.Group();
  private trails=new THREE.Group();
  private annotationsLayer=new THREE.Group();
  private weatherLayer=new THREE.Group();
  private coverageLayer=new THREE.Group();
  private sprites=new Map<string,THREE.Sprite>();
  private models=new Map<string,THREE.Group>();
  private prototypes=new Map<string,THREE.Group>();
  private projected=new Map<string,{x:number;y:number;visible:boolean}>();
  private boxes=new Map<string,HTMLElement>();
  private labels:HTMLElement;
  private stylePass=visualStylePass();
  private removers:(()=>void)[]=[];
  private context:ViewState|null=null;
  private director:{from:ViewState;index:number;elapsed:number}|null=null;
  private weatherId:string|null=null;
  private lastTrail=-Infinity;
  private lastPanel=0;
  private disposed=false;
  private terrain:TerrainBinding|null=null;
  private media=new Map<string,HTMLVideoElement>();
  private mediaScreen:THREE.Mesh|null=null;
  private recorder:MediaRecorder|null=null;
  private pinching=false;
  private pointerStart:{x:number;y:number}|null=null;

  constructor(surface:SceneSurface,projection:unknown,binding:ProjectionBinding,root:HTMLElement){
    this.surface=surface;this.projection=validateProjection(projection,binding);this.root=root;
    const first=this.projection.records[0]?.samples[0]?.time??this.projection.generatedAt;
    this.state={schema:'gsv.view.v1',projectionRef:this.projection.id,position:[2.5,1.3,2.5],up:[0,1,0],playing:false,quaternion:[0,0,0,1],time:first,
      style:'normal',layers:[...KINDS],target:null,mode:'orbit',rangeM:1200,tilt:35,northUp:false,hud:true,boxes:true,weather:false,models:true};
    surface.setCameraOverride(true);
    const {camera,canvas,scene}=surface.engine;
    this.controls=new OrbitControls(camera,canvas);this.controls.enableDamping=true;this.controls.minDistance=1.00001;this.controls.maxDistance=12;
    this.controls.enablePan=false;this.controls.rotateSpeed=.5;this.controls.zoomSpeed=.45;
    scene.add(this.layer,this.trails,this.annotationsLayer,this.weatherLayer,this.coverageLayer);
    const lighting=new THREE.Group();lighting.add(new THREE.HemisphereLight(0xffffff,0x668899,2.8));const sun=new THREE.DirectionalLight(0xffffff,3);sun.position.set(3,5,4);lighting.add(sun);scene.add(lighting);this.removers.push(()=>scene.remove(lighting));
    this.labels=el('div');this.labels.className='sw-labels';root.append(this.labels);
    for(const r of this.projection.records){const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const c=canvas.getContext('2d')!;
      c.strokeStyle='#'+COLOURS[r.kind].toString(16).padStart(6,'0');c.fillStyle=c.strokeStyle;c.lineWidth=3;
      if(r.kind==='aircraft'){c.beginPath();c.moveTo(32,4);c.lineTo(38,26);c.lineTo(59,39);c.lineTo(38,35);c.lineTo(36,53);c.lineTo(45,59);c.lineTo(19,59);c.lineTo(28,53);c.lineTo(26,35);c.lineTo(5,39);c.lineTo(26,26);c.closePath();c.fill();}
      else{c.strokeRect(17,17,30,30);c.font='bold 20px monospace';c.textAlign='center';c.fillText(r.kind[0].toUpperCase(),32,39);}
      const texture=new THREE.CanvasTexture(canvas),sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:true,depthWrite:false}));sprite.userData.id=r.id;this.sprites.set(r.id,sprite);this.layer.add(sprite);
      const box=el('div',r.name);box.className='sw-contact-box';box.hidden=true;box.dataset.contact=r.id;this.boxes.set(r.id,box);this.labels.append(box);
    }
    const listen=(target:EventTarget,name:string,listener:EventListener,options:AddEventListenerOptions={})=>{target.addEventListener(name,listener,options);this.removers.push(()=>target.removeEventListener(name,listener,options));};
    listen(canvas,'pointerdown',((e:PointerEvent)=>{if(e.button===0)this.pointerStart={x:e.clientX,y:e.clientY};}) as EventListener,{capture:true});
    listen(window,'pointerup',((e:PointerEvent)=>{const p=this.pointerStart;this.pointerStart=null;if(!p||e.target!==canvas||Math.hypot(p.x-e.clientX,p.y-e.clientY)>5)return;
      const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
      if(this.drawing){this.addDrawingPoint(x,y,rect.width,rect.height);e.stopImmediatePropagation();return;}
      const near=[...this.projected.entries()].filter(([,p])=>p.visible).map(([id,p])=>({id,d:Math.hypot(x-p.x,y-p.y)})).filter(x=>x.d<22).sort((a,b)=>a.d-b.d)[0];
      if(near){this.track(near.id);e.stopImmediatePropagation();}
    }) as EventListener,{capture:true});
    listen(canvas,'wheel',((e:WheelEvent)=>{if(this.state.mode==='orbit')return;e.preventDefault();e.stopImmediatePropagation();this.state.rangeM=Math.max(20,Math.min(20000000,this.state.rangeM*Math.exp(e.deltaY*.001)));}) as EventListener,{capture:true,passive:false});
    this.removers.push(surface.engine.addViewPass(this.stylePass),surface.engine.onFrame((dt,elapsed)=>this.frame(dt,elapsed)));
    this.reset();this.status=`Ready — ${this.projection.mode} projection. No live acquisition.`;void this.loadModels();
  }
  private async loadModels(){
    const loader=new GLTFLoader();
    for(const entry of modelManifest.models){
      this.modelStatus.set(entry.id,'loading');
      try{const gltf=await loader.loadAsync(`./models/${entry.file}`);if(this.disposed){disposeObject(gltf.scene);return;}
        this.prototypes.set(entry.id,gltf.scene);this.modelStatus.set(entry.id,'ready');
        for(const r of this.projection.records.filter(r=>r.model===entry.id)){const m=gltf.scene.clone(true);m.scale.setScalar(1/EARTH_M);this.models.set(r.id,m);this.layer.add(m);}
      }catch{this.modelStatus.set(entry.id,'not installed — glyph fallback');}
      this.changed();
    }
  }
  get current():Contact|undefined{return this.projection.records.find(r=>r.id===this.state.target);}
  get fps():number{return Math.round(this.surface.engine.fps);}
  get terrainStatus():string{return this.terrain?`terrain ${this.terrain.id}`:'spherical Earth fallback — no elevation data';}
  get timeRange():[number,number]{const starts=this.projection.records.map(r=>r.samples[0].time),ends=this.projection.records.map(r=>r.samples.at(-1)!.time);return starts.length?[Math.min(...starts),Math.max(...ends)]:[this.projection.generatedAt,this.projection.generatedAt+1];}
  capture():ViewState {const c=this.surface.engine.camera;return validateView({...this.state,position:c.position.toArray(),up:c.up.toArray(),playing:this.playing,quaternion:c.quaternion.toArray()});}
  apply(raw:unknown):void {const state=validateView(raw);if(state.projectionRef!==this.projection.id)throw new Error('PROJECTION_NOT_LOADED');
    if(state.target!==null&&!this.projection.records.some(r=>r.id===state.target))throw new Error('TARGET_NOT_LOADED');
    if(state.mode==='cockpit'&&this.projection.records.find(r=>r.id===state.target)?.kind!=='aircraft')throw new Error('COCKPIT_REQUIRES_AIRCRAFT');
    this.state=state;this.playing=state.playing;const c=this.surface.engine.camera;c.position.fromArray(state.position);c.up.fromArray(state.up);c.quaternion.fromArray(state.quaternion);this.controls.target.set(0,0,0);
    this.controls.enabled=state.mode==='orbit';setStyle(this.stylePass,state.style);this.weatherId=null;this.lastTrail=-Infinity;this.changed();}
  track(id:string,mode:'track'|'cockpit'='track'):void {const r=this.projection.records.find(r=>r.id===id);if(!r)throw new Error('TARGET_NOT_LOADED');if(mode==='cockpit'&&r.kind!=='aircraft')throw new Error('COCKPIT_REQUIRES_AIRCRAFT');
    this.director=null;this.state.target=id;this.state.mode=mode;this.controls.enabled=false;this.lastTrail=-Infinity;this.status=`${r.name} · ${r.provenance.source}`;this.changed();}
  reset():void {this.lastTrail=-Infinity;this.director=null;this.context=null;this.state.target=null;this.state.mode='orbit';this.controls.enabled=true;this.controls.target.set(0,0,0);
    this.surface.engine.camera.position.copy(latLonToVec3(35,-65,3));this.surface.engine.camera.up.set(0,1,0);this.surface.engine.camera.lookAt(0,0,0);this.changed();}
  find(query:string):void {const parts=query.split(/ and select (?:the )?nearest airborne aircraft/i);const loc=localSearch(parts[0]);
    if(!loc){const match=this.projection.records.find(r=>r.id===query||r.name.toLowerCase().includes(query.toLowerCase()));if(match){this.track(match.id);return;}throw new Error('NOT_IN_LOCAL_CATALOG');}
    this.state.mode='orbit';this.state.target=null;this.controls.enabled=true;this.surface.engine.camera.position.copy(latLonToVec3(loc.lat,loc.lon,1.035));this.surface.engine.camera.lookAt(0,0,0);
    if(parts.length>1)this.nearestAirborne(loc);this.changed();}
  nearestAirborne(anchor?:{lat:number;lon:number}):void {const ll=anchor??vec3ToLatLon(this.surface.engine.camera.position);const p={...ll,altitudeM:0,time:this.state.time,heading:0};
    const near=contactsNear(this.projection.records.filter(r=>r.kind==='aircraft'&&r.phase==='airborne'),p,this.state.time,250)[0];if(!near)throw new Error('NO_AIRCRAFT_WITHIN_250_KM');this.track(near.record.id);}
  roster(){const p=this.current?sampleAt(this.current,this.state.time)?.point:null;return p?contactsNear(this.projection.records,p,this.state.time,250):[];}
  next():void {const rows=this.roster().filter(x=>x.record.kind==='aircraft').sort((a,b)=>a.record.id.localeCompare(b.record.id));if(!rows.length)throw new Error('NO_AIRCRAFT_WITHIN_250_KM');const idx=rows.findIndex(x=>x.record.id===this.state.target);this.track(rows[(idx+1)%rows.length].record.id,this.state.mode==='cockpit'?'cockpit':'track');}
  toggleContext():void {if(this.context){const prior=this.context;this.context=null;this.apply(prior);}else{this.context=this.capture();this.lastTrail=-Infinity;this.state.layers=[...KINDS];this.state.mode='orbit';this.state.target=null;this.controls.enabled=true;this.surface.engine.camera.position.copy(latLonToVec3(25,-40,3.5));this.surface.engine.camera.lookAt(0,0,0);}this.changed();}
  setStyle(style:ViewState['style']){if(!STYLES.includes(style))throw new Error('INVALID_STYLE');this.state.style=style;setStyle(this.stylePass,style);this.changed();}
  setTime(time:number){const [a,b]=this.timeRange;if(!Number.isFinite(time)||time<a||time>b)throw new Error('OUTSIDE_PROJECTION_TIME');this.state.time=time;this.lastTrail=-Infinity;this.changed();}
  share():string {if(this.projection.mode!=='synthetic')throw new Error('RELEASED_SHARE_REQUIRES_PUBLICATION_POLICY');return location.href.split('#')[0]+encodeView(this.capture());}
  restoreHash(hash:string){this.apply(decodeView(hash));this.status='View restored; contact resolved only in the loaded projection.';}
  exportScene():string {return JSON.stringify({schema:'gsv.scene.v1',title:'GSV authored scene',projectionRef:this.projection.id,view:this.capture(),annotations:this.annotations,moves:this.moves} satisfies SceneBundle,null,2);}
  previewScene(text:string):SceneBundle {const b=validateBundle(text);if(b.projectionRef!==this.projection.id)throw new Error('PROJECTION_NOT_LOADED');for(const v of [b.view,...b.moves.map(m=>m.view)]){const r=this.projection.records.find(r=>r.id===v.target);if(v.target!==null&&!r)throw new Error('TARGET_NOT_LOADED');if(v.mode==='cockpit'&&r?.kind!=='aircraft')throw new Error('COCKPIT_REQUIRES_AIRCRAFT');}return b;}
  applyScene(text:string):void {const b=this.previewScene(text);this.apply(b.view);this.annotations.splice(0,this.annotations.length,...b.annotations);this.moves.splice(0,this.moves.length,...b.moves);this.renderAnnotations();this.changed();}
  addAnchor(durationMs=4000){if(this.moves.length>=64)throw new Error('DIRECTOR_LIMIT');this.moves.push({durationMs,view:this.capture()});this.changed();}
  playDirector(){if(!this.moves.length)throw new Error('NO_DIRECTOR_ANCHORS');this.playing=false;this.controls.enabled=false;this.director={from:this.capture(),index:0,elapsed:0};this.state.mode='orbit';this.changed();}
  beginDrawing(kind:Annotation['kind'],label:string){if(!label.trim()||label.length>80)throw new Error('INVALID_LABEL');this.drawing={kind,label,points:[]};this.status=`Click the globe to add ${kind} vertices; Finish commits a local draft only.`;this.changed();}
  addVertex(lon:number,lat:number){if(!this.drawing)throw new Error('NO_ACTIVE_DRAWING');if(!Number.isFinite(lon)||!Number.isFinite(lat)||lon<-180||lon>180||lat<-90||lat>90||this.drawing.points.length>=128)throw new Error('INVALID_VERTEX');this.drawing.points.push([lon,lat]);if(this.drawing.kind==='mark')this.finishDrawing();else this.changed();}
  private addDrawingPoint(x:number,y:number,w:number,h:number){const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2(x/w*2-1,1-y/h*2),this.surface.engine.camera);const hit=ray.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(),1),new THREE.Vector3());if(!hit){this.status='No globe intersection.';return;}const p=vec3ToLatLon(hit);this.addVertex(p.lon,p.lat);}
  finishDrawing(){if(!this.drawing)throw new Error('NO_ACTIVE_DRAWING');if(this.annotations.length>=100)throw new Error('ANNOTATION_LIMIT');
    const a=validateAnnotation({id:`draft:${crypto.randomUUID()}`,kind:this.drawing.kind,label:this.drawing.label,points:this.drawing.points,role:'user-authored-draft'});
    this.annotations.push(a);this.drawing=null;this.renderAnnotations();this.status='Local draft geometry added. No industrial state or evidence was written.';this.changed();}
  private renderAnnotations(){disposeObject(this.annotationsLayer);this.annotationsLayer.clear();
    for(const a of this.annotations){const pts=a.points.map(([lon,lat])=>latLonToVec3(lat,lon,1.00004));
      if(a.kind==='mark'){const m=new THREE.Mesh(new THREE.SphereGeometry(.0002,8,6),new THREE.MeshBasicMaterial({color:0xffce7a}));m.position.copy(pts[0]);this.annotationsLayer.add(m);}
      else{const path=a.kind==='boundary'?[...pts,pts[0]]:pts;const g=new THREE.BufferGeometry().setFromPoints(path);this.annotationsLayer.add(new THREE.Line(g,new THREE.LineBasicMaterial({color:0xffce7a,transparent:true,opacity:.9})));
        if(a.kind==='boundary'){const origin=a.points[0][0];const contour=a.points.map(([x,y])=>new THREE.Vector2(wrap(x-origin),y));const faces=THREE.ShapeUtils.triangulateShape(contour,[]);const geom=new THREE.BufferGeometry().setFromPoints(pts);geom.setIndex(faces.flat());geom.computeVertexNormals();this.annotationsLayer.add(new THREE.Mesh(geom,new THREE.MeshBasicMaterial({color:0xffbc62,transparent:true,opacity:.18,side:THREE.DoubleSide,depthWrite:false})));}}
    }
  }
  /** Trusted renderer adapter only. Scene files cannot load terrain code or URLs. */
  bindTerrain(binding:TerrainBinding):void {if(binding.datum!=='WGS84-ellipsoid')throw new Error('TERRAIN_DATUM_UNSUPPORTED');if(this.terrain)this.surface.engine.scene.remove(this.terrain.mesh);this.terrain=binding;this.surface.engine.scene.add(binding.mesh);}
  /** Provider-owned video element, already authorized/loaded; no URL-based auto-fetch. */
  bindCameraMedia(id:string,video:HTMLVideoElement){if(this.projection.records.find(r=>r.id===id)?.kind!=='camera')throw new Error('CAMERA_NOT_LOADED');this.media.set(id,video);}
  nearestCamera():Contact|null {const r=this.current,s=r?sampleAt(r,this.state.time):null;if(!s)return null;return contactsNear(this.projection.records.filter(x=>x.kind==='camera'&&this.media.has(x.id)),s.point,this.state.time,250)[0]?.record??null;}
  openCamera(){const r=this.current?.kind==='camera'?this.current:this.nearestCamera();if(!r||!this.media.has(r.id))throw new Error('NO_AUTHORIZED_CAMERA_MEDIA');const video=this.media.get(r.id)!;
    if(video.readyState<2)throw new Error('CAMERA_MEDIA_NOT_READY');const p=sampleAt(r,this.state.time)?.point;if(!p)throw new Error('CAMERA_POSITION_UNAVAILABLE');
    if(this.mediaScreen){this.layer.remove(this.mediaScreen);disposeObject(this.mediaScreen);}
    const material=new THREE.MeshBasicMaterial({map:new THREE.VideoTexture(video),side:THREE.DoubleSide});const quad=new THREE.Mesh(new THREE.PlaneGeometry(300/EARTH_M,180/EARTH_M),material);quad.position.fromArray(xyz({...p,altitudeM:Math.max(p.altitudeM,120)}));quad.lookAt(new THREE.Vector3().copy(quad.position).multiplyScalar(2));this.layer.add(quad);this.mediaScreen=quad;this.track(r.id);this.status='Authorized video on a scene plane; not a terrain-calibrated projection.';}
  showCoverage(){disposeObject(this.coverageLayer);this.coverageLayer.clear();const r=this.current,c=r?.camera,p=r?sampleAt(r,this.state.time)?.point:null;if(!c||!p)throw new Error('CAMERA_CALIBRATION_UNAVAILABLE');
    const vertices=[latLonToVec3(p.lat,p.lon,1+p.altitudeM/EARTH_M)];
    for(let i=0;i<=20;i++){const angle=rad(c.heading-c.fovDeg/2+c.fovDeg*i/20),d=c.rangeM/EARTH_M;vertices.push(latLonToVec3(p.lat+Math.cos(angle)*d*180/Math.PI,p.lon+Math.sin(angle)*d*180/Math.PI/Math.max(.01,Math.cos(rad(p.lat))),1.00001));}
    vertices.push(vertices[0]);this.coverageLayer.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(vertices),new THREE.LineBasicMaterial({color:0x9bdbe8})));this.status='Calibrated angular/range envelope only — terrain occlusion is not evaluated.';this.changed();}
  passReport():string {const r=this.current;if(r?.kind!=='satellite')throw new Error('SELECT_SATELLITE');const ll=vec3ToLatLon(this.surface.engine.camera.position);const result=satellitePasses(r,{...ll,altitudeM:0},this.state.time);
    return result.length?result.slice(0,3).map(p=>`Rise ${p.rise===null?'outside sample window':new Date(p.rise).toISOString()} · peak ${new Date(p.peak).toISOString()} (${p.maxElevationDeg.toFixed(1)}°) · set ${p.set===null?'outside sample window':new Date(p.set).toISOString()} · optical visibility unknown · sample gap ${p.maxSampleGapMs/1000}s`).join('\n'):'No pass in the loaded ephemeris window. Not a forecast beyond that window.';}
  execute(input:string){const cmd=parseCommand(input);if(!cmd)throw new Error('COMMAND_NOT_SUPPORTED');switch(cmd.verb){
    case 'reset':this.reset();break;case 'cockpit':if(!this.current)throw new Error('SELECT_AIRCRAFT');this.track(this.current.id,'cockpit');break;
    case 'next':this.next();break;case 'north':this.state.northUp=!this.state.northUp;break;case 'tilt':this.state.tilt=this.state.tilt===0?35:0;break;
    case 'context':this.toggleContext();break;case 'style':this.setStyle(cmd.style);break;case 'find':this.find(cmd.query);break;
    case 'nearest':this.nearestAirborne();break;case 'draw':this.beginDrawing(cmd.kind,cmd.label);break;case 'finish':this.finishDrawing();break;
    case 'vertex':this.addVertex(cmd.lon,cmd.lat);break;
    case 'count':{const rows=this.projection.records.filter(r=>r.kind===cmd.kind),held=rows.filter(r=>sampleAt(r,this.state.time)?.state==='held').length;this.status=`${rows.length} loaded ${cmd.kind} records; ${held} held. ${this.projection.mode} projection, not a complete real-world census.`;break;}
    case 'passes':this.status=this.passReport();break;
  }this.changed();return this.status;}
  recordVideo(){if(this.recorder){this.recorder.stop();return;}const canvas=this.surface.engine.canvas;if(!canvas.captureStream||typeof MediaRecorder==='undefined')throw new Error('RECORDING_UNSUPPORTED');
    const type=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));if(!type)throw new Error('RECORDING_UNSUPPORTED');
    const stream=canvas.captureStream(30),recorder=new MediaRecorder(stream,{mimeType:type}),chunks:BlobPart[]=[];this.recorder=recorder;
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());this.recorder=null;if(!this.disposed){download(new Blob(chunks,{type}), 'gsv-scene.webm');this.status='Scene video saved; rendered RGB, not sensor imagery.';this.changed();}};
    recorder.start();this.status='Recording canvas only. Press Record again to stop.';this.changed();}
  private updateTracking(){const r=this.current,s=r?sampleAt(r,this.state.time):null;if(!r||!s||s.state==='unavailable'){this.status='Target unavailable at this time — no extrapolated position.';return;}
    const p=s.point,up=latLonToVec3(p.lat,p.lon),north=new THREE.Vector3(-Math.sin(rad(p.lat))*Math.cos(rad(p.lon)),Math.cos(rad(p.lat)),Math.sin(rad(p.lat))*Math.sin(rad(p.lon))),east=new THREE.Vector3(-Math.sin(rad(p.lon)),0,-Math.cos(rad(p.lon)));
    const heading=this.state.northUp?0:rad(p.heading),forward=north.clone().multiplyScalar(Math.cos(heading)).addScaledVector(east,Math.sin(heading));
    const reported=latLonToVec3(p.lat,p.lon,1+p.altitudeM/EARTH_M),height=this.terrain?.sampleHeightM(p.lat,p.lon);
    const ground=height!==null&&height!==undefined&&Number.isFinite(height)?height:0;const target=reported.clone();if(r.phase==='ground')target.setLength(1+Math.max(p.altitudeM,ground+2)/EARTH_M);
    const c=this.surface.engine.camera;
    if(this.state.mode==='cockpit'){c.position.copy(target).addScaledVector(up,4/EARTH_M).addScaledVector(forward,12/EARTH_M);c.position.setLength(Math.max(c.position.length(),1+(ground+6)/EARTH_M));c.up.copy(up);c.lookAt(c.position.clone().addScaledVector(forward,.002).addScaledVector(up,-.00008));}
    else{const tilt=rad(this.state.tilt),d=this.state.rangeM/EARTH_M;c.position.copy(target).addScaledVector(up,Math.cos(tilt)*d).addScaledVector(forward,-Math.sin(tilt)*d);c.position.setLength(Math.max(c.position.length(),1+(ground+6)/EARTH_M));c.up.copy(north);c.lookAt(target);}
    c.near=Math.max(.0000001,Math.min(.01,(c.position.length()-1)*.05));c.updateProjectionMatrix();
  }
  private frame(dt:number,elapsed:number){if(this.disposed)return;
    if(this.playing){const [a,b]=this.timeRange;this.state.time=Math.min(b,this.state.time+dt*1000);if(this.state.time===b)this.playing=false;void a;}
    if(this.director){const d=this.director,m=this.moves[d.index];d.elapsed+=dt*1000;const u=Math.min(1,d.elapsed/m.durationMs),k=u*u*(3-2*u),c=this.surface.engine.camera;
      const a=new THREE.Vector3().fromArray(d.from.position),b=new THREE.Vector3().fromArray(m.view.position),q=new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(),b.clone().normalize());
      c.position.copy(a).normalize().applyQuaternion(new THREE.Quaternion().slerp(q,k)).multiplyScalar(THREE.MathUtils.lerp(a.length(),b.length(),k));c.quaternion.fromArray(d.from.quaternion).slerp(new THREE.Quaternion().fromArray(m.view.quaternion),k);
      if(u===1){this.apply(m.view);if(d.index+1<this.moves.length){this.director={from:this.capture(),index:d.index+1,elapsed:0};this.controls.enabled=false;}else this.director=null;}
    }else if(this.state.mode==='orbit'){this.controls.update();this.surface.engine.camera.near=Math.max(1e-7,Math.min(.01,(this.surface.engine.camera.position.length()-1)*.05));this.surface.engine.camera.updateProjectionMatrix();}
    else this.updateTracking();
    this.stylePass.uniforms.time.value=elapsed;
    const camera=this.surface.engine.camera,rect=this.surface.engine.canvas.getBoundingClientRect();camera.updateMatrixWorld();
    for(const r of this.projection.records){const s=sampleAt(r,this.state.time),sprite=this.sprites.get(r.id)!,model=this.models.get(r.id);const active=!!s&&s.state!=='unavailable'&&this.state.layers.includes(r.kind);
      sprite.visible=active;if(model)model.visible=false;const box=this.boxes.get(r.id)!;
      if(!s||!active){box.hidden=true;this.projected.set(r.id,{x:0,y:0,visible:false});continue;}
      const p=new THREE.Vector3().fromArray(xyz(s.point)),distance=camera.position.distanceTo(p);sprite.position.copy(p);sprite.scale.setScalar(Math.max(.000001,distance*.018));
      if(model&&this.state.models&&distance<30000/EARTH_M&&!(this.state.mode==='cockpit'&&this.state.target===r.id)){
        const up=p.clone().normalize(),east=new THREE.Vector3(-Math.sin(rad(s.point.lon)),0,-Math.cos(rad(s.point.lon))),north=new THREE.Vector3().crossVectors(up,east),forward=north.multiplyScalar(Math.cos(rad(s.point.heading))).addScaledVector(east,Math.sin(rad(s.point.heading)));
        const x=forward.negate(),z=new THREE.Vector3().crossVectors(x,up);model.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x,up,z));model.position.copy(p);model.visible=true;sprite.visible=false;
      }
      if(this.state.mode==='cockpit'&&this.state.target===r.id)sprite.visible=false;
      const v=p.clone().project(camera),ray=new THREE.Ray(camera.position,p.clone().sub(camera.position).normalize());const earthHit=ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(),1),new THREE.Vector3());
      const visible=v.z>-1&&v.z<1&&Math.abs(v.x)<=1&&Math.abs(v.y)<=1&&(!earthHit||camera.position.distanceTo(earthHit)>=distance-1e-6);
      const x=(v.x+1)*rect.width/2,y=(1-v.y)*rect.height/2;this.projected.set(r.id,{x,y,visible});box.hidden=!(visible&&this.state.boxes&&this.state.hud);box.style.transform=`translate(${x}px,${y}px)`;box.dataset.selected=String(this.state.target===r.id);
    }
    if(this.state.time-this.lastTrail>=500||this.state.time<this.lastTrail){this.lastTrail=this.state.time;disposeObject(this.trails);this.trails.clear();const r=this.current;if(r){
      const samples=r.kind==='satellite'?r.samples.map(point=>({point,alpha:.5})):observedTrail(r,this.state.time);
      const vertices:number[]=[],colors:number[]=[],color=new THREE.Color(COLOURS[r.kind]);
      for(let i=1;i<samples.length;i++){if(samples[i].point.time-samples[i-1].point.time>120000)continue;for(const s of [samples[i-1],samples[i]]){vertices.push(...xyz(s.point));colors.push(color.r,color.g,color.b,s.alpha);}}
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,4));this.trails.add(new THREE.LineSegments(g,new THREE.LineBasicMaterial({vertexColors:true,transparent:true,depthWrite:false})));}}
    const weather=this.state.weather?weatherAt(this.projection.weather,this.state.time):null;
    if((weather?.id??null)!==this.weatherId){this.weatherId=weather?.id??null;disposeObject(this.weatherLayer);this.weatherLayer.clear();if(weather)for(const cell of weather.cells){
      const p=latLonToVec3(cell.lat,cell.lon,1.0007),up=p.clone().normalize(),east=new THREE.Vector3(-Math.sin(rad(cell.lon)),0,-Math.cos(rad(cell.lon))),north=new THREE.Vector3().crossVectors(up,east),wind=east.multiplyScalar(cell.uMps).addScaledVector(north,cell.vMps),speed=wind.length();
      if(speed>0)this.weatherLayer.add(new THREE.ArrowHelper(wind.normalize(),p,Math.min(.003,speed*.00007),0x9de0f5,.0004,.0002));
      if(cell.cloudFraction>0){const cloud=new THREE.Mesh(new THREE.SphereGeometry(.0013,8,6),new THREE.MeshBasicMaterial({color:0xecf2fa,transparent:true,opacity:cell.cloudFraction*.35,depthWrite:false}));cloud.position.copy(p);cloud.scale.y=.2;this.weatherLayer.add(cloud);}
      if(cell.radarDbz!==null){const radar=new THREE.Mesh(new THREE.SphereGeometry(.0008,6,4),new THREE.MeshBasicMaterial({color:cell.radarDbz>40?0xffc657:0x48af95,transparent:true,opacity:.35,depthWrite:false}));radar.position.copy(p);this.weatherLayer.add(radar);}
      if(cell.lightning){const flash=new THREE.Mesh(new THREE.SphereGeometry(.00025,6,4),new THREE.MeshBasicMaterial({color:0xffffff}));flash.position.copy(p);this.weatherLayer.add(flash);}
    }}
    if(elapsed-this.lastPanel>.4){this.lastPanel=elapsed;this.changed();}
  }
  dispose(){if(this.disposed)return;this.disposed=true;this.recorder?.stop();this.removers.forEach(f=>f());this.controls.dispose();this.surface.setCameraOverride(false);this.labels.remove();
    for(const g of [this.trails,this.annotationsLayer,this.weatherLayer,this.coverageLayer]){this.surface.engine.scene.remove(g);disposeObject(g);}
    this.surface.engine.scene.remove(this.layer);for(const s of this.sprites.values())disposeObject(s);for(const p of this.prototypes.values())disposeObject(p);if(this.mediaScreen)disposeObject(this.mediaScreen);this.stylePass.dispose();if(this.terrain)this.surface.engine.scene.remove(this.terrain.mesh);this.changed=()=>{};
  }
}
export function download(blob:Blob,name:string){const link=document.createElement('a'),url=URL.createObjectURL(blob);link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
