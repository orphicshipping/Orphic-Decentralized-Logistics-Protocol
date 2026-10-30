/** Separate opt-in entry, composed from the existing GSV engine/globe primitives. */
import '../ui/theme.css';
import './workspace.css';
import '../controlPanel/embedded';
import {Engine} from '../core/engine';
import {Countries} from '../geo/countries';
import {generateEarthTextures} from '../geo/texture';
import {Globe,sunDirectionAt} from '../earth/globe';
import {Atmosphere} from '../earth/atmosphere';
import {capabilityEnabled} from '../core/sharedIntegration';
import {createStars} from '../earth/stars';
import {buildWorldSnapshot} from '../data/synthetic/world';
import {demoProjection} from './demo.ts';
import {SceneWorkspace} from './runtime.ts';
import {mountPanel} from './panel.ts';
async function start(){
  const canvas=document.getElementById('scene') as HTMLCanvasElement,hud=document.getElementById('hud')!;
  const baseline=buildWorldSnapshot();
  const [countries,textures]=await Promise.all([Countries.load('data/countries-110m.json'),generateEarthTextures('data/land-50m.json',baseline.cityLights)]);
  const engine=new Engine(canvas),globe=new Globe(textures),atmosphere=new Atmosphere();
  atmosphere.setTwilight(capabilityEnabled('twilight-tint'));
  engine.scene.add(globe.mesh,atmosphere.mesh,countries.buildBorders(),createStars());
  const {projection,binding}=demoProjection();
  const workbench=new SceneWorkspace({engine,setCameraOverride:()=>{}},projection,binding,hud);
  const removePanel=mountPanel(workbench,hud);
  const shell=hud.querySelector<HTMLElement>('.sw-shell')!;
  shell.dataset.mobilePanel='none';
  const mobileTools=document.createElement('nav');mobileTools.className='sw-mobile-tools';
  for(const [label,value] of [['Controls','controls'],['Contact','contact'],['Globe','none']]){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.onclick=()=>{workbench.state.hud=true;workbench.changed();shell.dataset.mobilePanel=shell.dataset.mobilePanel===value?'none':value;};
    mobileTools.append(button);
  }
  shell.append(mobileTools);
  const removeSun=engine.onFrame(()=>{const sun=sunDirectionAt(workbench.state.time);globe.setSunDirection(sun);atmosphere.setSunDirection(sun);});
  if(location.hash){try{workbench.restoreHash(location.hash);}catch{workbench.status='INVALID_SHARE — no target or provider loaded from the URL.';}}
  Object.assign(window,{sceneWorkbench:{
    execute:(command:string)=>workbench.execute(command),capture:()=>workbench.capture(),inspect:()=>({projection:workbench.projection.id,mode:workbench.projection.mode,contacts:workbench.projection.records.length,models:Object.fromEntries(workbench.modelStatus),terrain:workbench.terrainStatus,drafts:workbench.annotations.length}),
    exportScene:()=>workbench.exportScene(),previewScene:(text:string)=>workbench.previewScene(text),applyScene:(text:string)=>workbench.applyScene(text),
    dispose:()=>{removePanel();removeSun();workbench.dispose();},
  }});
  engine.start();document.getElementById('boot')?.classList.add('done');setTimeout(()=>document.getElementById('boot')?.remove(),600);
}
void start().catch(()=>{const status=document.getElementById('boot-status');if(status)status.textContent='Scene workspace could not initialize. Check WebGL support and local assets.';});
