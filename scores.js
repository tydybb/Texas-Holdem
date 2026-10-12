'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

function dayKey(date = new Date()) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new Error('日期无效：需要有效的 Date。');
  }
  return new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('日期无效：请使用 YYYY-MM-DD。');
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`日期无效：${value}。`);
  }
  return value;
}

function validName(name) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('角色名称无效。');
  return name;
}

function integer(value, field, minimum = -Infinity) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${field} 无效：需要${minimum === 0 ? '非负' : ''}整数筹码或次数。`);
  }
}

function copy(value) { return JSON.parse(JSON.stringify(value)); }

function emptyPlayer(name, startChips) {
  return { name, net: 0, rebuyCount: 0, rebuyTotal: 0, hands: 0, wins: 0, chips: startChips };
}

function ensurePlayer(state, date, name, startChips) {
  if (!Object.hasOwn(state.days, date)) state.days[date] = { players: [], events: [] };
  const day = state.days[date];
  let player = day.players.find(row => row.name === name);
  if (!player) {
    player = emptyPlayer(name, startChips);
    day.players.push(player);
  }
  return player;
}

function validateHand(rec) {
  if (!rec || typeof rec !== 'object') throw new Error('牌局成绩记录无效。');
  if (typeof rec.id !== 'string' || !rec.id.trim()) throw new Error('牌局 id 标识不能为空。');
  validDay(rec.day);
  if (typeof rec.time !== 'string' || !Number.isFinite(Date.parse(rec.time))) {
    throw new Error('牌局时间无效。');
  }
  integer(rec.handNo, 'handNo', 0);
  integer(rec.pot, 'pot', 0);
  if (!Array.isArray(rec.board) || !Array.isArray(rec.winners) || !Array.isArray(rec.entries)) {
    throw new Error('牌局 board、winners、entries 格式无效。');
  }
  const participants = new Set();
  for (const entry of rec.entries) {
    validName(entry.name);
    if (participants.has(entry.name)) throw new Error(`牌局角色重复：${entry.name}。`);
    participants.add(entry.name);
    integer(entry.change, 'change');
    integer(entry.chipsAfter, 'chipsAfter', 0);
    integer(entry.betTotal, 'betTotal', 0);
  }
  for (const winner of rec.winners) {
    validName(winner.name);
    integer(winner.win, 'win', 0);
  }
}

function applyHand(state, rec, startChips) {
  for (const entry of rec.entries) {
    const player = ensurePlayer(state, rec.day, entry.name, startChips);
    player.net += entry.change;
    player.hands++;
    if (entry.change > 0) player.wins++;
    player.chips = entry.chipsAfter;
  }
  if (!Object.hasOwn(state.days, rec.day)) state.days[rec.day] = { players: [], events: [] };
  state.days[rec.day].events.push({ ...copy(rec), type: 'hand' });
  state.recordIds.push(rec.id);
}

function legacyTime(value) {
  if (typeof value !== 'string') throw new Error('旧牌局日期无效。');
  // The former server wrote zh-CN clock strings without a timezone.
  const local = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})[ ,]+(\d{1,2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (local) {
    const [, year, month, day, hour, minute, second] = local;
    const date = validDay(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
    if (+hour > 23 || +minute > 59 || +second > 59) throw new Error('旧牌局时间无效。');
    return new Date(`${date}T${hour.padStart(2, '0')}:${minute}:${second}+08:00`);
  }
  // Only accept explicit offsets; never let the host timezone assign an old day.
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) throw new Error('旧牌局日期无效：无法确定北京时间。');
  const date = new Date(value);
  dayKey(date);
  return date;
}

function validateState(state, startChips) {
  if (!state || state.version !== 1 || state.startChips !== startChips ||
      !state.days || typeof state.days !== 'object' || Array.isArray(state.days) ||
      !Array.isArray(state.recordIds) || state.recordIds.some(id => typeof id !== 'string' || !id)) {
    throw new Error('成绩文件格式无效。');
  }
  const seenIds = new Set();
  const replay = { days: {}, recordIds: [] };
  for (const [date, day] of Object.entries(state.days)) {
    validDay(date);
    if (!day || !Array.isArray(day.players) || !Array.isArray(day.events)) throw new Error('每日成绩格式无效。');
    const seenPlayers = new Set();
    for (const player of day.players) {
      validName(player.name);
      if (seenPlayers.has(player.name)) throw new Error('每日成绩角色重复。');
      seenPlayers.add(player.name);
      integer(player.net, 'net');
      for (const key of ['rebuyCount', 'rebuyTotal', 'hands', 'wins', 'chips']) integer(player[key], key, 0);
    }
    for (const event of day.events) {
      if (event.day !== date) throw new Error('成绩事件日期与归档日期不符。');
      if (event.type === 'hand') {
        validateHand(event);
        if (seenIds.has(event.id)) throw new Error('成绩文件包含重复牌局。');
        seenIds.add(event.id);
        applyHand(replay, event, startChips);
      } else if (event.type === 'rebuy') {
        validName(event.name);
        if (event.amount !== startChips || !Number.isFinite(Date.parse(event.time))) throw new Error('补分记录格式无效。');
        const player = ensurePlayer(replay, date, event.name, startChips);
        if (player.chips !== 0) throw new Error('补分记录与归零余额不符。');
        player.chips = startChips;
        player.rebuyCount++;
        player.rebuyTotal += startChips;
      } else {
        throw new Error('成绩事件类型无效。');
      }
    }
    const expectedPlayers = replay.days[date]?.players || [];
    if (expectedPlayers.some(expected => !seenPlayers.has(expected.name))) {
      throw new Error('成绩汇总缺少牌局参与者。');
    }
    for (const player of day.players) {
      const expected = expectedPlayers.find(row => row.name === player.name) || emptyPlayer(player.name, startChips);
      for (const key of ['net', 'rebuyCount', 'rebuyTotal', 'hands', 'wins', 'chips']) {
        if (player[key] !== expected[key]) throw new Error(`成绩汇总与明细不符：${player.name} ${key}。`);
      }
    }
  }
  if (seenIds.size !== state.recordIds.length || state.recordIds.some(id => !seenIds.has(id))) {
    throw new Error('成绩文件牌局索引不完整。');
  }
}

function createScoreStore({ dataDir, names, startChips = 1000, now = () => new Date(), legacyHistory = [] }) {
  if (typeof dataDir !== 'string' || !dataDir) throw new Error('成绩目录无效。');
  if (!Array.isArray(names)) throw new Error('角色列表无效。');
  names = [...new Set(names.map(validName))];
  integer(startChips, '初始筹码', 1);
  if (typeof now !== 'function') throw new Error('时钟无效。');
  const file = path.join(dataDir, 'scores.json');
  let state, lifetimeCache = null;

  function persist(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = path.join(dataDir, `.scores-${process.pid}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2), { encoding: 'utf8', flag: 'wx' });
      fs.renameSync(temp, file);
    } catch (error) {
      try { fs.unlinkSync(temp); } catch { /* A failed write may not have created the temp file. */ }
      throw new Error(`成绩保存失败：${error.message}`, { cause: error });
    }
  }

  try {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
    validateState(state, startChips);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`成绩文件损坏或读取失败（${file}）：${error.message}。请保留文件并检查。`, { cause: error });
    }
    state = { version: 1, startChips, days: {}, recordIds: [] };
  }

  // Reconcile even when a deployment left an existing empty scores.json.
  if (!Array.isArray(legacyHistory)) throw new Error('旧牌局历史格式无效。');
  const existing = new Map(Object.values(state.days).flatMap(d => d.events).filter(e => e.type === 'hand').map(e => [e.id, e]));
  const signature = rec => JSON.stringify([rec.day, Date.parse(rec.time), rec.handNo, rec.entries.map(e => [e.name,e.change,e.chipsAfter,e.betTotal]).sort((a,b)=>a[0].localeCompare(b[0]))]);
  const signatures = new Set([...existing.values()].map(signature));
  const missing = [];
  for (const [index, old] of legacyHistory.entries()) {
    if (old.mode && old.mode !== 'normal') continue;
    const parsed = legacyTime(old.time);
    const rec = {...copy(old), id: old.id || `legacy-${index}-${crypto.createHash('sha256').update(JSON.stringify(old)).digest('hex')}`,
      day: old.day ? validDay(old.day) : dayKey(parsed), time: parsed.toISOString()};
    validateHand(rec);
    const known = existing.get(rec.id);
    if (known) {
      if (signature(known) !== signature(rec)) throw new Error(`历史牌局与成绩账本冲突：${rec.id}，请检查备份。`);
      continue;
    }
    if (!old.id && signatures.has(signature(rec))) continue;
    missing.push(rec); existing.set(rec.id,rec); signatures.add(signature(rec));
  }
  if (missing.length) {
    const next = {...copy(state), days:{}, recordIds:[]};
    const grouped = Object.fromEntries(Object.entries(state.days).map(([date,day])=>[date,day.events.slice()]));
    for (const rec of missing) (grouped[rec.day] ||= []).push({...rec,type:'hand'});
    const affectedDays = new Set(missing.map(rec=>rec.day));
    for (const date of Object.keys(grouped).sort()) {
      next.days[date] = {players:[],events:[]};
      const events = affectedDays.has(date) ? grouped[date].sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)) : grouped[date];
      for (const event of events) {
        if (event.type === 'hand') applyHand(next,event,startChips);
        else {
          const player = ensurePlayer(next,date,event.name,startChips);
          if (player.chips !== 0) throw new Error('历史补算与补分事件冲突，请检查原成绩备份。');
          player.chips = startChips; player.rebuyCount++; player.rebuyTotal += event.amount;
          next.days[date].events.push(copy(event));
        }
      }
      for (const player of state.days[date]?.players || []) ensurePlayer(next,date,player.name,startChips);
    }
    validateState(next,startChips);
    if (fs.existsSync(file)) {
      const original = fs.readFileSync(file);
      const backup = path.join(dataDir,`scores-before-history-${crypto.createHash('sha256').update(original).digest('hex').slice(0,16)}.json`);
      try { fs.writeFileSync(backup,original,{flag:'wx'}); } catch (error) { if (error.code !== 'EEXIST') throw error; if (!fs.readFileSync(backup).equals(original)) throw new Error('成绩备份冲突，停止补算。'); }
    }
    persist(next); state = next;
  } else if (!fs.existsSync(file)) persist(state);

  const today = () => dayKey(now());
  function commit(change) {
    const next = copy(state);
    change(next);
    persist(next);
    state = next; lifetimeCache = null;
  }

  return {
    getBalance(name, date = today()) {
      validName(name);
      validDay(date);
      const current = state.days[date]?.players.find(row => row.name === name);
      if (current) return current.chips;
      commit(next => ensurePlayer(next, date, name, startChips));
      return startChips;
    },

    recordHand(rec) {
      validateHand(rec);
      if (state.recordIds.includes(rec.id)) return false;
      commit(next => applyHand(next, rec, startChips));
      return true;
    },

    rebuy(name, date = today()) {
      validName(name);
      validDay(date);
      const current = state.days[date]?.players.find(row => row.name === name);
      if (!current || current.chips !== 0) throw new Error('只有筹码归零时才可以补分。');
      const time = now().toISOString();
      commit(next => {
        const player = ensurePlayer(next, date, name, startChips);
        player.chips = startChips;
        player.rebuyCount++;
        player.rebuyTotal += startChips;
        next.days[date].events.push({ day: date, type: 'rebuy', name, amount: startChips, time });
      });
      return startChips;
    },

    getLifetimeResults() {
      if (!lifetimeCache) {
        const rows = new Map(names.map(name=>[name,{name,net:0,netPeak:0}]));
        const events = Object.keys(state.days).sort().flatMap(date => state.days[date].events.filter(e=>e.type==='hand').slice().sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)));
        for (const event of events) for (const entry of event.entries) {
          const row = rows.get(entry.name); if (!row) continue;
          row.net += entry.change; row.netPeak = Math.max(row.netPeak,row.net);
        }
        lifetimeCache = [...rows.values()];
      }
      return copy(lifetimeCache);
    },

    getAquariumResults() {
      return this.getLifetimeResults().map(row=>({...row,dailyNets:Object.fromEntries(Object.entries(state.days).map(([date,day])=>[date,day.players.find(p=>p.name===row.name)?.net||0]))}));
    },

    getSummary(date = today()) {
      validDay(date);
      const currentDay = today();
      const day = state.days[date];
      const allNames = [...new Set([...names, ...(day?.players.map(row => row.name) || [])])];
      return {
        today: currentDay,
        date,
        archived: date < currentDay,
        dates: Object.keys(state.days).sort().reverse(),
        players: allNames.map(name => ({
          ...(day?.players.find(row => row.name === name) || emptyPlayer(name, startChips)),
          initialChips: startChips,
        })),
        events: copy(day?.events || []).reverse(),
      };
    },
  };
}

module.exports = { createScoreStore, dayKey };
