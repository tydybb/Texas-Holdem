/* Desktop presentation. No decisions or private information are sent from here. */
(() => {
 const byId=id=>document.getElementById(id);
 let lastTurn='',lastHand='',lastStreet='';
 const reduce=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 window.PokerDesktop={update(state,me,spectating){
  const pc=innerWidth>960 && innerHeight>500;
  const app=byId('app');
  const mine=me?.inHand && !me.folded && !me.allin && state.toAct===me.seat;
  app.classList.toggle('my-turn',Boolean(mine));
  const streets=['preflop','flop','turn','river'];
  document.querySelectorAll('.street-track [data-street]').forEach(el=>{
   const index=streets.indexOf(el.dataset.street),current=state.phase==='settlement'?4:streets.indexOf(state.phase);
   el.classList.toggle('current',index===current);el.classList.toggle('complete',index<current);
   if(index===current)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');
  });
  const idle=byId('dock-idle');
  const hasPanel=['next-bar','prepare-bar','rebuy-bar','tournament-finish'].some(id=>!byId(id).classList.contains('hidden'));
  idle.classList.toggle('hidden',Boolean(mine || hasPanel));
  const actor=state.players.find(p=>!p.empty && p.seat===state.toAct);
  byId('dock-idle-title').textContent=state.dealing?'正在发牌':state.phase==='settlement'?'本局已结束':me?.folded?'你已弃牌':spectating?'正在观战':actor?actor.name+' 正在思考':'等待好友入座';
  byId('dock-idle-text').textContent=state.dealing?'按顺时针逐张发出，发完后开始行动':me?.allin?'你已全下，等待摊牌':state.phase==='waiting'?'好友到齐，即可开始新一局':me?.folded?'等待本局结算，可选择亮出手牌':actor?'本轮下注 '+Number(state.currentBet||0).toLocaleString('zh-CN')+' 分 · 轮到你时操作区会亮起':'查看牌局结果，准备下一局';
  const turn=[state.room,state.handNo,state.toAct,state.actionEndsAt].join(':');
  const hand=state.room+':'+state.handNo;
  if(pc && !reduce() && lastTurn && turn!==lastTurn && mine){
   byId('action-bar').animate([{opacity:.45,transform:'translateX(-50%) translateY(8px)'},{opacity:1,transform:'translateX(-50%) translateY(0)'}],{duration:280,easing:'cubic-bezier(.22,1,.36,1)'});
  }
  if(pc && !reduce() && lastHand===hand && lastStreet!==state.phase && streets.includes(state.phase)){
   document.querySelector('.street-track .current')?.animate([{opacity:.3,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:300});
  }
  lastTurn=turn;lastHand=hand;lastStreet=state.phase;
 }};
})();
