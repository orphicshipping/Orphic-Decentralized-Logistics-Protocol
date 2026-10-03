import test from 'node:test';
import assert from 'node:assert/strict';
import {renderDraftGeometry} from '../src/sceneWorkspace/draftGeometry.ts';
const draft=points=>({id:'draft:test',kind:'boundary',label:'Site',role:'user-authored-draft',points});
test('a two-degree boundary follows curvature rather than cutting through the globe',()=>{
  const a=draft([[-80,43],[-78,43],[-78,45],[-80,45]]),saved=JSON.stringify(a),group=renderDraftGeometry(a);
  assert.equal(group.userData.fillStatus,'curvature-subdivided');assert.equal(JSON.stringify(a),saved);
  const fill=group.children.find(x=>x.isMesh);assert(fill);const position=fill.geometry.getAttribute('position');
  for(let i=0;i<position.count;i+=3){const mean=[0,0,0];for(let j=0;j<3;j++){mean[0]+=position.getX(i+j)/3;mean[1]+=position.getY(i+j)/3;mean[2]+=position.getZ(i+j)/3;}assert(Math.hypot(...mean)>1);}
});
test('large polygons respect the fill budget and retain an outline',()=>{const group=renderDraftGeometry(draft([[-70,-50],[70,-50],[70,50],[-70,50]]));assert.equal(group.userData.fillStatus,'outline-only:fill-budget');assert.equal(group.children.length,1);assert(group.children[0].isLine);});
test('antimeridian outline uses local longitude interpolation',()=>{const group=renderDraftGeometry(draft([[179,0],[-179,0],[-179,1],[179,1]]));const p=group.children[0].geometry.getAttribute('position');for(let i=0;i<p.count;i++)assert(p.getX(i)<0);});
