import * as THREE from 'three';
import {FBXLoader} from './vendor/addons/loaders/FBXLoader.js';
import {createModelBandages} from './model-bandages.js';
import {OBJLoader} from './vendor/addons/loaders/OBJLoader.js';
const $=s=>document.querySelector(s),stage=$('#stage'),status=$('#status');
const [assets,models]=await Promise.all(['/library/assets.json','/library/models.json'].map(async url=>{const r=await fetch(url);if(!r.ok)throw new Error('素材清单读取失败');return r.json();}));
let tab='model',page=0;
function resources(){
 const list=assets.filter(a=>a.kind===tab&&`${a.name} ${a.origin}`.toLowerCase().includes($('#search').value.toLowerCase())),pages=Math.max(1,Math.ceil(list.length/20));page=Math.min(page,pages-1);
 $('#resources').querySelectorAll('audio').forEach(a=>a.pause());$('#resources').replaceChildren();
 for(const a of list.slice(page*20,page*20+20)){
  const card=document.createElement('article');card.className='resource';
  if(tab==='image'){const img=document.createElement('img');img.src=a.url;img.alt=a.name;img.loading='lazy';card.append(img);}
  const name=document.createElement('p');name.textContent=a.name;const path=document.createElement('small');path.textContent=a.origin;card.append(name,path);
  if(tab==='audio'){const audio=document.createElement('audio');audio.controls=true;audio.preload='none';audio.src=a.url;audio.onplay=()=>$('#resources').querySelectorAll('audio').forEach(other=>{if(other!==audio)other.pause();});card.append(audio);}
  if(tab==='source'){const note=document.createElement('p');note.textContent=['.anim','.prefab','.mat'].includes(a.ext)?'Unity 源文件，需要相应编辑器打开':a.ext==='.max'?'3ds Max 原始工程，需要 3ds Max 打开':'原始文件，保留下载';card.append(note);}
  const link=document.createElement('a');link.href=a.url;link.textContent=tab==='image'?'查看原图':'下载原文件';if(tab==='image'){link.target='_blank';link.rel='noopener';}else link.download=a.name;card.append(link);$('#resources').append(card);
 }
 $('#count').textContent=`${list.length} 个文件`;$('#page-info').textContent=`${page+1} / ${pages}`;$('#page-prev').disabled=page===0;$('#page-next').disabled=page+1===pages;
}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;page=0;document.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('#model-panel').hidden=tab!=='model';$('#resource-panel').hidden=tab==='model';$('#resources').querySelectorAll('audio').forEach(a=>a.pause());if(tab!=='model')resources();});
$('#search').oninput=()=>{page=0;resources();};$('#page-prev').onclick=()=>{page--;resources();};$('#page-next').onclick=()=>{page++;resources();};
models.forEach((m,i)=>$('#model-select').add(new Option(`${i+1}. ${m.label}${m.type==='fbx'?' · 骨骼动画':' · 静态'}`,m.id)));
try{await viewer();}catch(e){status.textContent='3D 加载失败：'+e.message;console.error(e);}
async function viewer(){
 const canvas=$('#ocean'),renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;
 const scene=new THREE.Scene();scene.background=new THREE.Color('#103b49');const camera=new THREE.OrthographicCamera(-4,4,3,-3,.1,100);camera.position.set(0,0,18);camera.lookAt(0,0,0);
 scene.add(new THREE.HemisphereLight(0xd7f1ff,0x364b3f,2));const key=new THREE.DirectionalLight(0xffe9c0,2.2);key.position.set(-4,6,8);scene.add(key);const rim=new THREE.DirectionalLight(0x79ccff,1.2);rim.position.set(4,2,-6);scene.add(rim);
 const query=new URLSearchParams(location.search);
 let bandageLevel=Math.max(0,Math.min(3,Math.floor(Number(query.get('bandage'))||0))); 
 let items=[],generation=0,selected=Math.max(0,models.findIndex(m=>m.id===query.get('model'))),comparison=false,paused=false,zoom=1,rotation=0,pitch=0,request=0,last=performance.now(),clock=0,dead=false;
 const pointers=new Map();let lastPinch=0;
 function dispose(root){const geometries=new Set(),materials=new Set(),textures=new Set();root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material]){if(!m)continue;materials.add(m);for(const value of Object.values(m))if(value?.isTexture)textures.add(value);}if(o.skeleton)o.skeleton.dispose();});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());}
 async function load(entry,actionUrl=entry.url,textureUrl=entry.texture){
  const manager=new THREE.LoadingManager();manager.setURLModifier(url=>/\.(png|jpg|jpeg|tga|bmp)$/i.test(url)&&textureUrl?textureUrl:url);
  const root=entry.type==='fbx'?await new FBXLoader(manager).loadAsync(actionUrl):await new OBJLoader(manager).loadAsync(actionUrl);
  try{
   const texture=textureUrl?await new THREE.TextureLoader().loadAsync(textureUrl):null;if(texture){texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;}
   const oldMaterials=new Set(),oldTextures=new Set();let triangles=0;
   root.traverse(o=>{if(!o.isMesh)return;triangles+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;for(const m of Array.isArray(o.material)?o.material:[o.material]){oldMaterials.add(m);for(const v of Object.values(m))if(v?.isTexture)oldTextures.add(v);}o.material=new THREE.MeshStandardMaterial({map:texture,color:texture?0xffffff:0xabc2c4,roughness:.8,side:THREE.DoubleSide});o.frustumCulled=false;});oldMaterials.forEach(m=>m.dispose());oldTextures.forEach(t=>t.dispose());
   if(entry.rotationY)root.rotation.y=entry.rotationY;
   if(entry.type==='obj')root.rotation.set(-Math.PI/2,-Math.PI/2,0,'YXZ');
   const mixer=new THREE.AnimationMixer(root);if(root.animations?.[0]){mixer.clipAction(root.animations[0]).play();mixer.update(0);}
   root.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
   // Precise skinned vertices in the initial pose; ignore bone/helper extents and exporter units.
   const box=new THREE.Box3().setFromObject(root,true),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());const longest=Math.max(size.x,size.y,size.z);
   if(!Number.isFinite(longest)||longest<=0)throw new Error('模型没有有效可见尺寸');
   const offset=new THREE.Group();offset.add(root);offset.position.copy(center).multiplyScalar(-1);
   const normalized=new THREE.Group();normalized.add(offset);normalized.scale.setScalar(2.4/longest);
   const wrapper=new THREE.Group();wrapper.add(normalized);
   const bandages=createModelBandages(wrapper,root,entry);
   return {entry,wrapper,mixer,root,bandages,size:size.toArray(),scale:2.4/longest,normalizedSize:size.toArray().map(v=>v*2.4/longest),triangles};
  }catch(e){dispose(root);throw e;}
 }
 function resize(){const w=stage.clientWidth,h=stage.clientHeight;renderer.setSize(w,h,false);const aspect=w/h;const cols=comparison?(w<600?2:3):1,rows=comparison?Math.ceil(items.length/cols):1;
  const halfHeight=Math.max(rows*1.85+.18,cols*1.85/aspect)/zoom;camera.left=-halfHeight*aspect;camera.right=halfHeight*aspect;camera.top=halfHeight;camera.bottom=-halfHeight;camera.updateProjectionMatrix();
  $('#labels').replaceChildren();items.forEach((item,i)=>{item.wrapper.position.set(comparison?(i%cols-(cols-1)/2)*3.3:0,comparison?((rows-1)/2-Math.floor(i/cols))*3.3:0,0);if(comparison){const label=document.createElement('span');label.textContent=item.entry.label.replace(/^fish_|_00$|_01$/g,'');const p=item.wrapper.position.clone();p.y-=1.45;p.project(camera);label.style.left=(p.x+1)*50+'%';label.style.top=(1-p.y)*50+'%';$('#labels').append(label);}});
 }
 function controls(){const m=models[selected];$('#model-select').value=m.id;$('#action').replaceChildren(...m.actions.map(a=>new Option(a.label,a.url)));$('#skin').replaceChildren(...(m.textures.length?m.textures:[{name:'未找到对应贴图 · 灰模',url:''}]).map(t=>new Option(t.name,t.url)));$('#skin').value=m.texture||'';$('#action').value=m.url;$('#action').disabled=comparison||m.actions.length<2;$('#skin').disabled=comparison||m.textures.length<2;$('#compare').setAttribute('aria-pressed',String(comparison));}
 async function show(actionUrl,textureUrl){const ticket=++generation;stage.dataset.ready='false';status.textContent='正在加载…';const entries=comparison?models.filter(m=>m.type==='fbx'): [models[selected]];const loaded=[];
  try{for(const entry of entries){const item=await load(entry,comparison?entry.url:actionUrl||entry.url,comparison?entry.texture:textureUrl||entry.texture);loaded.push(item);if(ticket!==generation){loaded.forEach(i=>{i.bandages.dispose();dispose(i.wrapper);});return;}}
   items.forEach(i=>{scene.remove(i.wrapper);i.mixer.stopAllAction();i.bandages.dispose();dispose(i.wrapper);});items=loaded;items.forEach(i=>scene.add(i.wrapper));applyBandages();resize();
   stage.dataset.ready='true';stage.dataset.model=models[selected].id;stage.dataset.normalized=JSON.stringify(items.map(i=>i.normalizedSize));stage.dataset.triangles=String(items.reduce((s,i)=>s+i.triangles,0));stage.dataset.mode=comparison?'comparison':'single';
   status.textContent=comparison?'七组动画鱼 · 相同初始尺寸、相同缩放基准':models[selected].type==='obj'?'静态 OBJ · 无骨骼动画':'原生 FBX 骨骼动画';
   $('#details').textContent=comparison?'每条鱼在初始姿态下最长边均为 2.4 单位；游动时尾鳍的摆动范围可能不同。':`${models[selected].label} · ${items[0].triangles.toLocaleString()} 三角面 · 初始最长边 2.4${!models[selected].texture?' · 无对应贴图，显示灰模':''}`;
  }catch(e){loaded.forEach(i=>dispose(i.wrapper));if(ticket!==generation)return;stage.dataset.ready='error';status.textContent='此素材加载失败，可切换其他模型：'+e.message;console.error(e);}
 }
 function applyBandages(){let failures=0;for(const item of items){try{item.bandages.setLevel(bandageLevel);}catch(e){stage.dataset.bandageError=e.message;failures++;item.bandages.setLevel(0);}}stage.dataset.bandage=String(bandageLevel);stage.dataset.bandageFailures=String(failures);$('#bandage-status').textContent=failures?failures+' 款模型截面不适合包扎，保留原模型':bandageLevel?'环绕布带 · 随模型动作贴合':'';document.querySelectorAll('button[data-bandage]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.bandage===bandageLevel)));}
 document.querySelectorAll('button[data-bandage]').forEach(b=>b.onclick=()=>{bandageLevel=+b.dataset.bandage;applyBandages();});
 $('#model-select').disabled=false;$('#previous').disabled=false;$('#next').disabled=false;$('#compare').disabled=false;$('#pause').disabled=false;$('#reset').disabled=false;
 function choose(i){selected=(i+models.length)%models.length;comparison=false;zoom=1;rotation=pitch=0;$('#model-select').value=models[selected].id;controls();show();}
 $('#model-select').onchange=()=>choose(models.findIndex(m=>m.id===$('#model-select').value));$('#previous').onclick=()=>choose(selected-1);$('#next').onclick=()=>choose(selected+1);
 $('#action').onchange=()=>show($('#action').value,$('#skin').value);$('#skin').onchange=()=>show($('#action').value,$('#skin').value);
 $('#compare').onclick=()=>{comparison=!comparison;zoom=1;rotation=pitch=0;controls();show();};$('#pause').onclick=()=>{paused=!paused;$('#pause').setAttribute('aria-pressed',String(paused));$('#pause').textContent=paused?'继续':'暂停';};$('#reset').onclick=()=>{zoom=1;rotation=pitch=0;resize();};
 canvas.onpointerdown=e=>{pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);lastPinch=0;};
 canvas.onpointermove=e=>{const prior=pointers.get(e.pointerId);if(!prior)return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===1){rotation+=(e.clientX-prior.x)*.012;pitch=THREE.MathUtils.clamp(pitch+(e.clientY-prior.y)*.008,-1.2,1.2);}else{const [a,b]=[...pointers.values()];const distance=Math.hypot(a.x-b.x,a.y-b.y);if(lastPinch)zoom=THREE.MathUtils.clamp(zoom*distance/lastPinch,.6,2.5);lastPinch=distance;resize();}};
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{pointers.delete(e.pointerId);lastPinch=0;};canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=THREE.MathUtils.clamp(zoom*Math.exp(-e.deltaY*.001),.6,2.5);resize();},{passive:false});
 const observer=new ResizeObserver(resize);observer.observe(stage);
 function tick(now){if(dead)return;request=requestAnimationFrame(tick);const elapsed=now-last;if(innerWidth<600&&elapsed<32)return;const dt=Math.min(.05,elapsed/1000);last=now;if(tab!=='model')return;clock+=dt;for(const item of items){if(!paused)item.mixer.update(dt);item.wrapper.rotation.set(pitch,rotation,0);item.bandages.update();}renderer.render(scene,camera);stage.dataset.frames=String(Number(stage.dataset.frames||0)+1);}
 request=requestAnimationFrame(tick);document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(request);pointers.clear();$('#resources').querySelectorAll('audio').forEach(a=>a.pause());if(!document.hidden){last=performance.now();request=requestAnimationFrame(tick);}});
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();dead=true;cancelAnimationFrame(request);status.textContent='3D 上下文已中断，请刷新。';});addEventListener('pagehide',()=>{dead=true;generation++;cancelAnimationFrame(request);observer.disconnect();items.forEach(i=>{i.bandages.dispose();dispose(i.wrapper);});renderer.dispose();});addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
 controls();await show();
}
