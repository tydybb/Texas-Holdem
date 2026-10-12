import * as THREE from './vendor/three.module.js';

// Original lightweight mesh: an elliptical, tapered body with separately hinged fins.
export function createClownfish() {
  const root=new THREE.Group();root.name='Clownfish';
  const orange=new THREE.MeshPhysicalMaterial({color:0xf88a21,roughness:.42,metalness:0,clearcoat:.25,clearcoatRoughness:.35,side:THREE.DoubleSide});
  const black=new THREE.MeshStandardMaterial({color:0x232b2b,roughness:.48});
  const cream=new THREE.MeshPhysicalMaterial({color:0xfff3d9,roughness:.32,clearcoat:.3});
  const iris=new THREE.MeshPhysicalMaterial({color:0x151d20,roughness:.13,clearcoat:1,clearcoatRoughness:.08});
  const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256;
  const context=canvas.getContext('2d'),pixels=context.createImageData(512,256);
  for(let y=0;y<256;y++)for(let x=0;x<512;x++){
    const u=x/511,v=y/255,warp=Math.sin(v*Math.PI*4)*.012;
    const stripe=Math.min(Math.abs(u-.16+warp),Math.abs(u-.48-warp*.6),Math.abs(u-.78+warp));
    const white=stripe<.047,dark=!white&&stripe<.061;
    const grain=Math.sin(x*1.7+y*2.3)*1.4+Math.cos(x*.3-y*.51)*1.2;
    const rgb=white?[250,245,222]:dark?[32,39,36]:[239,111+Math.cos(v*6.28)*9,17];
    const i=(y*512+x)*4;pixels.data[i]=rgb[0]+grain;pixels.data[i+1]=rgb[1]+grain;pixels.data[i+2]=rgb[2]+grain;pixels.data[i+3]=255;
  }
  context.putImageData(pixels,0,0);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
  const bodyMaterial=new THREE.MeshPhysicalMaterial({map:texture,roughness:.43,clearcoat:.22,clearcoatRoughness:.4});
  const positions=[],uv=[],indices=[],rings=64,sides=48;
  for(let i=0;i<=rings;i++){
    const u=i/rings,x=-1+u*2;
    const envelope=Math.pow(Math.sin(Math.PI*u),.7),fullness=.75+.36*u;
    const ry=.53*envelope*fullness,rz=.30*envelope*(.7+.5*u);
    for(let j=0;j<=sides;j++){const a=j/sides*Math.PI*2;positions.push(x,ry*Math.cos(a),rz*Math.sin(a));uv.push(u,j/sides);}
  }
  for(let i=0;i<rings;i++)for(let j=0;j<sides;j++){const a=i*(sides+1)+j,b=a+sides+1;indices.push(a,a+1,b,b,a+1,b+1);}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();
  const body=new THREE.Mesh(geometry,bodyMaterial);body.name='Body';root.add(body);
  const rest=new Float32Array(geometry.attributes.position.array);
  function sphere(name,x,y,z,sx,sy,sz,material){const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,24,16),material);mesh.name=name;mesh.position.set(x,y,z);mesh.scale.set(sx,sy,sz);root.add(mesh);return mesh;}
  for(const sign of [-1,1]){
    sphere('Eye rim',.64,.13,sign*.235,.135,.14,.06,black);
    sphere('Eye',.65,.14,sign*.266,.11,.115,.043,cream);
    sphere('Pupil',.672,.14,sign*.299,.067,.077,.025,iris);
    sphere('Eye highlight',.69,.171,sign*.321,.018,.022,.007,new THREE.MeshBasicMaterial({color:0xffffff}));
    const gillCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(.43,.29,sign*.252),new THREE.Vector3(.35,.06,sign*.311),new THREE.Vector3(.40,-.20,sign*.275)]);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(gillCurve,14,.008,5,false),new THREE.MeshStandardMaterial({color:0xb6521c,roughness:.65})));
  }
  const lip=sphere('Lip',.98,-.035,0,.06,.063,.085,orange);
  const mouth=sphere('Mouth',1.027,-.039,0,.011,.028,.047,black);
  function fin(name,shape,anchor,rays){
    const group=new THREE.Group();group.name=name;group.position.copy(anchor);
    const geo=new THREE.ShapeGeometry(shape,18);const attr=geo.attributes.position;
    for(let i=0;i<attr.count;i++)attr.setZ(i,Math.sin(attr.getX(i)*4)*Math.sin(attr.getY(i)*3)*.018);geo.computeVertexNormals();
    const membrane=new THREE.Mesh(geo,orange);group.add(membrane);
    const outline=shape.getPoints(40).map(p=>new THREE.Vector3(p.x,p.y,Math.sin(p.x*4)*Math.sin(p.y*3)*.018));
    const curve=new THREE.CatmullRomCurve3(outline,false,'centripetal');
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve,60,.014,5,false),black));
    for(const [a,b] of rays){const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a),new THREE.Vector3(...b)]);group.add(new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xd5ac52,transparent:true,opacity:.65})));}
    root.add(group);return group;
  }
  const tailShape=new THREE.Shape();tailShape.moveTo(0,.075);tailShape.bezierCurveTo(-.18,.16,-.43,.42,-.60,.38);tailShape.quadraticCurveTo(-.72,0,-.60,-.38);tailShape.bezierCurveTo(-.40,-.40,-.19,-.13,0,-.075);tailShape.closePath();
  const tailRays=[];for(let i=-4;i<=4;i++)tailRays.push([[0,0,.012],[-.6,i*.077,.012]]);
  const tail=fin('Tail hinge',tailShape,new THREE.Vector3(-.92,0,0),tailRays);
  const dorsalShape=new THREE.Shape();dorsalShape.moveTo(-.75,.23);dorsalShape.quadraticCurveTo(-.62,.6,-.38,.72);dorsalShape.bezierCurveTo(-.15,.8,.0,.62,.48,.43);dorsalShape.quadraticCurveTo(-.10,.50,-.75,.23);
  const dorsalRays=[];for(let i=0;i<8;i++){const x=-.65+i*.12;dorsalRays.push([[x,.33,.012],[x-.01,.65-Math.abs(x+.3)*.28,.012]]);}
  const dorsal=fin('Dorsal fin',dorsalShape,new THREE.Vector3(),dorsalRays);
  const lowerShape=new THREE.Shape();lowerShape.moveTo(-.64,-.25);lowerShape.quadraticCurveTo(-.60,-.67,-.36,-.63);lowerShape.quadraticCurveTo(-.12,-.61,.15,-.47);lowerShape.closePath();
  const lower=fin('Anal fin',lowerShape,new THREE.Vector3(),[]);
  const pectorals=[];
  for(const sign of [-1,1]){const shape=new THREE.Shape();shape.moveTo(0,0);shape.bezierCurveTo(-.1,-.02,-.4,-.08,-.39,-.31);shape.quadraticCurveTo(-.14,-.43,0,-.06);shape.closePath();const f=fin('Pectoral fin',shape,new THREE.Vector3(.23,-.02,sign*.28),[[[0,-.03,.012],[-.3,-.25,.012]]]);f.rotation.y=sign*.6;pectorals.push(f);}
  root.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  return {root,update(time,speed=1){
    const phase=time*(4+speed*2.4),wave=Math.sin(phase);
    const attr=geometry.attributes.position;
    for(let i=0;i<attr.count;i++){const x=rest[i*3],weight=Math.max(0,(-x+.25)/1.25);attr.setZ(i,rest[i*3+2]+Math.sin(phase+x*2)*.065*weight*weight);}
    attr.needsUpdate=true;
    tail.rotation.y=wave*.30;tail.position.z=Math.sin(phase-2)*.04;
    dorsal.rotation.x=Math.sin(phase+.8)*.035;lower.rotation.x=-Math.sin(phase)*.04;
    pectorals.forEach((f,i)=>{f.rotation.y=(i===0?-1:1)*(.55+Math.sin(phase*1.3)*.20);});
    mouth.scale.y=.028*(1+Math.sin(time*2)*.15);lip.scale.y=.063*(1+Math.sin(time*2)*.05);
  }};
}
