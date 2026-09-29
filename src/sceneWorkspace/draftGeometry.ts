import * as THREE from 'three';
import {latLonToVec3} from '../geo/projection.ts';
import {wrap,type Annotation} from './model.ts';
/** Subdivide display geometry, never change the authored GeoJSON vertices. */
export function renderDraftGeometry(a:Annotation):THREE.Group {
  const group=new THREE.Group(),radius=1.00004;
  const origin=a.points[0][0];
  const points=a.points.map(([lon,lat])=>new THREE.Vector2(wrap(lon-origin),lat));
  const project=(p:THREE.Vector2)=>latLonToVec3(p.y,origin+p.x,radius);
  if(a.kind==='mark'){
    const mesh=new THREE.Mesh(new THREE.SphereGeometry(.0002,8,6),new THREE.MeshBasicMaterial({color:0xffce7a}));
    mesh.position.copy(project(points[0]));group.add(mesh);return group;
  }
  const path:THREE.Vector3[]=[];
  const edges=a.kind==='boundary'?points.length:points.length-1;
  for(let i=0;i<edges;i++){
    const p=points[i],q=points[(i+1)%points.length];
    // Keep longitude interpolation local at the dateline, including routes.
    const end=new THREE.Vector2(p.x+wrap(q.x-p.x),q.y);
    const steps=Math.max(1,Math.ceil(p.distanceTo(end)/.3));
    for(let k=0;k<steps;k++)path.push(project(p.clone().lerp(end,k/steps)));
  }
  path.push(project(a.kind==='boundary'?points[0]:points.at(-1)!));
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(path),new THREE.LineBasicMaterial({color:0xffce7a,transparent:true,opacity:.9})));
  if(a.kind!=='boundary')return group;
  const positions:number[]=[];
  const triangle=(p:THREE.Vector2,q:THREE.Vector2,r:THREE.Vector2,depth=0):void=>{
    if(positions.length>=36000||depth>24)throw new Error('FILL_VERTEX_BUDGET');
    const lengths=[p.distanceTo(q),q.distanceTo(r),r.distanceTo(p)];
    const longest=Math.max(...lengths);
    if(longest<=.3){for(const v of [p,q,r])positions.push(...project(v).toArray());return;}
    if(lengths[0]===longest){const m=p.clone().lerp(q,.5);triangle(p,m,r,depth+1);triangle(m,q,r,depth+1);}
    else if(lengths[1]===longest){const m=q.clone().lerp(r,.5);triangle(p,q,m,depth+1);triangle(p,m,r,depth+1);}
    else{const m=r.clone().lerp(p,.5);triangle(p,q,m,depth+1);triangle(m,q,r,depth+1);}
  };
  try{for(const [i,j,k] of THREE.ShapeUtils.triangulateShape(points,[]))triangle(points[i],points[j],points[k]);}
  catch{group.userData.fillStatus='outline-only:fill-budget';return group;}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.computeVertexNormals();
  group.add(new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:0xffbc62,transparent:true,opacity:.18,side:THREE.DoubleSide,depthWrite:false})));
  group.userData.fillStatus='curvature-subdivided';return group;
}
