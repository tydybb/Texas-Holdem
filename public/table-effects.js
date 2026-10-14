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
    document.querySelectorAll('.allin-announcement,.action-float,.showdown-title,.showdown-burst,.victory-title,.chip-flight,.table-bet-stack').forEach(el => el.remove());
    table()?.classList.remove('turn-transition','reveal-pending');
    document.querySelectorAll('.board .pcard').forEach(el=>{el.style.visibility='';});
  }
  function victory(next) {
    const names = [...new Set((next.winnerDetails || []).filter(w => w.win > 0).map(w => w.name))];
    if (!names.length) return;
    const el = document.createElement('div'); el.className = 'victory-title';
    el.textContent = '';
    for(const name of names) {
      const winner=next.winnerDetails.find(w=>w.name===name && w.win>0);
      const row=document.createElement('div'); row.className='victory-player';
      const title=document.createElement('strong'); title.textContent='🏆 '+name+' 胜利';
      const hand=document.createElement('span'); hand.textContent=winner.reason==='showdown' ? (winner.desc || '摊牌获胜').split(' · ')[0] : '全员弃牌获胜';
      row.append(title,hand); el.appendChild(row);
    }
    table()?.appendChild(el); later(() => el.remove(),6000);
    for(const winner of next.winnerDetails || []) {
      const player=(next.players||[]).find(p=>!p.empty&&p.name===winner.name);
      if(player)fly(point(document.getElementById('pot')),seatPoint(player.seat),winner.win);
    }
  }

  function point(el) {
    const root=table(),r=root.getBoundingClientRect(),b=el.getBoundingClientRect();
    const scale=r.width/root.offsetWidth;
    return {x:(b.left+b.width/2-r.left)/scale,y:(b.top+b.height/2-r.top)/scale};
  }
  function seatPoint(seat,front=false) {
    const el=table()?.querySelector('.seat[data-seat="'+seat+'"] .seat-info');if(!el)return null;
    const p=point(el),pot=point(document.getElementById('pot'));
    if(!front)return p;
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
  function fly(from,to,amount) {
    if(!from||!to||amount<=0)return;
    const el=document.createElement('span');el.className='chip-flight';el.textContent=Number(amount).toLocaleString('zh-CN');
    el.style.left=from.x+'px';el.style.top=from.y+'px';el.style.setProperty('--dx',(to.x-from.x)+'px');el.style.setProperty('--dy',(to.y-from.y)+'px');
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
          el.animate([{transform:'translate(calc(-50% + '+dx*progress+'px),calc(-50% + '+dy*progress+'px)) rotate(-15deg)'},{transform:'translate(calc(-50% + '+dx+'px),calc(-50% + '+dy+'px)) rotate(0deg)'}],{duration:left,easing:'ease-out',fill:'forwards'});
          later(()=>el.remove(),left);
        }
        later(()=>card.classList.remove('dealing-hidden'),left);
      },Math.max(0,start-now()));
    }
    later(()=>{deck.remove();document.querySelectorAll('.dealing-hidden').forEach(el=>el.classList.remove('dealing-hidden'));},Math.max(0,d.endsAt-now()));
  }

  function update(previous,next,deal=()=>{}) {
    latest = next;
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
        for(const [seat,amount]of amounts)fly(seatPoint(seat,true),point(document.getElementById('pot')),amount);
        document.querySelectorAll('.table-bet-stack').forEach(el=>el.remove());
      },collectAt);
      later(()=>{markers(next);newCards.forEach(el=>{el.style.visibility='';});deal();},collectAt+(street?450:0));
    };
    if(wait)later(play,wait);else play();
  }

  function announceAllIn(actions, next) {
    const names=[...new Set(actions.filter(a=>a.allin && a.paid>0).map(a=>(next.players||[]).find(p=>p.seat===a.seat && !p.empty)?.name || a.name).filter(Boolean))];
    if(!names.length)return;
    document.querySelectorAll('.allin-announcement').forEach(el=>el.remove());
    const el=document.createElement('div');el.className='allin-announcement';el.setAttribute('role','status');
    const halo=document.createElement('div');halo.className='allin-halo';halo.setAttribute('aria-hidden','true');el.appendChild(halo);
    for(let i=0;i<16;i++){
      const chip=document.createElement('i');chip.className='allin-spark';chip.setAttribute('aria-hidden','true');
      const angle=i*Math.PI/8;chip.style.setProperty('--x',Math.cos(angle)*(110+i%3*18)+'px');chip.style.setProperty('--y',Math.sin(angle)*(55+i%3*16)+'px');chip.style.setProperty('--spin',i*43+'deg');el.appendChild(chip);
    }
    const label=document.createElement('small');label.textContent='ALL IN';
    const title=document.createElement('strong');title.textContent=names.join('、')+' 梭哈！';el.append(label,title);
    document.body.appendChild(el);later(()=>el.remove(),1050);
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
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    for (const row of actions) {
      const seat = root.querySelector(`.seat[data-seat="${row.seat}"]`); if (!seat) continue;
      const el = document.createElement('div'); el.className = 'action-float' + (row.allin ? ' action-float-allin' : '') + ([2,3,4].includes(Number(seat.dataset.visual)) ? ' action-float-down' : '');
      const amount = Number(row.paid || 0).toLocaleString('zh-CN');
      el.textContent = row.allin ? `全下 ${amount}` : row.action === 'raise' ? `${row.to === row.increment ? '下注' : '加注 +'}${Number(row.increment || 0).toLocaleString('zh-CN')}` : row.action === 'call' ? `跟注 ${amount}` : row.action === 'fold' ? '弃牌' : '过牌';
      const info = seat.querySelector('.seat-info');
      if (info) el.style.top = (info.offsetTop + ([2,3,4].includes(Number(seat.dataset.visual)) ? info.offsetHeight - 12 : 12)) + 'px';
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
      for (let i = 0; i < 24; i++) {
        const coin = document.createElement('i'); const angle = i * Math.PI * 2 / 24;
        coin.className = 'showdown-coin'; coin.textContent = '♦';
        coin.style.setProperty('--coin-x', `${Math.cos(angle) * (90 + (i % 3) * 22)}px`);
        coin.style.setProperty('--coin-y', `${Math.sin(angle) * (58 + (i % 4) * 14)}px`);
        coin.style.setProperty('--coin-spin', `${180 + i * 47}deg`);
        coin.style.animationDelay = (actions.length ? 1100 : 450)+'ms';
        burst.appendChild(coin);
      }
      root.appendChild(burst);
      title.style.animationDelay = (actions.length ? 1100 : 450)+'ms';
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
