'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {withServer,player,autoPlay,confirmNext,delay}=require('./helpers');
async function enter(c, room) {const mark=c.mark();c.send({type:'enter-room',room});const joined=await c.wait(m=>m.type==='joined'||m.type==='spectating','room join',3000,mark);c.seat=joined.seat;return c.waitState(s=>s.room===room,'room state',3000,mark);}
test('login stops in hall; roles globally unique; independent tables and hall reconnection',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'300'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文'),c=await server.connect('飞哥'),d=await server.connect('王总');
  assert.equal(a.state,undefined);
  const dupe=await server.connect();dupe.send({type:'join',name:a.name,password:'regression-only'});await dupe.wait(m=>m.type==='error');
  await enter(a,'normal');await enter(b,'normal');await enter(c,'cash');await enter(d,'cash');c.send({type:'ready',handNo:0});d.send({type:'ready',handNo:0});
  const n=await a.waitState(s=>s.phase==='preflop'),cash=await c.waitState(s=>s.phase==='preflop');
  assert.equal(n.players.filter(p=>!p.empty).length,2);assert.equal(cash.players.filter(p=>!p.empty).length,2);
  assert.equal(player(cash,c.name).chips+player(cash,c.name).totalBet,50000);
  assert.ok(!n.players.some(p=>p.name===c.name));
  c.send({type:'return-hall'});await c.wait(m=>m.type==='hall');
  assert.equal(a.state.phase,'preflop');
  const r=await server.connect();r.send({type:'rejoin',token:c.token});await r.wait(m=>m.type==='hall');
 });
});
test('approved loan waits for next hand, conserves balance, no repeated 50000; empty room resets',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'250',ACTION_TIMEOUT_MS:'10000'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文');await enter(a,'cash');await enter(b,'cash');a.send({type:'ready',handNo:0});b.send({type:'ready',handNo:0});
  const playing=await a.waitState(s=>s.phase==='preflop');
  a.send({type:'borrow-request',lender:b.name,amount:1000});
  const req=(await b.waitState(s=>s.cash?.requests.length)).cash.requests[0];
  a.send({type:'borrow-decide',id:req.id,agree:true});await a.wait(m=>m.type==='error');
  b.send({type:'borrow-decide',id:req.id,agree:true});await a.waitState(s=>s.cash.requests[0]?.status==='approved');
  assert.equal(player(a.state,a.name).chips,player(playing,a.name).chips);
  (playing.toAct===a.seat?a:b).send({type:'act',action:'fold'});
  const settled=await a.waitState(s=>s.phase==='settlement');assert.equal(settled.cash.requests[0].status,'approved');
  await confirmNext([a,b],settled.handNo);const next=await a.waitState(s=>s.handNo>settled.handNo);
  assert.equal(next.cash.requests[0].status,'completed');assert.equal(player(next,a.name).chips+player(next,a.name).totalBet,player(settled,a.name).chips+1000);
  assert.equal(Object.values(next.cash.balances).reduce((a,b)=>a+b,0),250000);
  const leaveMark=a.mark();a.send({type:'return-hall'});await a.wait(m=>m.type==='hall','a returned',3000,leaveMark);
  const balance=(await server.fetchJson('/api/cash'))[0].balances[a.name];
  await enter(a,'cash');b.send({type:'next',handNo:b.state.handNo});
  // Queued re-entry must use the saved account, never allocate a new 50000.
  const fresh=await a.waitState(s=>s.handNo>next.handNo&&player(s,a.name)?.inHand);
  assert.equal(player(fresh,a.name).chips+player(fresh,a.name).totalBet,balance);
  a.send({type:'return-hall'});b.send({type:'return-hall'});await delay(60);
  const restored=await enter(a,'cash');assert.equal(player(restored,a.name).chips,50000);
  assert.equal((await server.fetchJson('/api/scores')).events.length,0);
 });
});
test('tournament finishes with ranks, confirmations return each role to hall and clear empty match',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'300',ACTION_TIMEOUT_MS:'10000'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文');await enter(a,'tournament');await enter(b,'tournament');a.send({type:'ready',handNo:0});b.send({type:'ready',handNo:0});
  const stop=autoPlay([a,b],(s,p)=>({action:'raise',amount:p.chips+p.bet}));
  try {let previous=0,ended;for(let i=0;i<12;i++){ended=await a.waitState(s=>s.phase==='settlement'&&s.handNo>previous);previous=ended.handNo;if(ended.tournament.status==='finished')break;await confirmNext([a,b],previous);}
   assert.equal(ended.tournament.status,'finished');assert.ok(ended.tournament.players.every(p=>p.rank));
   const mark=a.mark();a.send({type:'tournament-confirm'});await a.wait(m=>m.type==='hall','return hall',3000,mark);assert.equal(b.state.tournament.status,'finished');
   const bMark=b.mark();b.send({type:'tournament-confirm'});await b.wait(m=>m.type==='hall','b returned',3000,bMark);
   const again=await enter(a,'tournament');assert.equal(again.phase,'waiting');assert.equal(again.tournament,null);assert.equal(player(again,a.name).chips,1000);
  }finally{stop();}
 });
});
test('room rejoin preserves mode and balance; stale socket cannot act and normal history stays separate',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'10000',DISCONNECT_KICK_MS:'2000'}},async server=>{
  const a=await server.connect('大橙子');await enter(a,'cash');
  const recovered=await server.connect();recovered.send({type:'rejoin',token:a.token});
  const state=await recovered.waitState(s=>s.room==='cash');assert.equal(player(state,a.name).chips,50000);
  assert.equal((await recovered.wait(m=>m.type==='joined')).token,a.token);
  await a.wait(m=>m.type==='kicked'&&m.code==='SESSION_REPLACED');
  const mark=recovered.mark();recovered.send({type:'return-hall'});await recovered.wait(m=>m.type==='hall','hall',3000,mark);
  recovered.send({type:'enter-room',room:'normal'});const normal=await recovered.waitState(s=>s.room==='normal');
  assert.equal(player(normal,a.name).chips,1000);assert.deepEqual(await server.fetchJson('/api/history'),[]);
 });
});

for (const room of ['cash','tournament']) test(`${room} waits for every player to prepare and new arrival cancels scheduled start`,async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'300',ACTION_TIMEOUT_MS:'10000'}},async server=>{
 const a=await server.connect('大橙子'),b=await server.connect('力文'),c=await server.connect('飞哥');
 await enter(a,room);await enter(b,room);await delay(400);assert.equal(a.state.phase,'waiting');assert.equal(a.state.startAt,null);
 a.send({type:'ready',handNo:0});await a.waitState(s=>player(s,a.name).ready);await delay(350);assert.equal(a.state.phase,'waiting');
 b.send({type:'ready',handNo:0});await a.waitState(s=>s.startAt!==null);
 await enter(c,room);await a.waitState(s=>s.players.some(p=>p.name===c.name)&&s.startAt===null);await delay(350);assert.equal(a.state.phase,'waiting');
 if(room==='tournament')assert.equal(a.state.tournament,null);
 c.send({type:'ready',handNo:0});const started=await a.waitState(s=>s.phase==='preflop');assert.equal(started.players.filter(p=>p.inHand).length,3);
 });
});

test('tournament disconnect deadline survives settlement and removes player from the next hand',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'20',TOURNAMENT_DISCONNECT_KICK_MS:'600',ACTION_TIMEOUT_MS:'10000'}},async server=>{
  const clients=await Promise.all(['大橙子','力文','飞哥'].map(n=>server.connect(n)));
  for(const c of clients)await enter(c,'tournament');
  for(const c of clients)c.send({type:'ready',handNo:0});
  const a=clients[0]; const started=await a.waitState(s=>s.phase==='preflop');
  const offline=clients.find(c=>player(started,c.name).seat===started.toAct);
  const observers=clients.filter(c=>c!==offline);offline.close();
  await observers[0].waitState(s=>player(s,offline.name)?.connected===false);
  // One remaining player folds; then the disconnected player times out and folds.
  const departed=await observers[0].waitState(s=>player(s,offline.name)?.departed===true,'disconnect removed',3000);
  assert.equal(player(departed,offline.name).folded,true);
  const stop=autoPlay(observers,()=>({action:'fold'}));
  const settled=await observers[0].waitState(s=>s.phase==='settlement');stop();
  assert.equal(player(settled,offline.name).departed,true);
  await confirmNext(observers,settled.handNo);
  const next=await observers[0].waitState(s=>s.handNo>settled.handNo&&s.phase==='preflop');
  assert.equal(player(next,offline.name),undefined);
 });
});

test('tournament disconnect still expires after hand settlement and reconnect cancels it',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'20',TOURNAMENT_DISCONNECT_KICK_MS:'700',ACTION_TIMEOUT_MS:'10000'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文');
  await enter(a,'tournament');await enter(b,'tournament');a.send({type:'ready',handNo:0});b.send({type:'ready',handNo:0});
  const s=await a.waitState(s=>s.phase==='preflop');
  const actor=player(s,a.name).seat===s.toAct?a:b,other=actor===a?b:a;
  other.close();await actor.waitState(s=>player(s,other.name)?.connected===false);
  actor.send({type:'action',action:'fold'});
  await actor.waitState(s=>s.phase==='settlement');
  await actor.waitState(s=>player(s,other.name)?.departed===true,'settlement timeout',3000);
 });
 await withServer({lobby:true,env:{TOURNAMENT_DISCONNECT_KICK_MS:'200'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文');await enter(a,'tournament');await enter(b,'tournament');
  a.close();await b.waitState(s=>player(s,a.name)?.connected===false);
  const recovered=await server.connect();recovered.send({type:'rejoin',token:a.token});
  await recovered.waitState(s=>s.room==='tournament');await delay(350);
  assert.equal(player(b.state,a.name).connected,true);assert.equal(player(b.state,a.name).departed,false);
 });
});

for(const mode of ['normal','cash','tournament'])test(`disconnected ${mode} seat releases its global role after timeout`,async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'5000',DISCONNECT_KICK_MS:'80',TOURNAMENT_DISCONNECT_KICK_MS:'100'}},async server=>{
  const observer=await server.connect(),a=await server.connect('大橙子');await enter(a,mode);
  const mark=observer.mark();a.close();
  await observer.wait(m=>m.type==='lobby'&&!m.taken.includes(a.name),'global role released',1200,mark);
  const old=await server.connect();old.send({type:'rejoin',token:a.token});await old.wait(m=>m.code==='SESSION_EXPIRED');
  const replacement=await server.connect(a.name);assert.notEqual(replacement.token,a.token);
 });
});
test('reconnect before timeout retains current global session',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'5000',DISCONNECT_KICK_MS:'250'}},async server=>{
  const a=await server.connect('大橙子');await enter(a,'normal');a.close();
  const recovered=await server.connect();recovered.send({type:'rejoin',token:a.token});await recovered.wait(m=>m.type==='joined');
  await delay(350);const newcomer=await server.connect();const lobby=await newcomer.wait(m=>m.type==='lobby');assert.ok(lobby.taken.includes(a.name));
  newcomer.send({type:'join',name:a.name,password:'regression-only'});await newcomer.wait(m=>m.type==='error'&&/角色/.test(m.msg));
 });
});
test('disconnected mid-hand spectator releases its global role',async()=>{
 await withServer({lobby:true,env:{START_DELAY_MS:'100',DISCONNECT_KICK_MS:'80',ACTION_TIMEOUT_MS:'5000'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文');await enter(a,'normal');await enter(b,'normal');await a.waitState(s=>s.phase==='preflop');
  const c=await server.connect('飞哥');await enter(c,'normal');assert.ok(a.state.spectators.some(p=>p.name===c.name));
  const observer=await server.connect(),mark=observer.mark();c.close();await observer.wait(m=>m.type==='lobby'&&!m.taken.includes(c.name),'spectator role released',1200,mark);
 });
});
