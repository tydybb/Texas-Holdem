'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createAquarium,experienceSize,tournamentExperience,fishStage}=require('../aquarium');
function fixture(run){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aquarium-xp-'));try{run(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
test('experience thresholds match seven stages and a first full champion does not level up',()=>{
 const thresholds=[0,100,300,700,1500,3100,6300];for(let i=0;i<7;i++){assert.equal(fishStage(experienceSize(thresholds[i])).level,i+1);if(i)assert.equal(fishStage(experienceSize(thresholds[i]-.01)).level,i);}
 assert.equal(fishStage(experienceSize(140.1)).level,2);assert.equal(fishStage(experienceSize(50)).level,1);assert.ok(experienceSize(12700)>experienceSize(6300));
});
test('finished tournament experience rewards top two only at five players and scales small-field champions, excludes interruptions and duplicates',()=>{
 const players=['A','B','C','D','E'].map((name,i)=>({name,rank:i+1})),m={id:'one',status:'finished',players};
 assert.deepEqual(players.map(p=>tournamentExperience([m,m],p.name)),[50,25,0,0,0]);
 assert.equal(tournamentExperience([{...m,players:players.slice(0,2)}],'B'),0);
 for(const count of [2,3,4,5]) {const match={...m,players:players.slice(0,count)};assert.equal(tournamentExperience([match],'A'),count*10);if(count<5)for(const p of match.players.slice(1))assert.equal(tournamentExperience([match],p.name),0);}
 assert.equal(tournamentExperience([{...m,players:[...players,{name:'F',rank:6}]}],'B'),25);
 assert.equal(tournamentExperience([{...m,status:'interrupted'}],'A'),0);assert.equal(tournamentExperience([{...m,players:players.slice(0,1)}],'A'),0);
});
test('daily net settles only at Beijing midnight once, catches up offline, and waits for a pending hand',()=>fixture(dataDir=>{
 let time=Date.parse('2026-10-12T15:59:59Z'),pending=null;
 const dailyNets={'2026-10-12':14010};
 const opts={dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net:14010,dailyNets}],pendingDay:()=>pending};let a=createAquarium(opts);
 assert.equal(a.snapshot('A').fish[0].experience,0);assert.equal(a.snapshot('A').fish[0].pendingDailyExperience,140.1);
 pending='2026-10-12';time+=1000;a.tick();assert.equal(a.snapshot('A').fish[0].experience,0);
 dailyNets['2026-10-12']=10000;pending=null;time+=100;a.tick();assert.equal(a.snapshot('A').fish[0].experience,100);
 a=createAquarium(opts);a.tick();assert.equal(a.snapshot('A').fish[0].experience,100);
 dailyNets['2026-10-13']=-5000;dailyNets['2026-10-14']=5000;dailyNets['2026-10-15']=0;
 time=Date.parse('2026-10-16T00:00:00Z');a=createAquarium(opts);assert.equal(a.snapshot('A').fish[0].experience,150);
 assert.equal(a.snapshot('A').fish[0].settledThrough,'2026-10-15');
}));
test('v1 peak experience is replaced by daily settlements, retaining old size and other sources',()=>fixture(dataDir=>{
 const file=path.join(dataDir,'aquarium.json');fs.writeFileSync(file,JSON.stringify({version:1,tier:0,meals:{A:2},days:{},foods:[],growthPeaks:{A:160},experience:{version:1,netPeaks:{A:100000},tournamentXp:{A:50}}}));
 const a=createAquarium({dataDir,names:['A'],now:()=>Date.parse('2026-10-13T00:00:00Z'),results:()=>[{name:'A',net:100,dailyNets:{'2026-10-12':100}}]});
 const f=a.snapshot('A').fish[0];assert.equal(f.experience,51.2);assert.equal(f.size,160);assert.equal(f.level,5);assert.ok(f.catchUpExperience>0);assert.equal(JSON.parse(fs.readFileSync(file)).experience.version,2);
}));

test('food grants exactly 0.1 experience once and failed score growth is not published',()=>fixture(dataDir=>{
 let time=100000,net=0;const opts={dataDir,names:['A'],now:()=>time,results:()=>[{name:'A',net,dailyNets:net?{'1969-12-31':net}:{}}]};let a=createAquarium(opts);
 a.feed('A',{id:'experience_food',x:.5,y:.5});for(let i=0;i<100&&a.snapshot('A').foods.length;i++){time+=100;a.tick();}
 assert.equal(a.snapshot('A').fish[0].experience,.1);assert.equal(a.snapshot('A').fish[0].feedingExperience,.1);a=createAquarium(opts);assert.equal(a.snapshot('A').fish[0].experience,.1);
 fs.mkdirSync(path.join(dataDir,'aquarium.json.tmp'));net=10000;time+=1100;a.tick();assert.equal(a.snapshot('A').fish[0].experience,.1);assert.ok(a.snapshot('A').error);fs.rmdirSync(path.join(dataDir,'aquarium.json.tmp'));time+=1100;a.tick();assert.equal(a.snapshot('A').fish[0].experience,100.1);
}));

test('new tournament rule preserves awarded XP and credits next reward fully across restart',()=>fixture(dataDir=>{
 const file=path.join(dataDir,'aquarium.json');fs.writeFileSync(file,JSON.stringify({version:1,tier:0,meals:{A:0},days:{},foods:[],growthPeaks:{A:100},experience:{version:2,dailyNets:{A:{}},tournamentXp:{A:25}}}));
 const matches=[{id:'old',status:'finished',players:[{name:'A',rank:1},{name:'B',rank:2}]}];let time=100000;
 const opts={dataDir,names:['A'],now:()=>time,tournaments:()=>matches};let a=createAquarium(opts);
 assert.equal(a.snapshot('A').fish[0].tournamentExperience,25);
 matches.push({...matches[0],id:'new'});time+=1100;a.tick();assert.equal(a.snapshot('A').fish[0].tournamentExperience,45);
 a=createAquarium(opts);assert.equal(a.snapshot('A').fish[0].tournamentExperience,45);
 assert.equal(a.snapshot('A').fish[0].size,100);
}));
