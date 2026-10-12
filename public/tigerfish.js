import * as THREE from 'three';
import {createBandages} from './fish-bandages.js';
import {FBXLoader} from './vendor/addons/loaders/FBXLoader.js';
const canvas=document.querySelector('#ocean'),stage=document.querySelector('#stage'),status=document.querySelector('#status');
const buttons=[...document.querySelectorAll('button')];
try { await start(); } catch(error) { status.textContent='模型加载失败或浏览器不支持 3D，请刷新重试。';console.error(error); }
async function start(){
 const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));renderer.outputColorSpace=THREE.SRGBColorSpace;
 const scene=new THREE.Scene();scene.background=new THREE.Color('#103f4a');scene.fog=new THREE.Fog('#103f4a',13,24);
 const camera=new THREE.PerspectiveCamera(35,1,.01,60);camera.position.set(0,.25,7);camera.lookAt(0,0,0);
 scene.add(new THREE.HemisphereLight(0xc1eeff,0x476761,2));const key=new THREE.DirectionalLight(0xffe8ba,2);key.position.set(-3,5,7);scene.add(key);const rim=new THREE.DirectionalLight(0x6ecfff,1.5);rim.position.set(2,2,-4);scene.add(rim);
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(80,80),new THREE.MeshStandardMaterial({color:0x1d5961,roughness:1}));floor.rotation.x=-Math.PI/2;floor.position.y=-2.2;scene.add(floor);
 const manager=new THREE.LoadingManager();manager.setURLModifier(url=>/\.(png|jpg|tga|jpeg)$/i.test(url)?'/models/tigerfish/color.png':url);
 const model=await new FBXLoader(manager).loadAsync('/models/tigerfish/swim.fbx');const texture=await new THREE.TextureLoader().loadAsync('/models/tigerfish/color.png');texture.colorSpace=THREE.SRGBColorSpace;
 const uniforms={hitFlash:{value:0}};let body;
 model.traverse(o=>{if(!o.isMesh)return;body=o;
 const material=new THREE.MeshStandardMaterial({map:texture,roughness:.83,side:THREE.DoubleSide});
 material.onBeforeCompile=shader=>{Object.assign(shader.uniforms,uniforms);shader.fragmentShader='uniform float hitFlash;\n'+shader.fragmentShader;shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.0,.25,.16),hitFlash*.45);');};o.material=material;});
 const bandages=createBandages(body);
 const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
 const fish=new THREE.Group();fish.add(model);model.position.sub(center);fish.scale.setScalar(3/Math.max(size.x,size.y,size.z));scene.add(fish);
 const mixer=new THREE.AnimationMixer(model);if(model.animations[0])mixer.clipAction(model.animations[0]).play();
 let swimming=true,level=0,clock=0,hitStart=-10,yaw=.25,targetYaw=.25,drag=null,frame=0,last=performance.now(),disposed=false;
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 function setLevel(value){level=value;bandages.setLevel(level);document.querySelectorAll('[data-level]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.level)===level)));status.textContent=level?['','轻伤 · 一层包扎','受伤 · 环绕包扎','重伤 · 全身包扎'][level]:'健康 · 自由游动';stage.dataset.level=String(level);}
 buttons.forEach(b=>b.disabled=false);setLevel(0);
 document.querySelector('#swim').onclick=e=>{swimming=!swimming;e.currentTarget.setAttribute('aria-pressed',String(swimming));e.currentTarget.textContent=swimming?'暂停游动':'继续游动';};
 document.querySelector('#hurt').onclick=()=>{hitStart=clock;setLevel(Math.min(3,level+1));};
 document.querySelector('#turn').onclick=()=>targetYaw+=Math.PI;
 document.querySelectorAll('[data-level]').forEach(b=>b.onclick=()=>setLevel(Number(b.dataset.level)));
 canvas.onpointerdown=e=>{drag=e.clientX;canvas.setPointerCapture(e.pointerId);};canvas.onpointermove=e=>{if(drag===null)return;targetYaw+=(e.clientX-drag)*.012;drag=e.clientX;};canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>drag=null;
 function resize(){const w=stage.clientWidth,h=stage.clientHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.position.z=Math.max(7,5.6/camera.aspect);camera.updateProjectionMatrix();}const observer=new ResizeObserver(resize);observer.observe(stage);resize();
 function tick(now){if(disposed)return;frame=requestAnimationFrame(tick);const elapsed=now-last;if(innerWidth<600&&elapsed<32)return;const dt=Math.min(.05,elapsed/1000);last=now;clock+=dt;
 if(swimming)mixer.update(dt*(reduced?.4:1));yaw+=(targetYaw-yaw)*Math.min(1,dt*4);fish.rotation.y=yaw;
 const age=clock-hitStart,impact=age<1?Math.exp(-age*5):0;uniforms.hitFlash.value=impact;
 fish.position.set((swimming?Math.sin(clock*.7)*.22:0)+impact*Math.sin(age*18)*.18,swimming?Math.sin(clock*1.1)*.07:0,0);fish.rotation.z=reduced?0:impact*Math.sin(age*25)*.13;
 renderer.render(scene,camera);stage.dataset.frames=String(Number(stage.dataset.frames||0)+1);stage.dataset.ready='true';stage.dataset.hit=String(impact);stage.dataset.yaw=String(yaw);
 }
 frame=requestAnimationFrame(tick);document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(frame);drag=null;if(!document.hidden){last=performance.now();frame=requestAnimationFrame(tick);}});
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();disposed=true;cancelAnimationFrame(frame);buttons.forEach(b=>b.disabled=true);status.textContent='3D 画面已中断，请刷新页面。';});
 addEventListener('pagehide',()=>{disposed=true;cancelAnimationFrame(frame);observer.disconnect();renderer.dispose();});addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
}
