/* Resolution-independent fish artwork, with independently articulated fins. */
(() => {
  'use strict';
  const species = [
    { name:'小丑鱼', color:'#ffad52', dark:'#b33d20', h:21 },
    { name:'蓝唐鱼', color:'#479ff6', dark:'#163b9b', h:24 },
    { name:'斗鱼', color:'#f093be', dark:'#8f357c', h:17 },
    { name:'神仙鱼', color:'#c3d9ee', dark:'#536ab3', h:32 },
    { name:'金鱼', color:'#ffcd65', dark:'#d87529', h:26 }
  ];
  function fish(c, index, phase, eating, injuries=0) {
    const opacity=c.globalAlpha;
    const s=injuries>=3?{...species[index%5],color:'#eee7ce',dark:'#aba88f'}:species[index%5], wave=Math.sin(phase), flutter=Math.sin(phase*1.37);
    const path=d=>new Path2D(d);
    function shape(d,fill,stroke) { c.fillStyle=fill;c.fill(path(d));if(stroke){c.strokeStyle=stroke;c.lineWidth=1;c.stroke(path(d));} }
    function oval(x,y,rx,ry,fill) {c.fillStyle=fill;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill();}
    const fin=c.createLinearGradient(-58,-30,-15,25);fin.addColorStop(0,s.color+'55');fin.addColorStop(.6,s.color+'cc');fin.addColorStop(1,s.dark);
    c.save();c.translate(-27,0);c.rotate(wave*.15);c.scale(1,.93+flutter*.07);
    if(index===2)shape('M 4 0 C -12 -35 -44 -39 -40 -16 C -54 -9 -46 14 -35 16 C -36 37 -13 32 4 0 Z',fin,s.color+'88');
    else if(index===4) {shape('M 4 0 C -10 -7 -20 -29 -40 -34 Q -30 -3 -8 3 Q -29 7 -38 31 Q -9 27 4 0',fin,s.color+'88');}
    else shape('M 4 0 Q -8 -8 -27 -22 Q -20 0 -27 22 Q -7 12 4 0',index===1&&injuries<3?'#ffe36f':fin,s.color+'88');
    c.strokeStyle=injuries>=3?'#9d947b':s.color+'88';c.lineWidth=.7;for(let j=-2;j<=2;j++){c.beginPath();c.moveTo(1,0);c.quadraticCurveTo(-10,j*6,-(index===2?36:23),j*9);c.stroke();}c.restore();
    c.save();c.rotate(flutter*.025);
    if(index===3){shape('M -22 -13 Q -12 -42 1 -58 Q 7 -39 21 -19 Z',fin);shape('M -19 17 Q -7 43 0 53 Q 9 38 23 18 Z',fin);c.strokeStyle='#d8f5efaa';c.lineWidth=1.3;for(const dx of [0,7]){c.beginPath();c.moveTo(13+dx,20);c.quadraticCurveTo(9+dx,42,-9+dx+wave*3,58);c.stroke();}}
    else {shape(`M -24 -9 Q -13 ${index===2?-40:-35} 16 -22 L 27 -10 Z`,fin);shape(`M -21 10 Q -13 ${index===2?36:29} 18 20 L 26 10 Z`,fin);}
    c.restore();
    const body=c.createLinearGradient(0,-s.h,0,s.h);body.addColorStop(0,'#fff5d8');body.addColorStop(.18,s.color);body.addColorStop(.6,s.color);body.addColorStop(1,s.dark);
    const outline=path(`M 35 1 C 37 ${-s.h*.8} 13 ${-s.h*1.35} -8 ${-s.h} C -24 ${-s.h*.9} -32 -10 -29 0 C -30 17 -13 ${s.h*1.25} 9 ${s.h} C 25 ${s.h} 34 13 35 1 Z`);
    c.fillStyle=body;c.fill(outline);c.save();c.clip(outline);
    if(index===0&&injuries<3){for(const x of [-20,0,20]){c.strokeStyle='#723c2d';c.lineWidth=11;c.beginPath();c.moveTo(x-4,-27);c.quadraticCurveTo(x+6,0,x-3,27);c.stroke();c.strokeStyle='#fff8e2';c.lineWidth=7;c.stroke();}}
    if(index===1&&injuries<3){shape('M -30 -6 Q -10 -25 19 -15 Q 8 -3 -7 -4 Q -23 7 -28 15 L -34 0 Z','#112d63');oval(-3,-8,10,5,'#568bf4');}
    if(index===3){for(const x of [-16,2,22]){c.fillStyle='#34477d99';c.fillRect(x-4,-38,7,75);}}
    if(index===4&&injuries<3){for(let y=-14;y<18;y+=8)for(let x=-20;x<21;x+=9){c.strokeStyle='#ffe5a75c';c.lineWidth=.6;c.beginPath();c.arc(x+(y%3)*2,y,4,-1.1,1.1);c.stroke();}}
    if(index===2&&injuries<3){for(let i=0;i<20;i++)oval(-18+i*2,Math.sin(i*2)*9,1.3,1,'#badffee0');}
    if(injuries){
      c.save();c.rotate(-.32);const bands=injuries===3?[-32,-22,-12,-2,8,18,28,38]:injuries===2?[-12,12]:[-5];
      for(const x of bands){c.fillStyle='#f5edda';c.fillRect(x-5,-45,10,90);c.strokeStyle='#b2a58c';c.lineWidth=.7;c.strokeRect(x-5,-45,10,90);c.strokeStyle='#d6c8ad';for(let y=-32;y<35;y+=5){c.beginPath();c.moveTo(x-3,y);c.lineTo(x+3,y+.5);c.stroke();}}
      c.restore();
      if(injuries>=2){c.save();c.rotate(.5);c.fillStyle='#e5dbc2';c.fillRect(-42,4,84,7);c.strokeStyle='#b0a48b';c.lineWidth=.8;c.strokeRect(-42,4,84,7);c.restore();}
    }
    c.globalAlpha=opacity*.22;oval(-6,-s.h*.47,19,4,'white');c.globalAlpha=opacity;c.restore();
    c.save();c.translate(3,7);c.rotate(-.3+flutter*.22);shape('M 5 -3 Q -7 -9 -14 2 Q -8 15 5 3 Z',s.color+'bb','#ffffff55');c.restore();
    oval(23,-5,6.2,7.2,'#fff8e5');oval(24,-4.5,4,4.8,'#153247');oval(25,-7,1.7,1.8,'white');oval(22.5,-2.5,.8,.8,'#9ee7ee');
    c.strokeStyle=s.dark;c.lineWidth=1;c.beginPath();c.arc(17,2,10,1.3,2.6);c.stroke();
    if(eating)oval(32,2,3,4,'#3f3540');else{c.strokeStyle='#533947';c.beginPath();c.moveTo(30,3);c.quadraticCurveTo(33,5,34,2);c.stroke();}
  }
  function atmosphere(timestamp) {
    const hour = ((timestamp / 3600000 + 8) % 24 + 24) % 24;
    const smooth = n => { n = Math.max(0, Math.min(1, n)); return n*n*(3-2*n); };
    const daylight = smooth((hour-5)/3) * (1-smooth((hour-17)/3));
    const warmth = Math.max(0,1-Math.abs(hour-6.5)/1.5,1-Math.abs(hour-18)/1.5);
    return {daylight,warmth,label:hour<5||hour>=20?'月夜':hour<8?'晨曦':hour<17?'日光':hour<20?'暮色':'月夜'};
  }
  function backdrop(c,w,h,t,light={daylight:1,warmth:0}) {
    const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#9cddd3');g.addColorStop(.25,'#4caaa9');g.addColorStop(.65,'#227885');g.addColorStop(1,'#144c65');c.fillStyle=g;c.fillRect(0,0,w,h);
    const glow=c.createRadialGradient(w*.3,0,0,w*.3,0,w*.8);glow.addColorStop(0,'#efffde77');glow.addColorStop(1,'#b7eee000');c.fillStyle=glow;c.fillRect(0,0,w,h);
    for(let i=0;i<5;i++){c.fillStyle='#e2ffe513';c.beginPath();const x=w*(i*.25-.2)+Math.sin(t/12000+i)*10;c.moveTo(x,0);c.lineTo(x+w*.045,0);c.lineTo(x+w*.32,h);c.lineTo(x+w*.12,h);c.fill();}
    // Distant reef silhouettes establish depth, while the central swimming space stays clear.
    for(let layer=0;layer<2;layer++){c.fillStyle=layer?'#19596966':'#78b6b540';c.beginPath();c.moveTo(0,h);for(let i=0;i<=12;i++){const x=i*w/12,y=h*(.85+.06*Math.sin(i*1.8+layer));c.quadraticCurveTo(x-w/24,y-10,x,y);}c.lineTo(w,h);c.fill();}
    const sand=c.createLinearGradient(0,h-55,0,h);sand.addColorStop(0,'#bac8aa');sand.addColorStop(1,'#779c91');c.fillStyle=sand;c.beginPath();c.moveTo(0,h-36);c.bezierCurveTo(w*.3,h-67,w*.65,h-20,w,h-43);c.lineTo(w,h);c.lineTo(0,h);c.fill();
    for(let i=0;i<40;i++){const x=i*137%997/997*w,y=h-4-i*13%34;c.fillStyle=i%2?'#edf0c750':'#527c7440';c.beginPath();c.ellipse(x,y,1+i%3,.8,0,0,Math.PI*2);c.fill();}
    function rock(x,y,r){const g=c.createLinearGradient(x-r,y-r,x+r,y+r);g.addColorStop(0,'#99b2ad');g.addColorStop(.6,'#507d82');g.addColorStop(1,'#35606d');c.fillStyle=g;c.beginPath();c.moveTo(x-r,y+8);c.bezierCurveTo(x-r*1.1,y-r*.7,x-r*.2,y-r*1.1,x+r*.6,y-r*.5);c.quadraticCurveTo(x+r*1.2,y,x+r,y+9);c.closePath();c.fill();c.strokeStyle='#cee0c733';c.lineWidth=1;c.stroke();}
    rock(w*.07,h-24,Math.min(45,w*.09));rock(w*.91,h-23,Math.min(61,w*.11));rock(w*.98,h-14,28);
    function plant(x,size,color,offset){c.save();c.translate(x,h-22);c.strokeStyle=color;c.lineWidth=2;c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(-8,-size*.5,Math.sin(t/2300+offset)*7,-size);c.stroke();for(let i=1;i<6;i++){const y=-i*size/6,side=i%2?1:-1,sway=Math.sin(t/2300+offset+i*.15)*4;c.fillStyle=color;c.beginPath();c.moveTo(0,y);c.bezierCurveTo(side*24+sway,y-4,side*30+sway,y-25,side*17+sway,y-21);c.quadraticCurveTo(side*5,y-22,0,y);c.fill();c.strokeStyle='#c4e7bd40';c.lineWidth=.7;c.beginPath();c.moveTo(0,y);c.lineTo(side*18+sway,y-18);c.stroke();}c.restore();}
    const plantH=Math.min(h*.27,135);plant(w*.045,plantH,'#397f79',1);plant(w*.13,plantH*.65,'#73aa8e',2);plant(w*.91,plantH*.8,'#478e85',3);plant(w*.98,plantH*1.15,'#8cb798',4);
    // Ribbon grasses grow in uneven banks, leaving the centre open for fish.
    const blades = w < 600 ? 32 : 54;
    for(let i=0;i<blades;i++){
      const bank=i%2,cluster=(i*0.61803398875)%1;
      const x=bank?w*(.81+.19*cluster):w*(.19*cluster),base=h-20+(i%5)*3;
      const length=Math.min(h*.4,210)*(.35+((i*37)%101)/150);
      const sway=Math.sin(t/3100+i*.9)*length*.07,lean=Math.sin(i*2.3)*length*.15;
      const color=c.createLinearGradient(x,base,x,base-length);color.addColorStop(0,'#244f43');color.addColorStop(1,i%3?'#609b6e':'#8ab88a');
      c.fillStyle=color;c.beginPath();c.moveTo(x-3,base);c.bezierCurveTo(x+lean-8,base-length*.35,x+sway+lean-6,base-length*.8,x+sway+lean,base-length);c.bezierCurveTo(x+sway+lean+3,base-length*.7,x+lean+6,base-length*.3,x+3,base);c.fill();
    }
    for(let i=0;i<6;i++)plant(w*(i<3?.055+i*.047:.85+(i-3)*.055),plantH*(.4+(i%3)*.23),i%2?'#579b78':'#367e66',i+6);
    // Small bubble streams vary in speed and size, without covering the entire tank.
    const bubbles=w<600?22:38;
    for(let i=0;i<bubbles;i++){
      const base=[.11,.87,.94][i%3]*w,progress=((t*(.018+(i%5)*.003)+i*71)%(h+30))/(h+30);
      const x=base+Math.sin(t/1800+i)*5+Math.sin(progress*8+i)*9,y=h-progress*(h+30),r=1.3+(i%4)*.8;
      c.strokeStyle='rgba(222,255,245,'+(.16+(1-progress)*.17)+')';c.lineWidth=.8;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.stroke();
      c.fillStyle='#edfff477';c.beginPath();c.arc(x-r*.3,y-r*.35,.7,0,Math.PI*2);c.fill();
    }
    // Tint only the environment; fish keep their own readable scene lighting.
    c.fillStyle=`rgba(4,17,49,${(1-light.daylight)*.66})`;c.fillRect(0,0,w,h);
    if(light.warmth){const sunset=c.createLinearGradient(0,0,0,h);sunset.addColorStop(0,`rgba(255,174,101,${light.warmth*.25})`);sunset.addColorStop(1,'rgba(255,174,101,0)');c.fillStyle=sunset;c.fillRect(0,0,w,h);}
    const shimmer=c.createRadialGradient(w*.65,0,0,w*.65,0,Math.max(w,h)*.7);shimmer.addColorStop(0,`rgba(166,215,255,${(1-light.daylight)*.13})`);shimmer.addColorStop(1,'rgba(166,215,255,0)');c.fillStyle=shimmer;c.fillRect(0,0,w,h);
    c.strokeStyle='#eaffed88';c.lineWidth=1;c.beginPath();c.moveTo(12,10);c.quadraticCurveTo(w*.5,15+Math.sin(t/4000)*2,w-12,10);c.stroke();
    const edge=c.createLinearGradient(0,0,w,0);edge.addColorStop(0,'#e9ffe833');edge.addColorStop(.03,'#e9ffe800');edge.addColorStop(.95,'#e9ffe800');edge.addColorStop(1,'#e9ffe822');c.fillStyle=edge;c.fillRect(0,0,w,h);
  }
  function front(c,index,phase,injuries){
    const s=species[index%5],h=Math.min(28,s.h+3),color=injuries>=3?'#e9e0c8':s.color;
    function oval(x,y,rx,ry,fill){c.fillStyle=fill;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill();}
    const flap=Math.sin(phase)*3;oval(-20,4,11,5+flap*.3,color+'aa');oval(20,4,11,5-flap*.3,color+'aa');
    const g=c.createLinearGradient(-20,-h,20,h);g.addColorStop(0,'#fff8e2');g.addColorStop(.35,color);g.addColorStop(1,injuries>=3?'#aaa28b':s.dark);oval(0,0,21,h,g);
    c.save();c.beginPath();c.ellipse(0,0,21,h,0,0,Math.PI*2);c.clip();
    if(index===0&&!injuries){c.fillStyle='#fff5d9';c.fillRect(-4,-h,8,h*2);}
    if(injuries){c.rotate(-.23);for(let i=0;i<(injuries===3?7:injuries);i++){const y=injuries===3?-h+i*8:-6+i*13;c.fillStyle='#f0e7d2';c.fillRect(-28,y,56,7);c.strokeStyle='#b7a990';c.lineWidth=.7;c.strokeRect(-28,y,56,7);}}c.restore();
    for(const x of [-10,10]){oval(x,-5,5.8,7,'#fffae8');oval(x*.86,-4.5,3.3,4.4,'#143349');oval(x*.86+1,-6.7,1.2,1.5,'white');}
    c.strokeStyle='#61483d';c.lineWidth=1.3;c.beginPath();c.arc(0,5,3,.1,Math.PI-.1);c.stroke();
  }
  window.AquariumArt={species,fish,front,backdrop,atmosphere};
})();
