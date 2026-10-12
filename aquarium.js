'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { dayKey } = require('./scores');
const { foodPosition } = require('./public/aquarium-motion');
const DAILY_LIMIT = 10;
const BASE_SIZE = 74;
const LEVEL_KEYS = ['8m', 'xuanfengyu', '6m', '4m', '7m', 'huweiyu', '30m'];
function fishStage(size) {
  let index = 0;
  while (index < LEVEL_KEYS.length - 1 && size + 1e-9 >= BASE_SIZE * 1.2 ** (index + 1)) index++;
  return { level: index + 1, modelKey: LEVEL_KEYS[index], nextSize: index < 6 ? BASE_SIZE * 1.2 ** (index + 1) : null };
}
const COLORS = ['#ffb259', '#72d9e0', '#fd8fab', '#bdabff', '#f5dd81'];

const XP_THRESHOLDS = [0,100,300,700,1500,3100,6300];
const xpRound = value => Math.round(value * 100) / 100;
function experienceSize(xp) {
  xp = Math.max(0,xp);
  const index = Math.floor(Math.log2(xp / 100 + 1));
  const base = 100 * (2 ** index - 1), span = 100 * 2 ** index;
  return BASE_SIZE * 1.2 ** index * (1 + .2 * (xp - base) / span);
}
function sizeExperience(size) {
  const index = Math.max(0,Math.floor(Math.log(Math.max(BASE_SIZE,size)/BASE_SIZE)/Math.log(1.2)+1e-10));
  return 100*(2**index-1) + 100*2**index*(size/(BASE_SIZE*1.2**index)-1)/.2;
}
function tournamentExperience(matches,name) {
  let xp=0;const seen=new Set();
  for (const match of matches) {
    if(match.status!=='finished'||match.players.length<2)continue;
    if(match.id){if(seen.has(match.id))continue;seen.add(match.id);}
    const rank=match.players.find(p=>p.name===name)?.rank;
    if(!Number.isInteger(rank)||rank<1||rank>match.players.length)continue;
    const count = match.players.length;
    xp += count >= 5 ? (rank === 1 ? 50 : rank === 2 ? 25 : 0) : (rank === 1 ? count * 10 : 0);
  }
  return xp;
}
function growth(net, tournamentXp, meals) {
  return experienceSize(Math.max(0,net)/100 + tournamentXp + meals*.1);
}
function tankTier(sizes, previous = 0) {
  let tier = previous;
  while (Math.max(...sizes) > 500 * 1.5 ** tier * 0.25 || sizes.reduce((sum, size) => sum + size * size * 0.4, 0) > (500 * 1.5 ** tier) ** 2 * 0.16) tier++;
  return tier;
}
function collisionOutcome(a, b) {
  const levelA=fishStage(a).level,levelB=fishStage(b).level;
  if(levelA!==levelB)return levelA>levelB?[0,1]:[1,0];
  return a >= b * 1.25 ? [0, 1] : b >= a * 1.25 ? [1, 0] : [0, 0];
}
function collisionPush(a,b){
  const levelA=fishStage(a).level,levelB=fishStage(b).level;
  if(levelA!==levelB)return levelA>levelB?[0,1]:[1,0];
  const damage=collisionOutcome(a,b);
  return damage.some(Boolean)?damage:[1,1];
}
function createAquarium({ dataDir, names, results = () => [], tournaments = () => [], pendingDay = () => null, now = Date.now }) {
  const file = path.join(dataDir, 'aquarium.json');
  let state = { version: 1, tier: 0, meals: Object.fromEntries(names.map(n => [n, 0])), days: {}, foods: [] };
  if (fs.existsSync(file)) {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (state.version !== 1 || !Number.isInteger(state.tier) || state.tier < 0 || state.tier > 100 || !state.days || !Array.isArray(state.foods) || state.foods.length > names.length || names.some(n => !Number.isSafeInteger(state.meals?.[n]) || state.meals[n] < 0)) throw new Error('鱼缸存档无效，请恢复有效备份');
    if (state.foods.some(f => !names.includes(f.fish) || !Number.isFinite(f.x) || !Number.isFinite(f.y) || f.x < 0.12 || f.x > 0.88 || f.y < 0.12 || f.y > 0.88 || (f.z !== undefined && (!Number.isFinite(f.z) || f.z < 0 || f.z > 1))) || new Set(state.foods.map(f => f.fish)).size !== state.foods.length) throw new Error('鱼食存档无效');
    for (const day of Object.values(state.days)) for (const ids of Object.values(day)) if (!Array.isArray(ids) || ids.length > DAILY_LIMIT || ids.some(id => typeof id !== 'string')) throw new Error('投喂存档无效');
  }
  const legacyWithoutPeak = fs.existsSync(file) && !state.growthPeaks;
  const needsExperienceMigration = state.experience?.version !== 2;
  if((needsExperienceMigration || state.experience?.tournamentRule !== 2) && fs.existsSync(file)) {
    const original=fs.readFileSync(file), backup=path.join(dataDir,`aquarium-before-experience-${crypto.createHash('sha256').update(original).digest('hex').slice(0,16)}.json`);
    try{fs.writeFileSync(backup,original,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;if(!fs.readFileSync(backup).equals(original))throw new Error('鱼缸备份冲突，停止迁移');}
  }
  if (state.experience && ![1,2].includes(state.experience.version)) throw new Error('鱼缸经验版本无效');
  if(needsExperienceMigration)state.experience={version:2,dailyNets:Object.fromEntries(names.map(n=>[n,{}])),tournamentXp:state.experience?.tournamentXp||Object.fromEntries(names.map(n=>[n,0]))};
  if(names.some(n=>!state.experience.dailyNets?.[n]||!Number.isFinite(state.experience.tournamentXp?.[n])||state.experience.tournamentXp[n]<0||Object.entries(state.experience.dailyNets[n]).some(([day,net])=>!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isSafeInteger(net))))throw new Error('鱼缸经验存档无效');
  state.injuries ||= Object.fromEntries(names.map(n => [n, 0]));
  state.growthPeaks ||= Object.fromEntries(names.map(n => [n, BASE_SIZE]));
  if(names.some(n=>!Number.isFinite(state.growthPeaks[n])||state.growthPeaks[n]<BASE_SIZE))throw new Error('鱼缸成长存档无效');
  if(names.some(n => !Number.isInteger(state.injuries[n]) || state.injuries[n]<0 || state.injuries[n]>3)) throw new Error('鱼缸伤势存档无效');
  // Old saves had no recovery date. Preserve same-day injuries using the save date.
  if(!state.injuryDay)state.injuryDay=fs.existsSync(file)?dayKey(fs.statSync(file).mtime):dayKey(new Date(now()));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(state.injuryDay))throw new Error('鱼缸伤势日期无效');
  const controls = new Map(), contacts = new Map();
  const clamp = n => Math.max(.09,Math.min(.91,n));
  function commit(update) {
    const next = structuredClone(state); update(next);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(next)); fs.renameSync(file + '.tmp', file); state = next;
  }
  function recoverDaily() {
    const today=dayKey(new Date(now()));
    if(today>state.injuryDay)commit(next=>{next.injuryDay=today;for(const name of names)next.injuries[name]=0;});
  }
  const fish = names.map((name, i) => ({ name, x: 0.2 + (i % 3) * 0.28, y: 0.28 + Math.floor(i / 3) * 0.42, z: .25 + i * .12, angle: i * 1.2, eatenAt: 0, color: COLORS[i % COLORS.length] }));
  let last = now(), lastStats = -Infinity, metrics = [], failure = null, lastStatsDay = null, lastPendingDay = undefined, migrated = !needsExperienceMigration;
  function refresh() {
    const today=dayKey(new Date(now()));
    if (pendingDay()===lastPendingDay && today===lastStatsDay && now() - lastStats < 1000 && metrics.length) return;
    const rows = results(), matches = tournaments();
    metrics = names.map(name => {
      const row = rows.find(row => row.name === name), net = row?.net || 0, netPeak=Math.max(0,net,row?.netPeak||0);
      let points = 0, wins = 0;
      for (const match of matches) {
        if (match.status !== 'finished') continue;
        const p = match.players.find(p => p.name === name);
        if (p?.rank > 0 && p.rank <= match.players.length) { points += (match.players.length - p.rank + 1) / match.players.length * 4; if (p.rank === 1) wins++; }
      }
      return { name, net, netPeak, dailyNets:row?.dailyNets||{}, todayNet:row?.dailyNets?.[today]||0, points, wins, tournamentExperience:tournamentExperience(matches,name) };
    });
    lastStats = now(); lastStatsDay=today; lastPendingDay=pendingDay();
  }
  function dailyNetTotal(experience,name){return Object.values(experience.dailyNets[name]).reduce((sum,net)=>sum+Math.max(0,net),0);}
  function sizes() { return names.map(name => state.growthPeaks[name]); }
  function upgrade() {
    refresh();
    const experience = structuredClone(state.experience);
    const today=dayKey(new Date(now())),pending=pendingDay();
    if (experience.tournamentRule !== 2) {
      // Preserve already awarded XP, while each new match earns the new reward in full.
      experience.tournamentCarry = Object.fromEntries(metrics.map(m => [m.name, Math.max(0, experience.tournamentXp[m.name] - m.tournamentExperience)]));
      experience.tournamentRule = 2;
    }
    for(const m of metrics){
      for(const [date,net] of Object.entries(m.dailyNets)){
        if(date>=today||date===pending||Object.hasOwn(experience.dailyNets[m.name],date))continue;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isSafeInteger(net))throw new Error('每日经验成绩无效');
        experience.dailyNets[m.name][date]=net;
      }
      experience.tournamentXp[m.name] = Math.max(experience.tournamentXp[m.name],(experience.tournamentCarry[m.name] || 0) + m.tournamentExperience);
    }
    const peaks=Object.fromEntries(metrics.map(m=>{
      const oldSize = legacyWithoutPeak && !migrated ? 74+22*Math.sqrt(Math.max(0,m.net)/1000)+10*Math.sqrt(m.points)+.08*Math.log1p(state.meals[m.name]) : state.growthPeaks[m.name];
      return [m.name,Math.max(oldSize,growth(dailyNetTotal(experience,m.name),experience.tournamentXp[m.name],state.meals[m.name]))];
    }));
    const tier = tankTier(Object.values(peaks), state.tier);
    if (!migrated || state.experience.tournamentRule !== 2 || tier > state.tier || names.some(n=>peaks[n]>state.growthPeaks[n]||Object.keys(experience.dailyNets[n]).length!==Object.keys(state.experience.dailyNets[n]).length||experience.tournamentXp[n]!==state.experience.tournamentXp[n]) || !fs.existsSync(file)) {
      commit(next => { next.tier = tier; next.growthPeaks=peaks; next.experience=experience; }); migrated=true;
    }
  }
  function progress(name,size){
    const dailyExperience=xpRound(dailyNetTotal(state.experience,name)/100), tournamentXp=state.experience.tournamentXp[name], feedingExperience=xpRound(state.meals[name]*.1);
    const experience=xpRound(dailyExperience+tournamentXp+feedingExperience), stage=fishStage(size);
    const nextExperience=stage.level<7?XP_THRESHOLDS[stage.level]:null;
    return {experience,dailyExperience,tournamentExperience:tournamentXp,feedingExperience,settledThrough:Object.keys(state.experience.dailyNets[name]).sort().at(-1)||null,pendingDailyExperience:xpRound(Math.max(0,metrics.find(m=>m.name===name)?.todayNet||0)/100),nextExperience,
      remainingExperience:nextExperience===null?0:xpRound(Math.max(0,nextExperience-experience)),
      catchUpExperience:Math.ceil(Math.max(0,sizeExperience(size)-experience-1e-8)*100)/100};
  }

  function tick() {
    const time = now(), dt = Math.max(0, Math.min(0.5, (time - last) / 1000)); last = time;
    try {
      recoverDaily();
      upgrade();
      const lengths=sizes(), previous=fish.map(f=>({x:f.x,y:f.y,z:f.z}));
      for (let i = 0; i < fish.length; i++) {
        const f = fish[i], food = state.foods.find(p => p.fish === f.name);
        let control=controls.get(f.name);
        if(control&&time-control.updatedAt>15000){controls.delete(f.name);control=null;}
        const target = food ? foodPosition(food, time) : null;
        let chase = control?.target ? fish.find(other => other.name === control.target) : null;
        if (chase && time - (f.bumpAt || 0) < 700) chase = null;
        const targetZ = chase ? chase.z : control ? control.z : food ? (food.z ?? .5) : .5 + Math.sin(time / 21000 + i * 1.7) * .32;
        f.z += Math.sign(targetZ - f.z) * Math.min(Math.abs(targetZ - f.z), dt * (chase ? .48 : control ? .2 : food ? .18 : .035));
        if (control && chase) control.z = f.z;
        const tx = chase?.x ?? control?.x ?? target?.x ?? (0.5 + Math.sin(time / 8500 + i * 2.1) * 0.34);
        const ty = chase?.y ?? control?.y ?? target?.y ?? (0.5 + Math.sin(time / 12000 + i * 2.6) * 0.32);
        const dx = tx - f.x, dy = ty - f.y, distance = Math.hypot(dx, dy);
        const step = time<(f.stunnedUntil||0)?0:Math.min(distance, dt * (control ? .34 : food ? 0.3 : 0.07));
        let vx = distance > .002 ? dx / distance : 0, vy = distance > .002 ? dy / distance : 0;
        if (!control) {
          // Steer from the same pre-tick snapshot so array order cannot favor a fish.
          for (let j = 0; j < fish.length; j++) {
            if (j === i) continue;
            const yieldTo = collisionPush(lengths[i], lengths[j]);
            if (!yieldTo[0]) continue;
            if (food && yieldTo[1] && !state.foods.some(p => p.fish === fish[j].name)) continue;
            const ox = previous[i].x - previous[j].x, oy = previous[i].y - previous[j].y;
            const depthGap = (previous[i].z - previous[j].z) * .5;
            const separation = Math.hypot(ox, oy, depthGap);
            const clearance = (lengths[i] + lengths[j]) * .5 / (500 * 1.5 ** state.tier);
            const warning = Math.max(.06, clearance * 1.6);
            if (separation >= warning) continue;
            const ux = separation > .001 ? ox / separation : (i < j ? -1 : 1), uy = separation > .001 ? oy / separation : 0;
            const strength = (1 - separation / warning) * (yieldTo[1] ? 2.4 : 4);
            // A tangential component lets head-on fish pass instead of stopping nose to nose.
            vx += (ux - uy * .65) * strength; vy += (uy + ux * .65) * strength;
          }
        }
        const velocity = Math.hypot(vx, vy);
        if (velocity > .001 && step > 0) {
          const wanted = Math.atan2(vy, vx), delta = Math.atan2(Math.sin(wanted-f.angle), Math.cos(wanted-f.angle));
          // A single rate-limited heading owns motion; steering no longer snaps against the route.
          f.angle += Math.sign(delta) * Math.min(Math.abs(delta), dt * (control ? 7 : food ? 3 : 1.25));
          const advance = step * (control ? 1 : Math.max(.12, Math.cos(delta)));
          f.x = clamp(f.x + Math.cos(f.angle) * advance); f.y = clamp(f.y + Math.sin(f.angle) * advance);
        }
        if (food && target.age >= 700 && Math.hypot(distance, (f.z-(food.z ?? .5))*.5) < Math.max(.025, lengths[i] * .5 / (500 * 1.5 ** state.tier))) {
          commit(next => {
            next.meals[f.name]++;
            next.growthPeaks[f.name] = Math.max(next.growthPeaks[f.name],growth(dailyNetTotal(next.experience,f.name),next.experience.tournamentXp[f.name],next.meals[f.name]));
            next.foods = next.foods.filter(p => p.id !== food.id);
          });
          f.eatenAt = time;
        }
      }
      const hits=[];
      for(let i=0;i<fish.length;i++)for(let j=i+1;j<fish.length;j++){
        const a=fish[i],b=fish[j],key=i+':'+j, movable=collisionPush(lengths[i],lengths[j]);
        const radius=Math.max(.018,lengths[i]*.32/(500*1.5**state.tier))+Math.max(.018,lengths[j]*.32/(500*1.5**state.tier));
        let dx=b.x-a.x,dy=b.y-a.y,dz=(b.z-a.z)*.5,distance=Math.hypot(dx,dy,dz);
        const old=contacts.get(key);
        if(old){
          if(distance>radius*1.6&&time-old>1800)contacts.delete(key);
          else if(distance<radius){
            const ux=distance>.001?dx/distance:1,uy=distance>.001?dy/distance:0,uz=distance>.001?dz/distance:0,push=(radius-distance)/(movable[0]+movable[1])+.002;
            if(movable[0]){a.x=clamp(a.x-ux*push);a.y=clamp(a.y-uy*push);a.z=clamp(a.z-uz*push*2);}
            if(movable[1]){b.x=clamp(b.x+ux*push);b.y=clamp(b.y+uy*push);b.z=clamp(b.z+uz*push*2);}
          }
          continue;
        }
        if(!controls.has(a.name)&&!controls.has(b.name))continue;
        const px=previous[j].x-previous[i].x,py=previous[j].y-previous[i].y,pz=(previous[j].z-previous[i].z)*.5,vx=dx-px,vy=dy-py,vz=dz-pz;
        const along=Math.max(0,Math.min(1,-(px*vx+py*vy+pz*vz)/(vx*vx+vy*vy+vz*vz||1)));
        if(Math.hypot(px+vx*along,py+vy*along,pz+vz*along)>radius)continue;
        if ((controls.get(a.name)?.target === b.name || controls.get(b.name)?.target === a.name) && Math.abs(a.z-b.z) > .03) continue;
        const damage=collisionOutcome(lengths[i],lengths[j]);hits.push({a,b,damage});contacts.set(key,time);
        if(distance<.001){dx=1;dy=0;distance=1;}
        const push=radius*.7+.035,ux=dx/distance,uy=dy/distance,uz=dz/distance;
        if(movable[0]){a.x=clamp(a.x-ux*push);a.y=clamp(a.y-uy*push);a.z=clamp(a.z-uz*push*2);}
            if(movable[1]){b.x=clamp(b.x+ux*push);b.y=clamp(b.y+uy*push);b.z=clamp(b.z+uz*push*2);}
        for(const [index,f] of [a,b].entries()){if(movable[index]){f.bumpAt=time;f.stunnedUntil=time+550;}if(damage[index])f.hurtAt=time;}
        for (const f of [a,b]) { const c=controls.get(f.name); if(c?.target){c.target=null;c.x=f.x;c.y=f.y;c.z=f.z;} }

      }
      // Natural swimming never injures fish. Resolve residual overlap after steering.
      for (let pass = 0; pass < 3; pass++) for (let i = 0; i < fish.length; i++) for (let j = i + 1; j < fish.length; j++) {
        const a = fish[i], b = fish[j];
        if (controls.has(a.name) || controls.has(b.name)) continue;
        const clearance = (lengths[i] + lengths[j]) * .5 / (500 * 1.5 ** state.tier);
        const dx = b.x - a.x, dy = b.y - a.y, dz = (b.z-a.z)*.5, distance = Math.hypot(dx, dy, dz);
        if (distance >= clearance) continue;
        const movable = collisionPush(lengths[i], lengths[j]);
        if (movable[0] && movable[1]) {
          const eatingA = state.foods.some(p => p.fish === a.name), eatingB = state.foods.some(p => p.fish === b.name);
          if (eatingA !== eatingB) movable[eatingA ? 0 : 1] = 0;
        }
        const ux = distance > .001 ? dx / distance : 1, uy = distance > .001 ? dy / distance : 0, uz = distance > .001 ? dz / distance : 0;
        const push = Math.min(clearance - distance + .001, dt * .06) / (movable[0] + movable[1]);
        if (movable[0]) { a.x = clamp(a.x - ux * push); a.y = clamp(a.y - uy * push); a.z = clamp(a.z-uz*push*2); }
        if (movable[1]) { b.x = clamp(b.x + ux * push); b.y = clamp(b.y + uy * push); b.z = clamp(b.z+uz*push*2); }
      }
      if(hits.some(h=>h.damage.some(Boolean)))commit(next=>{for(const {a,b,damage} of hits){next.injuries[a.name]=Math.min(3,next.injuries[a.name]+damage[0]);next.injuries[b.name]=Math.min(3,next.injuries[b.name]+damage[1]);}});
      upgrade();
      failure = null;
    } catch { failure = '鱼缸存档暂时无法保存，投喂已暂停'; }
  }
  upgrade();
  recoverDaily();
  return {
    tick,
    control(name, enabled) {
      if(!names.includes(name)||typeof enabled!=='boolean')throw new Error('控制指令无效');
      if(!enabled){controls.delete(name);return;}
      const f=fish.find(f=>f.name===name);controls.set(name,{x:f.x,y:f.y,z:f.z,target:null,updatedAt:now(),lastMove:-Infinity});
    },
    move(name,x,y,targetName) {
      const c=controls.get(name);if(!c)throw new Error('请先开启控制鱼儿');
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1)throw new Error('移动位置无效');
      if(targetName !== undefined && targetName !== null && (!names.includes(targetName) || targetName === name)) throw new Error('目标鱼儿无效');
      if(now()-c.lastMove<40)return;
      const candidates=fish.filter(f=>f.name!==name && Math.hypot(f.x-x,f.y-y)<.12);
      const target = targetName === null ? null : targetName !== undefined ? (c.target === targetName ? fish.find(f=>f.name===targetName) : candidates.find(f=>f.name===targetName)) : candidates.sort((a,b)=>Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y))[0];
      c.target = target?.name || null;
      if (!target) c.z = fish.find(f=>f.name===name).z;
      c.x=clamp(x);c.y=clamp(y);c.updatedAt=now();c.lastMove=now();
    },
    feed(name, { id, x, y }) {
      if (!names.includes(name)) throw new Error('请先选择角色');
      if (failure) throw new Error(failure);
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(id) || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) throw new Error('投喂位置无效');
      const day = dayKey(new Date(now())), ids = state.days[day]?.[name] || [];
      if (ids.includes(id)) return false;
      if (ids.length >= DAILY_LIMIT) throw new Error('今天已投喂 10 次，明天再来吧');
      x = Math.max(0.12, Math.min(0.88, x)); y = Math.max(0.12, Math.min(0.88, y));
      const target = fish.filter(f => !state.foods.some(p => p.fish === f.name)).sort((a,b) => Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y))[0];
      if (!target) throw new Error('鱼儿正在吃食，请稍等一下');
      commit(next => {
        (next.days[day] ||= {})[name] = [...ids, id];
        next.foods.push({ id: crypto.randomUUID(), fish: target.name, feeder: name, x, y, z: target.z, createdAt: now() });
      });
      return true;
    },
    snapshot(name) {
      refresh(); const day = dayKey(new Date(now())), lengths = sizes();
      return { type: 'aquarium-state', serverTime: now(), day, limit: DAILY_LIMIT, remaining: DAILY_LIMIT - (state.days[day]?.[name]?.length || 0), tier: state.tier, error: failure,
        fish: fish.map((f,i) => ({ ...f, ...Object.fromEntries(Object.entries(metrics[i]).filter(([key])=>key!=='dailyNets')), size: lengths[i], ...fishStage(lengths[i]), ...progress(f.name,lengths[i]), meals: state.meals[f.name], injuries:state.injuries[f.name], controlled:controls.has(f.name), pursuitTarget:controls.get(f.name)?.target || null })), foods: structuredClone(state.foods) };
    }
  };
}
module.exports = { createAquarium, growth, tankTier, collisionOutcome, fishStage, BASE_SIZE, LEVEL_KEYS, XP_THRESHOLDS, experienceSize, tournamentExperience, collisionPush };
