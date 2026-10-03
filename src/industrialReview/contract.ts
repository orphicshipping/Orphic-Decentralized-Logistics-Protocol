import {parseDeliveryInspection,scopeRank,type DeliveryInspection,type VerificationScope} from './delivery.ts';
import type {ReviewProjection,WaterSample} from './types.ts';
export type {ReviewProjection,WaterSample};
const hash=(x:unknown):x is string=>typeof x==='string'&&/^sha256:[a-f0-9]{64}$/.test(x);
const obj=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const num=(x:unknown,lo:number,hi:number):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>=lo&&x<=hi;
const time=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
function requireValue(ok:unknown,code:string):asserts ok{if(!ok)throw new Error(code);}
function keys(x:unknown,names:string[]):asserts x is Record<string,any>{requireValue(obj(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k)),'INVALID_REVIEW_FIELDS');}
export function validateReview(raw:unknown):ReviewProjection{
  keys(raw,['schema','audience','status','canonicalAdmission','release','compiledAt','captureManifestDigest','esmReviewDigest','operation','executionId','verification','sources','station','water','terrain','nonclaims']);
  requireValue(raw.schema==='gsc.industrial-review.v1'&&raw.audience==='INTERNAL'&&raw.status==='UNADMITTED_SOURCE_REVIEW'&&raw.canonicalAdmission===false&&raw.release===null,'REVIEW_AUTHORITY_MISMATCH');
  requireValue(time(raw.compiledAt)&&hash(raw.captureManifestDigest)&&hash(raw.esmReviewDigest)&&raw.operation==='gsc.industrial-source-review.compile.v1'&&/^execution:[a-z0-9-]{1,80}$/.test(raw.executionId)&&raw.verification==='LOCAL_HASH_BINDINGS_ONLY','INVALID_REVIEW_LINEAGE');
  keys(raw.nonclaims,['sourceAuthenticated','independentVerification','datumTransformation','floodModel','navigation','releaseAuthorization']);requireValue(Object.values(raw.nonclaims).every(v=>v===false),'INVALID_NONCLAIMS');
  const files=['station.json','water-level.json','terrain-service.json','terrain.tif','terrain-grid.json'];
  requireValue(Array.isArray(raw.sources)&&raw.sources.length===5,'INVALID_SOURCES');
  raw.sources.forEach((s:unknown,i:number)=>{keys(s,['file','sourceId','digest','retrievedAt','acquisitionDigest']);requireValue(s.file===files[i]&&s.sourceId===(i<2?'noaa-coops':i<4?'usgs-3dep':'gsc-usgs-grid')&&hash(s.digest)&&hash(s.acquisitionDigest)&&time(s.retrievedAt)&&Date.parse(s.retrievedAt)<=Date.parse(raw.compiledAt),'INVALID_SOURCE_BINDING');});
  const station=raw.station;keys(station,['id','name','latitude','longitude','horizontalDatum','markerAltitudeM']);requireValue(station.id==='9414290'&&station.name==='San Francisco'&&num(station.latitude,37.72,37.92)&&num(station.longitude,-122.55,-122.35)&&station.horizontalDatum==='not-declared-by-response'&&station.markerAltitudeM===null,'INVALID_STATION');
  const w=raw.water;keys(w,['unit','verticalDatum','sourcePublishedAt','retrievedAt','samples','expectedCadenceMs','staleAfterMs','sigmaMeaning','latestObservedAt']);
  requireValue(w.unit==='m'&&w.verticalDatum==='NAVD88'&&w.sourcePublishedAt===null&&w.retrievedAt===raw.sources[1].retrievedAt&&w.expectedCadenceMs===360000&&w.staleAfterMs===1080000&&w.sigmaMeaning==='standard-deviation-of-1-second-samples'&&Array.isArray(w.samples)&&w.samples.length<=2048,'INVALID_WATER_BASIS');
  let previous=-1;
  w.samples.forEach((s:unknown)=>{keys(s,['time','valueM','sigmaM','quality','flags','firstFlagRole']);requireValue(time(s.time)&&Date.parse(s.time)>previous&&Date.parse(s.time)<=Date.parse(w.retrievedAt)&&(s.valueM===null||num(s.valueM,-100,100))&&(s.sigmaM===null||num(s.sigmaM,0,100))&&['preliminary','verified'].includes(s.quality)&&/^\d+,[01],[01],[01]$/.test(s.flags),'INVALID_WATER_SAMPLE');
    requireValue(s.firstFlagRole===(s.quality==='preliminary'?'outlier_count':'inferred')&&Number.isSafeInteger(Number(s.flags.split(',')[0]))&&(s.quality==='preliminary'||Number(s.flags.split(',')[0])<=1),'INVALID_QUALITY_FLAGS');previous=Date.parse(s.time);});
  requireValue(w.latestObservedAt===(w.samples.at(-1)?.time??null),'INVALID_LATEST_TIME');
  const g=raw.terrain;keys(g,['width','height','affine','bounds','horizontalCrs','verticalDatum','unit','heights','pixelInterpretation','resampling','surveyedAt','retrievedAt','rawArtifactDigest','gridDigest','minimumM','maximumM','missingCells']);
  requireValue(g.width===129&&g.height===129&&g.horizontalCrs==='EPSG:4269'&&g.verticalDatum==='NAVD88'&&g.unit==='m'&&g.pixelInterpretation==='area-center'&&g.resampling==='provider-nearest'&&g.surveyedAt===null&&g.retrievedAt===raw.sources[3].retrievedAt&&g.rawArtifactDigest===raw.sources[3].digest&&g.gridDigest===raw.sources[4].digest,'INVALID_TERRAIN_BASIS');
  requireValue(Array.isArray(g.bounds)&&g.bounds.length===4&&g.bounds.every((n:unknown,i:number)=>num(n,-180,180)&&Math.abs(n-[-122.55,37.72,-122.35,37.92][i])<1e-8),'INVALID_BOUNDS');
  requireValue(Array.isArray(g.affine)&&g.affine.length===6&&g.affine.every((n:unknown)=>typeof n==='number'&&Number.isFinite(n))&&g.affine[1]===0&&g.affine[3]===0,'INVALID_GRID');
  const [dx,,x0,,dy,y0]=g.affine;requireValue(dx>0&&dy<0&&Math.abs(x0-g.bounds[0])<1e-8&&Math.abs(y0-g.bounds[3])<1e-8&&Math.abs(x0+129*dx-g.bounds[2])<1e-8&&Math.abs(y0+129*dy-g.bounds[1])<1e-8,'GRID_EXTENT_DISAGREEMENT');
  requireValue(Array.isArray(g.heights)&&g.heights.length===16641&&g.heights.every((n:unknown)=>n===null||num(n,-500,9000)),'INVALID_HEIGHTS');
  const values=g.heights.filter((v:unknown)=>v!==null) as number[];requireValue(values.length>0&&g.missingCells===16641-values.length&&g.minimumM===Math.min(...values)&&g.maximumM===Math.max(...values),'INVALID_TERRAIN_SUMMARY');
  return structuredClone(raw) as ReviewProjection;
}
export function terrainSample(g:ReviewProjection['terrain'],lon:number,lat:number):{heightM:number;row:number;column:number}|null{
  if(!Number.isFinite(lon)||!Number.isFinite(lat))return null;
  const [dx,,x0,,dy,y0]=g.affine;
  // Area-centre samples: no extrapolation beyond the actual pixel footprint.
  const column=Math.floor((lon-x0)/dx),row=Math.floor((lat-y0)/dy);
  if(lon<g.bounds[0]||lon>=g.bounds[2]||lat<=g.bounds[1]||lat>g.bounds[3]||row<0||row>=g.height||column<0||column>=g.width)return null;
  const heightM=g.heights[row*g.width+column];return heightM===null?null:{heightM,row,column};
}
export function observationAt(p:ReviewProjection,t:number):WaterSample|null{
  if(!Number.isFinite(t))return null;
  const samples=p.water.samples;let lo=0,hi=samples.length-1,index=-1;
  while(lo<=hi){const mid=Math.floor((lo+hi)/2);if(Date.parse(samples[mid].time)<=t){index=mid;lo=mid+1;}else hi=mid-1;}
  if(index<0||t-Date.parse(samples[index].time)>=p.water.expectedCadenceMs)return null;
  return {...samples[index]};
}
export function freshness(p:ReviewProjection,nowMs:number):{state:'FRESH'|'STALE'|'EMPTY'|'CLOCK_ERROR';ageMs:number|null}{
  if(!Number.isFinite(nowMs)||nowMs<Date.parse(p.water.retrievedAt))return {state:'CLOCK_ERROR',ageMs:null};
  if(!p.water.latestObservedAt)return {state:'EMPTY',ageMs:null};
  const ageMs=nowMs-Date.parse(p.water.latestObservedAt);return {state:ageMs<=p.water.staleAfterMs?'FRESH':'STALE',ageMs};
}
export function localHost(hostname:string):boolean{return ['127.0.0.1','localhost','[::1]','::1'].includes(hostname);}
export async function verifyEnvelope(index:unknown,bytes:Uint8Array):Promise<ReviewProjection>{
  keys(index,['schema','audience','file','sha256','bytes','canonicalAdmission','release']);
  requireValue(index.schema==='gsc.industrial-review-index.v1'&&index.audience==='INTERNAL'&&index.canonicalAdmission===false&&index.release===null&&hash(index.sha256)&&index.file===`review-${index.sha256.slice(7)}.json`&&index.bytes===bytes.length&&bytes.length<=2*1024*1024,'INVALID_REVIEW_INDEX');
  const actual='sha256:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',Uint8Array.from(bytes))),x=>x.toString(16).padStart(2,'0')).join('');
  requireValue(actual===index.sha256,'REVIEW_HASH_MISMATCH');
  return validateReview(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
}
/** Fixed loopback transport, shared by legacy loading and explicit revalidation. */
export interface ReviewIndex {
  schema: 'gsc.industrial-review-index.v1'; audience: 'INTERNAL'; file: string;
  sha256: string; bytes: number; canonicalAdmission: false; release: null;
}
export interface ReviewTransfer {
  data: ReviewProjection; index: ReviewIndex; delivery: DeliveryInspection; receivedAt: number;
}
export interface ReviewLoadOptions { signal?: AbortSignal; pinned?: ReviewIndex; minimumScope?: VerificationScope; }
export async function loadLocalReviewTransfer(options: ReviewLoadOptions = {}): Promise<ReviewTransfer> {
  requireValue(localHost(location.hostname), 'INTERNAL_REVIEW_REQUIRES_LOOPBACK');
  const base = new URL(location.href);
  requireValue(['http:','https:'].includes(base.protocol) && !base.username && !base.password &&
    localHost(base.hostname) && base.hostname === location.hostname, 'INTERNAL_REVIEW_REQUIRES_LOOPBACK');
  const checkAbort = () => {if(options.signal?.aborted) throw new Error('REVIEW_REQUEST_ABORTED');};
  const get = async(path: string, max: number) => {
    checkAbort();
    const response = await fetch(new URL(path, base), {cache:'no-store',redirect:'error',credentials:'same-origin',
      ...(options.signal ? {signal: options.signal} : {})});
    requireValue(response.ok && !response.redirected, 'LOCAL_REVIEW_UNAVAILABLE');
    const reader = response.body?.getReader();requireValue(reader, 'EMPTY_RESPONSE');
    const chunks: Uint8Array[] = [];let total = 0;
    try {while(true) {checkAbort();const {done,value} = await reader.read();if(done) break;
      total += value.length;requireValue(total <= max,'REVIEW_SIZE_LIMIT');chunks.push(value);}}
    finally {await reader.cancel();}
    const bytes = new Uint8Array(total);let offset = 0;
    for(const chunk of chunks) {bytes.set(chunk,offset);offset += chunk.length;}
    checkAbort();return {bytes, headers: response.headers};
  };
  let index: unknown = options.pinned ? structuredClone(options.pinned) : null;
  let indexHeaders: Headers | null = null;
  if (!index) {
    const response = await get('./industrial-data/index.json',4096);indexHeaders = response.headers;
    index = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(response.bytes));
  }
  requireValue(obj(index) && typeof index.file === 'string' && /^review-[0-9a-f]{64}\.json$/.test(index.file),'INVALID_REVIEW_PATH');
  keys(index,['schema','audience','file','sha256','bytes','canonicalAdmission','release']);
  requireValue(index.schema === 'gsc.industrial-review-index.v1' && index.audience === 'INTERNAL' &&
    index.canonicalAdmission === false && index.release === null && hash(index.sha256) &&
    index.file === `review-${index.sha256.slice(7)}.json` && Number.isSafeInteger(index.bytes) &&
    index.bytes > 0 && index.bytes <= 2*1024*1024,'INVALID_REVIEW_INDEX');
  const indexScope = indexHeaders ? parseDeliveryInspection(indexHeaders,index.sha256).scope : 'NOT_REPORTED';
  const response = await get('./industrial-data/'+index.file,2*1024*1024);
  const data = await verifyEnvelope(index,response.bytes);checkAbort();
  const delivery = parseDeliveryInspection(response.headers,index.sha256,data);
  requireValue(scopeRank(delivery.scope) >= Math.max(scopeRank(indexScope),scopeRank(options.minimumScope ?? 'NOT_REPORTED')),
    'DELIVERY_VERIFICATION_DOWNGRADE');
  return {data, index: index as ReviewIndex, delivery, receivedAt: Date.now()};
}
/** Existing API retains its return shape and fixed credential/origin behavior. */
export async function loadLocalReview(): Promise<ReviewProjection> {return (await loadLocalReviewTransfer()).data;}
