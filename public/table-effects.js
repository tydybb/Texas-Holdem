/* Presentation only: authoritative turns and deadlines are never delayed. */
(() => {
  let handKey = '', actionTimer, revealTimer, revealing = false, baseline = true;
  let busyUntil = 0, latest = null, dealKey = '', clockOffset = 0;
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
  const table = () => document.querySelector('.table-outer');
  function reset() {
    dealKey = "";
    document.querySelectorAll('.deal-flight,.deal-deck').forEach(el=>el.remove());
    document.querySelectorAll('.dealing-hidden').forEach(el=>el.classList.remove('dealing-hidden'));
    for (const id of timers) clearTimeout(id); timers.clear(); revealing = false; baseline = true; busyUntil = 0;
    document.querySelectorAll('.chip-impact,.street-announcement,.allin-announcement,.action-float,.showdown-title,.showdown-burst,.victory-title,.chip-flight,.table-bet-stack,.fx-spray').forEach(el => el.remove());
    table()?.classList.remove('turn-transition','reveal-pending');
    document.querySelectorAll('.board .pcard').forEach(el=>{el.style.visibility='';});
  }
  function spray(root, kind) {
    const group = document.createElement('div');
    group.className = 'fx-spray ' + kind;
    group.setAttribute('aria-hidden','true');
    const count = root.clientWidth > 720 ? 38 : 20;
    for(let i=0; i<count; i++) {
      const particle = document.createElement('i');
      const t = i * 2.4;
      particle.style.setProperty('--x', Math.cos(t)*(.33+i%5*.04)*root.clientWidth+'px');
      particle.style.setProperty('--y', Math.sin(t)*(.25+i%7*.04)*root.clientHeight+'px');
      particle.style.animationDelay = (i%7)*22+'ms';
      group.appendChild(particle);
    }
    root.appendChild(group);
    later(()=>group.remove(),kind==='payout'?1700:1050);
  }
  function victory(next) {
    const winners = (next.winnerDetails || []).filter(w => w.win > 0);
    if (!winners.length) return;
    const root=table(), compact=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = document.createElement('div'); el.className = 'victory-title';
    el.setAttribute('role','status');el.classList.toggle('multiple-winners',winners.length>1);
    for(const winner of winners) {
      const row=document.createElement('div'); row.className='victory-player';
      const title=document.createElement('strong'); title.textContent=winner.name+' 胜利';
      const hand=document.createElement('span'); hand.textContent=winner.reason==='showdown' ? (winner.desc || '摊牌获胜').split(' · ')[0] : '对手弃牌';
      const award=document.createElement('small');award.className='victory-award';award.textContent='赢得 '+Number(winner.win).toLocaleString('zh-CN')+' 分';
      row.append(title,hand,award); el.appendChild(row);
    }
    // Share the existing pot slot after the flourish, leaving all five cards visible.
    const dock = () => {
      const slot=root.querySelector('.pot-wrap');
      const sideBySide=slot.getBoundingClientRect().left >= root.querySelector('#board').getBoundingClientRect().right;
      el.classList.remove('multiple-winners');
      el.classList.add('fx-docked');
      if(sideBySide)el.textContent = winners.length===1 ? winners[0].name+' 胜利' : winners.length+' 人胜利';
      else if(winners.length>1)el.textContent = winners.map(w=>w.name).join('、')+' 胜利';
      slot.appendChild(el);
    };
    root.appendChild(el);
    if(!compact)spray(root,'payout');
    later(()=>{if(el.isConnected)dock();},2600);
    later(() => el.remove(),6000);
    for(const winner of winners) {
      const player=(next.players||[]).find(p=>!p.empty&&p.name===winner.name);
      if(player)fly(point(document.getElementById('pot')),seatPoint(player.seat),winner.win,'payout');
    }
  }
  document.querySelector('.table-outer').addEventListener('pointerdown',()=>{
    document.querySelector('.victory-title')?.remove();
    document.querySelector('.fx-spray.payout')?.remove();
  });

  function point(el) {
    const root=table(),r=root.getBoundingClientRect(),b=el.getBoundingClientRect();
    const scale=r.width/root.offsetWidth;
    return {x:(b.left+b.width/2-r.left)/scale,y:(b.top+b.height/2-r.top)/scale};
  }
  function seatPoint(seat,front=false) {
    const el=table()?.querySelector('.seat[data-seat="'+seat+'"] .seat-info');if(!el)return null;
    const p=point(el),pot=point(document.getElementById('pot'));
    if(!front)return p;
    const target=el.parentElement.querySelector('.seat-bet-target');
    if(target?.getBoundingClientRect().width)return point(target);
    // Land to the side of the hole cards, toward the felt, not over the cards.
    const cards=el.parentElement.querySelector('.seat-cards');
    const c=cards?.getBoundingClientRect();
    const cp=c?.width?point(cards):p;
    const root=table(),scale=root.getBoundingClientRect().width/root.offsetWidth;
    const faces=[...(cards?.querySelectorAll('.pcard')||[])].map(el=>el.getBoundingClientRect());
    const cardWidth=faces.length?(Math.max(...faces.map(r=>r.right))-Math.min(...faces.map(r=>r.left)))/scale:0;
    const side=p.x>root.offsetWidth/2?-1:1;
    if(p.y>pot.y && !el.parentElement.classList.contains('self-seat'))return {x:p.x,y:p.y-el.offsetHeight/2-14};
    return {x:cp.x+side*(cardWidth/2+22),y:p.y>pot.y?p.y+(pot.y-p.y)*.3:cp.y};
  }
  function impact(at,kind) {
    if(!at)return;
    const el=document.createElement('i');el.className='chip-impact '+kind;
    el.style.left=at.x+'px';el.style.top=at.y+'px';table()?.appendChild(el);later(()=>el.remove(),480);
  }
  function fly(from,to,amount,kind='bet') {
    if(!from||!to||amount<=0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const el=document.createElement('span');el.className='chip-flight';el.textContent=Number(amount).toLocaleString('zh-CN');
    el.style.left=from.x+'px';el.style.top=from.y+'px';
    el.dataset.kind=kind;
    const fan=document.createElement('span');fan.className='chip-fan';fan.setAttribute('aria-hidden','true');
    for(let i=0;i<4;i++){const chip=document.createElement('i');chip.style.setProperty('--i',i);fan.appendChild(chip);}el.prepend(fan);
    const dx=to.x-from.x,dy=to.y-from.y;
    const arc=Math.min(36,Math.hypot(dx,dy)*.18);
    el.animate([
      {transform:'translate(-50%,-50%) scale(.72)',opacity:.6},
      {transform:`translate(calc(-50% + ${dx*.5}px),calc(-50% + ${dy*.5-arc}px)) scale(1.15)`,opacity:1,offset:.5},
      {transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.84)`,opacity:1}
    ],{duration:420,easing:'cubic-bezier(.35,0,.25,1)',fill:'forwards'});
    later(()=>impact(to,kind),390);
    table().appendChild(el);later(()=>el.remove(),450);
  }
  function markers(next) {
    document.querySelectorAll('.table-bet-stack').forEach(el=>el.remove());
    for(const p of next.players || [])if(!p.empty&&p.bet>0&& !['settlement','waiting'].includes(next.phase)) {
      const at=seatPoint(p.seat,true);if(!at)continue;
      const el=document.createElement('span');el.className='table-bet-stack';el.textContent=Number(p.bet).toLocaleString('zh-CN');el.style.left=at.x+'px';el.style.top=at.y+'px';table().appendChild(el);
    }
  }
  function dealHands(next) {
    const d=next.dealing;
    if(!d || Date.now()+clockOffset>=d.endsAt)return;
    const key=next.room+':'+next.handNo+':'+d.startedAt;
    if(dealKey===key)return;
    dealKey=key;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root=table(),r=root.getBoundingClientRect();
    const source={x:r.left+r.width/2,y:r.top+r.height/2};
    const deck=document.createElement('div');deck.className='deal-deck';deck.setAttribute('aria-hidden','true');
    deck.style.left=source.x+'px';deck.style.top=source.y+'px';document.body.appendChild(deck);
    const now=()=>Date.now()+clockOffset;
    for(let round=0;round<2;round++)for(let i=0;i<d.seats.length;i++){
      const seat=d.seats[i],p=next.players.find(p=>p.seat===seat&&!p.empty);
      const group=p?.isYou?document.getElementById('my-cards'):root.querySelector('.seat[data-seat="'+seat+'"] .seat-cards');
      const card=group?.querySelectorAll('.pcard')[round];if(!card)continue;
      const start=d.startedAt+(round*d.seats.length+i)*d.interval,end=start+d.flightMs;
      if(end<=now())continue;
      card.classList.add('dealing-hidden');
      later(()=>{
        const left=end-now();if(left<=0){card.classList.remove('dealing-hidden');return;}
        const target=card.getBoundingClientRect();
        if(!reduced && target.width && target.height){
          const el=document.createElement('div');el.className='deal-flight';el.dataset.seat=String(seat);el.dataset.round=String(round);el.setAttribute('aria-hidden','true');
          el.style.left=source.x+'px';el.style.top=source.y+'px';document.body.appendChild(el);
          const dx=target.left+target.width/2-source.x,dy=target.top+target.height/2-source.y;
          const progress=Math.max(0,1-left/d.flightMs);
          el.style.width=target.width+'px';el.style.height=target.height+'px';
          const offset=dx<0?-1:1;
          const pose=t=>`translate(calc(-50% + ${dx*t}px),calc(-50% + ${dy*t-Math.sin(Math.PI*t)*18}px)) rotate(${offset*36*(1-t)}deg) scale(${.55+.45*t})`;
          el.animate([{transform:pose(progress)},{transform:pose((progress+1)/2)},{transform:pose(1)}],{duration:left,easing:'cubic-bezier(.28,.52,.4,1)',fill:'forwards'});
          later(()=>el.remove(),left);
        }
        later(()=>card.classList.remove('dealing-hidden'),left);
      },Math.max(0,start-now()));
    }
    later(()=>{deck.remove();document.querySelectorAll('.dealing-hidden').forEach(el=>el.classList.remove('dealing-hidden'));},Math.max(0,d.endsAt-now()));
  }

  function update(previous,next,deal=()=>{}) {
    latest = next;
    // Only the showdown publishes a winning combination. Uncontested hands stay private.
    if(next.phase==='settlement'){
      const winning=new Set(next.winnerDetails.filter(w=>w.reason==='showdown').flatMap(w=>w.bestCards));
      document.querySelectorAll('.winner-seat .seat-cards .pcard,#app:has(.self-seat.winner-seat) #my-cards .pcard').forEach(card=>{
        card.classList.toggle('fx-winning',winning.has(card.getAttribute('aria-label')));
      });
    }else if(!previous||previous.phase==='settlement')document.querySelectorAll('.pcard.fx-winning').forEach(card=>card.classList.remove('fx-winning'));
    if(Number.isFinite(next.serverTime))clockOffset=next.serverTime-Date.now();
    const key=next.room+':'+next.handNo;
    if(key!==handKey||baseline||!previous){present(previous,next);markers(next);deal();dealHands(next);return;}
    if(next.dealing){dealHands(next);return;}
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      const seq=Math.max(0,...(previous.actions||[]).map(a=>a.seq));
      if((next.actions||[]).some(a=>a.seq>seq&&a.paid>0))window.PokerAudio?.play('chips');
      present(previous,next);markers(next);deal();return;
    }
    const seq=Math.max(0,...(previous.actions||[]).map(a=>a.seq));
    const actions=(next.actions||[]).filter(a=>a.seq>seq);
    const street=previous.phase!==next.phase;
    if(!actions.length&&!street){return;}
    const wait=Math.max(0,busyUntil-Date.now());
    const settle=next.phase==='settlement';
    const newCards=[...document.querySelectorAll('.board .pcard')].slice((previous.board||[]).length,(next.board||[]).length);
    if(street)newCards.forEach(el=>{el.style.visibility='hidden';});
    const duration=(actions.length?650:0)+(street?450:0)+(settle?3300:0);
    busyUntil=Date.now()+wait+duration;
    if(settle&&(next.revealed||[]).length)table().classList.add('reveal-pending');
    const play=()=>{
      present(previous,next);
      for(const a of actions)if(a.paid>0)later(()=>{window.PokerAudio?.play('chips');fly(seatPoint(a.seat),seatPoint(a.seat,true),a.paid);},180);
      const collectAt=actions.length?650:0;
      if(street)later(()=>{
        const amounts=new Map((previous.players||[]).filter(p=>!p.empty).map(p=>[p.seat,p.bet||0]));
        for(const a of actions)amounts.set(a.seat,(amounts.get(a.seat)||0)+(a.paid||0));
        for(const [seat,amount]of amounts)fly(seatPoint(seat,true),point(document.getElementById('pot')),amount,'collect');
        document.querySelectorAll('.table-bet-stack').forEach(el=>el.remove());
      },collectAt);
      later(()=>{markers(next);newCards.forEach(el=>{el.style.visibility='';});deal();},collectAt+(street?450:0));
    };
    if(wait)later(play,wait);else play();
  }

  function announceAllIn(actions, next) {
    const names=[...new Set(actions.filter(a=>a.allin && a.paid>0).map(a=>(next.players||[]).find(p=>p.seat===a.seat && !p.empty)?.name || a.name).filter(Boolean))];
    if(!names.length)return;
    window.PokerAudio?.play('allin');
    document.querySelectorAll('.allin-announcement').forEach(el=>el.remove());
    const el=document.createElement('div');el.className='allin-announcement';el.setAttribute('role','status');
    const halo=document.createElement('div');halo.className='allin-halo';halo.setAttribute('aria-hidden','true');el.appendChild(halo);
    if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)spray(table(),'flare');
    const label=document.createElement('small');label.textContent='ALL IN';
    const title=document.createElement('strong');title.textContent=names.join('、')+' 梭哈！';el.append(label,title);
    table().appendChild(el);later(()=>el.remove(),1050);
  }
  function present(previous, next) {
    const root = table(); if (!root) return;
    const key = `${next.room}:${next.handNo}`;
    if (key !== handKey) { reset(); handKey = key; }
    const skip = baseline; baseline = false;
    if (skip || !previous || previous.room !== next.room || previous.handNo !== next.handNo) return;
    const lastSeq = Math.max(0, ...(previous.actions || []).map(a => a.seq));
    const actions = (next.actions || []).filter(a => a.seq > lastSeq && ['call','raise','check','fold'].includes(a.action));
    announceAllIn(actions,next);
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      if(next.phase==='settlement' && previous.phase!=='settlement')victory(next);
      return;
    }
    if(window.innerWidth>960 && previous.phase!==next.phase && ['flop','turn','river'].includes(next.phase)){
      const street=document.createElement('div');street.className='street-announcement';street.textContent={flop:'翻牌',turn:'转牌',river:'河牌'}[next.phase];root.appendChild(street);later(()=>street.remove(),950);
    }
    for (const row of actions) {
      const seat = root.querySelector(`.seat[data-seat="${row.seat}"]`); if (!seat) continue;
      const el = document.createElement('div'); el.className = 'action-float' + (row.allin ? ' action-float-allin' : '') + ([2,3,4].includes(Number(seat.dataset.visual)) ? ' action-float-down' : '');
      el.dataset.action=row.action;
      const amount = Number(row.paid || 0).toLocaleString('zh-CN');
      el.textContent = row.allin ? `全下 ${amount}` : row.action === 'raise' ? `${row.to === row.increment ? '下注' : '加注 +'}${Number(row.increment || 0).toLocaleString('zh-CN')}` : row.action === 'call' ? `跟注 ${amount}` : row.action === 'fold' ? '弃牌' : '过牌';
      const info = seat.querySelector('.seat-info');
      if (info) {
        el.style.top = (info.offsetTop + ([2,3,4].includes(Number(seat.dataset.visual)) ? info.offsetHeight - 12 : 12)) + 'px';
        el.style.left = (info.offsetLeft + info.offsetWidth / 2) + 'px';
      }
      seat.appendChild(el); later(() => el.remove(), 1100);
    }
    if (actions.length) {
      root.classList.add('turn-transition'); clearTimeout(actionTimer);
      actionTimer = later(() => root.classList.remove('turn-transition'), previous.phase !== next.phase ? 1100 : 650);
    }
    const showdown = ['showdown','settlement'].includes(next.phase) && (next.revealed || []).length > 0;
    if (showdown && !['showdown','settlement'].includes(previous.phase)) {
      revealing = true; root.classList.add('reveal-pending');
      const title = document.createElement('div'); title.className = 'showdown-title'; title.textContent = '开牌'; root.appendChild(title);
      const burst = document.createElement('div'); burst.className = 'showdown-burst'; burst.setAttribute('aria-hidden','true');
      const delay = actions.length ? 1100 : 450;
      burst.style.setProperty('--fx-delay', delay+'ms');
      const radiusX = Math.min(430, root.clientWidth*.43), radiusY = Math.min(220, root.clientHeight*.46);
      for (let i = 0; i < 24; i++) {
        const coin = document.createElement('i'); const angle = i * Math.PI * 2 / 24;
        coin.className = 'showdown-coin';
        coin.style.setProperty('--coin-x', `${Math.cos(angle) * radiusX * (.88 + (i % 3) * .18)}px`);
        coin.style.setProperty('--coin-y', `${Math.sin(angle) * radiusY * (.88 + (i % 4) * .1)}px`);
        coin.style.setProperty('--coin-spin', `${180 + i * 47}deg`);
        burst.appendChild(coin);
      }
      root.appendChild(burst);
      title.style.animationDelay = delay+'ms';
      clearTimeout(revealTimer);
      revealTimer = later(() => { revealing = false; root.classList.remove('reveal-pending'); title.remove(); burst.remove(); victory(next); }, actions.length ? 2000 : 1350);
    } else if (revealing) root.classList.add('reveal-pending');
    else if (next.phase === 'settlement' && !['showdown','settlement'].includes(previous.phase)) later(() => victory(next), actions.length ? 1100 : 450);
  }
  window.addEventListener('resize',()=>{
    reset();later(()=>{if(latest && table()?.offsetWidth){markers(latest);dealHands(latest);}},0);
  });
  window.PokerTableEffects = { update, reset };
})();
