import { type Projection, type Contact, type Point, type ProjectionBinding, wrap } from './model.ts';
export const DEMO_START=Date.UTC(2026,0,1,12);
export function demoProjection():{projection:Projection;binding:ProjectionBinding} {
  const records:Contact[]=[];
  const add=(kind:Contact['kind'],name:string,lat:number,lon:number,model:Contact['model']=null,index=0)=>{
    const samples:Point[]=Array.from({length:121},(_,k)=>{
      const time=DEMO_START+k*10000,air=kind==='aircraft',orbit=kind==='satellite',moving=air||orbit||kind==='vessel';
      return {lat:orbit?43.65+35*Math.sin((k-60)/23):lat+(moving?Math.sin(k/45+index)*0.035:0),
        lon:orbit?wrap(-79.38+(k-60)*1.5):wrap(lon+(moving?(k-60)*(air?0.016:0.00025):0)),
        altitudeM:orbit?420000:air?(index%9===0?120:Math.max(120,8000-k*50+index*30)):kind==='camera'?25:20,
        time,heading:orbit?90:moving?85:0};
    });
    records.push({id:`synthetic:${kind}:${index}`,name,kind,model,phase:kind==='aircraft'?(index%9===0?'ground':'airborne'):kind==='satellite'?'orbital':'surface',
      provenance:{source:'synthetic:demo',evidenceRef:`fixture:${kind}:${index}`,observedAt:DEMO_START,expiresAt:DEMO_START+1200000},samples,
      camera:kind==='camera'?{heading:130,fovDeg:75,rangeM:800,calibrationRef:'fixture:camera-fov'}:null});
  };
  const models:NonNullable<Contact['model']>[]=['b789','atr72','citation2','bell206','mq9'];
  for(let i=0;i<70;i++)add('aircraft',`DEMO ${models[i%5].toUpperCase()} ${String(i+1).padStart(3,'0')}`,43.65+Math.sin(i*7.1)*1.4,-79.38+Math.cos(i*2.3)*1.7,models[i%5],i);
  add('satellite','DEMO orbital vehicle — not ISS',43.65,-79.38,null,0);
  for(const [kind,n,lat,lon] of [['vessel','DEMO cargo vessel',43.57,-79.28],['fire','DEMO fire observation',43.7,-79.45],['quake','DEMO seismic event',43.9,-79.2],['camera','DEMO public camera location',43.7,-79.449],['datacenter','DEMO datacenter',43.58,-79.55],['dam','DEMO dam',43.95,-79.15],['alpr','DEMO mapped ALPR infrastructure',43.74,-79.43]] as const)add(kind,n,lat,lon,null,0);
  const weather:Projection['weather']=Array.from({length:21},(_,i)=>({id:`fixture:weather:${i}`,source:'synthetic:demo',model:'synthetic',issuedAt:DEMO_START,validAt:DEMO_START+i*60000,
    cells:Array.from({length:25},(_,k)=>({lat:42.8+Math.floor(k/5)*0.45,lon:-80.8+(k%5)*0.5,uMps:8+i/2,vMps:4,cloudFraction:(Math.sin(k+i/3)+1)/2,radarDbz:k%4===0?20+i:null,lightning:k===12&&i%3===0}))}));
  const projection:Projection={schema:'gsv.contacts.v1',id:'synthetic:scene-v1',mode:'synthetic',generatedAt:DEMO_START,coordinateBasis:'geographic-degrees',altitudeDatum:'synthetic-display',records,weather};
  return {projection,binding:{projectionId:projection.id,mode:'synthetic',sourceIds:['synthetic:demo'],authorizationRef:'fixture:demo-only',subjectClass:'industrial'}};
}
