import * as THREE from 'three';
import {latLonToVec3} from '../geo/projection.ts';
import type {ReviewProjection} from './types.ts';
/** Render-only spherical chart. Raw NAVD88 heights are not ellipsoidal heights.
 * The translated local origin improves GPU precision; raw grid values stay intact.
 */
export class IndustrialTerrainLayer {
  readonly group=new THREE.Group();
  readonly mesh:THREE.Mesh;
  readonly origin:THREE.Vector3;
  readonly drawnTriangles:number;
  readonly terrain:ReviewProjection['terrain'];
  constructor(terrain:ReviewProjection['terrain']){
    this.terrain=terrain;
    const t=terrain,R=6371000,lat=(t.bounds[1]+t.bounds[3])/2,lon=(t.bounds[0]+t.bounds[2])/2;
    this.origin=latLonToVec3(lat,lon);const position:number[]=[],colors:number[]=[],indices:number[]=[];
    for(let row=0;row<t.height;row++)for(let col=0;col<t.width;col++){
      const height=t.heights[row*t.width+col],x=t.affine[2]+(col+.5)*t.affine[0],y=t.affine[5]+(row+.5)*t.affine[4];
      // Missing vertices are never used by a triangle. Placeholder coordinates are not emitted as measurements.
      const v=height===null?new THREE.Vector3():latLonToVec3(y,x,1+height/R).sub(this.origin);
      position.push(v.x,v.y,v.z);const u=height===null?0:(height-t.minimumM)/Math.max(1,t.maximumM-t.minimumM);
      const c=new THREE.Color().setHSL(.5-.39*u,.35,.2+.42*u);colors.push(c.r,c.g,c.b);
    }
    for(let r=0;r<t.height-1;r++)for(let c=0;c<t.width-1;c++){
      const a=r*t.width+c,b=a+1,d=a+t.width,e=d+1;
      for(const triple of [[a,d,b],[b,d,e]])if(triple.every(i=>t.heights[i]!==null))indices.push(...triple);
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.setIndex(indices);geometry.computeVertexNormals();
    this.mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.92,metalness:0,side:THREE.DoubleSide}));
    this.group.position.copy(this.origin);this.group.add(this.mesh);this.drawnTriangles=indices.length/3;
    this.group.userData={kind:'internal-terrain-review',heightBasis:'NAVD88',horizontalCrs:'EPSG:4269',datumTransformation:false,verticalExaggeration:1};
  }
  setWireframe(value:boolean){(this.mesh.material as THREE.MeshStandardMaterial).wireframe=value;}
  dispose(){this.mesh.geometry.dispose();(this.mesh.material as THREE.Material).dispose();}
}
