'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAquarium,growth,tankTier}=require('../aquarium');
const {dayKey}=require('../scores');
const {withServer}=require('./helpers');
const names=['大橙子','力文','飞哥','王总','宝哥'];
test('injuries recover at Beijing midnight, survive same-day restart, and recover after offline days',()=>fixture(dataDir=>{
 const file=path.join(dataDir,'aquarium.json');
 const original={version:1,tier:2,meals:Object.fromEntries(names.map(n=>[n,7])),days:{'2026-10-12':{[names[0]]:['fed_once']}},foods:[],injuries:Object.fromEntries(names.map(n=>[n,3])),injuryDay:'2026-10-12'};
 fs.writeFileSync(file,JSON.stringify(original));let time=Date.parse('2026-10-12T15:59:59Z');const opts={dataDir,names,now:()=>time};
 const a=createAquarium(opts);assert.equal(a.snapshot(names[0]).fish[0].injuries,3);
 assert.equal(createAquarium(opts).snapshot(names[0]).fish[0].injuries,3);
 time=Date.parse('2026-10-12T16:00:00Z');a.tick();assert.ok(a.snapshot(names[0]).fish.every(f=>f.injuries===0));
 const saved=JSON.parse(fs.readFileSync(file));assert.equal(saved.injuryDay,'2026-10-13');assert.deepEqual(saved.meals,original.meals);assert.deepEqual(saved.days,original.days);assert.equal(saved.tier,2);
 fs.writeFileSync(file,JSON.stringify(original));time=Date.parse('2026-10-16T01:00:00Z');assert.ok(createAquarium(opts).snapshot(names[0]).fish.every(f=>f.injuries===0));
}));
test('legacy injury save gets a date once; a failed midnight write retains injury for retry',()=>fixture(dataDir=>{
 const file=path.join(dataDir,'aquarium.json'),day='2026-10-12';let time=Date.parse(day+'T12:00:00Z');
 const old={version:1,tier:0,meals:Object.fromEntries(names.map(n=>[n,0])),days:{},foods:[],injuries:Object.fromEntries(names.map(n=>[n,2]))};
 fs.writeFileSync(file,JSON.stringify(old));fs.utimesSync(file,new Date(time),new Date(time));
 const a=createAquarium({dataDir,names,now:()=>time});assert.equal(a.snapshot(names[0]).fish[0].injuries,2);
 time=Date.parse(day+'T16:00:00Z');fs.mkdirSync(file+'.tmp');a.tick();assert.equal(a.snapshot(names[0]).fish[0].injuries,2);assert.ok(a.snapshot(names[0]).error);
 fs.rmdirSync(file+'.tmp');a.tick();assert.ok(a.snapshot(names[0]).fish.every(f=>f.injuries===0));
}));
test('turning maintains body width, passes through front view, ignores vertical jitter and supports reduced motion',()=>{
 const {turnPose}=require('../public/aquarium-motion');const s={face:1};
 for(let i=0;i<20;i++)turnPose(s,Math.PI/2+(i%2?.1:-.1),16);assert.equal(s.face,1);assert.equal(s.elapsed,undefined);
 let front=0;for(let i=0;i<50;i++){const pose=turnPose(s,Math.PI,16);assert.ok(pose.width>=.78);front=Math.max(front,pose.front);}assert.equal(s.face,-1);assert.ok(front>.95);
 assert.equal(turnPose(s,0,16,true).face,1);
});
test('collision size threshold injures only smaller fish; peers never take damage',()=>{
 const {collisionOutcome}=require('../aquarium');
 assert.deepEqual(collisionOutcome(125,100),[0,1]);
 assert.deepEqual(collisionOutcome(100,125),[1,0]);
 assert.deepEqual(collisionOutcome(88.8,74),[0,1]);
 assert.deepEqual(collisionOutcome(74,88.8),[1,0]);
 assert.deepEqual(collisionOutcome(80,74),[0,0]);
 assert.deepEqual(collisionOutcome(300,240),[0,1]);
});
test('steering collides, knocks back, persists injury capped at three, and requires valid own control',()=>fixture(dataDir=>{
 const clock={time:100000},opts={dataDir,names,now:()=>clock.time,results:()=>[{name:names[0],net:30000,dailyNets:{'1969-12-31':30000}}]};
 const a=createAquarium(opts);
 assert.throws(()=>a.move(names[0],.5,.5),/开启控制/);assert.throws(()=>a.control('陌生鱼',true));
 a.control(names[0],true);a.control(names[1],true);assert.throws(()=>a.move(names[0],NaN,.4));
 function travel(name,x,y,steps){for(let i=0;i<steps;i++){clock.time+=100;a.move(name,x,y);a.tick();}}
 for(let round=0;round<5;round++){
  travel(names[0],.12,.12,45);
  const target=a.snapshot(names[0]).fish[1];travel(names[0],target.x,target.y,50);
 }
 const s=a.snapshot(names[0]),small=s.fish[1];assert.equal(small.injuries,3);assert.equal(s.fish[0].injuries,0);assert.ok(small.bumpAt>0);
 assert.equal(createAquarium(opts).snapshot(names[0]).fish[1].injuries,3);
 a.control(names[0],false);assert.equal(a.snapshot(names[0]).fish[0].controlled,false);assert.throws(()=>a.move(names[0],.5,.5));
}));
test('same size contact produces feedback and separation without bandages',()=>fixture(dataDir=>{
 const clock={time:100000},a=createAquarium({dataDir,names,now:()=>clock.time});a.control(names[0],true);a.control(names[1],true);
 const before=a.snapshot(names[0]).fish[1];for(let i=0;i<25;i++){clock.time+=100;a.move(names[0],before.x,before.y);a.tick();}
 const s=a.snapshot(names[0]);assert.ok(s.fish[0].bumpAt>0);assert.equal(s.fish[0].injuries,0);assert.equal(s.fish[1].injuries,0);
 assert.ok(Math.hypot(s.fish[0].x-s.fish[1].x,s.fish[0].y-s.fish[1].y)>.08);
}));
test('food descends from surface to tap depth with stable endpoint across reconnects',()=>{
 const {foodPosition}=require('../public/aquarium-motion');
 const food={x:.6,y:.75,createdAt:10000};
 assert.equal(foodPosition(food,10000).y,.025);
 assert.ok(foodPosition(food,11300).y>.025&&foodPosition(food,11300).y<.75);
 assert.equal(foodPosition(food,12600).y,.75);
 assert.deepEqual(foodPosition(food,20000),{x:.6,y:.75,age:10000});
});
function fixture(run){const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'poker-aquarium-'));try{return run(dataDir);}finally{fs.rmSync(dataDir,{recursive:true,force:true});}}
function consume(a,clock){for(let i=0;i<40&&a.snapshot(names[0]).foods.length;i++){clock.time+=250;a.tick();}assert.equal(a.snapshot(names[0]).foods.length,0);}
test('new food cannot be consumed at the old tap point before its descent',()=>fixture(dataDir=>{
 const clock={time:100000},a=createAquarium({dataDir,names,now:()=>clock.time});
 const f=a.snapshot(names[0]).fish[0];a.feed(names[0],{id:'sink_test',x:f.x,y:f.y});
 for(let i=0;i<6;i++){clock.time+=100;a.tick();}
 assert.equal(a.snapshot(names[0]).foods.length,1);assert.equal(a.snapshot(names[0]).fish.reduce((n,f)=>n+f.meals,0),0);
 consume(a,clock);assert.equal(a.snapshot(names[0]).fish.reduce((n,f)=>n+f.meals,0),1);
}));
test('feeding is authenticated, validated, deduplicated, persisted, consumed once and capped per Beijing day',()=>fixture(dataDir=>{
 const clock={time:Date.parse('2026-10-11T15:59:00Z')},opts={dataDir,names,now:()=>clock.time};let a=createAquarium(opts);
 assert.throws(()=>a.feed('陌生人',{id:'abcdefgh',x:.5,y:.5}));assert.throws(()=>a.feed(names[0],{id:'bad',x:NaN,y:1}));
 for(let i=0;i<10;i++){const payload={id:'request_'+i,x:.5,y:.5};assert.equal(a.feed(names[0],payload),true);assert.equal(a.feed(names[0],payload),false);consume(a,clock);}
 assert.equal(a.snapshot(names[0]).remaining,0);assert.equal(a.snapshot(names[1]).remaining,10);assert.equal(a.snapshot(names[0]).fish.reduce((s,f)=>s+f.meals,0),10);
 assert.throws(()=>a.feed(names[0],{id:'request_11',x:.2,y:.3}),/10 次/);
 a=createAquarium(opts);assert.equal(a.snapshot(names[0]).remaining,0);assert.equal(a.snapshot(names[0]).fish.reduce((s,f)=>s+f.meals,0),10);
 clock.time=Date.parse('2026-10-11T16:00:00Z');assert.equal(a.snapshot(names[0]).day,'2026-10-12');assert.equal(a.snapshot(names[0]).remaining,10);
}));
test('five pending meals survive restart, never overbook a fish, quota is charged only for accepted food',()=>fixture(dataDir=>{
 const clock={time:Date.now()},opts={dataDir,names,now:()=>clock.time};let a=createAquarium(opts);
 for(let i=0;i<5;i++)a.feed(names[0],{id:'pending_'+i,x:.6,y:.6});
 assert.throws(()=>a.feed(names[0],{id:'pending_6',x:.6,y:.6}),/稍等/);assert.equal(a.snapshot(names[0]).remaining,5);
 a=createAquarium(opts);consume(a,clock);assert.equal(a.snapshot(names[0]).fish.reduce((s,f)=>s+f.meals,0),5);a.tick();assert.equal(a.snapshot(names[0]).fish.reduce((s,f)=>s+f.meals,0),5);
}));
test('net results and finished ranks grow fish, meals are tiny, expansion is automatic and never downgrades',()=>fixture(dataDir=>{
 const clock={time:Date.now()};let net=0;
 const tournaments=[{status:'finished',players:[{name:names[0],rank:1},{name:names[1],rank:2}]},{status:'aborted',players:[{name:names[2],rank:1}]},{status:'running',players:[{name:names[3],rank:1}]}];
 const opts={dataDir,names,now:()=>clock.time,results:()=>[{name:names[4],net,dailyNets:{[dayKey(new Date(clock.time-86400000))]:net}}],tournaments:()=>tournaments};const a=createAquarium(opts);a.tick();
 let s=a.snapshot(names[0]);assert.ok(s.fish[0].size>s.fish[1].size);assert.equal(s.fish[2].size,74);assert.equal(s.fish[3].size,74);assert.equal(s.fish[0].wins,1);
 assert.ok(growth(0,0,1)-growth(0,0,0)<.1);assert.equal(growth(-1000,0,0),74);
 net=1000000;clock.time+=86400000;a.tick();s=a.snapshot(names[0]);assert.ok(s.tier>0);assert.equal(tankTier(s.fish.map(f=>f.size),s.tier),s.tier);
 const tier=s.tier;net=0;clock.time+=2000;a.tick();assert.equal(a.snapshot(names[0]).tier,tier);assert.equal(createAquarium(opts).snapshot(names[0]).tier,tier);
}));
test('corrupt storage is rejected and a failed save cannot consume quota',()=>fixture(dataDir=>{
 const a=createAquarium({dataDir,names});fs.mkdirSync(path.join(dataDir,'aquarium.json.tmp'));
 assert.throws(()=>a.feed(names[0],{id:'failure_1',x:.4,y:.4}));assert.equal(a.snapshot(names[0]).remaining,10);assert.equal(a.snapshot(names[0]).foods.length,0);
 fs.writeFileSync(path.join(dataDir,'aquarium.json'),'{broken');assert.throws(()=>createAquarium({dataDir,names}));
}));
test('gateway aquarium requires hall identity, synchronizes food, restores view and returns to hall without joining a table',async()=>{
 await withServer({lobby:true},async server=>{
  const guest=await server.connect();guest.send({type:'aquarium-feed',id:'guest_feed',x:.4,y:.5});await guest.wait(m=>m.type==='error');
  const a=await server.connect(names[0]),b=await server.connect(names[1]);
  a.send({type:'enter-aquarium'});b.send({type:'enter-aquarium'});await a.wait(m=>m.type==='aquarium-enter');await b.wait(m=>m.type==='aquarium-enter');
  const mark=b.mark();a.send({type:'aquarium-feed',id:'shared_food',x:.8,y:.7});
  await b.wait(m=>m.type==='aquarium-state'&&m.foods.some(f=>f.feeder===names[0]),'shared food',3000,mark);
  await a.wait(m=>m.type==='aquarium-state'&&m.remaining===9);
  const r=await server.connect();r.send({type:'rejoin',token:a.token});await r.wait(m=>m.type==='aquarium-enter');await r.wait(m=>m.type==='aquarium-state'&&m.remaining===9);
  const controlMark=r.mark();r.send({type:'aquarium-control',enabled:true,name:names[1]});
  const controlState=await r.wait(m=>m.type==='aquarium-state'&&m.fish[0].controlled,'control own fish',3000,controlMark);
  assert.equal(controlState.fish[1].controlled,false);
  r.send({type:'enter-room',room:'normal'});await r.wait(m=>m.type==='error');
  const back=r.mark(),observerBack=b.mark();r.send({type:'return-hall'});await r.wait(m=>m.type==='hall','back to hall',3000,back);
  await b.wait(m=>m.type==='aquarium-state'&&!m.fish[0].controlled,'release on return',3000,observerBack);
  const invalid=r.mark();r.send({type:'aquarium-feed',id:'outside_1',x:.4,y:.5});await r.wait(m=>m.type==='error','outside aquarium',3000,invalid);
  r.send({type:'enter-room',room:'normal'});await r.wait(m=>m.type==='joined');assert.equal((await server.fetchJson('/api/scores')).events.length,0);
 });
});

test('lower level cannot displace higher level, including sustained contact',()=>fixture(dataDir=>{
 let time=100000;const a=createAquarium({dataDir,names:['big','small'],now:()=>time,results:()=>[{name:'big',net:10000,dailyNets:{'1969-12-31':10000}}]});
 a.control('big',true);a.control('small',true);const big=a.snapshot('big').fish[0];
 for(let i=0;i<45;i++){time+=100;a.move('small',big.x,big.y);a.tick();const f=a.snapshot('big').fish[0];assert.equal(f.x,big.x);assert.equal(f.y,big.y);assert.equal(f.bumpAt,undefined);}
 const small=a.snapshot('big').fish[1];assert.ok(small.hurtAt>0);assert.ok(small.bumpAt>0);assert.equal(small.injuries,1);
}));
test('collision push priority uses level first and keeps peers symmetric',()=>{
 const {collisionPush}=require('../aquarium');assert.deepEqual(collisionPush(88.8,88.7),[0,1]);assert.deepEqual(collisionPush(88.7,88.8),[1,0]);assert.deepEqual(collisionPush(74,74),[1,1]);
});


test('natural swimming separates mixed-size fish over two minutes without injuries',()=>fixture(dataDir=>{
 let time=Date.parse('2026-10-12T04:00:00Z');const opts={dataDir,names,now:()=>time};createAquarium(opts);
 const file=path.join(dataDir,'aquarium.json'),saved=JSON.parse(fs.readFileSync(file));saved.growthPeaks[names[0]]=150;fs.writeFileSync(file,JSON.stringify(saved));
 const a=createAquarium(opts);
 for(let step=0;step<1200;step++){
  time+=100;a.tick();const snapshot=a.snapshot(names[0]);assert.equal(snapshot.error,null);
  assert.ok(snapshot.fish.every(f=>f.injuries===0));
  if(step<20)continue;
  for(let i=0;i<snapshot.fish.length;i++)for(let j=i+1;j<snapshot.fish.length;j++){
   const x=snapshot.fish[i],y=snapshot.fish[j],minimum=(x.size+y.size)*.32/(500*1.5**snapshot.tier);
   assert.ok(Math.hypot(x.x-y.x,x.y-y.y,(x.z-y.z)*.5)>=minimum-.001,'natural swimmers keep body clearance');
  }
 }
}));


test('depth plane locks during control, pursuit converges and free swimming resumes',()=>fixture(dataDir=>{
 let time=100000;const a=createAquarium({dataDir,names:['A','B'],now:()=>time});
 a.control('A',true);a.control('B',true);const initial=a.snapshot('A').fish;
 for(let i=0;i<20;i++){time+=100;a.move('A',.15,.6,null);a.tick();}
 assert.equal(a.snapshot('A').fish[0].z,initial[0].z);
 const target=a.snapshot('A').fish[1];time+=100;a.move('A',target.x,target.y,'B');
 let collision=false;
 for(let i=0;i<80;i++){time+=100;a.tick();const snap=a.snapshot('A');if(snap.fish[0].bumpAt){collision=true;assert.equal(snap.fish[0].pursuitTarget,null);break;}}
 assert.equal(collision,true);
 const z=a.snapshot('A').fish[0].z;a.control('A',false);for(let i=0;i<20;i++){time+=100;a.tick();}
 assert.notEqual(a.snapshot('A').fish[0].z,z);
}));

test('natural avoiding turns are bounded and cannot snap between route and avoidance',()=>fixture(dataDir=>{
 let time=100000;const a=createAquarium({dataDir,names,now:()=>time,results:()=>[{name:names[0],dailyNets:{'1969-12-31':70000}}]});
 let previous=a.snapshot(names[0]).fish;
 for(let i=0;i<600;i++){time+=100;a.tick();const next=a.snapshot(names[0]).fish;for(let j=0;j<next.length;j++){const d=next[j].angle-previous[j].angle;assert.ok(Math.abs(Math.atan2(Math.sin(d),Math.cos(d)))<=.125001);assert.ok(Math.hypot(next[j].x-previous[j].x,next[j].y-previous[j].y)<.065);}previous=next;}
}));

test('screen overlap at different depths causes no contact until pursuit aligns depths',()=>fixture(dataDir=>{
 let time=100000;const a=createAquarium({dataDir,names:['A','B'],now:()=>time});a.control('A',true);
 for(let i=0;i<200;i++){time+=100;a.move('A',.15,.15,null);a.tick();if(a.snapshot('A').fish[1].z>.7)break;}
 const b=a.snapshot('A').fish[1];assert.ok(b.z>.7);a.control('B',true);
 for(let i=0;i<50;i++){time+=100;a.move('A',b.x,b.y,null);a.tick();}
 let f=a.snapshot('A').fish;assert.equal(f[0].bumpAt,undefined);assert.equal(f[1].bumpAt,undefined);
 assert.ok(Math.hypot(f[0].x-b.x,f[0].y-b.y)<.03);
 time+=100;a.move('A',b.x,b.y,'B');
 for(let i=0;i<40;i++){time+=100;a.tick();if(a.snapshot('A').fish[0].bumpAt)break;}
 f=a.snapshot('A').fish;assert.ok(f[0].bumpAt>0);assert.equal(f[0].pursuitTarget,null);
}));
