import * as THREE from './vendor/three.module.js';

// Wrap actual posed surfaces, retaining triangle/barycentric anchors for animation.
export function createModelBandages(wrapper,root,options={}){
 wrapper.updateMatrixWorld(true);root.traverse(o=>o.skeleton?.update());
 const inverse=new THREE.Matrix4().copy(wrapper.matrixWorld).invert(),sources=[],probes=[];
 const point=new THREE.Vector3(),matrix=new THREE.Matrix4();
 root.traverse(source=>{if(!source.isMesh)return;
  const geometry=source.geometry.clone(),positions=geometry.attributes.position;
  matrix.multiplyMatrices(inverse,source.matrixWorld);
  for(let i=0;i<positions.count;i++){source.getVertexPosition(i,point).applyMatrix4(matrix);positions.setXYZ(i,point.x,point.y,point.z);}
  geometry.computeBoundingBox();geometry.computeBoundingSphere();
  const probe=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));probe.userData.source=source;probe.updateMatrixWorld();probes.push(probe);sources.push(source);
 });
 const bounds=new THREE.Box3();probes.forEach(p=>bounds.expandByObject(p));const size=bounds.getSize(new THREE.Vector3()),mid=bounds.getCenter(new THREE.Vector3());
 const sections=[];
 for(let n=0;n<40;n++){
  const x=bounds.min.x+size.x*(n+.5)/40,ys=[],zs=[];
  for(const p of probes){const pos=p.geometry.attributes.position;for(let k=0;k<pos.count;k++){point.fromBufferAttribute(pos,k);if(Math.abs(point.x-x)<size.x*.045){ys.push(point.y);zs.push(point.z);}}}
  ys.sort((a,b)=>a-b);zs.sort((a,b)=>a-b);
  const q=(arr,t)=>arr[Math.min(arr.length-1,Math.floor(arr.length*t))]||0;
  sections.push({x,y:(q(ys,.1)+q(ys,.9))/2,z:(q(zs,.1)+q(zs,.9))/2,area:q(zs,.9)-q(zs,.1)});
 }
 const peak=Math.max(...sections.map(s=>s.area)),torso=sections.filter(s=>s.area>peak*.35);
 const bodyMin=torso.length?torso[0].x:bounds.min.x,bodyMax=torso.length?torso.at(-1).x:bounds.max.x;
 const bodyLength=bodyMax-bodyMin,bodyX=(bodyMax+bodyMin)/2;
 const ceiling=options.wrapMaxY===undefined?Infinity:bounds.min.y+size.y*options.wrapMaxY;
 const validHit=h=>h.point.y<=ceiling;
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=128;const ctx=canvas.getContext('2d');let seed=93;
 const pixels=ctx.createImageData(512,128);for(let y=0;y<128;y++)for(let x=0;x<512;x++){
  seed=(1664525*seed+1013904223)>>>0;const weave=(x%6<2?-15:3)+(y%6<2?-12:3),edge=Math.min(y,127-y)<5?-17:0,noise=(seed/4294967296-.5)*10;
  pixels.data.set([233+weave+edge+noise,225+weave+edge+noise,205+weave+edge+noise,255],(y*512+x)*4);
 }ctx.putImageData(pixels,0,0);
 const texture=new THREE.CanvasTexture(canvas);texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
 const bump=texture.clone();bump.colorSpace=THREE.NoColorSpace;bump.needsUpdate=true;
 const material=new THREE.MeshStandardMaterial({map:texture,bumpMap:bump,bumpScale:.004,roughness:.98,side:THREE.DoubleSide});
 const layers=new Map();let active=null;
 const ray=new THREE.Raycaster(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),bary=new THREE.Vector3();
 function build(level){
  const spec=[null,{start:.02,end:.15,turns:2,width:.105},{start:-.13,end:.3,turns:4,width:.14},{start:-.28,end:.38,turns:7,width:.12}][level];
  const segments=spec.turns*56,across=4,vertices=[],uv=[],indices=[],anchors=[];
  for(let i=0;i<=segments;i++)for(let j=0;j<=across;j++){
   const t=i/segments,v=j/across,angle=t*Math.PI*2*spec.turns+.7,x=bodyX+bodyLength*(THREE.MathUtils.lerp(spec.start,spec.end,t)+(v-.5)*spec.width);
   // Reuse the measured torso centreline rather than including distant fins.
   const section=sections.reduce((a,b)=>Math.abs(a.x-x)<Math.abs(b.x-x)?a:b);
   const centre=new THREE.Vector3(x,Number.isFinite(ceiling)?(bounds.min.y+ceiling)/2:section.y,mid.z);
   const direction=new THREE.Vector3(0,Math.cos(angle),Math.sin(angle));ray.set(centre,direction);
   let hit=ray.intersectObjects(probes,false).find(h=>h.distance>.002&&validHit(h));
   if(!hit){ray.set(centre.clone().addScaledVector(direction,3),direction.clone().negate());hit=ray.intersectObjects(probes,false).find(validHit);}
   if(!hit){for(const delta of [-.006,.006,-.015,.015]){const origin=centre.clone();origin.x+=size.x*delta;ray.set(origin,direction);hit=ray.intersectObjects(probes,false).find(validHit);if(hit)break;}}
   if(!hit){for(const dy of [-.05,.05,-.12,.12]){const origin=centre.clone();origin.y+=size.y*dy;ray.set(origin.clone().addScaledVector(direction,3),direction.clone().negate());hit=ray.intersectObjects(probes,false).find(validHit);if(hit)break;}}
   if(!hit){
    // Open fin/gill seams have no radial hit. Anchor to the closest real triangle,
    // instead of leaving holes or attaching cloth to a point outside the model.
    const target=centre.clone().add(new THREE.Vector3(0,direction.y*size.y*.36,direction.z*size.z*.36));
    const triangle=new THREE.Triangle(),closest=new THREE.Vector3();let distance=Infinity;
    for(const probe of probes){const pos=probe.geometry.attributes.position,index=probe.geometry.index;
     for(let f=0;f<(index?.count||pos.count);f+=3){const ids=[0,1,2].map(k=>index?index.getX(f+k):f+k);triangle.a.fromBufferAttribute(pos,ids[0]);triangle.b.fromBufferAttribute(pos,ids[1]);triangle.c.fromBufferAttribute(pos,ids[2]);triangle.closestPointToPoint(target,closest);if(closest.y>ceiling)continue;
      const score=closest.distanceToSquared(target)+25*(closest.x-x)**2;
      if(score<distance){distance=score;hit={point:closest.clone(),object:probe,face:{a:ids[0],b:ids[1],c:ids[2]}};}
     }
    }
   }
   if(!hit)throw new Error('没有可用于包扎的三角面');
   const pos=hit.object.geometry.attributes.position,face=hit.face;a.fromBufferAttribute(pos,face.a);b.fromBufferAttribute(pos,face.b);c.fromBufferAttribute(pos,face.c);THREE.Triangle.getBarycoord(hit.point,a,b,c,bary);
   const lift=.035+t*.009+Math.pow(Math.abs(v-.5)*2,8)*.005;
   anchors.push({source:hit.object.userData.source,ids:[face.a,face.b,face.c],weights:bary.toArray(),direction:direction.clone(),lift});
   point.copy(hit.point).addScaledVector(direction,lift);vertices.push(...point.toArray());uv.push(t*spec.turns*3,v);
   if(i<segments&&j<across){const k=i*(across+1)+j;indices.push(k,k+1,k+across+1,k+1,k+across+2,k+across+1);}
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,material);mesh.name='Surface-following cloth';mesh.frustumCulled=false;mesh.visible=false;wrapper.add(mesh);
  return {mesh,anchors};
 }
 const matrices=new Map(),posed=new Map();
 function update(){if(!active)return;wrapper.updateMatrixWorld(true);inverse.copy(wrapper.matrixWorld).invert();
  for(const source of sources){source.skeleton?.update();matrices.set(source,new THREE.Matrix4().multiplyMatrices(inverse,source.matrixWorld));posed.set(source,new Map());}
  const positions=active.mesh.geometry.attributes.position;
  active.anchors.forEach((anchor,i)=>{point.set(0,0,0);const cache=posed.get(anchor.source);anchor.ids.forEach((id,j)=>{let vertex=cache.get(id);if(!vertex){vertex=anchor.source.getVertexPosition(id,new THREE.Vector3()).applyMatrix4(matrices.get(anchor.source));cache.set(id,vertex);}point.addScaledVector(vertex,anchor.weights[j]);});point.addScaledVector(anchor.direction,anchor.lift);positions.setXYZ(i,point.x,point.y,point.z);});
  positions.needsUpdate=true;active.mesh.geometry.computeVertexNormals();
 }
 return {setLevel(level){if(active)active.mesh.visible=false;active=null;if(level){if(!layers.has(level))layers.set(level,build(level));active=layers.get(level);active.mesh.visible=true;update();}},update,dispose(){probes.forEach(p=>{p.geometry.dispose();p.material.dispose();});if(!layers.size){material.dispose();texture.dispose();bump.dispose();}}};
}
