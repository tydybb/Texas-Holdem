const test=require('node:test');const assert=require('node:assert/strict');
const {withServer,delay}=require('./helpers');
for(const count of [2,3,5])test(`deal timeline locks actions and starts full timeout after clockwise two-round deal (${count} players)`,async()=>{
 await withServer({env:{START_DELAY_MS:'400',DEAL_INTERVAL_MS:'100',ACTION_TIMEOUT_MS:'3000',DISCONNECT_KICK_MS:'5000'}},async server=>{
  const clients=[];for(const name of ['大橙子','力文','飞哥','王总','宝哥'].slice(0,count))clients.push(await server.connect(name));
  const s=await clients[0].waitState(s=>!!s.dealing);
  const dealer=s.players.find(p=>p.isDealer).seat;
  const seats=s.players.filter(p=>!p.empty&&p.inHand).map(p=>p.seat).sort((a,b)=>(a-dealer+5)%6-(b-dealer+5)%6);
  assert.deepEqual(s.dealing.seats,seats);assert.equal(seats.length,count);
  if(count===2)assert.equal(seats[0],s.players.find(p=>p.isBB).seat);
  assert.equal(s.toAct,null);assert.equal(s.actionEndsAt,null);
  for(const c of clients)c.send({type:'act',action:'raise',amount:1000});
  await clients[0].wait(m=>m.type==='error'&&/发牌/.test(m.msg));
  assert.equal(clients[0].state.actions.length,2);
  const ready=await clients[0].waitState(s=>!s.dealing&&s.toAct!==null);
  assert.ok(ready.serverTime>=s.dealing.endsAt);
  assert.ok(ready.actionEndsAt-ready.serverTime>=2900);
  assert.equal(ready.toAct,count===2?dealer:(s.players.find(p=>p.isBB).seat+1)%count);
 });
});
test('leaving during deal does not start betting early',async()=>{
 await withServer({env:{START_DELAY_MS:'400',DEAL_INTERVAL_MS:'120',ACTION_TIMEOUT_MS:'3000'}},async server=>{
  const a=await server.connect('大橙子'),b=await server.connect('力文'),c=await server.connect('飞哥');
  const s=await a.waitState(s=>!!s.dealing);c.send({type:'leave'});await delay(80);
  assert.ok(a.state.dealing);assert.equal(a.state.toAct,null);
  const ready=await a.waitState(s=>!s.dealing&&s.toAct!==null);assert.ok(ready.serverTime>=s.dealing.endsAt);
 });
});
