import * as THREE from './vendor/three.module.js';
import {FBXLoader} from './vendor/addons/loaders/FBXLoader.js';
import {clone} from './vendor/addons/utils/SkeletonUtils.js';
import {createModelBandages} from './model-bandages.js';

export async function createAquarium3D(host){
 const definitions=await fetch('/fish/levels.json').then(r=>{if(!r.ok)throw new Error('鱼模型配置读取失败');return r.json();});
 const canvas=document.createElement('canvas');canvas.className='aq-model-canvas';canvas.setAttribute('aria-hidden','true');
 const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setClearColor(0,0);host.append(canvas);
 const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(0,1,1,0,-1000,1000);camera.position.z=500;scene.fog=new THREE.Fog(0x427b8a,520,1120);
 const ambient=new THREE.HemisphereLight(0xd2f4ff,0x537d68,2);scene.add(ambient);const sun=new THREE.DirectionalLight(0xfff0ca,2.1);sun.position.set(-100,250,350);scene.add(sun);
 const rim=new THREE.DirectionalLight(0x80ceff,1);rim.position.set(100,40,-180);scene.add(rim);
 const templates=new Map(),actors=new Map(),pending=new Map(),retryAt=new Map();let generation=0,width=1,height=1,failed=false;
 async function template(key){
  if(templates.has(key))return templates.get(key);
  const definition=definitions.find(d=>d.key===key)||definitions[0];
  const promise=(async()=>{const manager=new THREE.LoadingManager();manager.setURLModifier(url=>/\.(png|jpg|tga)$/i.test(url)?definition.texture:url);
   const root=await new FBXLoader(manager).loadAsync(definition.url);const texture=await new THREE.TextureLoader().loadAsync(definition.texture);texture.colorSpace=THREE.SRGBColorSpace;
   const oldMaterials=new Set(),oldTextures=new Set();root.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){oldMaterials.add(m);for(const v of Object.values(m))if(v?.isTexture)oldTextures.add(v);}o.material=new THREE.MeshStandardMaterial({map:texture,roughness:.82,side:THREE.DoubleSide});o.frustumCulled=false;});oldMaterials.forEach(m=>m.dispose());oldTextures.forEach(t=>t.dispose());
   if(definition.rotationY)root.rotation.y=definition.rotationY;
   return {root,definition};})();templates.set(key,promise);try{return await promise;}catch(e){templates.delete(key);throw e;}
 }
 function release(actor){scene.remove(actor.wrapper);actor.mixer.stopAllAction();actor.mixer.uncacheRoot(actor.root);actor.bandages?.dispose();
  // Model geometry/materials belong to the template cache; cloth belongs to this actor.
  actor.wrapper.children.filter(c=>c.name==='Surface-following cloth').forEach(c=>{c.geometry.dispose();c.material.map?.dispose();c.material.bumpMap?.dispose();c.material.dispose();});
  actor.root.traverse(o=>o.skeleton?.dispose());
 }
 async function ensure(f){
  const key=f.modelKey||'8m';if((retryAt.get(f.name)||0)>performance.now())return;if(actors.get(f.name)?.key===key||pending.get(f.name)?.key===key)return;
  const token={key,generation};pending.set(f.name,token);
  try{const {root:source,definition}=await template(key);if(pending.get(f.name)!==token||token.generation!==generation)return;
   const root=clone(source),mixer=new THREE.AnimationMixer(root);if(root.animations[0])mixer.clipAction(root.animations[0]).play();mixer.update(0);root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
   const box=new THREE.Box3().setFromObject(root,true),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
   const offset=new THREE.Group();offset.add(root);offset.position.copy(center).multiplyScalar(-1);
   const normalized=new THREE.Group();normalized.add(offset);normalized.scale.setScalar(2.4/Math.max(size.x,size.y,size.z));const wrapper=new THREE.Group();wrapper.add(normalized);wrapper.visible=false;
   const previous=actors.get(f.name);const actor={key,root,mixer,wrapper,definition,yaw:previous?.yaw??(Math.cos(f.angle)>=0?Math.PI:0),injury:-1,bandages:null};
   if(previous)release(previous);actors.set(f.name,actor);retryAt.delete(f.name);if(!retryAt.size)delete host.dataset.modelError;scene.add(wrapper);host.dataset.models=String(actors.size);host.dataset.modelKeys=[...actors.values()].map(a=>a.key).join(',');
  }catch(e){retryAt.set(f.name,performance.now()+5000);host.dataset.modelError='模型载入失败，稍后自动重试';host.dispatchEvent(new CustomEvent('model-error'));}
  finally{if(pending.get(f.name)===token)pending.delete(f.name);}
 }
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();failed=true;host.dataset.modelError='3D 显示中断，请刷新页面';host.dispatchEvent(new CustomEvent('model-error'));});
 return {
  lighting({daylight,warmth}){ambient.intensity=1.3+daylight*.7;sun.intensity=.9+daylight*1.2;sun.color.setRGB(1,.94-warmth*.14,.79-warmth*.22);rim.intensity=1.2-daylight*.2;scene.fog.color.setRGB(.10+daylight*.16,.22+daylight*.26,.31+daylight*.23);},
  definitions,
  has(name,key){const a=actors.get(name);return !failed&&!!a&&a.key===key&&a.wrapper.visible;},
  resize(w,h){width=w;height=h;renderer.setSize(w,h,false);camera.left=0;camera.right=w;camera.top=h;camera.bottom=0;camera.updateProjectionMatrix();},
  draw(entries,dt){if(failed)return;
   for(const f of entries){ensure(f);const a=actors.get(f.name);if(!a)continue;a.wrapper.visible=a.key===(f.modelKey||'8m');if(!a.wrapper.visible)continue;
    const depth=f.renderDepth??.5;
    const depthVelocity=a.lastDepth===undefined?0:(depth-a.lastDepth)/Math.max(.001,dt);a.lastDepth=depth;
    a.depthTurn=(a.depthTurn||0)+(Math.max(-.65,Math.min(.65,depthVelocity*5))-(a.depthTurn||0))*(1-Math.exp(-dt*4));
    const target=(Math.cos(f.angle)>=0?Math.PI:0)+(Math.cos(f.angle)>=0?-1:1)*a.depthTurn,delta=Math.atan2(Math.sin(target-a.yaw),Math.cos(target-a.yaw));a.yaw+=Math.sign(delta)*Math.min(Math.abs(delta),dt*2.7);
    a.mixer.update(dt*(f.controlled?1.4:1));
    if(a.injury!==(f.injuries||0)){try{if(f.injuries&&!a.bandages){a.wrapper.position.set(0,0,0);a.wrapper.scale.setScalar(1);a.wrapper.rotation.set(0,0,0);a.mixer.setTime(0);a.bandages=createModelBandages(a.wrapper,a.root,a.definition);}a.bandages?.setLevel(f.injuries||0);a.injury=f.injuries||0;}catch{host.dataset.bandageError='包扎显示暂不可用';}}
    a.wrapper.position.set(f.renderX,height-f.renderY,-depth*400);a.wrapper.scale.setScalar(f.renderLength/2.4);
    a.wrapper.rotation.set(0,a.yaw,0);a.wrapper.rotateZ(Math.sin(f.angle)*.2);
    // A short additive recoil follows the server hit timestamp; it never changes shared positions.
    if(f.hitAge>=0&&f.hitAge<650&&!f.reducedMotion){
      const fade=1-f.hitAge/650,wave=Math.sin(f.hitAge/45)*fade;
      a.wrapper.rotateZ(wave*.22);a.wrapper.position.y+=wave*f.renderLength*.045;
      a.wrapper.scale.y*=1-Math.sin(Math.PI*f.hitAge/650)*.09;
    }
    a.bandages?.update();
   }
   renderer.render(scene,camera);host.dataset.renderFrames=String(Number(host.dataset.renderFrames||0)+1);
  },
  clear(){generation++;pending.clear();retryAt.clear();actors.forEach(release);actors.clear();renderer.clear();host.dataset.models='0';},
 };
}
