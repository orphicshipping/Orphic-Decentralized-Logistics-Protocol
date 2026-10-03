import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { STYLES, type Style } from './model.ts';
/** Colour transforms of rendered RGB, not sensor measurements. */
export function visualStylePass():ShaderPass {
  return new ShaderPass({uniforms:{tDiffuse:{value:null},style:{value:0},time:{value:0}},
    vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:`uniform sampler2D tDiffuse; uniform float style; uniform float time; varying vec2 vUv;
    void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;float y=dot(c,vec3(.2126,.7152,.0722));
    if(style<.5){}else if(style<1.5){c*=.84+.16*sin(vUv.y*1100.);c*=1.-.3*length(vUv-.5);}
    else if(style<2.5){c=vec3(.07,1.,.2)*sqrt(max(y,0.))+.015*sin(vUv.x*987.+time*5.);}
    else if(style<3.5){float t=clamp(pow(y,.45),0.,1.);c=clamp(vec3(3.*t,3.*t-1.,3.*t-2.),0.,1.);}
    else if(style<4.5){c=vec3(pow(y,.75));}
    else if(style<5.5){c=mix(c,vec3(.78,.87,.95),smoothstep(.12,.8,y)*.7);}
    else{c=vec3(.06,.4,.7)*sqrt(max(y,0.));float g=step(.965,fract(vUv.x*70.))+step(.965,fract(vUv.y*40.));c+=g*.05;}
    gl_FragColor=vec4(c,1.);}`});
}
export function setStyle(pass:ShaderPass,style:Style):void {pass.uniforms.style.value=STYLES.indexOf(style);}
