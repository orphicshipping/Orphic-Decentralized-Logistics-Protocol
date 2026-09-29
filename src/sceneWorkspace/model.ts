/** Read-only display projections and local scene drafts. No acquisition or admission. */
export const KINDS = ['aircraft','vessel','fire','quake','satellite','datacenter','dam','camera','alpr'] as const;
export type Kind = typeof KINDS[number];
export const STYLES = ['normal','crt','nvg','ironbow','noir','snow','blueprint'] as const;
export type Style = typeof STYLES[number];
export type Vec3 = [number, number, number];
export type Point = { lat: number; lon: number; altitudeM: number; time: number; heading: number };
export type Contact = {
  id: string; name: string; kind: Kind; model: 'b789'|'atr72'|'citation2'|'bell206'|'mq9'|null;
  phase: 'airborne'|'ground'|'surface'|'orbital';
  provenance: { source: string; evidenceRef: string; observedAt: number; expiresAt: number };
  samples: Point[];
  /** Calibrated FOV metadata, never a claim of visibility through terrain. */
  camera: { heading: number; fovDeg: number; rangeM: number; calibrationRef: string } | null;
};
export type WeatherFrame = {
  id: string; source: string; model: 'synthetic'|'GFS'|'ECMWF'|'observed'; issuedAt: number; validAt: number;
  cells: { lat: number; lon: number; uMps: number; vMps: number; cloudFraction: number; radarDbz: number|null; lightning: boolean }[];
};
export type Projection = {
  schema: 'gsv.contacts.v1'; id: string; mode: 'synthetic'|'released'; generatedAt: number;
  coordinateBasis: 'geographic-degrees'; altitudeDatum: 'WGS84-ellipsoid'|'synthetic-display';
  records: Contact[]; weather: WeatherFrame[];
};
/** Operator-supplied authority, not a field accepted from a scene file or URL. */
export type ProjectionBinding = {
  projectionId: string; mode: Projection['mode']; sourceIds: readonly string[];
  authorizationRef: string; subjectClass: 'industrial';
};
export type Annotation = { id: string; kind: 'mark'|'route'|'boundary'; label: string; points: [number,number][]; role: 'user-authored-draft' };
export type ViewState = {
  schema: 'gsv.view.v1'; projectionRef: string; position: Vec3; up: Vec3; playing: boolean; quaternion: [number,number,number,number];
  time: number; style: Style; layers: Kind[]; target: string|null; mode: 'orbit'|'track'|'cockpit';
  rangeM: number; tilt: number; northUp: boolean; hud: boolean; boxes: boolean; weather: boolean; models: boolean;
};
export type SceneBundle = { schema: 'gsv.scene.v1'; title: string; projectionRef: string; view: ViewState;
  annotations: Annotation[]; moves: { durationMs: number; view: ViewState }[] };
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const text = (x: unknown, n=120): x is string => typeof x === 'string' && x.length > 0 && x.length <= n && !/[\x00-\x1f]/.test(x);
const ref = (x: unknown): x is string => text(x,160) && /^[a-zA-Z0-9][a-zA-Z0-9:_.\/-]*$/.test(x);
const num = (x: unknown, lo: number, hi: number): x is number => finite(x) && x >= lo && x <= hi;
const has = (x: unknown, list: readonly string[]) => typeof x === 'string' && list.includes(x);
const exact = (x: Record<string,unknown>, keys: string[]) => Object.keys(x).length === keys.length && keys.every(k=>Object.hasOwn(x,k));
export function requireValue(ok: unknown, code='INVALID_PROJECTION'): asserts ok { if (!ok) throw new Error(code); }
export function validateProjection(raw: unknown, authority: ProjectionBinding): Projection {
  requireValue(object(raw) && exact(raw,['schema','id','mode','generatedAt','coordinateBasis','altitudeDatum','records','weather']));
  requireValue(raw.schema==='gsv.contacts.v1' && has(raw.mode,['synthetic','released']) && ref(raw.id) && raw.id===authority.projectionId && raw.mode===authority.mode &&
    authority.subjectClass==='industrial' && ref(authority.authorizationRef), 'BINDING_MISMATCH');
  requireValue(num(raw.generatedAt,0,8640000000000000) && Array.isArray(raw.records) && raw.records.length<=2000 && Array.isArray(raw.weather) && raw.weather.length<=120);
  requireValue(raw.coordinateBasis==='geographic-degrees' && raw.altitudeDatum===(raw.mode==='synthetic'?'synthetic-display':'WGS84-ellipsoid'),'COORDINATE_BASIS_UNSUPPORTED');
  const ids = new Set<string>(); let sampleCount=0;
  for (const r of raw.records) {
    requireValue(object(r) && exact(r,['id','name','kind','model','phase','provenance','samples','camera']));
    requireValue(ref(r.id) && !ids.has(r.id) && text(r.name) && has(r.kind,KINDS) && has(r.phase,['airborne','ground','surface','orbital'])); ids.add(r.id);
    requireValue(r.model===null || (r.kind==='aircraft' && has(r.model,['b789','atr72','citation2','bell206','mq9'])));
    requireValue((r.kind==='aircraft' && has(r.phase,['airborne','ground'])) || (r.kind==='satellite' && r.phase==='orbital') || (!has(r.kind,['aircraft','satellite']) && r.phase==='surface'));
    const p=r.provenance;
    requireValue(object(p) && exact(p,['source','evidenceRef','observedAt','expiresAt']) && ref(p.source) && authority.sourceIds.includes(p.source) && ref(p.evidenceRef));
    requireValue(num(p.observedAt,0,raw.generatedAt) && num(p.expiresAt,p.observedAt,8640000000000000));
    requireValue(raw.mode==='synthetic' ? p.source==='synthetic:demo' : p.source!=='synthetic:demo','MODE_MISMATCH');
    requireValue(Array.isArray(r.samples) && r.samples.length>0 && r.samples.length<=1000);
    let last=-1;
    for(const s of r.samples) {
      requireValue(object(s) && exact(s,['lat','lon','altitudeM','time','heading']) && num(s.lat,-90,90) && num(s.lon,-180,180) && num(s.altitudeM,-500,50000000) && num(s.heading,0,360) && num(s.time,0,p.expiresAt) && s.time>last);
      last=s.time; sampleCount++;
    }
    requireValue(sampleCount<=100000);
    if (r.camera!==null) {
      const c=r.camera;
      requireValue(r.kind==='camera' && object(c) && exact(c,['heading','fovDeg','rangeM','calibrationRef']) && num(c.heading,0,360) && num(c.fovDeg,1,160) && num(c.rangeM,1,10000) && ref(c.calibrationRef));
    }
  }
  let previous=-1; const weatherIds=new Set<string>();
  for(const f of raw.weather) {
    requireValue(object(f) && exact(f,['id','source','model','issuedAt','validAt','cells']) && ref(f.id) && ref(f.source) && authority.sourceIds.includes(f.source) && has(f.model,['synthetic','GFS','ECMWF','observed']));
    requireValue(num(f.issuedAt,0,raw.generatedAt) && num(f.validAt,0,8640000000000000) && f.validAt>previous && (f.model!=='observed'||f.validAt<=f.issuedAt)); previous=f.validAt;requireValue(!weatherIds.has(f.id),'DUPLICATE_WEATHER_FRAME');weatherIds.add(f.id);
    requireValue(raw.mode==='synthetic' ? f.model==='synthetic' && f.source==='synthetic:demo' : f.model!=='synthetic' && f.source!=='synthetic:demo','MODE_MISMATCH');
    requireValue(Array.isArray(f.cells) && f.cells.length<=1000);
    for(const c of f.cells) requireValue(object(c) && exact(c,['lat','lon','uMps','vMps','cloudFraction','radarDbz','lightning']) && num(c.lat,-90,90) && num(c.lon,-180,180) && num(c.uMps,-200,200) && num(c.vMps,-200,200) && num(c.cloudFraction,0,1) && (c.radarDbz===null||num(c.radarDbz,-50,100)) && typeof c.lightning==='boolean');
  }
  return structuredClone(raw) as Projection;
}
export const EARTH_M=6371000;
export const rad=(n:number)=>n*Math.PI/180;
export const wrap=(n:number)=>((n+180)%360+360)%360-180;
export function distanceKm(a:Pick<Point,'lat'|'lon'>,b:Pick<Point,'lat'|'lon'>):number {
  const d= Math.sin(rad(b.lat-a.lat)/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(rad(wrap(b.lon-a.lon))/2)**2;
  return 2*EARTH_M/1000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,d))));
}
export function sampleAt(r:Contact,time:number): {point:Point;state:'sampled'|'interpolated'|'held'|'unavailable';ageMs:number}|null {
  if(time<r.samples[0].time) return null;
  let lo=0,hi=r.samples.length-1;
  while(lo<hi){const m=Math.ceil((lo+hi)/2);if(r.samples[m].time<=time)lo=m;else hi=m-1;}
  const a=r.samples[lo],b=r.samples[lo+1];
  if(time>r.provenance.expiresAt) return {point:{...a},state:'unavailable',ageMs:time-a.time};
  if(time===a.time) return {point:{...a},state:'sampled',ageMs:0};
  if(!b || b.time-a.time>120000) return {point:{...a},state:'held',ageMs:time-a.time};
  const u=(time-a.time)/(b.time-a.time);
  return {point:{lat:a.lat+(b.lat-a.lat)*u,lon:wrap(a.lon+wrap(b.lon-a.lon)*u),altitudeM:a.altitudeM+(b.altitudeM-a.altitudeM)*u,time,
    heading:(a.heading+wrap(b.heading-a.heading)*u+360)%360},state:'interpolated',ageMs:time-a.time};
}
export function contactsNear(records:Contact[],anchor:Point,time:number,radiusKm=250):{record:Contact;distanceKm:number;state:string}[] {
  requireValue(num(radiusKm,0,20000),'INVALID_RADIUS');
  return records.flatMap(record=>{const s=sampleAt(record,time);if(!s||s.state==='unavailable')return [];
    const d=distanceKm(anchor,s.point);return d<=radiusKm?[{record,distanceKm:d,state:s.state}]:[];})
    .sort((a,b)=>a.distanceKm-b.distanceKm||a.record.id.localeCompare(b.record.id));
}
export function observedTrail(r:Contact,time:number,windowMs=300000):{point:Point;alpha:number}[] {
  return r.samples.filter(s=>s.time<=time&&s.time>=time-windowMs).map(point=>({point:{...point},alpha:Math.max(0,1-(time-point.time)/windowMs)}));
}
export function xyz(p:Pick<Point,'lat'|'lon'|'altitudeM'>):Vec3 {
  const r=1+p.altitudeM/EARTH_M,c=Math.cos(rad(p.lat));return [r*c*Math.cos(rad(p.lon)),r*Math.sin(rad(p.lat)),-r*c*Math.sin(rad(p.lon))];
}
export function elevationDeg(observer:Pick<Point,'lat'|'lon'|'altitudeM'>,target:Point):number {
  const a=xyz(observer),b=xyz(target),d=b.map((v,i)=>v-a[i]);
  return Math.asin(Math.max(-1,Math.min(1,d.reduce((s,v,i)=>s+v*a[i],0)/(Math.hypot(...d)*Math.hypot(...a)))))*180/Math.PI;
}
/** Geometric pass interpolation over supplied ephemeris. Not orbit propagation. */
export function satellitePasses(contact:Contact,observer:Pick<Point,'lat'|'lon'|'altitudeM'>,after:number):{
  rise:number|null;peak:number;set:number|null;maxElevationDeg:number;opticalVisibility:'unknown';maxSampleGapMs:number
}[] {
  requireValue(contact.kind==='satellite','NOT_SATELLITE');
  const out:ReturnType<typeof satellitePasses>=[];let active:ReturnType<typeof satellitePasses>[number]|null=null;
  const samples=contact.samples;
  for(let i=0;i<samples.length;i++){
    const b=samples[i], eb=elevationDeg(observer,b), a=samples[i-1], ea=a?elevationDeg(observer,a):-90;
    const gap=a?b.time-a.time:0,connected=!!a&&gap<=120000;
    if(active && !connected){if(active.peak>=after)out.push(active);active=null;}
    if(eb>=0&&!active){const rise=connected&&ea<0?a.time+gap*(-ea)/(eb-ea):null;active={rise,peak:b.time,set:null,maxElevationDeg:eb,opticalVisibility:'unknown',maxSampleGapMs:connected?gap:0};}
    if(active){active.maxSampleGapMs=Math.max(active.maxSampleGapMs,gap);
      if(eb>active.maxElevationDeg){active.maxElevationDeg=eb;active.peak=b.time;}
      if(eb<0&&connected){active.set=a.time+gap*ea/(ea-eb);if(active.set>=after)out.push(active);active=null;}}
  }
  if(active&&samples.at(-1)!.time>=after)out.push(active);
  return out;
}
export function weatherAt(frames:WeatherFrame[],time:number,maxAgeMs=3600000):WeatherFrame|null {
  const f=frames.filter(f=>f.validAt<=time).at(-1);return f&&time-f.validAt<=maxAgeMs?structuredClone(f):null;
}
export function validateAnnotation(raw:unknown):Annotation {
  requireValue(object(raw)&&exact(raw,['id','kind','label','points','role'])&&ref(raw.id)&&has(raw.kind,['mark','route','boundary'])&&text(raw.label,80)&&raw.role==='user-authored-draft','INVALID_ANNOTATION');
  requireValue(Array.isArray(raw.points)&&raw.points.length<=128 && raw.points.length>=(raw.kind==='mark'?1:raw.kind==='route'?2:3),'INVALID_ANNOTATION');
  requireValue(raw.kind!=='mark'||raw.points.length===1,'INVALID_ANNOTATION');
  for(const p of raw.points)requireValue(Array.isArray(p)&&p.length===2&&num(p[0],-180,180)&&num(p[1],-90,90),'INVALID_ANNOTATION');
  const pts=raw.points as [number,number][];
  requireValue(new Set(pts.map(p=>p.join(','))).size===pts.length,'DUPLICATE_VERTEX');
  if(raw.kind==='boundary'){
    const origin=pts[0][0], p=pts.map(([x,y])=>[wrap(x-origin),y]);
    requireValue(Math.max(...p.map(x=>x[0]))-Math.min(...p.map(x=>x[0]))<180,'BOUNDARY_TOO_WIDE');
    const cross=(a:number[],b:number[],c:number[])=> (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    let area=0;
    for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];area+=a[0]*b[1]-b[0]*a[1];
      for(let j=i+1;j<p.length;j++){if(j===i+1||(i===0&&j===p.length-1))continue;
        const c=p[j],d=p[(j+1)%p.length];
        const intersects=cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0 && Math.max(Math.min(a[0],b[0]),Math.min(c[0],d[0]))<=Math.min(Math.max(a[0],b[0]),Math.max(c[0],d[0]))&&Math.max(Math.min(a[1],b[1]),Math.min(c[1],d[1]))<=Math.min(Math.max(a[1],b[1]),Math.max(c[1],d[1]));
        requireValue(!intersects,'SELF_INTERSECTION');}}
    requireValue(Math.abs(area)>1e-10,'DEGENERATE_BOUNDARY');
  }
  return structuredClone(raw) as Annotation;
}
const viewKeys=['schema','projectionRef','position','up','playing','quaternion','time','style','layers','target','mode','rangeM','tilt','northUp','hud','boxes','weather','models'];
export function validateView(raw:unknown):ViewState {
  requireValue(object(raw)&&exact(raw,viewKeys)&&raw.schema==='gsv.view.v1'&&ref(raw.projectionRef),'INVALID_VIEW');
  requireValue(Array.isArray(raw.position)&&raw.position.length===3&&raw.position.every(finite)&&Math.hypot(...raw.position)>1&&Math.hypot(...raw.position)<=60,'INVALID_CAMERA');
  requireValue(Array.isArray(raw.up)&&raw.up.length===3&&raw.up.every(finite)&&Math.abs(Math.hypot(...raw.up)-1)<1e-5&&typeof raw.playing==='boolean','INVALID_CAMERA');
  requireValue(Array.isArray(raw.quaternion)&&raw.quaternion.length===4&&raw.quaternion.every(finite)&&Math.abs(Math.hypot(...raw.quaternion)-1)<1e-5,'INVALID_CAMERA');
  requireValue(num(raw.time,0,8640000000000000)&&has(raw.style,STYLES)&&Array.isArray(raw.layers)&&raw.layers.every(x=>has(x,KINDS))&&new Set(raw.layers).size===raw.layers.length,'INVALID_VIEW');
  requireValue((raw.target===null||ref(raw.target))&&has(raw.mode,['orbit','track','cockpit'])&&(raw.mode==='orbit'||raw.target!==null)&&num(raw.rangeM,10,20000000)&&num(raw.tilt,0,85),'INVALID_VIEW');
  for(const k of ['northUp','hud','boxes','weather','models'])requireValue(typeof raw[k]==='boolean','INVALID_VIEW');
  return structuredClone(raw) as ViewState;
}
export function encodeView(view:ViewState):string {
  const bytes=new TextEncoder().encode(JSON.stringify(validateView(view)));return '#scene='+btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function decodeView(hash:string):ViewState {
  requireValue(/^#scene=[A-Za-z0-9_-]{1,8192}$/.test(hash),'INVALID_SHARE');
  try{return validateView(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(hash.slice(7).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)))));}
  catch{throw new Error('INVALID_SHARE');}
}
export function validateBundle(textValue:string):SceneBundle {
  requireValue(new TextEncoder().encode(textValue).length<=1048576,'SCENE_TOO_LARGE');
  let r:unknown;try{r=JSON.parse(textValue);}catch{throw new Error('INVALID_SCENE');}
  requireValue(object(r)&&exact(r,['schema','title','projectionRef','view','annotations','moves'])&&r.schema==='gsv.scene.v1'&&text(r.title)&&ref(r.projectionRef),'INVALID_SCENE');
  const view=validateView(r.view);requireValue(view.projectionRef===r.projectionRef,'BINDING_MISMATCH');
  requireValue(Array.isArray(r.annotations)&&r.annotations.length<=100&&Array.isArray(r.moves)&&r.moves.length<=64,'INVALID_SCENE');
  const annotations=r.annotations.map(validateAnnotation);requireValue(new Set(annotations.map(a=>a.id)).size===annotations.length,'DUPLICATE_ANNOTATION');
  const moves=r.moves.map(m=>{requireValue(object(m)&&exact(m,['durationMs','view'])&&num(m.durationMs,100,120000),'INVALID_MOVE');const v=validateView(m.view);requireValue(v.projectionRef===r.projectionRef,'BINDING_MISMATCH');return {durationMs:m.durationMs,view:v};});
  return {schema:'gsv.scene.v1',title:r.title,projectionRef:r.projectionRef,view,annotations,moves};
}
export const LANDMARKS:Readonly<Record<string,{lat:number;lon:number}>>={toronto:{lat:43.65,lon:-79.38},lax:{lat:33.94,lon:-118.41},yyz:{lat:43.68,lon:-79.63},london:{lat:51.5,lon:-0.12},austin:{lat:30.27,lon:-97.74}};
export function localSearch(query:string):{lat:number;lon:number}|null {
  const q=query.trim().toLowerCase();if(Object.hasOwn(LANDMARKS,q))return {...LANDMARKS[q]};
  const m=/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(q);
  if(m&&num(Number(m[1]),-90,90)&&num(Number(m[2]),-180,180))return {lat:Number(m[1]),lon:Number(m[2])};return null;
}
export type Command={verb:'reset'|'cockpit'|'next'|'north'|'tilt'|'context'|'passes'|'nearest'}|{verb:'style';style:Style}|{verb:'find';query:string}|{verb:'count';kind:Kind}|{verb:'draw';kind:Annotation['kind'];label:string}|{verb:'finish'}|{verb:'vertex';lat:number;lon:number};
export function parseCommand(input:string):Command|null {
  const s=input.toLowerCase().trim().replace(/[.!?]+$/,'');
  const simple:Record<string,Command['verb']>={'reset globe':'reset','zoom out to a globe view':'reset','cockpit':'cockpit','next contact':'next','north up':'north','tilt':'tilt','global context':'context','satellite passes':'passes','select nearest airborne aircraft':'nearest','finish drawing':'finish'};
  if(Object.hasOwn(simple,s))return {verb:simple[s]} as Command;
  const style=STYLES.find(x=>s===`style ${x}`);if(style)return {verb:'style',style};
  const match=/^(?:find|take me to) (.{1,100})$/.exec(s);if(match)return {verb:'find',query:match[1]};
  const vertex=/^vertex (.+)$/.exec(s);if(vertex){const p=localSearch(vertex[1]);if(p&&vertex[1].includes(','))return {verb:'vertex',...p};}
  const c=/^count (aircraft|vessels|fires|quakes|satellites|datacenters|dams|cameras|alpr)$/.exec(s);
  if(c)return {verb:'count',kind:(c[1]==='aircraft'||c[1]==='alpr'?c[1]:c[1].slice(0,-1)) as Kind};
  const d=/^(mark|route|boundary) (.{1,80})$/.exec(input.trim());if(d)return {verb:'draw',kind:d[1] as Annotation['kind'],label:d[2]};
  return null;
}

export function annotationsGeoJSON(annotations:Annotation[]) {
  return {type:'FeatureCollection',features:annotations.map(raw=>{const a=validateAnnotation(raw);return {
    type:'Feature',id:a.id,properties:{label:a.label,role:a.role},geometry:a.kind==='mark'?{type:'Point',coordinates:a.points[0]}:
      a.kind==='route'?{type:'LineString',coordinates:a.points}:{type:'Polygon',coordinates:[[...a.points,a.points[0]]]}
  };})};
}
