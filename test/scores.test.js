'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createScoreStore, dayKey } = require('../scores');

const NAMES = ['大橙子', '力文', '飞哥', '王总', '宝哥'];

function fixture(t, options = {}) {
  const dataDir = fs.mkdtempSync(path.join(__dirname, 'scores-temp-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let clock = new Date('2026-10-10T07:00:00.000Z');
  const settings = { dataDir, names: NAMES, startChips: 1000, now: () => clock, ...options };
  return {
    dataDir,
    store: createScoreStore(settings),
    restart: () => createScoreStore(settings),
    setTime: value => { clock = new Date(value); },
  };
}

function hand(overrides = {}) {
  return {
    id: 'hand-1', day: '2026-10-10', time: '2026-10-10T07:01:00.000Z',
    handNo: 1, board: ['A♠', 'K♣', 'Q♦'], pot: 200,
    winners: [{ name: '大橙子', win: 200 }],
    entries: [
      { name: '大橙子', change: 100, chipsAfter: 1100, betTotal: 100, folded: false, departed: false },
      { name: '力文', change: -100, chipsAfter: 900, betTotal: 100, folded: true, departed: false },
    ],
    ...overrides,
  };
}

function player(summary, name) {
  return summary.players.find(row => row.name === name);
}

test('aquarium lifetime results combine archived daily net, exclude rebuy, and never initialize balances', t => {
  const f = fixture(t);
  const before = fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8');
  assert.deepEqual(f.store.getLifetimeResults(), NAMES.map(name => ({ name, net: 0, netPeak: 0 })));
  assert.equal(fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8'), before);
  assert.deepEqual(f.store.getSummary().dates, []);
  f.store.recordHand(hand({ entries: [{ name: '大橙子', change: -1000, chipsAfter: 0, betTotal: 1000 }] }));
  f.store.rebuy('大橙子');
  f.setTime('2026-10-11T07:00:00Z');
  f.store.recordHand(hand({ id: 'next-day', day: '2026-10-11', entries: [{ name: '大橙子', change: 1400, chipsAfter: 2400, betTotal: 100 }] }));
  assert.equal(f.store.getLifetimeResults().find(p => p.name === '大橙子').net, 400);
  assert.equal(f.restart().getLifetimeResults().find(p => p.name === '大橙子').net, 400);
});

test('dayKey uses Beijing midnight, independent of the host timezone', () => {
  assert.equal(dayKey(new Date('2026-10-10T15:59:59.999Z')), '2026-10-10');
  assert.equal(dayKey(new Date('2026-10-10T16:00:00.000Z')), '2026-10-11');
  assert.throws(() => dayKey(new Date('invalid')), /日期|date/i);
});

test('new daily balances begin at 1000 and every configured role appears with zero scores', t => {
  const { store } = fixture(t);
  assert.equal(store.getBalance('大橙子'), 1000);
  const summary = store.getSummary();
  assert.equal(summary.today, '2026-10-10');
  assert.equal(summary.date, '2026-10-10');
  assert.equal(summary.archived, false);
  assert.equal(summary.players.length, 5);
  assert.deepEqual(player(summary, '宝哥'), {
    name: '宝哥', net: 0, rebuyCount: 0, rebuyTotal: 0,
    hands: 0, wins: 0, chips: 1000, initialChips: 1000,
  });
  assert.deepEqual(summary.events, []);
});

test('same-day re-entry and process restart recover settled balances and daily net', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  assert.equal(f.store.getBalance('力文'), 900);
  assert.equal(f.store.getBalance('力文'), 900);
  const restarted = f.restart();
  assert.equal(restarted.getBalance('力文'), 900);
  assert.equal(player(restarted.getSummary(), '大橙子').net, 100);
  assert.equal(player(restarted.getSummary(), '大橙子').hands, 1);
  assert.equal(player(restarted.getSummary(), '大橙子').wins, 1);
  assert.equal(player(restarted.getSummary(), '力文').wins, 0);
  assert.equal(fs.existsSync(path.join(f.dataDir, 'scores.json')), true);
});

test('zero-balance rebuy records count, amount and time without changing net', t => {
  const f = fixture(t);
  f.store.recordHand(hand({ entries: [
    { name: '大橙子', change: -1000, chipsAfter: 0, betTotal: 1000, folded: false, departed: false },
  ] }));
  f.setTime('2026-10-10T07:02:00.000Z');
  assert.equal(f.store.rebuy('大橙子'), 1000);
  assert.equal(f.store.getBalance('大橙子'), 1000);
  const summary = f.store.getSummary();
  const row = player(summary, '大橙子');
  assert.equal(row.net, -1000);
  assert.equal(row.rebuyCount, 1);
  assert.equal(row.rebuyTotal, 1000);
  assert.equal(row.hands, 1);
  assert.deepEqual(summary.events[0], {
    day: '2026-10-10', type: 'rebuy', name: '大橙子', amount: 1000,
    time: '2026-10-10T07:02:00.000Z',
  });
  assert.equal(player(f.restart().getSummary(), '大橙子').rebuyCount, 1);
  assert.throws(() => f.store.rebuy('大橙子'), /归零|0|zero/i);
});

test('repeated zero-balance rebuys accumulate separately from hand results', t => {
  const { store } = fixture(t);
  const loss = id => hand({ id, entries: [
    { name: '宝哥', change: -1000, chipsAfter: 0, betTotal: 1000, folded: false, departed: false },
  ] });
  store.recordHand(loss('loss-1'));
  store.rebuy('宝哥');
  store.recordHand(loss('loss-2'));
  store.rebuy('宝哥');
  const row = player(store.getSummary(), '宝哥');
  assert.equal(row.net, -2000);
  assert.equal(row.rebuyCount, 2);
  assert.equal(row.rebuyTotal, 2000);
  assert.equal(row.chips, 1000);
});

test('next-day balance initialization resets scores while preserving the complete prior archive', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  f.setTime('2026-10-10T16:00:00.000Z');
  assert.equal(f.store.getBalance('大橙子'), 1000);
  assert.equal(f.store.getBalance('力文'), 1000);
  const today = f.store.getSummary();
  assert.equal(today.date, '2026-10-11');
  assert.equal(player(today, '大橙子').net, 0);
  assert.equal(player(today, '大橙子').rebuyCount, 0);
  assert.equal(player(today, '大橙子').hands, 0);
  const archived = f.store.getSummary('2026-10-10');
  assert.equal(archived.archived, true);
  assert.equal(player(archived, '大橙子').net, 100);
  assert.equal(player(archived, '力文').chips, 900);
  assert.deepEqual(today.dates, ['2026-10-11', '2026-10-10']);
});

test('a hand that finishes after midnight belongs to its explicit opening date', t => {
  const f = fixture(t);
  f.setTime('2026-10-10T16:02:00.000Z');
  f.store.recordHand(hand({ time: '2026-10-10T16:02:00.000Z' }));
  assert.equal(player(f.store.getSummary('2026-10-10'), '力文').net, -100);
  assert.equal(player(f.store.getSummary('2026-10-11'), '力文').net, 0);
  assert.equal(f.store.getBalance('力文', '2026-10-10'), 900);
  assert.equal(f.store.getBalance('力文'), 1000);
});

test('late old-day settlement never overwrites a newer-day settled balance', t => {
  const f = fixture(t);
  f.setTime('2026-10-10T16:10:00.000Z');
  f.store.recordHand(hand({ id: 'new-day', day: '2026-10-11', entries: [
    { name: '力文', change: -300, chipsAfter: 700, betTotal: 300, folded: true, departed: false },
  ] }));
  f.store.recordHand(hand({ id: 'late-old-day', time: '2026-10-10T16:12:00.000Z' }));
  assert.equal(f.store.getBalance('力文'), 700);
  assert.equal(player(f.store.getSummary('2026-10-10'), '力文').chips, 900);
  assert.equal(f.restart().getBalance('力文'), 700);
});

test('departed hand participants keep their final balance and score entry', t => {
  const { store } = fixture(t);
  const rec = hand({ entries: [
    { name: '飞哥', change: -70, chipsAfter: 930, betTotal: 70, folded: true, departed: true },
  ] });
  store.recordHand(rec);
  assert.equal(store.getBalance('飞哥'), 930);
  assert.equal(player(store.getSummary(), '飞哥').net, -70);
  assert.deepEqual(store.getSummary().events[0], { ...rec, type: 'hand' });
});

test('duplicate hand ids are ignored across process restarts', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  f.store.recordHand(hand());
  const restarted = f.restart();
  restarted.recordHand(hand());
  assert.equal(player(restarted.getSummary(), '大橙子').hands, 1);
  assert.equal(player(restarted.getSummary(), '大橙子').net, 100);
  assert.equal(restarted.getSummary().events.length, 1);
});

test('getSummary is read-only and returns copies that cannot mutate balances or archives', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  const before = fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8');
  f.setTime('2026-10-10T16:00:00.000Z');
  const today = f.store.getSummary();
  today.players[0].chips = -999;
  const archive = f.store.getSummary('2026-10-10');
  archive.events[0].entries[0].chipsAfter = -999;
  assert.equal(fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8'), before);
  assert.equal(f.store.getBalance('大橙子', '2026-10-10'), 1100);
  assert.equal(f.store.getSummary('2026-10-10').events[0].entries[0].chipsAfter, 1100);
  assert.equal(f.store.getBalance('大橙子'), 1000);
});

test('invalid calendar dates and incomplete hand records fail without altering stored scores', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  const before = fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8');
  for (const date of ['2026-02-30', '2026-13-01', '2026-1-01', 'garbage']) {
    assert.throws(() => f.store.getBalance('大橙子', date), /日期|date/i);
    assert.throws(() => f.store.getSummary(date), /日期|date/i);
    assert.throws(() => f.store.rebuy('大橙子', date), /日期|date/i);
    assert.throws(() => f.store.recordHand(hand({ id: `bad-${date}`, day: date })), /日期|date/i);
  }
  assert.throws(() => f.store.recordHand(hand({ id: '' })), /id|标识/i);
  assert.throws(() => f.store.recordHand(hand({ id: 'bad-entry', entries: [{ name: '力文', change: -20 }] })), /chipsAfter|筹码/i);
  assert.equal(fs.readFileSync(path.join(f.dataDir, 'scores.json'), 'utf8'), before);
});

test('malformed or structurally damaged existing score files are reported without resetting them', t => {
  const f = fixture(t);
  const file = path.join(f.dataDir, 'scores.json');
  for (const broken of ['{oops', '{}', JSON.stringify({ version: 1, days: { '2026-10-10': {} } })]) {
    fs.writeFileSync(file, broken);
    assert.throws(() => f.restart(), /成绩.*(损坏|读取|格式)|scores.*(invalid|corrupt)/i);
    assert.equal(fs.readFileSync(file, 'utf8'), broken);
  }
});

test('a score file with missing participant totals is rejected instead of showing silent zeros', t => {
  const f = fixture(t);
  f.store.recordHand(hand());
  const file = path.join(f.dataDir, 'scores.json');
  const broken = JSON.parse(fs.readFileSync(file, 'utf8'));
  broken.days['2026-10-10'].players = [];
  fs.writeFileSync(file, JSON.stringify(broken));
  assert.throws(() => f.restart(), /成绩.*(损坏|读取|格式)/i);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), broken);
});

test('legacy zh-CN timestamps migrate once with recorded net and balance, without invented rebuys', t => {
  const legacyHistory = [
    hand({ id: undefined, day: undefined, time: '2026/10/09 23:59:00', entries: [
      { name: '力文', change: -100, chipsAfter: 900, betTotal: 100, folded: true },
    ] }),
    hand({ id: undefined, day: undefined, time: '2026/10/10 15:00:00', entries: [
      { name: '大橙子', change: -1000, chipsAfter: 0, betTotal: 1000, folded: false },
    ] }),
    hand({ id: undefined, day: undefined, time: '2026/10/10 15:01:00', entries: [
      { name: '大橙子', change: 100, chipsAfter: 1100, betTotal: 100, folded: false },
    ] }),
  ];
  const f = fixture(t, { legacyHistory });
  assert.equal(player(f.store.getSummary('2026-10-09'), '力文').net, -100);
  const row = player(f.store.getSummary(), '大橙子');
  assert.equal(row.net, -900);
  assert.equal(row.chips, 1100);
  assert.equal(row.rebuyCount, 0);
  assert.equal(row.rebuyTotal, 0);
  assert.equal(f.restart().getSummary().events.length, 2);
  assert.equal(f.restart().getBalance('大橙子'), 1100);
});

test('archived hand history is retained beyond the old 500-record limit', t => {
  const legacyHistory = Array.from({ length: 503 }, (_, i) => hand({
    id: undefined, day: undefined, handNo: i + 1,
    time: `2026-10-10T${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`,
    entries: [{ name: '宝哥', change: 0, chipsAfter: 1000, betTotal: 0, folded: true }],
  }));
  const f = fixture(t, { legacyHistory });
  assert.equal(f.store.getSummary().events.length, 503);
  assert.equal(player(f.restart().getSummary(), '宝哥').hands, 503);
});

test('existing empty score ledger imports history once, backs up, and replays historical net peak', t => {
 const history=[hand(),hand({id:'loss',time:'2026-10-10T07:02:00Z',entries:[{name:'大橙子',change:-80,chipsAfter:1020,betTotal:80}]})];
 const f=fixture(t);const file=path.join(f.dataDir,'scores.json'),before=fs.readFileSync(file,'utf8');
 const options={dataDir:f.dataDir,names:NAMES,legacyHistory:history};
 const store=createScoreStore(options);assert.equal(store.getLifetimeResults().find(p=>p.name==='大橙子').net,20);
 assert.equal(store.getLifetimeResults().find(p=>p.name==='大橙子').netPeak,100);
 const backups=fs.readdirSync(f.dataDir).filter(n=>n.startsWith('scores-before-history-'));assert.equal(backups.length,1);assert.equal(fs.readFileSync(path.join(f.dataDir,backups[0]),'utf8'),before);
 assert.equal(createScoreStore({...options,legacyHistory:[...history].reverse()}).getSummary('2026-10-10').events.length,2);
});

test('missing older hands merge without reverting latest chips or counting tournament/cash hands', t=>{
 const f=fixture(t);f.store.recordHand(hand({id:'recent',time:'2026-10-10T08:00:00Z',entries:[{name:'大橙子',change:300,chipsAfter:1400,betTotal:20}]}));
 const opts={dataDir:f.dataDir,names:NAMES,legacyHistory:[hand(),hand({id:'cash-only',mode:'cash'}),hand({id:'tournament-only',mode:'tournament'})]};
 const store=createScoreStore(opts),row=store.getSummary('2026-10-10').players.find(p=>p.name==='大橙子');assert.equal(row.net,400);assert.equal(row.chips,1400);assert.equal(row.hands,2);
 assert.equal(createScoreStore(opts).getLifetimeResults().find(p=>p.name==='大橙子').netPeak,400);
});

test('history conflict fails without changing the valid original score ledger',t=>{
 const f=fixture(t);f.store.recordHand(hand());const file=path.join(f.dataDir,'scores.json'),before=fs.readFileSync(file,'utf8');
 assert.throws(()=>createScoreStore({dataDir:f.dataDir,names:NAMES,legacyHistory:[hand({entries:[{name:'大橙子',change:999,chipsAfter:1999,betTotal:1}]})]}),/冲突/);
 assert.equal(fs.readFileSync(file,'utf8'),before);
});
test('repair keeps an existing rebuy and latest balance while adding another day',t=>{
 const f=fixture(t);f.store.recordHand(hand({entries:[{name:'大橙子',change:-1000,chipsAfter:0,betTotal:1000}]}));f.setTime('2026-10-10T07:02:00Z');f.store.rebuy('大橙子');
 const old=hand({id:'previous-day',day:'2026-10-09',time:'2026-10-09T07:00:00Z'});
 const restored=createScoreStore({dataDir:f.dataDir,names:NAMES,legacyHistory:[old]});const row=restored.getSummary('2026-10-10').players.find(p=>p.name==='大橙子');assert.equal(row.chips,1000);assert.equal(row.rebuyCount,1);assert.equal(row.rebuyTotal,1000);assert.equal(restored.getLifetimeResults().find(p=>p.name==='大橙子').netPeak,100);
});
