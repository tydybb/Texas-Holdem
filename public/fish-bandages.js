import * as THREE from './vendor/three.module.js';

// A real cloth ribbon, wrapped around the bind-pose torso and skinned to the original rig.
export function createBandages(body){
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=128;
 const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(512,128);
 let seed=72;const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
 for(let y=0;y<128;y++)for(let x=0;x<512;x++){
  const i=(y*512+x)*4,warp=x%6<2?-19:3,weft=y%6<2?-13:3;
  const edge=Math.min(y,127-y),hem=edge<4?-26:edge<9?7:0;
  const grain=(random()-.5)*14;const value=warp+weft+hem+grain;
  pixels.data.set([231+value,224+value,204+value,255],i);
 }
 ctx.putImageData(pixels,0,0);
 const cloth=new THREE.CanvasTexture(canvas);cloth.colorSpace=THREE.SRGBColorSpace;cloth.wrapS=cloth.wrapT=THREE.RepeatWrapping;cloth.anisotropy=4;
 const bump=cloth.clone();bump.colorSpace=THREE.NoColorSpace;bump.needsUpdate=true;
 const material=new THREE.MeshStandardMaterial({map:cloth,bumpMap:bump,bumpScale:.19,roughness:.98,side:THREE.DoubleSide,color:0xffffff});
 const probe=new THREE.Mesh(body.geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));probe.updateMatrixWorld();
 const ray=new THREE.Raycaster(),point=new THREE.Vector3(),direction=new THREE.Vector3();
 const position=body.geometry.attributes.position,indices=body.geometry.attributes.skinIndex,weights=body.geometry.attributes.skinWeight;
 const va=new THREE.Vector3(),vb=new THREE.Vector3(),vc=new THREE.Vector3(),bary=new THREE.Vector3();
 function sample(x,angle){
  direction.set(0,Math.sin(angle),Math.cos(angle));ray.set(new THREE.Vector3(x,0,5),direction);
  const hit=ray.intersectObject(probe,false).find(h=>h.distance>.5);
  if(!hit)throw new Error('Bandage cannot find the torso surface');
  const {a,b,c}=hit.face;va.fromBufferAttribute(position,a);vb.fromBufferAttribute(position,b);vc.fromBufferAttribute(position,c);
  THREE.Triangle.getBarycoord(hit.point,va,vb,vc,bary);
  const coreBones=new Set(['Dummy001','Dummy002','Bone001','Bone002','Bone003','Bone006']);
  const influences=new Map();[a,b,c].forEach((v,j)=>{for(let k=0;k<4;k++){const bone=indices.getComponent(v,k);if(!coreBones.has(body.skeleton.bones[bone].name))continue;influences.set(bone,(influences.get(bone)||0)+weights.getComponent(v,k)*bary.getComponent(j));}});
  if(![...influences.values()].some(w=>w>0))influences.set(body.skeleton.bones.findIndex(b=>b.name==='Dummy001'),1);
  const sorted=[...influences].sort((a,b)=>b[1]-a[1]).slice(0,4),sum=sorted.reduce((s,p)=>s+p[1],0);
  while(sorted.length<4)sorted.push([0,0]);
  return {point:hit.point.clone(),normal:direction.clone(),bones:sorted.map(p=>p[0]),weights:sorted.map(p=>p[1]/sum)};
 }
 const meshes=[];
 for(const spec of [{start:6,end:14,turns:1.7,width:6},{start:-2,end:23,turns:4,width:7},{start:-13,end:26,turns:7,width:7}]){
  const vertices=[],normals=[],uv=[],skinIndex=[],skinWeight=[],faces=[];
  const steps=Math.ceil(spec.turns*100),across=6;
  for(let i=0;i<=steps;i++)for(let j=0;j<=across;j++){
   const t=i/steps,v=j/across,angle=t*Math.PI*2*spec.turns+.8;
   const x=THREE.MathUtils.lerp(spec.start,spec.end,t)+(v-.5)*spec.width;
   const s=sample(x,angle);
   // A tucked edge and slight extra height on successive turns make overlaps readable.
   const lift=.52+t*.3+Math.pow(Math.abs(v-.5)*2,8)*.22;
   point.copy(s.point).addScaledVector(s.normal,lift);
   vertices.push(...point.toArray());normals.push(...s.normal.toArray());uv.push(t*spec.turns*3,v);skinIndex.push(...s.bones);skinWeight.push(...s.weights);
   if(i<steps&&j<across){const k=i*(across+1)+j;faces.push(k,k+1,k+across+1,k+1,k+across+2,k+across+1);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skinIndex,4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skinWeight,4));geometry.setIndex(faces);geometry.computeVertexNormals();
  const mesh=new THREE.SkinnedMesh(geometry,material);mesh.name='Torso cloth wrap';mesh.position.copy(body.position);mesh.quaternion.copy(body.quaternion);mesh.scale.copy(body.scale);body.parent.add(mesh);mesh.bind(body.skeleton,body.bindMatrix);mesh.frustumCulled=false;mesh.visible=false;meshes.push(mesh);
 }
 probe.material.dispose();
 return {setLevel(level){meshes.forEach((m,i)=>m.visible=i===level-1);}};
}
