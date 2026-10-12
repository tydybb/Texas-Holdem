'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {dayKey}=require('../scores');
const {createAquarium,fishStage,BASE_SIZE,LEVEL_KEYS}=require('../aquarium');
function fixture(run){const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'aquarium-level-'));try{run(dataDir);}finally{fs.rmSync(dataDir,{recursive:true,force:true});}}
test('seven stages follow the exact requested order, 20 percent boundaries, and cap model but not size',()=>{
 assert.deepEqual(LEVEL_KEYS,['8m','xuanfengyu','6m','4m','7m','huweiyu','30m']);
 for(let i=0;i<7;i++){const size=BASE_SIZE*1.2**i;assert.equal(fishStage(size).level,i+1);assert.equal(fishStage(size).modelKey,LEVEL_KEYS[i]);if(i)assert.equal(fishStage(size-.0001).level,i);}
 assert.equal(fishStage(10000).level,7);assert.equal(fishStage(10000).nextSize,null);
});
test('new fish start as 8m; growth persists across loss, reload and Beijing midnight',()=>fixture(dataDir=>{
 let time=Date.parse('2026-10-12T15:59:58Z'),net=0;
 const options={dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net,dailyNets:{[dayKey(new Date(time-86400000))]:net}}]};let a=createAquarium(options);
 assert.equal(a.snapshot('A').fish[0].modelKey,'8m');assert.equal(a.snapshot('A').fish[0].size,74);
 net=800000;time+=86400000;a.tick();const grown=a.snapshot('A').fish[0];assert.equal(grown.level,7);assert.ok(grown.size>74*1.2**6);
 net=-3000;time+=86400000;a.tick();assert.equal(a.snapshot('A').fish[0].size,grown.size);
 a=createAquarium(options);assert.equal(a.snapshot('A').fish[0].size,grown.size);assert.equal(a.snapshot('A').fish[0].level,7);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir,'aquarium.json'))).growthPeaks.A,grown.size);
}));
test('legacy scores and meals migrate without clearing food quotas or injuries',()=>fixture(dataDir=>{
 const time=Date.parse('2026-10-12T12:00:00Z'),file=path.join(dataDir,'aquarium.json');
 fs.writeFileSync(file,JSON.stringify({version:1,tier:0,meals:{A:15},days:{'2026-10-12':{A:['legacy-feed']}},foods:[],injuries:{A:2},injuryDay:'2026-10-12'}));
 const a=createAquarium({dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net:4000,dailyNets:{'2026-10-11':4000}}]});const s=a.snapshot('A');assert.equal(s.fish[0].meals,15);assert.equal(s.fish[0].injuries,2);assert.equal(s.remaining,9);assert.ok(s.fish[0].size>118);assert.equal(s.fish[0].modelKey,'6m');
}));
test('growth write failure does not announce an unpersisted upgrade and retries safely',()=>fixture(dataDir=>{
 let time=100000,net=0;const a=createAquarium({dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net,dailyNets:{[dayKey(new Date(time-86400000))]:net}}]});
 fs.mkdirSync(path.join(dataDir,'aquarium.json.tmp'));net=800000;time+=86400000;a.tick();assert.equal(a.snapshot('A').fish[0].level,1);assert.ok(a.snapshot('A').error);
 fs.rmdirSync(path.join(dataDir,'aquarium.json.tmp'));time+=86400000;a.tick();assert.equal(a.snapshot('A').fish[0].level,7);assert.equal(a.snapshot('A').error,null);
}));
test('feeding still adds a small permanent amount after score loss',()=>fixture(dataDir=>{
 let time=100000,net=10000;const a=createAquarium({dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net,dailyNets:{[dayKey(new Date(time-86400000))]:net}}]});
 const peak=a.snapshot('A').fish[0].size;net=-10000;time+=86400000;a.tick();
 a.feed('A',{id:'feed_after_loss',x:.5,y:.5});for(let i=0;i<100&&a.snapshot('A').foods.length;i++){time+=100;a.tick();}
 const f=a.snapshot('A').fish[0];assert.equal(f.meals,1);assert.ok(f.size>peak);assert.ok(f.size-peak<.1);
}));
