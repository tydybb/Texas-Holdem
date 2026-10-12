import * as THREE from './vendor/three.module.js';
import {createClownfish} from './fish-model.js';

const $=id=>document.getElementById(id),canvas=$('ocean'),stage=$('stage');
let renderer;
try {renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'low-power'});}
catch { $('unsupported').hidden=false;$('status').textContent='3D 暂不可用'; }
if(renderer)start();
function start(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.15;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  const scene=new THREE.Scene();scene.fog=new THREE.FogExp2(0x387b81,.028);
  const camera=new THREE.OrthographicCamera(-5,5,3,-3,.1,50);camera.position.set(0,1.4,10);camera.lookAt(0,0,0);
  scene.add(new THREE.HemisphereLight(0xd9fff4,0x50746c,2.1));
  const sun=new THREE.DirectionalLight(0xffeac9,3.1);sun.position.set(-3,6,5);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.left=-7;sun.shadow.camera.right=7;sun.shadow.camera.top=6;sun.shadow.camera.bottom=-6;sun.shadow.normalBias=.025;sun.shadow.bias=-.0002;scene.add(sun);
  const rim=new THREE.DirectionalLight(0x90d8ff,1.7);rim.position.set(4,2,-4);scene.add(rim);
  const backgroundMaterial=new THREE.ShaderMaterial({depthWrite:false,uniforms:{time:{value:0}},vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec2 vUv;uniform float time;void main(){vec3 c=mix(vec3(.025,.19,.24),vec3(.34,.68,.63),smoothstep(.15,.85,vUv.y));float beam=pow(max(0.,sin(vUv.x*43.+vUv.y*8.+sin(time*.15)*.2)),18.)*.025;float glow=exp(-length((vUv-vec2(.3,.95))*vec2(2.,1.))*4.);gl_FragColor=vec4(c+vec3(.35,.36,.23)*glow+beam,1.);}'});
  const backdrop=new THREE.Mesh(new THREE.PlaneGeometry(32,20),backgroundMaterial);backdrop.position.set(0,1,-6);scene.add(backdrop);
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(30,20,1,1),new THREE.MeshStandardMaterial({color:0xa5b69c,roughness:1}));floor.rotation.x=-Math.PI/2;floor.position.y=-2.45;floor.receiveShadow=true;scene.add(floor);
  const caustics=new THREE.Mesh(new THREE.PlaneGeometry(26,18),new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{time:{value:0}},vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec2 v;uniform float time;void main(){vec2 p=v*40.;float a=sin(p.x+sin(p.y+time*.4))+sin(p.y*1.2+sin(p.x-time*.3));float light=pow(max(0.,1.-abs(a)*.5),15.);gl_FragColor=vec4(.84,.96,.69,light*.1);}'}));caustics.rotation.x=-Math.PI/2;caustics.position.y=-2.442;scene.add(caustics);
  // Fixed deterministic scenery: rounded stones and a few curved aquatic leaves.
  const scenery=[];
  const rockMaterial=new THREE.MeshStandardMaterial({color:0x587a79,roughness:.95});
  for(let i=0;i<13;i++){const rock=new THREE.Mesh(new THREE.IcosahedronGeometry(1,2),rockMaterial);const side=i%2?-1:1;rock.position.set(side*(2.7+i%4*.55),-2.25,-.5-(i%3)*.9);rock.scale.set(.32+i%3*.18,.25+i%4*.13,.33+i%2*.25);rock.rotation.set(i*.3,i*.8,i*.2);rock.castShadow=rock.receiveShadow=true;scene.add(rock);rock.userData.baseX=rock.position.x;scenery.push(rock);}
  const leaves=[];
  for(let i=0;i<14;i++){
    const h=.8+(i%4)*.35,shape=new THREE.Shape();shape.moveTo(0,0);shape.bezierCurveTo(-.27,h*.25,-.15,h*.75,.05,h);shape.bezierCurveTo(.3,h*.65,.23,h*.3,0,0);
    const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shape,12),new THREE.MeshStandardMaterial({color:i%2?0x6c9e86:0x3b7d75,roughness:.7,side:THREE.DoubleSide}));
    mesh.position.set((i%2?-1:1)*(2.9+i%3*.34),-2.4,-.9-i%4*.35);mesh.rotation.y=i*.7;mesh.rotation.z=(i%3-1)*.3;mesh.userData.rest=mesh.rotation.z;scene.add(mesh);leaves.push(mesh);mesh.userData.baseX=mesh.position.x;scenery.push(mesh);
  }
  const bubblePositions=new Float32Array(30*3);for(let i=0;i<30;i++){bubblePositions[i*3]=(i*1.731%10)-5;bubblePositions[i*3+1]=(i*.773%7)-3;bubblePositions[i*3+2]=-3+(i*.431%4);}
  const bubblesGeo=new THREE.BufferGeometry();bubblesGeo.setAttribute('position',new THREE.BufferAttribute(bubblePositions,3));
  const bubbles=new THREE.Points(bubblesGeo,new THREE.PointsMaterial({color:0xd0efe2,size:.022,transparent:true,opacity:.43,depthWrite:false}));scene.add(bubbles);
  const fish=createClownfish();scene.add(fish.root);fish.root.position.set(0,.35,0);fish.root.rotation.y=-.24;
  const target=new THREE.Vector3(),raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),plane=new THREE.Plane(new THREE.Vector3(0,0,1),0),hit=new THREE.Vector3();
  let controlled=false,inspection=false,turnUntil=0,turnYaw=0,yaw=-.24,pitch=0,clock=0,last=0,frame=0,halfWidth=5,halfHeight=3,frames=0,lastFps=0,renderedFrames=0;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  function resize(){const r=stage.getBoundingClientRect();renderer.setSize(r.width,r.height,false);const aspect=r.width/r.height;halfHeight=aspect<1?Math.max(3.7,2.1/aspect):3;halfWidth=halfHeight*aspect;camera.left=-halfWidth;camera.right=halfWidth;camera.top=halfHeight;camera.bottom=-halfHeight;camera.updateProjectionMatrix();scenery.forEach(o=>{o.position.x=o.userData.baseX*Math.min(1,halfWidth/4.1);});backdrop.scale.set((halfWidth*2+2)/32,(halfHeight*2+4)/20,1);}
  new ResizeObserver(resize).observe(stage);resize();
  function buttons(){ $('control').setAttribute('aria-pressed',String(controlled));$('control').textContent=controlled?'退出控制':'控制小鱼';$('inspect').setAttribute('aria-pressed',String(inspection));$('inspect').textContent=inspection?'返回试游':'近看模型';stage.classList.toggle('controlled',controlled);$('hint').textContent=inspection?'模型近看 · 自动缓慢展示不同角度 · 点击“返回试游”退出':controlled?'移动鼠标 / 按住拖动，引导小鱼 · Esc 或再次点击按钮退出':'自由游动 · 开启控制后，鼠标移动 / 手机拖动 · Esc 退出'; }
  $('control').onclick=()=>{controlled=!controlled;inspection=false;turnUntil=0;target.copy(fish.root.position);buttons();};
  $('inspect').onclick=()=>{inspection=!inspection;controlled=false;turnUntil=0;buttons();};
  $('turn').onclick=()=>{controlled=false;inspection=false;turnYaw=yaw+Math.PI;turnUntil=clock+2.8;buttons();};
  function follow(e){const r=canvas.getBoundingClientRect();pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);raycaster.setFromCamera(pointer,camera);if(raycaster.ray.intersectPlane(plane,hit)){target.copy(hit);target.x=THREE.MathUtils.clamp(target.x,-Math.max(.25,halfWidth-1.3),Math.max(.25,halfWidth-1.3));target.y=THREE.MathUtils.clamp(target.y,-1.3,Math.min(halfHeight-1.2,2.2));target.z=0;}}
  canvas.addEventListener('pointerdown',e=>{if(!controlled||e.button!==0)return;canvas.setPointerCapture(e.pointerId);follow(e);});
  canvas.addEventListener('pointermove',e=>{if(controlled&&(e.pointerType==='mouse'||e.buttons))follow(e);});
  canvas.addEventListener('pointercancel',()=>{controlled=false;buttons();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){controlled=false;inspection=false;turnUntil=0;buttons();}});
  for(const id of ['control','turn','inspect'])$(id).disabled=false;
  function animate(now){
    frame=0;if(document.hidden)return;
    if(stage.clientWidth<600&&last&&now-last<1000/30){frame=requestAnimationFrame(animate);return;}
    const dt=Math.min(.05,(now-(last||now))/1000);last=now;clock+=dt;
    const t=reduce.matches?clock*.4:clock;
    backgroundMaterial.uniforms.time.value=t;caustics.material.uniforms.time.value=t;
    leaves.forEach((leaf,i)=>{leaf.rotation.z=leaf.userData.rest+Math.sin(t*.7+i)*.045;});
    for(let i=0;i<30;i++){bubblePositions[i*3+1]+=dt*.09;if(bubblePositions[i*3+1]>4)bubblePositions[i*3+1]=-2.4;}bubblesGeo.attributes.position.needsUpdate=true;
    let desiredYaw=yaw,desiredPitch=0,speed=.45;
    if(inspection){target.set(0,.4,0);fish.root.position.lerp(target,1-Math.exp(-dt*3));desiredYaw=clock*.45;speed=.25;}
    else if(clock<turnUntil){desiredYaw=turnYaw;speed=.22;}
    else {
      if(!controlled)target.set(Math.sin(t*.33)*Math.max(.15,Math.min(2,halfWidth-1.4)),.35+Math.sin(t*.49)*.65,Math.sin(t*.29)*.48);
      const delta=target.clone().sub(fish.root.position),distance=delta.length();speed=Math.min(1.4,distance*1.4);
      if(distance>.06){desiredYaw=Math.atan2(-delta.z,delta.x);desiredPitch=THREE.MathUtils.clamp(Math.atan2(delta.y,Math.hypot(delta.x,delta.z)),-.38,.38);}
      const difference=Math.atan2(Math.sin(desiredYaw-yaw),Math.cos(desiredYaw-yaw));
      const easeTurn=Math.max(.12,1-Math.abs(difference)/Math.PI);
      if(distance>.02)fish.root.position.addScaledVector(delta.normalize(),Math.min(distance,speed*dt*easeTurn));
    }
    const angle=Math.atan2(Math.sin(desiredYaw-yaw),Math.cos(desiredYaw-yaw));yaw+=THREE.MathUtils.clamp(angle,-dt*1.8,dt*1.8);pitch+=(desiredPitch-pitch)*(1-Math.exp(-dt*3));
    fish.root.quaternion.setFromEuler(new THREE.Euler(0,yaw,0));fish.root.rotateZ(pitch);fish.root.rotateX(Math.sin(t*1.6)*.018);
    const scale=inspection?Math.min(1.55,halfWidth/1.7):1;fish.root.scale.lerp(new THREE.Vector3(scale,scale,scale),1-Math.exp(-dt*3));
    fish.update(t,speed);renderer.render(scene,camera);frames++;renderedFrames++;
    if(now-lastFps>1500){const fps=Math.round(frames*1000/(now-lastFps));$('status').textContent=(inspection?'模型近看':controlled?'跟随模式':'自在巡游')+' · '+fps+' FPS';frames=0;lastFps=now;}
    // Read-only diagnostics for checking actual WebGL rendering on the preview device.
    stage.dataset.frames=String(renderedFrames);stage.dataset.mode=inspection?'inspect':controlled?'control':clock<turnUntil?'turn':'swim';stage.dataset.yaw=yaw.toFixed(3);stage.dataset.position=fish.root.position.toArray().map(n=>n.toFixed(3)).join(',');stage.dataset.triangles=String(renderer.info.render.triangles);stage.dataset.upY=new THREE.Vector3(0,1,0).applyQuaternion(fish.root.quaternion).y.toFixed(3);
    frame=requestAnimationFrame(animate);
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden){controlled=false;buttons();cancelAnimationFrame(frame);frame=0;last=0;}else if(!frame)frame=requestAnimationFrame(animate);});
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();cancelAnimationFrame(frame);frame=0;$('status').textContent='3D 画面暂时中断，请刷新重试';for(const id of ['control','turn','inspect'])$(id).disabled=true;});
  addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  addEventListener('pagehide',()=>{cancelAnimationFrame(frame);renderer.dispose();});
  $('status').textContent='自在巡游 · 小丑鱼';stage.dataset.ready='true';frame=requestAnimationFrame(animate);
}
