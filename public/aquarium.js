/* Aquarium rendering is decorative; movement, meals and quotas come from the server. */
(() => {
  'use strict';
  let active = false, connected = false, state = null, frame = 0, last = 0, me = '', transmit, canvas, ctx, width = 0, height = 0, receipt = 0;
  const positions = new Map();
  const moduleQuery=new URL(document.currentScript.src).search;
  let renderer3d=null,renderEntries=[];
  const speciesNames={'8m':'彩鳍鱼',xuanfengyu:'旋风鱼','6m':'河豚','4m':'紫纹鱼','7m':'小丑鱼',huweiyu:'虎尾鱼','30m':'皇冠剑鱼'};
  const $ = id => document.getElementById(id);
  const label = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let lastDetails = '', lastTier = null, lastFeed = -Infinity, upgradedUntil = 0;
  let controlling=false,lastMove=0,pointerTarget=null,controlPending=false;
  // Expand horizontal travel to the viewport; keep body scale uniform and mobile vertical spacing unchanged.
  function geometry(){const side=Math.max(1,Math.min(width,height-35));return {side,spanX:Math.max(1,width),left:0,top:(height-35-side)/2+10};}
  function point(x,y){const g=geometry();return {x:g.left+x*g.spanX,y:g.top+y*g.side};}
  function setControl(enabled){if(!connected||!active)return;if(transmit({type:'aquarium-control',enabled}))controlPending=true;}
  function movePointer(e,force=false){
    const r=canvas.getBoundingClientRect(),g=geometry();pointerTarget={x:Math.max(0,Math.min(1,(e.clientX-r.left-g.left)/g.spanX)),y:Math.max(0,Math.min(1,(e.clientY-r.top-g.top)/g.side))};
    if (controlling) {
      const candidates=(state?.fish||[]).filter(f=>f.name!==me).map(f=>{const p=positions.get(f.name)||f,screen=point(p.x,p.y);return {f,d:Math.hypot(e.clientX-r.left-screen.x,e.clientY-r.top-screen.y),radius:Math.max(20,f.size*geometry().side/(500*1.5**state.tier)*(1.3-(p.z??.5)*.6)*.65)};}).filter(p=>p.d<p.radius).sort((a,b)=>a.d-b.d);
      pointerTarget.target=candidates[0]?.f.name||null;
    }
    if(controlling&&(force||performance.now()-lastMove>65)){lastMove=performance.now();transmit({type:'aquarium-move',...pointerTarget});}
    return pointerTarget;
  }
  setInterval(()=>{if(active&&connected&&controlling){const f=state?.fish.find(f=>f.name===me);if(f)transmit({type:'aquarium-move',...(pointerTarget||{x:f.x,y:f.y})});}},5000);
  function controls() {
    $('aq-control').disabled = !connected || !state || !!state.error;
    $('aq-control').setAttribute('aria-pressed',String(controlling));
    label('aq-control',controlling?'退出控制':'控制我的鱼');
    $('aq-scene').classList.toggle('is-controlled',controlling);
    label('aq-connection', connected ? '实时同步' : '正在重连 · 暂停投喂');
  }
  function feed(x, y) {
    if (!active || !connected || !state || state.remaining <= 0 || state.error || performance.now() - lastFeed < 250) return;
    lastFeed = performance.now();
    transmit({ type: 'aquarium-feed', id: 'feed_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,12), x:Math.max(0,Math.min(1,x)), y:Math.max(0,Math.min(1,y)) });
  }
  function resize() {
    if (!active || !canvas) return;
    const r = canvas.getBoundingClientRect(), ratio = Math.min(window.devicePixelRatio || 1, 2);
    width = r.width; height = r.height;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); ctx.setTransform(ratio, 0, 0, ratio, 0, 0);renderer3d?.resize(width,height);
  }
  function ellipse(x,y,rx,ry,color) { ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);ctx.fill(); }
  function background(t) {
    const timestamp=state?state.serverTime+performance.now()-receipt:Date.now();
    const light=window.AquariumArt.atmosphere(timestamp);
    window.AquariumArt.backdrop(ctx,width,height,reduced.matches?0:t,light);
    renderer3d?.lighting?.(light);
    const watermark=document.querySelector('.aq-watermark');
    if(watermark&&watermark.textContent!==light.label+' · 一起游，慢慢长大。')watermark.textContent=light.label+' · 一起游，慢慢长大。';
  }
  function drawFish(f, t, dt, index) {
    let p=positions.get(f.name);
    const desired=Math.cos(f.angle)>=0?1:-1;
    if(!p){p={x:f.x,y:f.y,heading:{face:desired},tilt:0,phase:index*1.9,z:f.z??.5};positions.set(f.name,p);}
    const pose=window.AquariumMotion.turnPose(p.heading,f.angle,dt,reduced.matches);
    const blend=1-Math.exp(-dt*pose.slowing/110);p.x+=(f.x-p.x)*blend;p.y+=(f.y-p.y)*blend;
    p.tilt+=(Math.sin(f.angle)*.18-p.tilt)*blend;
    p.z+=((f.z??.5)-p.z)*blend;
    const scale=geometry().side/(500*1.5**state.tier),len=f.size*scale*(1.3-p.z*.6);
    const {x,y}=point(p.x,p.y);
    const eating=state.serverTime+(performance.now()-receipt)-f.eatenAt;
    const chasing=state.foods.some(food=>food.fish===f.name);
    p.phase+=dt*pose.slowing/(reduced.matches?430:chasing?120:210);
    const phase=p.phase;
    renderEntries.push({...f,renderDepth:p.z,renderX:x,renderY:y,renderLength:len,hitAge:f.bumpAt?state.serverTime+performance.now()-receipt-f.bumpAt:Infinity,reducedMotion:reduced.matches});
    // Never substitute a different species while the authoritative model loads.
    if(!renderer3d?.has(f.name,f.modelKey||'8m'))return;
    if(f.controlled){ctx.strokeStyle=f.name===me?'#fff0af':'#bce8ec66';ctx.lineWidth=1.5;ctx.setLineDash([3,4]);ctx.beginPath();ctx.ellipse(x,y,len*.65,len*.4,0,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);}
    const impact=state.serverTime+performance.now()-receipt-(f.bumpAt||0);
    if(impact>=0&&impact<800){ctx.strokeStyle='rgba(255,218,157,'+(1-impact/800)+')';ctx.lineWidth=2;for(let i=0;i<7;i++){const a=i*Math.PI*2/7,r=len*.4+impact*.025;ctx.beginPath();ctx.moveTo(x+Math.cos(a)*r,y+Math.sin(a)*r);ctx.lineTo(x+Math.cos(a)*(r+5),y+Math.sin(a)*(r+5));ctx.stroke();}}
    if(eating>=0&&eating<1000) {
      ctx.strokeStyle='rgba(249,221,144,'+(1-eating/1000)+')';ctx.lineWidth=1.5;ctx.beginPath();ctx.arc(x,y,len*.5+eating*.025,0,Math.PI*2);ctx.stroke();
      for(let i=0;i<3;i++){ctx.strokeStyle='rgba(195,250,240,'+(1-eating/1000)+')';ctx.beginPath();ctx.arc(x+Math.sin(i*2)*9,y-eating*.04-i*5,2+i,0,Math.PI*2);ctx.stroke();}
    }
  }
  function drawFishLabels() {
    // Use the interpolated positions from this frame for both fish and captions.
    const fish=renderEntries.filter(f=>renderer3d?.has(f.name,f.modelKey||'8m'));
    const occupied=fish.map(f=>({x:f.renderX,y:f.renderY-f.renderLength*.09,
      halfWidth:f.renderLength*.52,halfHeight:f.renderLength*.57}));
    const shallow=height<280,large=width>=960&&height>=500;
    const labelHeight=shallow?16:large?25:20;
    ctx.font='600 '+(shallow?10:large?13:11)+'px system-ui';ctx.textAlign='center';
    for(const f of fish) {
      const mine=f.name===me,p=positions.get(f.name);
      const text=shallow?f.name:f.name+' · Lv.'+(f.level||1)+(mine&&large?' · 我':'');
      const labelWidth=ctx.measureText(text).width+(shallow?10:16);
      const below=f.renderY+f.renderLength*.5+3;
      const above=f.renderY-f.renderLength*.68-labelHeight-3;
      // Try the closest spot first. Stack above or below a neighbour when
      // both sides are occupied, keeping the last direction on equal scores.
      let x,top,lowest=Infinity;
      for(const upwards of [!!p.labelAbove,!p.labelAbove]){
        for(const [dx,dy] of [[0,0],[-.5,0],[.5,0],[0,1],[-1,0],[1,0],[-.5,1],[.5,1],[-1.5,0],[1.5,0]]){
          const y=upwards?above-dy*(labelHeight+3):below+dy*(labelHeight+3);
          const center=Math.max(labelWidth/2+4,Math.min(width-labelWidth/2-4,f.renderX+dx*labelWidth));
          const candidate=Math.min(height-labelHeight-4,Math.max(4,y));
          const score=occupied.reduce((area,o,i)=>area+(i>=fish.length?4:1)*
            Math.max(0,labelWidth/2+o.halfWidth+2-Math.abs(center-o.x))*
            Math.max(0,labelHeight/2+o.halfHeight+2-Math.abs(candidate+labelHeight/2-o.y)),(dy+Math.abs(dx))*50);
          if(score<lowest){lowest=score;x=center;top=candidate;p.labelAbove=upwards;}
          if(!score)break;
        }
        if(!lowest)break;
      }
      occupied.push({x,y:top+labelHeight/2,halfWidth:labelWidth/2,halfHeight:labelHeight/2});
      if(Math.abs(x-f.renderX)>8||Math.min(Math.abs(top-above),Math.abs(top-below))>8){
        ctx.strokeStyle=mine?'#edc477b3':'#c0e9e376';ctx.lineWidth=1;ctx.beginPath();
        ctx.moveTo(f.renderX,f.renderY);ctx.lineTo(x,top+labelHeight/2);ctx.stroke();
      }
      ctx.fillStyle=mine?'#071520ca':'#07152094';ctx.beginPath();ctx.roundRect(x-labelWidth/2,top,labelWidth,labelHeight,labelHeight/2);ctx.fill();
      ctx.strokeStyle=mine?'#edc477cc':'#c0e9e338';ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle=mine?'#ffe6ad':'#ebf6f6';ctx.fillText(text,x,top+Math.round(labelHeight*.7));
    }
  }
  function draw(t) {
    if (!active || document.hidden) {frame=0;return;}
    if(width<=600&&last&&t-last<1000/30){frame=requestAnimationFrame(draw);return;}
    const dt=Math.min(80,t-(last||t));last=t;
    background(t);renderEntries=[];
    $('aq-scene').toggleAttribute('data-model-loading',!state||!renderer3d||state.fish.some(f=>!renderer3d.has(f.name,f.modelKey||'8m')));
    if(state) {
      for(const food of state.foods) {
        const point=window.AquariumMotion.foodPosition(food,state.serverTime+performance.now()-receipt);
        const rendered=window.AquariumMotion.foodPosition(food,state.serverTime+performance.now()-receipt);
        const g=geometry(),x=g.left+rendered.x*g.spanX,y=g.top+rendered.y*g.side;
        if(point.age<1200){ctx.strokeStyle='rgba(222,253,235,'+(.45*(1-point.age/1200))+')';ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(g.left+food.x*g.spanX,g.top+.025*g.side,8+point.age*.035,2+point.age*.009,0,0,Math.PI*2);ctx.stroke();}
        ctx.strokeStyle='rgba(255,227,165,.13)';ctx.beginPath();ctx.moveTo(x,y-15);ctx.lineTo(x,y-4);ctx.stroke();
        ctx.strokeStyle='rgba(251,218,128,.3)';ctx.lineWidth=1;ctx.beginPath();ctx.arc(x,y,12+Math.sin(t/220)*3,0,Math.PI*2);ctx.stroke();
        for(let i=0;i<3;i++)ellipse(x+(i-1)*5,y+Math.sin(t/180+i)*2,2.6,3.2,'#ffe0a1');
      }
      state.fish.forEach((f,index)=>drawFish(f,t,dt,index));
      drawFishLabels();
      renderer3d?.draw(renderEntries,dt/1000);
    }
    frame=requestAnimationFrame(draw);
  }
  function start() { if(active&&!frame&&!document.hidden){last=0;frame=requestAnimationFrame(draw);} }
  function details() {
    if(!state)return;
    const signature=JSON.stringify([state.fish.map(f=>[f.net,f.todayNet,f.pendingDailyExperience,f.experience,f.nextExperience,f.catchUpExperience,f.meals,f.size,f.injuries,f.level]),state.tier]);if(signature===lastDetails)return;lastDetails=signature;
    $('aq-fish-list').replaceChildren(...state.fish.map((f,index)=>{
      const row=document.createElement('article');row.className='aq-fish-row';
      const title=document.createElement('strong');title.textContent=f.name+' · '+'Lv.'+(f.level||1)+' '+(speciesNames[f.modelKey]||'彩鳍鱼')+(f.name===me?' · 我':'');title.style.color=f.color;
      const text=document.createElement('p');text.textContent=`体长 ${f.size.toFixed(2)} · 累计日常净分 ${f.net>0?'+':''}${f.net} · 冠军 ${f.wins} 次`;
      const fmt=n=>Number(n||0).toFixed(2).replace(/\.?0+$/,'');
      const xp=document.createElement('p');xp.className='aq-xp';
      xp.textContent=`成长经验 ${fmt(f.experience)}${f.nextExperience!==null?' / '+fmt(f.nextExperience)+' · 距下一级 '+fmt(f.remainingExperience):' · 已达最高等级'}`;
      const small=document.createElement('small');small.textContent=`日常 ${fmt(f.dailyExperience)} · 锦标赛 ${fmt(f.tournamentExperience)} · 投喂 ${fmt(f.feedingExperience)} 经验 · 吃食 ${f.meals} 次 · 绷带 ${f.injuries||0}/3`;
      row.append(title,text,xp);
      if(f.nextExperience){const bar=document.createElement('progress');bar.max=f.nextExperience;bar.value=f.experience||0;bar.setAttribute('aria-label',f.name+'成长经验');row.append(bar);}
      row.append(small);
      const pending=document.createElement('small');pending.textContent=`今日净分 ${f.todayNet>0?'+':''}${f.todayNet||0} · 待结算 ${fmt(f.pendingDailyExperience)} 经验（北京时间零点）`;row.append(pending);
      if(f.catchUpExperience>0){const retained=document.createElement('small');retained.textContent=`已保留旧体型，再获 ${fmt(f.catchUpExperience)} 经验后继续长大。`;row.append(retained);}
      return row;
    }));
  }
  window.PokerAquarium={
    enter(name,send) {
      me=name;transmit=send;active=true;state=null;controlling=false;controlPending=false;pointerTarget=null;positions.clear();lastDetails='';lastTier=null;lastFeed=-Infinity;upgradedUntil=0;
      $('aquarium').classList.remove('hidden');$('aq-owner').textContent=name+'的水下时光';$('aq-count').textContent='载入中';
      if(!canvas){
        import('./aquarium-3d.js'+moduleQuery).then(m=>m.createAquarium3D($('aq-scene'))).then(r=>{renderer3d=r;resize();if(!active)r.clear();}).catch(()=>{$('aq-scene').dataset.modelError='3D 暂不可用，请刷新页面重试';});
        canvas=$('aq-canvas');ctx=canvas.getContext('2d');new ResizeObserver(resize).observe(canvas);
        canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;const p=movePointer(e,true);if(controlling){canvas.setPointerCapture(e.pointerId);}else feed(p.x,p.y);});
        canvas.addEventListener('pointermove',e=>{if(controlling&&(e.pointerType==='mouse'||e.buttons))movePointer(e);});
        canvas.addEventListener('pointercancel',()=>{if(controlling)setControl(false);});
        $('aq-control').onclick=()=>{if(!controlPending)setControl(!controlling);};
        document.addEventListener('keydown',e=>{if(active&&e.key==='Escape'&&controlling){e.preventDefault();setControl(false);}});
        $('aq-back').onclick=()=>transmit({type:'return-hall'});
        $('aq-info').onclick=()=>{$('aq-details').showModal();};$('aq-details-close').onclick=()=>$('aq-details').close();
        document.addEventListener('visibilitychange',()=>{if(document.hidden){if(controlling)setControl(false);cancelAnimationFrame(frame);frame=0;}else start();});
      }
      resize();controls();start();$('aq-back').focus();
    },
    update(message) {
      if(!active)return;state=message;receipt=performance.now();controlling=!!message.fish.find(f=>f.name===me)?.controlled;controlPending=false;
      if (controlling && pointerTarget?.target && !message.fish.find(f=>f.name===me)?.pursuitTarget) { const f=message.fish.find(f=>f.name===me);pointerTarget={x:f.x,y:f.y,target:null}; }
      label('aq-count',`${message.remaining} / ${message.limit}`);
      label('aq-tier',`Lv.${message.tier+1} · ${message.tier===0?'浅海鱼缸':'扩容鱼缸'} · 容量 ×${(1.5**(message.tier*2)).toFixed(1)}`);
      if(lastTier!==null&&message.tier>lastTier)upgradedUntil=performance.now()+5000;
      label('aq-hint',message.error||(controlling?'控制中：指向鱼儿会靠近其深度 · Esc 或按钮退出':performance.now()<upgradedUntil?'鱼缸升级了！鱼儿有了更宽敞的家。':message.remaining===0?'今天的鱼食用完了，北京时间零点补充。':'轻触水面投喂，最近的空闲鱼儿会游来吃食。'));
      if(lastTier!==null&&message.tier>lastTier){$('aq-scene').classList.remove('aq-upgrade');void $('aq-scene').offsetWidth;$('aq-scene').classList.add('aq-upgrade');}
      lastTier=message.tier;controls();details();
    },
    connection(value) {connected=value;if(!value){controlling=false;controlPending=false;}if(active)controls();},
    leave() {renderer3d?.clear();controlling=false;controlPending=false;active=false;state=null;cancelAnimationFrame(frame);frame=0;$('aquarium').classList.add('hidden');if($('aq-details').open)$('aq-details').close();}
  };
})();
