'use strict';
const { roomBodySource } = require('./helpers');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createScoreStore, dayKey } = require('../scores');
const { bestHand, cardStr } = require('../engine');
const { withServer, startServer, autoPlay, confirmNext, activePhases, player, sumChips, delay, removeTemporaryData } = require('./helpers');

const names = ['大橙子', '力文', '飞哥'];
const occupied = state => state.players.filter(p => !p.empty);
const active = state => activePhases.has(state.phase);
const settlement = (client, handNo) => client.waitState(state => state.phase === 'settlement' && state.handNo === handNo,
  `hand ${handNo} settlement`, 4000);
const actorClient = (state, clients) => clients.find(client => player(state, client.name)?.seat === state.toAct);

test('settlement waits indefinitely for every seated confirmation and ignores stale or duplicate requests', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '40', DISCONNECT_KICK_MS: '60' } }, async server => {
    const a = await server.connect(names[0]); const b = await server.connect(names[1]);
    const first = await a.waitState(active);
    actorClient(first, [a, b]).send({ type: 'act', action: 'fold' });
    const ended = await settlement(a, 1);
    assert.equal(ended.nextHandAt, null);
    assert.ok(occupied(ended).every(p => p.nextRequired && !p.nextConfirmed));
    await delay(160);
    assert.equal(a.state.phase, 'settlement', 'elapsed time cannot advance the hand');
    a.send({ type: 'next', handNo: 0 }); a.send({ type: 'ready' });
    await delay(30); assert.equal(player(a.state, a.name).nextConfirmed, false);
    a.send({ type: 'next', handNo: 1 });
    await a.waitState(s => player(s, a.name).nextConfirmed);
    a.send({ type: 'next', handNo: 1 });
    await delay(70); assert.equal(a.state.handNo, 1);
    const observer = await server.connect(names[2]); observer.send({ type: 'next', handNo: 1 });
    await delay(30); assert.equal(a.state.phase, 'settlement');
    b.send({ type: 'next', handNo: 1 });
    const next = await a.waitState(s => s.handNo === 2 && active(s));
    assert.ok(occupied(next).every(p => !p.nextConfirmed));
    assert.ok(player(next, observer.name).inHand, 'queued player enters after current seats confirm');
  });
});

test('unconfirmed disconnected seat keeps settlement and confirmation survives rejoin; explicit leave removes requirement', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '30', DISCONNECT_KICK_MS: '60' } }, async server => {
    const a = await server.connect(names[0]); const b = await server.connect(names[1]);
    const first = await a.waitState(active);
    actorClient(first, [a, b]).send({ type: 'act', action: 'fold' });
    await settlement(a, 1);
    a.send({ type: 'next', handNo: 1 });
    await a.waitState(s => player(s, a.name).nextConfirmed);
    b.close(); await delay(180);
    assert.equal(a.state.phase, 'settlement');
    assert.equal(player(a.state, b.name).nextRequired, true);
    assert.equal(player(a.state, b.name).connected, false);
    const reconnected = await server.connect(); reconnected.send({ type: 'rejoin', token: a.token });
    await reconnected.waitState(s => s.phase === 'settlement');
    assert.equal(player(reconnected.state, a.name).nextConfirmed, true);
    const back = await server.connect(); back.send({ type: 'rejoin', token: b.token });
    await back.waitState(s => s.phase === 'settlement');
    assert.equal(player(back.state, b.name).nextConfirmed, false);
    back.send({ type: 'leave' });
    await reconnected.waitState(s => s.phase === 'waiting');
    assert.equal(reconnected.state.nextHandAt, null);
  });
});

const publicAction = (seq, actor, phase, action, paid, increment, to, allin = false, automatic = false, reason) => ({
  seq, seat: actor.seat, name: actor.name, phase, action, paid, increment, to, allin, automatic,
  ...(reason ? { reason } : {}),
});

test('confirmed disconnected seat resumes normal cleanup only after everyone confirms', async () => {
  await withServer({ env: { DISCONNECT_KICK_MS: '60' } }, async server => {
    const clients = []; for (const name of names) clients.push(await server.connect(name));
    await clients[0].waitState(active); const stop = autoPlay(clients);
    await settlement(clients[0], 1); stop();
    clients[0].send({ type: 'next', handNo: 1 });
    await clients[1].waitState(s => player(s, names[0]).nextConfirmed);
    clients[0].close(); await delay(150);
    assert.equal(clients[1].state.phase, 'settlement');
    assert.ok(player(clients[1].state, names[0]));
    await confirmNext(clients.slice(1), 1);
    await clients[1].waitState(s => s.handNo === 2 && active(s));
    await clients[1].waitState(s => !player(s, names[0]), 'ordinary disconnect cleanup resumes', 1000);
  });
});

test('action ledger keeps every player actual payment and raise through multiple streets and archives', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000', NEXT_HAND_DELAY_MS: '250' } }, async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    let state = await clients[0].waitState(state => state.handNo === 1 && active(state));
    const small = occupied(state).find(p => p.isSB);
    const big = occupied(state).find(p => p.isBB);
    const expected = [publicAction(1, small, 'preflop', 'sb', 10, 0, 10), publicAction(2, big, 'preflop', 'bb', 20, 0, 20)];
    assert.deepEqual(state.actions, expected, 'blinds are ordered public payments, not raises');
    assert.deepEqual(player(state, small.name).lastAction, expected[0]);
    assert.ok(occupied(state).every(p => p.lastRaise === null));
    const perform = async (action, amount) => {
      const actor = actorClient(state, clients);
      const before = player(state, actor.name);
      const previousBet = state.currentBet;
      const oldPhase = state.phase;
      const mark = clients[0].mark();
      actor.send({ type: 'act', action, ...(amount === undefined ? {} : { amount }) });
      state = await clients[0].waitState(next => next.actions?.length === expected.length + 1, 'action ledger advances', 2000, mark);
      const paid = action === 'raise' ? amount - before.bet : action === 'call' ? Math.min(previousBet - before.bet, before.chips) : 0;
      const to = before.bet + paid;
      const row = publicAction(expected.length + 1, actor, oldPhase, action, paid, action === 'raise' ? amount - previousBet : 0,
        to, before.chips === paid);
      expected.push(row);
      assert.deepEqual(state.actions, expected);
      if (state.phase === oldPhase || state.phase === 'settlement') assert.deepEqual(player(state, actor.name).lastAction, row);
      return actor;
    };
    const first = await perform('raise', 60);
    const firstRaise = expected[2];
    const actor = actorClient(state, clients);
    const mark = actor.mark();
    actor.send({ type: 'act', action: 'raise', amount: 80 });
    await actor.wait(message => message.type === 'error' && message.code === 'ILLEGAL_ACTION', 'reject illegal smaller raise', 2000, mark);
    assert.deepEqual(actor.state.actions, expected, 'rejected requests are not actions');
    const second = await perform('raise', 100);
    const secondRaise = expected[3];
    const third = await perform('raise', 180);
    const thirdRaise = expected[4];
    assert.deepEqual(player(state, first.name).lastRaise, firstRaise);
    assert.deepEqual(player(state, second.name).lastRaise, secondRaise);
    assert.deepEqual(player(state, third.name).lastRaise, thirdRaise);
    await perform('call');
    assert.deepEqual(player(state, first.name).lastRaise, firstRaise, 'calling preserves this player own earlier raise');
    assert.equal(player(state, first.name).lastAction.action, 'call');
    await perform('raise', 260);
    assert.deepEqual(player(state, second.name).lastRaise, expected[6], 'another raise replaces only this player earlier raise');
    assert.deepEqual(player(state, first.name).lastRaise, firstRaise);
    assert.deepEqual(player(state, third.name).lastRaise, thirdRaise);
    await perform('call');
    await perform('call');
    assert.equal(state.phase, 'flop');
    assert.ok(occupied(state).every(p => p.lastAction === null && p.lastRaise === null), 'personal street detail clears with the bets');
    const finalRaiser = await perform('raise', 40);
    const finalRaise = expected.at(-1);
    await perform('fold');
    await perform('fold');
    assert.equal(state.phase, 'settlement');
    assert.deepEqual(player(state, finalRaiser.name).lastRaise, finalRaise);
    assert.deepEqual(player(state, finalRaiser.name).lastAction, finalRaise);
    for (const p of occupied(state).filter(p => p.folded)) assert.equal(p.lastAction.action, 'fold');
    assert.ok(state.actions.every(row => Object.keys(row).every(key =>
      ['seq', 'seat', 'name', 'phase', 'action', 'paid', 'increment', 'to', 'allin', 'automatic', 'reason'].includes(key))), 'action rows never contain private cards or credentials');
    for (const record of [(await server.fetchJson('/api/history'))[0], (await server.fetchJson('/api/scores')).events[0]]) {
      assert.deepEqual(record.actions, expected, 'both archive APIs preserve the complete ordered ledger');
    }
    const persisted = createScoreStore({ dataDir: server.dataDir, names });
    assert.deepEqual(persisted.getSummary(state.scoreDate).events[0].actions, expected, 'actions survive score-store restart');
    await confirmNext(clients, 1);
    const nextHand = await clients[0].waitState(next => next.handNo === 2 && active(next), 'next hand resets ledger');
    assert.equal(nextHand.actions.length, 2);
    assert.deepEqual(nextHand.actions.map(row => row.seq), [1, 2]);
    assert.ok(nextHand.actions.every(row => row.action === 'sb' || row.action === 'bb'));
    assert.ok(occupied(nextHand).every(p => p.lastRaise === null));
  });
});

test('action ledger and every player detail are identical for spectators and reconnects', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    const mark = a.mark();
    actor.send({ type: 'act', action: 'raise', amount: 100 });
    const raised = await a.waitState(state => state.currentBet === 100, 'raise before observer', 2000, mark);
    assert.ok(Array.isArray(raised.actions));
    const observer = await server.connect(names[2]);
    const watched = await observer.waitState(state => state.currentBet === 100, 'queued player receives full ledger');
    assert.deepEqual(watched.actions, raised.actions);
    const replacement = await server.connect();
    replacement.send({ type: 'rejoin', token: a.token });
    await replacement.wait(message => message.type === 'joined', 'reconnect joins');
    const recovered = await replacement.waitState(state => state.currentBet === 100, 'reconnect receives full ledger');
    assert.deepEqual(recovered.actions, raised.actions);
    for (const p of occupied(raised)) {
      for (const state of [watched, recovered]) {
        assert.deepEqual(player(state, p.name).lastAction, p.lastAction);
        assert.deepEqual(player(state, p.name).lastRaise, p.lastRaise);
      }
    }
    assert.ok(occupied(watched).every(p => p.cards === null));
    assert.equal(player(recovered, names[1]).cards, null);
  });
});

test('action ledger records exactly one automatic leave fold and keeps already-folded departures unchanged', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000', NEXT_HAND_DELAY_MS: '600' } }, async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    const first = await clients[0].waitState(state => state.handNo === 1 && active(state));
    const raiser = actorClient(first, clients);
    let mark = clients[0].mark();
    raiser.send({ type: 'act', action: 'raise', amount: 100 });
    const raised = await clients[0].waitState(state => state.currentBet === 100, 'raise before leave', 2000, mark);
    const remaining = clients.filter(client => client !== raiser);
    mark = remaining[0].mark();
    raiser.send({ type: 'leave' });
    const departed = await remaining[0].waitState(state => player(state, raiser.name)?.departed, 'non-acting raiser departs', 2000, mark);
    assert.deepEqual(departed.actions?.at(-1), publicAction(4, raiser, 'preflop', 'fold', 0, 0, 100, false, true, 'leave'));
    assert.deepEqual(player(departed, raiser.name).lastAction, departed.actions.at(-1));
    assert.deepEqual(player(departed, raiser.name).lastRaise, raised.actions.at(-1));
    const folding = actorClient(departed, remaining);
    const observer = remaining.find(client => client !== folding);
    folding.send({ type: 'act', action: 'fold' });
    const ended = await settlement(observer, 1);
    assert.equal(ended.actions.filter(row => row.name === raiser.name && row.action === 'fold').length, 1);
    const beforeLeave = ended.actions;
    mark = observer.mark();
    folding.send({ type: 'leave' });
    const leftFolded = await observer.waitState(state => player(state, folding.name)?.departed, 'already folded player leaves', 2000, mark);
    assert.deepEqual(leftFolded.actions, beforeLeave, 'an already folded departure cannot add another action');
  });
});

test('action ledger labels a timeout fold as automatic with no added payment', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '160', NEXT_HAND_DELAY_MS: '600' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    const ended = await settlement(a, 1);
    assert.deepEqual(ended.actions?.at(-1), publicAction(3, actor, 'preflop', 'fold', 0, 0, player(first, actor.name).bet,
      false, true, 'timeout'));
    assert.deepEqual(player(ended, actor.name).lastAction, ended.actions.at(-1));
  });
});

test('action ledger does not repeat a voluntary fold when that player leaves before settlement', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000' } }, async server => {
    const clients = [];
    for (const name of [...names, '王总']) clients.push(await server.connect(name));
    const first = await clients[0].waitState(state => state.handNo === 1 && active(state));
    assert.equal(occupied(first).length, 4);
    const folding = actorClient(first, clients);
    const observer = clients.find(client => client !== folding);
    let mark = observer.mark();
    folding.send({ type: 'act', action: 'fold' });
    const folded = await observer.waitState(state => player(state, folding.name)?.folded, 'manual fold remains seated', 2000, mark);
    assert.ok(active(folded));
    assert.ok(Array.isArray(folded.actions));
    mark = observer.mark();
    folding.send({ type: 'leave' });
    const departed = await observer.waitState(state => player(state, folding.name)?.departed, 'folded player releases seat', 2000, mark);
    assert.ok(active(departed));
    assert.deepEqual(departed.actions, folded.actions);
    assert.equal(departed.actions.filter(row => row.name === folding.name && row.action === 'fold').length, 1);
    assert.equal(player(departed, folding.name).lastAction.automatic, false);
  });
});

test('action ledger records a timeout check in its old street before personal detail clears', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '200', NEXT_HAND_DELAY_MS: '600' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    const big = [a, b].find(client => client !== actor);
    actor.send({ type: 'act', action: 'call' });
    const flop = await a.waitState(state => state.phase === 'flop', 'big blind times out to a check');
    assert.deepEqual(flop.actions?.at(-1), publicAction(4, big, 'preflop', 'check', 0, 0, 20, false, true, 'timeout'));
    assert.ok(occupied(flop).every(p => p.lastAction === null && p.lastRaise === null));
    assert.equal(flop.actions[2].automatic, false, 'the earlier explicit call remains manual');
  });
});

test('latest raise reports the actual increment and resets only at a new street or hand', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000', NEXT_HAND_DELAY_MS: '250' } }, async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    let state = await clients[0].waitState(state => state.handNo === 1 && active(state));
    assert.equal(state.lastRaise, null, 'blinds are not a player raise');
    const raise = async amount => {
      const actor = actorClient(state, clients);
      const mark = clients[0].mark();
      const previousBet = state.currentBet;
      actor.send({ type: 'act', action: 'raise', amount });
      state = await clients[0].waitState(next => next.currentBet === amount && next.toAct !== actor.seat,
        'raise moves to the next actor', 2000, mark);
      assert.deepEqual(state.lastRaise, {
        seat: actor.seat, name: actor.name, phase: state.phase,
        increment: amount - previousBet, to: amount, allin: false,
      });
      assert.ok(state.log.includes(`${actor.name} 加注 +${amount - previousBet}，加注到 ${amount}`));
      return actor;
    };
    await raise(60);
    const firstRaise = state.lastRaise;
    let actor = actorClient(state, clients);
    let mark = clients[0].mark();
    actor.send({ type: 'act', action: 'call' });
    state = await clients[0].waitState(next => next.toAct !== actor.seat, 'call advances actor', 2000, mark);
    assert.deepEqual(state.lastRaise, firstRaise, 'a call does not replace the preceding aggression');
    actor = actorClient(state, clients);
    mark = actor.mark();
    const deadline = state.actionEndsAt;
    actor.send({ type: 'act', action: 'raise', amount: 80 });
    await actor.wait(message => message.type === 'error' && message.code === 'ILLEGAL_ACTION', 'short raise rejected', 2000, mark);
    assert.deepEqual(actor.state.lastRaise, firstRaise);
    assert.equal(actor.state.actionEndsAt, deadline, 'invalid requests keep the current deadline');
    await raise(100);
    while (state.phase === 'preflop') {
      actor = actorClient(state, clients);
      mark = clients[0].mark();
      actor.send({ type: 'act', action: player(state, actor.name).bet < state.currentBet ? 'call' : 'check' });
      state = await clients[0].waitState(next => next.toAct !== actor.seat || next.phase !== state.phase,
        'complete preflop action', 2000, mark);
    }
    assert.equal(state.phase, 'flop');
    assert.equal(state.lastRaise, null, 'the preceding street raise must not look current');
    await raise(40);
    const flopRaise = state.lastRaise;
    while (active(state)) {
      actor = actorClient(state, clients);
      mark = clients[0].mark();
      actor.send({ type: 'act', action: 'fold' });
      state = await clients[0].waitState(next => next.toAct !== actor.seat || !active(next), 'fold advances', 2000, mark);
      assert.deepEqual(state.lastRaise, flopRaise, 'folds and settlement preserve the last aggression');
    }
    assert.equal(state.phase, 'settlement');
    await confirmNext(clients, 1);
    const nextHand = await clients[0].waitState(next => next.handNo === 2 && active(next), 'confirmed second hand');
    assert.equal(nextHand.lastRaise, null);
  });
});

test('latest raise is public to queued spectators and recovered sessions without exposing hole cards', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    const mark = a.mark();
    actor.send({ type: 'act', action: 'raise', amount: 100 });
    const raised = await a.waitState(state => state.currentBet === 100, 'raise broadcasts', 2000, mark);
    const expected = { seat: actor.seat, name: actor.name, phase: 'preflop', increment: 80, to: 100, allin: false };
    assert.deepEqual(raised.lastRaise, expected);
    const observer = await server.connect(names[2]);
    const watched = await observer.waitState(state => state.currentBet === 100, 'observer gets raise detail');
    assert.deepEqual(watched.lastRaise, expected);
    assert.ok(occupied(watched).every(p => p.cards === null));
    const replacement = await server.connect();
    replacement.send({ type: 'rejoin', token: a.token });
    await replacement.wait(message => message.type === 'joined', 'session recovery');
    const recovered = await replacement.waitState(state => state.currentBet === 100, 'recovered raise detail');
    assert.deepEqual(recovered.lastRaise, expected);
    assert.equal(player(recovered, names[1]).cards, null);
    assert.equal(player(recovered, names[0]).cards.length, 2);
  });
});

function controlledBetting({ current = 60, minimum = 40, actors }) {
  const files = new Map();
  const memoryFs = {
    existsSync: file => files.has(file),
    writeFileSync(file, content) { files.set(file, content); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { files.delete(file); },
  };
  const memoryScores = { recordHand() {}, getSummary() { return { players: [] }; }, getBalance() { return 1000; } };
  class MemoryServer extends EventEmitter { listen() {} }
  class MemoryWebSocketServer extends EventEmitter { constructor() { super(); this.clients = new Set(); } }
  const timer = () => ({ unref() {} });
  const projectDir = path.resolve(__dirname, '..');
  const context = vm.createContext({ kind: 'legacy', dataDir: undefined, onChange() {},
    __dirname: projectDir, process: { env: { DEAL_INTERVAL_MS: '0' }, pid: process.pid }, console: { log() {}, error() {} },
    setTimeout: timer, clearTimeout() {}, setInterval: timer, clearInterval() {},
    require(name) {
      if (name === 'node:fs') return memoryFs;
      if (name === 'node:http') return { createServer: () => new MemoryServer() };
      if (name === 'ws') return { WebSocketServer: MemoryWebSocketServer };
      if (name === './scores') return { dayKey, createScoreStore: () => memoryScores };
      if (name === './cash') return require('../cash');
      if (name === './tournament') return require('../tournament');
      if (name === './engine') return require('../engine');
      return require(name);
    },
  });
  // Fixed stacks run the real server action code in a test-only VM. There is no
  // production balance-editing or fixture endpoint, and no live data is touched.
  vm.runInContext(roomBodySource() + `
    globalThis.installBetting = (participants, initialBet, initialMinimum) => {
      handParticipants = participants; phase = 'preflop'; currentBet = initialBet; minRaise = initialMinimum;
      actorSeat = participants[0].seat; dealerSeat = 0; deck = Array.from({ length: 52 }, (_, id) => id);
      handId = 'controlled-raise'; handNo = 1;
      for (const p of participants) { players.set(p.token, p); seats[p.seat] = p.token; }
    };
    globalThis.perform = (action, amount) => {
      applyAction(seatPlayer(actorSeat), action, amount); return publicStateFor(null);
    };
    globalThis.snapshot = () => publicStateFor(null);
    globalThis.drawFixture = (viewerSeat, community, street) => { board=community;phase=street;return publicStateFor(seatPlayer(viewerSeat)); };
    globalThis.restart = () => { startHand(); return publicStateFor(null); };
    globalThis.dealFixture = (previousDealer) => {
      phase = 'waiting'; dealerSeat = previousDealer;
      shuffleDeck = () => Array.from({ length: 52 }, (_, id) => id);
      startHand(); return publicStateFor(null);
    };
    globalThis.blind = (seat, amount, action) => { postBlind(seatPlayer(seat), amount, action); return publicStateFor(null); };
  `, context);
  const errors = [];
  const participants = actors.map((p, seat) => ({
    token: `test-${seat}`, seat, name: names[seat], connected: true, chips: 500, bet: current,
    totalBet: current, refunded: 0, folded: false, allin: false, inHand: true, departed: false,
    hasActed: false, actedAtBet: null, hole: [seat * 2, seat * 2 + 1], balanceDay: dayKey(),
    ws: { readyState: 1, send(raw) { const message = JSON.parse(raw); if (message.type === 'error') errors.push(message); } }, ...p,
  }));
  context.installBetting(participants, current, minimum);
  const clone = value => JSON.parse(JSON.stringify(value));
  return {
    errors, participants,
    draw: (viewerSeat,community,street) => clone(context.drawFixture(viewerSeat,community,street)),
    act: (action, amount) => clone(context.perform(action, amount)),
    state: () => clone(context.snapshot()), restart: () => clone(context.restart()),
    deal: previousDealer => clone(context.dealFixture(previousDealer)),
    blind: (seat, amount, action) => clone(context.blind(seat, amount, action)),
  };
}

test('action ledger records the capped actual blind payment for short stacks', () => {
  const table = controlledBetting({ current: 0, minimum: 20, actors: [
    { chips: 3, bet: 0, totalBet: 0 }, { chips: 7, bet: 0, totalBet: 0 }, {},
  ] });
  table.blind(0, 10, 'sb');
  const state = table.blind(1, 20, 'bb');
  assert.deepEqual(state.actions, [
    publicAction(1, { seat: 0, name: names[0] }, 'preflop', 'sb', 3, 0, 3, true),
    publicAction(2, { seat: 1, name: names[1] }, 'preflop', 'bb', 7, 0, 7, true),
  ]);
  assert.ok(occupied(state).every(p => p.lastRaise === null));
});

test('a short all-in raise reports only the increase without reopening a prior caller', () => {
  const table = controlledBetting({ actors: [
    { chips: 15 }, {}, { hasActed: true, actedAtBet: 60 },
  ] });
  const raised = table.act('raise', 1000000);
  const expected = { seat: 0, name: names[0], phase: 'preflop', increment: 15, to: 75, allin: true };
  assert.deepEqual(raised.lastRaise, expected, 'the capped all-in target determines the exact increment');
  assert.deepEqual(raised.actions, [publicAction(1, { seat: 0, name: names[0] }, 'preflop', 'raise', 15, 15, 75, true)]);
  assert.deepEqual(player(raised, names[0]).lastAction, raised.actions[0]);
  assert.deepEqual(player(raised, names[0]).lastRaise, raised.actions[0]);
  assert.equal(raised.minRaise, 40, 'short all-in does not change the full raise threshold');
  assert.equal(player(raised, names[2]).canRaise, false);
  assert.ok(raised.log.includes(`${names[0]} 全下加注 +15，加注到 75`));
  const called = table.act('call');
  assert.deepEqual(called.lastRaise, expected);
  assert.deepEqual(called.actions[1], publicAction(2, { seat: 1, name: names[1] }, 'preflop', 'call', 15, 0, 75));
  assert.equal(player(called, names[1]).lastRaise, null);
  const deadline = called.actionEndsAt;
  const rejected = table.act('raise', 115);
  assert.deepEqual(rejected.lastRaise, expected);
  assert.deepEqual(rejected.actions, called.actions);
  assert.equal(rejected.actionEndsAt, deadline);
  assert.match(table.errors[0].msg, /未重新开放加注/);
});

test('an all-in request capped at a call never replaces the actual last raise', () => {
  const table = controlledBetting({ current: 20, minimum: 20, actors: [
    { bet: 0, totalBet: 0 }, { bet: 20, totalBet: 20, chips: 30 }, { bet: 20, totalBet: 20, chips: 10 },
  ] });
  const raised = table.act('raise', 100);
  const expected = { seat: 0, name: names[0], phase: 'preflop', increment: 80, to: 100, allin: false };
  assert.deepEqual(raised.lastRaise, expected);
  const shortCall = table.act('raise', 1000000);
  assert.deepEqual(shortCall.lastRaise, expected);
  assert.deepEqual(shortCall.actions?.at(-1), publicAction(2, { seat: 1, name: names[1] }, 'preflop', 'call', 30, 0, 50, true));
  assert.equal(player(shortCall, names[1]).lastRaise, null, 'a capped all-in call does not become a personal raise');
  assert.equal(player(shortCall, names[1]).bet, 50);
  assert.equal(player(shortCall, names[1]).allin, true);
  assert.ok(shortCall.log.includes(`${names[1]} 全下跟注 30`));
  const ended = table.act('call');
  assert.equal(ended.phase, 'settlement');
  assert.deepEqual(ended.lastRaise, expected, 'automatic showdown keeps the last genuine raise');
  for (const p of table.participants) p.connected = false;
  const waiting = table.restart();
  assert.equal(waiting.phase, 'waiting');
  assert.equal(waiting.lastRaise, null, 'an unsuccessful next-hand start also clears stale aggression');
  assert.deepEqual(waiting.actions, []);
  assert.ok(occupied(waiting).every(p => p.lastAction === null && p.lastRaise === null));
});

test('join starts the first hand and all confirmations continue to a second hand', async () => {
  await withServer(async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    const first = await clients[0].waitState(state => state.handNo === 1 && active(state), 'automatic first hand');
    assert.equal(occupied(first).length, 3);
    for (const field of ['serverTime', 'actionEndsAt']) assert.ok(Number.isFinite(first[field]), field);
    assert.equal(typeof first.scoreDate, 'string');
    assert.ok(Array.isArray(first.spectators));
    const stop = autoPlay(clients);
    try {
      for (const handNo of [1, 2]) {
        const ended = await settlement(clients[0], handNo);
        assert.equal(sumChips(ended), 3000, 'read conservation from the final settlement snapshot');
        assert.equal(ended.nextHandAt, null);
        for (const p of occupied(ended)) {
          assert.equal(typeof p.departed, 'boolean');
          assert.equal(typeof p.canRebuy, 'boolean');
          for (const field of ['net', 'rebuyCount', 'rebuyTotal', 'hands']) assert.ok(Number.isFinite(p.daily[field]), field);
        }
        if (handNo === 1) await confirmNext(clients, handNo);
      }
    } finally { stop(); }
    const history = await server.fetchJson('/api/history');
    assert.equal(history.length, 2);
    const scores = await server.fetchJson('/api/scores');
    assert.equal(scores.date, scores.today);
    assert.equal(scores.archived, false);
    assert.ok(scores.dates.includes(scores.today));
    assert.equal(scores.events.filter(event => event.type === 'hand').length, 2);
    assert.equal(scores.players.reduce((sum, row) => sum + row.net, 0), 0);
    assert.ok(scores.players.filter(row => names.includes(row.name)).every(row => row.hands === 2 && row.initialChips === 1000));
    const selected = await server.fetchJson(`/api/scores?date=${scores.date}`);
    assert.deepEqual(selected.events, scores.events);
    const archived = await server.fetchJson('/api/scores?date=2000-01-01');
    assert.equal(archived.date, '2000-01-01');
    assert.equal(archived.archived, true);
    assert.equal(archived.events.length, 0);
    assert.deepEqual(archived.dates, scores.dates, 'reading an empty archive does not create it');
    assert.equal(fs.existsSync(path.join(server.dataDir, 'history.json')), true);
    assert.equal(fs.existsSync(path.join(server.dataDir, 'scores.json')), true);
  });
});

test('a lone player has no countdown; after departure the table waits without restarting empty hands', async () => {
  await withServer(async server => {
    const a = await server.connect(names[0]);
    await delay(160);
    assert.equal(a.state.phase, 'waiting');
    assert.equal(a.state.handNo, 0);
    assert.equal(a.state.startAt, null);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state), 'two players start');
    const departing = actorClient(first, [a, b]);
    departing.send({ type: 'leave' });
    const remaining = departing === a ? b : a;
    await settlement(remaining, 1);
    await confirmNext([remaining], 1);
    await remaining.waitState(state => state.phase === 'waiting' && state.handNo === 1, 'return to waiting');
    await delay(240);
    assert.equal(remaining.state.phase, 'waiting');
    assert.equal(remaining.state.handNo, 1);
    assert.equal(remaining.state.startAt, null);
    assert.equal(remaining.state.nextHandAt, null);
  });
});

test('mid-hand join watches without private cards then automatically participates next hand', async () => {
  await withServer(async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    await a.waitState(state => state.handNo === 1 && active(state));
    const c = await server.connect(names[2]);
    assert.equal(c.seat, undefined);
    const watching = await c.waitState(state => state.handNo === 1 && active(state));
    assert.ok(watching.spectators.some(s => (typeof s === 'string' ? s : s.name) === names[2]));
    assert.ok(occupied(watching).every(p => p.cards === null));
    assert.equal(c.messages.some(entry => entry.value.type === 'hole'), false);
    const stop = autoPlay([a, b, c]);
    try {
      await confirmNext([a, b], 1);
      const joined = await c.wait(message => message.type === 'joined', 'spectator seats automatically');
      c.seat = joined.seat;
      const next = await c.waitState(state => state.handNo === 2 && active(state) && player(state, names[2])?.inHand,
        'spectator participates in next hand');
      assert.equal(player(next, names[2]).isYou, true);
      assert.equal(player(next, names[2]).cards.length, 2);
      assert.ok(next.players.filter(p => !p.empty && !p.isYou).every(p => p.cards === null));
      assert.equal(sumChips(await settlement(c, 2)), 3000);
    } finally { stop(); }
  });
});

test('leaving on the current turn retains both blind contributions and settles without a dead actor', async () => {
  await withServer(async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const departing = actorClient(first, [a, b]);
    const other = departing === a ? b : a;
    departing.send({ type: 'leave' });
    const ended = await settlement(other, 1);
    assert.equal(sumChips(ended), 2000);
    assert.equal(ended.toAct, null);
    const gone = player(ended, departing.name);
    assert.equal(gone.departed, true);
    assert.equal(gone.folded, true);
    assert.equal(gone.chips, 990);
    assert.equal(player(ended, other.name).chips, 1010);
    const record = (await server.fetchJson('/api/history'))[0];
    assert.equal(record.entries.length, 2);
    assert.equal(record.entries.reduce((sum, entry) => sum + entry.betTotal, 0), 30);
    assert.equal(record.entries.reduce((sum, entry) => sum + entry.refund, 0), 10);
    assert.equal(record.pot, 20, 'uncalled blind excess is returned rather than counted as winnings');
    assert.equal(record.entries.reduce((sum, entry) => sum + entry.change, 0), 0);
  });
});

test('a non-actor leaving after a large raise gets unmatched excess refunded and no chips disappear', async () => {
  await withServer(async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    const first = await clients[0].waitState(state => state.handNo === 1 && active(state));
    const raiser = actorClient(first, clients);
    raiser.send({ type: 'act', action: 'raise', amount: 200 });
    const raised = await clients[0].waitState(state => state.handNo === 1 && state.currentBet === 200 && state.toAct !== first.toAct,
      'raise passes turn');
    const folding = actorClient(raised, clients);
    const winner = clients.find(client => client !== raiser && client !== folding);
    const mark = winner.mark();
    raiser.send({ type: 'leave' });
    await winner.waitState(state => player(state, raiser.name)?.departed, 'non-actor removed', 2000, mark);
    folding.send({ type: 'act', action: 'fold' });
    const ended = await settlement(winner, 1);
    assert.equal(sumChips(ended), 3000);
    assert.equal(player(ended, raiser.name).chips, 980, '180 unmatched chips refund to departed raiser');
    assert.equal(player(ended, folding.name).chips, 990);
    assert.equal(player(ended, winner.name).chips, 1030);
    const history = (await server.fetchJson('/api/history'))[0];
    assert.equal(history.entries.find(entry => entry.name === raiser.name).betTotal, 200);
    assert.equal(history.entries.find(entry => entry.name === raiser.name).refund, 180);
    assert.equal(history.pot, 50);
    assert.equal(history.entries.find(entry => entry.name === raiser.name).change, -20);
    assert.equal(history.entries.reduce((sum, entry) => sum + entry.change, 0), 0);
  });
});

test('departed all-in keeps showdown eligibility and queued same-role reentry uses its settled balance', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '450' } }, async server => {
    const clients = [];
    for (const name of names) clients.push(await server.connect(name));
    const first = await clients[0].waitState(state => state.handNo === 1 && active(state));
    const departing = actorClient(first, clients);
    departing.send({ type: 'act', action: 'raise', amount: 1000 });
    const allin = await clients[0].waitState(state => player(state, departing.name)?.allin && state.toAct !== first.toAct, 'player all-in');
    departing.send({ type: 'leave' });
    const observer = clients.find(client => client !== departing);
    const departed = await observer.waitState(state => player(state, departing.name)?.departed, 'all-in leaves');
    assert.deepEqual(departed.actions, allin.actions, 'leaving all-in retains the raise without inventing a fold');
    assert.equal(player(departed, departing.name).lastAction.action, 'raise');
    const replacement = await server.connect(departing.name);
    assert.equal(replacement.seat, undefined);
    assert.equal(replacement.messages.some(entry => entry.value.type === 'hole'), false);
    const stop = autoPlay(clients.filter(client => client !== departing));
    try {
      const ended = await settlement(observer, 1);
      const record = (await server.fetchJson('/api/history'))[0];
      const entry = record.entries.find(entry => entry.name === departing.name);
      assert.equal(entry.folded, false, 'all-in leaves without folding');
      assert.ok(record.revealed.some(row => row.name === departing.name));
      await confirmNext(clients.filter(client => client !== departing), 1);
      const joined = await replacement.wait(message => message.type === 'joined', 'same role automatically seated');
      replacement.seat = joined.seat;
      const seated = await replacement.waitState(state => occupied(state).some(p => p.name === departing.name && p.isYou),
        'queued player receives account balance');
      const current = seated.players.find(p => p.name === departing.name && p.isYou);
      assert.equal(current.chips + (current.totalBet || 0), entry.chipsAfter,
        'a newly started hand may already have deducted the blinds');
      const scores = await server.fetchJson('/api/scores');
      assert.equal(scores.players.find(row => row.name === departing.name).chips, entry.chipsAfter);
      assert.equal(scores.players.reduce((sum, row) => sum + row.net, 0), 0);
      assert.equal(record.entries.reduce((sum, row) => sum + row.chipsAfter, 0), 3000);
      assert.ok(ended.phase === 'settlement');
    } finally { stop(); }
  });
});

test('different stack sizes produce side pots and final settlement preserves the complete total', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '350' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const c = await server.connect(names[2]);
    actorClient(first, [a, b]).send({ type: 'act', action: 'fold' });
    await settlement(a, 1);
    await confirmNext([a, b], 1);
    await c.wait(message => message.type === 'joined', 'third player enters');
    const second = await a.waitState(state => state.handNo === 2 && active(state), 'different balance hand');
    assert.equal(new Set(occupied(second).map(p => p.chips + p.bet)).size, 3);
    const stop = autoPlay([a, b, c], () => ({ action: 'raise', amount: 1000000 }));
    try {
      const ended = await settlement(a, 2);
      assert.equal(sumChips(ended), 3000);
      const record = (await server.fetchJson('/api/history'))[0];
      assert.equal(new Set(record.entries.map(entry => entry.betTotal)).size, 3);
      assert.equal(record.entries.reduce((sum, entry) => sum + entry.betTotal, 0), 3000);
      assert.equal(record.pot + record.entries.reduce((sum, entry) => sum + entry.refund, 0), 3000);
      assert.equal(record.entries.reduce((sum, entry) => sum + entry.chipsAfter, 0), 3000);
      assert.equal(record.entries.reduce((sum, entry) => sum + entry.change, 0), 0);
    } finally { stop(); }
  });
});

test('rebuy is rejected during a hand and records funding separately after a player busts', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '500' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    actor.send({ type: 'act', action: 'raise', amount: 1000 });
    await a.waitState(state => player(state, actor.name)?.allin, 'first all-in');
    const mark = actor.mark();
    actor.send({ type: 'rebuy' });
    await actor.wait(message => message.type === 'error', 'mid-hand rebuy rejected', 2000, mark);
    const stop = autoPlay([a, b], () => ({ action: 'raise', amount: 1000000 }));
    let ended;
    try {
      for (let handNo = 1; handNo <= 5; handNo++) {
        ended = await settlement(a, handNo);
        if (occupied(ended).some(p => p.chips === 0)) break;
        await confirmNext([a, b], handNo);
      }
    } finally { stop(); }
    const broke = occupied(ended).find(p => p.chips === 0);
    assert.ok(broke, 'at least one decisive heads-up all-in within five deals');
    assert.equal(broke.canRebuy, true);
    assert.equal(broke.inHand, false);
    const client = [a, b].find(client => client.name === broke.name);
    const before = await server.fetchJson('/api/scores');
    const beforeNet = before.players.find(row => row.name === broke.name).net;
    const rebuyMark = client.mark();
    client.send({ type: 'rebuy' });
    const funded = await client.waitState(state => state.handNo === ended.handNo && player(state, broke.name)?.chips === 1000,
      'rebuy succeeds after settlement', 2000, rebuyMark);
    assert.equal(sumChips(funded), 3000);
    const scores = await server.fetchJson('/api/scores');
    const row = scores.players.find(row => row.name === broke.name);
    assert.equal(row.net, beforeNet, 'rebuy does not count as poker winnings');
    assert.equal(row.rebuyCount, 1);
    assert.equal(row.rebuyTotal, 1000);
    assert.equal(scores.events.filter(event => event.type === 'rebuy').length, 1);
  });
});

test('a zero-stack sit-out may rebuy while others play and automatically joins the next hand', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-poker-test-'));
  try {
    const now = new Date();
    const store = createScoreStore({ dataDir, names: [...names, '王总', '宝哥'] });
    store.recordHand({
      id: 'seed-zero-stack-for-active-rebuy', day: dayKey(now), time: now.toISOString(),
      handNo: 0, board: ['A♠', 'K♥', 'Q♦', 'J♣', '2♠'], pot: 2000,
      winners: [{ name: names[0], win: 2000 }],
      entries: [
        { name: names[0], change: 1000, chipsAfter: 2000, betTotal: 1000, folded: false },
        { name: names[2], change: -1000, chipsAfter: 0, betTotal: 1000, folded: false },
      ],
    });
    await withServer({ dataDir, env: { NEXT_HAND_DELAY_MS: '350' } }, async server => {
      const a = await server.connect(names[0]);
      const b = await server.connect(names[1]);
      const c = await server.connect(names[2]);
      const first = await c.waitState(state => state.handNo === 1 && active(state), 'other two players start');
      const broke = player(first, names[2]);
      assert.equal(broke.chips, 0);
      assert.equal(broke.inHand, false);
      assert.equal(broke.canRebuy, true, 'a seated nonparticipant should not wait for others to settle');
      const mark = c.mark();
      c.send({ type: 'rebuy' });
      const funded = await c.waitState(state => player(state, names[2])?.chips === 1000, 'active-table sit-out rebuy', 2000, mark);
      assert.equal(funded.handNo, first.handNo);
      assert.equal(funded.phase, first.phase);
      assert.equal(player(funded, names[2]).inHand, false, 'rebuy does not enter an existing hand');
      for (const name of [names[0], names[1]]) {
        assert.equal(player(funded, name).chips, player(first, name).chips, 'active stacks remain unchanged');
        assert.equal(player(funded, name).totalBet, player(first, name).totalBet);
      }
      const scores = await server.fetchJson('/api/scores');
      const row = scores.players.find(row => row.name === names[2]);
      assert.equal(row.chips, 1000);
      assert.equal(row.net, -1000);
      assert.equal(row.rebuyCount, 1);
      assert.equal(row.rebuyTotal, 1000);
      assert.equal(scores.events.filter(event => event.type === 'rebuy').length, 1);
      const stop = autoPlay([a, b, c]);
      try {
        assert.equal(sumChips(await settlement(c, 1)), 4000);
        await confirmNext([a, b, c], 1);
        const next = await c.waitState(state => state.handNo === 2 && state.phase === 'preflop' && player(state, names[2])?.inHand,
          'funded sit-out joins the automatic next hand');
        assert.equal(player(next, names[2]).cards.length, 2);
        assert.equal(player(next, names[2]).chips + player(next, names[2]).totalBet, 1000);
      } finally { stop(); }
    });
  } finally { removeTemporaryData(dataDir); }
});

test('illegal check does not cancel the acting player deadline', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '180', NEXT_HAND_DELAY_MS: '500' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const actor = actorClient(first, [a, b]);
    assert.ok(player(first, actor.name).bet < first.currentBet);
    const deadline = first.actionEndsAt;
    actor.send({ type: 'act', action: 'check' });
    const ended = await settlement(a, 1);
    assert.equal(player(ended, actor.name).folded, true);
    assert.ok(Date.now() < deadline + 900, 'timeout remains active after illegal action');
    assert.equal(sumChips(ended), 2000);
  });
});

test('the same socket cannot acquire another identity and private rejoin reveals only its own cards', async () => {
  await withServer({ env: { DISCONNECT_KICK_MS: '1000' } }, async server => {
    const a = await server.connect(names[0]);
    const mark = a.mark();
    a.send({ type: 'join', name: names[1], password: 'regression-only' });
    await a.wait(message => message.type === 'error', 'duplicate identity rejected', 2000, mark);
    const b = await server.connect(names[1]);
    await a.waitState(state => state.handNo === 1 && active(state));
    const token = a.token;
    const originalHole = a.messages.findLast(entry => entry.value.type === 'hole').value.cards;
    a.close();
    const reconnect = await server.connect();
    reconnect.send({ type: 'rejoin', token });
    await reconnect.wait(message => message.type === 'joined', 'valid token rejoin');
    const restored = await reconnect.waitState(state => state.handNo === 1 && active(state));
    assert.equal(occupied(restored).length, 2);
    assert.deepEqual(player(restored, names[0]).cards, originalHole);
    assert.equal(player(restored, names[1]).cards, null);
    const lobby = b.messages.findLast(entry => entry.value.type === 'lobby').value;
    assert.equal(lobby.taken.length, 2);
  });
});

test('taking over an open session notifies the old socket before close and preserves the recovered player', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const original = player(first, names[0]);
    const order = [];
    a.socket.on('message', raw => {
      if (JSON.parse(raw.toString()).type === 'kicked') order.push('kicked');
    });
    a.socket.once('close', () => order.push('close'));
    const oldMark = a.mark();
    const replacement = await server.connect();
    replacement.send({ type: 'rejoin', token: a.token });
    const replaced = await a.wait(message => message.type === 'kicked' && message.code === 'SESSION_REPLACED',
      'explicit SESSION_REPLACED takeover notice', 2000, oldMark);
    assert.equal(typeof replaced.reason, 'string');
    assert.ok(replaced.reason.length > 0);
    if (a.socket.readyState !== 3) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Replaced socket received notice but was never closed')), 1500);
        a.socket.once('close', () => { clearTimeout(timer); resolve(); });
      });
    }
    assert.deepEqual(order, ['kicked', 'close'], 'the old page receives a terminal notice before disconnection');
    const joined = await replacement.wait(message => message.type === 'joined', 'takeover joins existing seat');
    assert.equal(joined.token, a.token);
    assert.equal(joined.seat, a.seat);
    const restored = await replacement.waitState(state => state.handNo === first.handNo && active(state), 'takeover state');
    const recovered = player(restored, names[0]);
    assert.equal(recovered.isYou, true);
    assert.equal(recovered.connected, true);
    assert.equal(recovered.seat, original.seat);
    assert.equal(recovered.chips, original.chips);
    assert.equal(recovered.totalBet, original.totalBet);
    assert.deepEqual(recovered.cards, original.cards);
    assert.equal(player(restored, names[1]).cards, null);
    assert.equal(occupied(restored).length, 2);
    assert.equal(restored.actionEndsAt, first.actionEndsAt, 'takeover preserves the active turn deadline');
    assert.equal(restored.toAct, recovered.seat);
    const mark = replacement.mark();
    replacement.send({ type: 'act', action: 'call' });
    const advanced = await replacement.waitState(state => state.handNo === first.handNo && state.toAct === b.seat,
      'replacement retains action ownership after old socket closes', 2000, mark);
    assert.equal(player(advanced, names[0]).connected, true);
  });
});

test('leaving and restarting on the same day keeps scores.json account balances', async () => {
  let firstServer;
  let restarted;
  try {
    firstServer = await startServer({ env: { NEXT_HAND_DELAY_MS: '800' } });
    const a = await firstServer.connect(names[0]);
    const b = await firstServer.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const losing = actorClient(first, [a, b]);
    losing.send({ type: 'act', action: 'fold' });
    await settlement(a, 1);
    losing.send({ type: 'leave' });
    const other = losing === a ? b : a;
    await other.waitState(state => player(state, losing.name)?.departed, 'leave releases role');
    const replacement = await firstServer.connect(losing.name);
    await confirmNext([other], 1);
    const reseated = await replacement.waitState(state => occupied(state).some(p => p.name === losing.name && p.isYou), 'same-day join');
    const current = reseated.players.find(p => p.name === losing.name && p.isYou);
    assert.equal(current.chips + (current.totalBet || 0), 990, 'same-day account balance survives reentry and new blinds');
    const dataDir = firstServer.dataDir;
    await firstServer.close({ preserveData: true });
    firstServer = null;
    restarted = await startServer({ dataDir });
    const returning = await restarted.connect(losing.name);
    const waiting = await returning.waitState(state => state.phase === 'waiting');
    assert.equal(player(waiting, losing.name).chips, 990);
    const scores = await restarted.fetchJson('/api/scores');
    assert.equal(scores.players.find(row => row.name === losing.name).net, -10);
    assert.equal(scores.players.find(row => row.name === losing.name).hands, 1);
  } finally {
    if (firstServer) await firstServer.close();
    if (restarted) await restarted.close();
  }
});

test('a fold victory keeps the winning hole cards private across states and both history APIs', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '600' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    const first = await a.waitState(state => state.handNo === 1 && active(state));
    const observer = await server.connect(names[2]);
    const folding = actorClient(first, [a, b]);
    const winner = folding === a ? b : a;
    folding.send({ type: 'act', action: 'fold' });
    const loserState = await settlement(folding, 1);
    const winnerState = await settlement(winner, 1);
    const watched = await settlement(observer, 1);
    assert.equal(player(loserState, winner.name).cards, null, 'folding player cannot inspect winner cards');
    assert.ok(occupied(watched).every(p => p.cards === null), 'spectator cannot inspect any private cards');
    assert.equal(player(winnerState, winner.name).cards.length, 2, 'winner still sees their own cards');
    for (const state of [loserState, winnerState, watched]) {
      assert.deepEqual(state.revealed, []);
      assert.deepEqual(state.winnerDetails, [{ name: winner.name, win: 20, reason: 'fold' }]);
    }
    const rec = (await server.fetchJson('/api/history'))[0];
    const event = (await server.fetchJson('/api/scores')).events[0];
    for (const record of [rec, event]) {
      assert.deepEqual(record.revealed, []);
      assert.deepEqual(record.winnerDetails, [{ name: winner.name, win: 20, reason: 'fold' }]);
    }
    const stored = JSON.parse(fs.readFileSync(path.join(server.dataDir, 'scores.json'), 'utf8'));
    assert.deepEqual(stored.days[rec.day].events[0].revealed, [], 'new archive never stores undisclosed hole cards');
  });
});

test('a real showdown exposes each winner best five and its recorded payout', async () => {
  await withServer({ env: { NEXT_HAND_DELAY_MS: '600' } }, async server => {
    const a = await server.connect(names[0]);
    const b = await server.connect(names[1]);
    await a.waitState(state => state.handNo === 1 && active(state));
    const stop = autoPlay([a, b], () => ({ action: 'raise', amount: 1000000 }));
    try {
      const ended = await settlement(a, 1);
      assert.equal(ended.revealed.length, 2);
      const rec = (await server.fetchJson('/api/history'))[0];
      assert.ok(Array.isArray(ended.winnerDetails), 'showdown returns winnerDetails');
      assert.equal(ended.winnerDetails.length, rec.winners.length);
      const ids = new Map(Array.from({ length: 52 }, (_, id) => [cardStr(id), id]));
      for (const detail of ended.winnerDetails) {
        const revealed = ended.revealed.find(row => row.name === detail.name);
        const best = bestHand([...revealed.cards, ...ended.board].map(card => ids.get(card)));
        assert.equal(detail.reason, 'showdown');
        assert.equal(detail.win, rec.winners.find(row => row.name === detail.name).win);
        assert.equal(detail.desc, best.desc);
        assert.deepEqual(detail.bestCards, best.cards.map(cardStr));
        assert.deepEqual(detail.poolNames, ['主池']);
        assert.deepEqual(revealed.bestCards, detail.bestCards);
        assert.deepEqual(revealed.score, best.score);
      }
      assert.deepEqual(rec.winnerDetails, ended.winnerDetails);
      assert.deepEqual((await server.fetchJson('/api/scores')).events[0].winnerDetails, ended.winnerDetails);
      assert.equal(sumChips(ended), 2000);
    } finally { stop(); }
  });
});

test('old proven fold records are redacted on API reads while incomplete records and disk stay intact', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-poker-test-'));
  const store = createScoreStore({ dataDir, names });
  const date = dayKey();
  const records = [
    { id: 'old-fold', handNo: 1, entries: [
      { name: names[0], change: 100, chipsAfter: 1100, betTotal: 100, folded: false },
      { name: names[1], change: -100, chipsAfter: 900, betTotal: 100, folded: true },
    ] },
    { id: 'old-showdown', handNo: 2, entries: [
      { name: names[0], change: 100, chipsAfter: 1200, betTotal: 100, folded: false },
      { name: names[1], change: -100, chipsAfter: 800, betTotal: 100, folded: false },
    ] },
    { id: 'old-incomplete', handNo: 3, entries: [
      { name: names[0], change: 100, chipsAfter: 1300, betTotal: 100 },
      { name: names[1], change: -100, chipsAfter: 700, betTotal: 100, folded: true },
    ] },
  ].map(record => ({
    day: date, time: new Date().toISOString(), board: [], pot: 200,
    winners: [{ name: names[0], win: 200 }],
    revealed: [{ name: names[0], cards: ['A♠', 'K♠'], desc: '高牌(AK)' }],
    ...record,
  }));
  for (const rec of records) store.recordHand(rec);
  fs.writeFileSync(path.join(dataDir, 'history.json'), JSON.stringify(records));
  const historyBefore = fs.readFileSync(path.join(dataDir, 'history.json'), 'utf8');
  const scoresBefore = fs.readFileSync(path.join(dataDir, 'scores.json'), 'utf8');
  await withServer({ dataDir }, async server => {
    const history = await server.fetchJson('/api/history');
    const scores = (await server.fetchJson('/api/scores')).events;
    for (const output of [history, scores]) {
      assert.deepEqual(output.find(rec => rec.id === 'old-fold').revealed, [], 'explicit fold outcomes disclose no cards');
      assert.deepEqual(output.find(rec => rec.id === 'old-showdown').revealed, records[1].revealed);
      assert.deepEqual(output.find(rec => rec.id === 'old-incomplete').revealed, records[2].revealed, 'do not infer unknown old outcomes');
    }
    assert.equal(fs.readFileSync(path.join(dataDir, 'history.json'), 'utf8'), historyBefore);
    assert.equal(fs.readFileSync(path.join(dataDir, 'scores.json'), 'utf8'), scoresBefore);
  });
});

test('a controlled main-pot tie and two distinct side-pot winners report exact five cards and payouts', () => {
  const files = new Map();
  let recorded;
  const memoryFs = {
    existsSync: file => files.has(file),
    writeFileSync(file, content) { files.set(file, content); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { files.delete(file); },
  };
  const memoryScores = {
    recordHand(rec) { recorded = JSON.parse(JSON.stringify(rec)); },
    getSummary() { return { players: [] }; },
  };
  class MemoryServer extends EventEmitter { listen() {} }
  class MemoryWebSocketServer extends EventEmitter { constructor() { super(); this.clients = new Set(); } }
  const timer = () => ({ unref() {} });
  const projectDir = path.resolve(__dirname, '..');
  const context = vm.createContext({ kind: 'legacy', dataDir: undefined, onChange() {},
    __dirname: projectDir, process: { env: {}, pid: process.pid }, console: { log() {}, error() {} },
    setTimeout: timer, clearTimeout() {}, setInterval: timer, clearInterval() {},
    require(name) {
      if (name === 'node:fs') return memoryFs;
      if (name === 'node:http') return { createServer: () => new MemoryServer() };
      if (name === 'ws') return { WebSocketServer: MemoryWebSocketServer };
      if (name === './scores') return { dayKey, createScoreStore: () => memoryScores };
      if (name === './cash') return require('../cash');
      if (name === './tournament') return require('../tournament');
      if (name === './engine') return require('../engine');
      return require(name);
    },
  });
  // Controlled cards are installed only in the test's VM. The production
  // server keeps its cryptographic deck and exposes no fixture endpoint.
  vm.runInContext(roomBodySource() + `
    globalThis.controlledShowdown = (participants, community) => {
      handParticipants = participants; board = community; phase = 'river';
      for (const p of participants.filter(p => !p.departed)) { p.token = p.name; players.set(p.token, p); seats[p.seat] = p.token; }
      dealerSeat = 0; handDay = dayKey(); handId = 'controlled-tie'; handNo = 1;
      pot = participants.reduce((sum, p) => sum + p.totalBet, 0);
      showdown();
      return { phase, winnerDetails, revealed: revealedHands };
    };
  `, context);
  const rankIds = '23456789TJQKA';
  const suitIds = 'shdc';
  const cards = text => text.split(' ').map(card => rankIds.indexOf(card[0]) * 4 + suitIds.indexOf(card[1]));
  const participants = [
    { name: 'A', seat: 0, totalBet: 50, hole: cards('As 9h'), departed: true },
    { name: 'B', seat: 1, totalBet: 100, hole: cards('Ah 9d') },
    { name: 'C', seat: 2, totalBet: 200, hole: cards('9s 6h') },
    { name: 'D', seat: 3, totalBet: 200, hole: cards('Kh 4d') },
  ].map(p => ({ chips: 0, bet: 0, refunded: 0, folded: false, allin: true, inHand: true, departed: false, ...p }));
  const community = cards('Ks Qh Jd Tc 7s');
  const result = context.controlledShowdown(participants, community);
  const details = JSON.parse(JSON.stringify(result.winnerDetails));
  assert.equal(result.phase, 'settlement');
  assert.deepEqual(details.map(({ name, win, poolNames }) => ({ name, win, poolNames })), [
    { name: 'B', win: 250, poolNames: ['主池', '边池 1'] },
    { name: 'A', win: 100, poolNames: ['主池'] },
    { name: 'C', win: 200, poolNames: ['边池 2'] },
  ]);
  for (const detail of details) {
    const participant = participants.find(p => p.name === detail.name);
    const expected = bestHand([...participant.hole, ...community]);
    assert.equal(detail.reason, 'showdown');
    assert.equal(detail.desc, expected.desc);
    assert.deepEqual(detail.bestCards, expected.cards.map(cardStr));
    const revealed = JSON.parse(JSON.stringify(result.revealed.find(row => row.name === detail.name)));
    assert.deepEqual(revealed.bestCards, detail.bestCards);
    assert.deepEqual(revealed.score, expected.score);
  }
  assert.equal(new Set(details.map(detail => detail.name)).size, 3, 'repeat pool wins aggregate into one player detail');
  assert.equal(details.reduce((sum, detail) => sum + detail.win, 0), 550);
  assert.equal(participants.reduce((sum, p) => sum + p.chips, 0), 550);
  assert.equal(recorded.entries.reduce((sum, entry) => sum + entry.change, 0), 0);
  assert.deepEqual(recorded.winnerDetails, details);
});


test('folded player selectively reveals only their own cards at settlement and reveal resets next hand', async () => {
  await withServer({env:{ACTION_TIMEOUT_MS:'10000'}}, async server => {
    const a=await server.connect(names[0]), b=await server.connect(names[1]);
    const first=await a.waitState(active); const actor=actorClient(first,[a,b]); const other=actor===a?b:a;
    actor.send({type:'show-cards',handNo:1,index:0});
    await actor.wait(m=>m.type==='error','reject premature reveal');
    actor.send({type:'act',action:'fold'}); await settlement(actor,1); await settlement(other,1);
    const own=player(actor.state,actor.name).cards;
    assert.equal(player(other.state,actor.name).cards,null);
    actor.send({type:'show-cards',handNo:0,index:0}); await actor.wait(m=>m.type==='error','reject stale reveal');
    actor.send({type:'show-cards',handNo:1,index:2}); await actor.wait(m=>m.type==='error','reject invalid index');
    assert.equal(player(other.state,other.name).canShowCards,true,'uncontested winner may voluntarily show');
    actor.send({type:'show-cards',handNo:1,index:1,name:other.name});
    const single=await other.waitState(s=>s.voluntaryReveals?.length===1);
    assert.deepEqual(player(single,actor.name).cards,[null,own[1]]);
    assert.deepEqual(single.voluntaryReveals[0],{name:actor.name,cards:[null,own[1]]});
    const observer=await server.connect(names[2]); await observer.waitState(s=>s.phase==='settlement');
    assert.deepEqual(player(observer.state,actor.name).cards,[null,own[1]]);
    actor.send({type:'show-cards',handNo:1,index:0});
    const both=await other.waitState(s=>s.voluntaryReveals[0]?.cards.every(Boolean));
    assert.deepEqual(player(both,actor.name).cards,own);
    actor.send({type:'show-cards',handNo:1,index:1});
    const hiddenOne=await other.waitState(s=>s.voluntaryReveals[0]?.cards[1]===null);
    assert.deepEqual(player(hiddenOne,actor.name).cards,[own[0],null]);
    actor.send({type:'show-cards',handNo:1,index:0});
    const hiddenBoth=await other.waitState(s=>s.voluntaryReveals.length===0);
    assert.equal(player(hiddenBoth,actor.name).cards,null);

    a.send({type:'next',handNo:1});b.send({type:'next',handNo:1});
    const next=await other.waitState(s=>s.handNo===2&&active(s));
    assert.deepEqual(next.voluntaryReveals,[]);assert.equal(player(next,actor.name).cards,null);
  });
});

test('clockwise dealing skips empty seats and distributes two rounds from left of button', () => {
  const table = controlledBetting({ current: 0, actors: [{seat: 0}, {seat: 2}, {seat: 5}] });
  let s = table.deal(5);
  assert.equal(occupied(s).find(p => p.isDealer).seat, 0);
  assert.equal(occupied(s).find(p => p.isSB).seat, 2);
  assert.equal(occupied(s).find(p => p.isBB).seat, 5);
  assert.deepEqual(table.participants.map(p => Array.from(p.hole)), [[49,46],[51,48],[50,47]]);
  assert.equal(s.toAct, 0);
  s = table.act('call'); assert.equal(s.toAct, 2);
  s = table.act('call'); assert.equal(s.toAct, 5);
  s = table.act('check'); assert.equal(s.phase, 'flop'); assert.equal(s.toAct, 2);
  for (const phase of ['turn', 'river']) {
    s = table.act('check'); assert.equal(s.toAct, 5);
    s = table.act('check'); assert.equal(s.toAct, 0);
    s = table.act('check'); assert.equal(s.phase, phase); assert.equal(s.toAct, 2);
  }
  s = table.deal(0); assert.equal(occupied(s).find(p => p.isDealer).seat, 2);
  assert.deepEqual(table.participants.map(p => Array.from(p.hole)), [[50,47],[49,46],[51,48]]);
});

test('heads up deals big blind first, button acts first preflop and last on every later street', () => {
  const table = controlledBetting({ current: 0, actors: [{seat: 1}, {seat: 4}] });
  let s = table.deal(4);
  assert.equal(occupied(s).find(p => p.isDealer).seat, 1);
  assert.equal(occupied(s).find(p => p.isSB).seat, 1);
  assert.equal(occupied(s).find(p => p.isBB).seat, 4);
  assert.deepEqual(table.participants.map(p => Array.from(p.hole)), [[50,48],[51,49]]);
  assert.equal(s.toAct, 1);
  s = table.act('call'); assert.equal(s.toAct, 4);
  s = table.act('check'); assert.equal(s.phase, 'flop'); assert.equal(s.toAct, 4);
  for (const phase of ['turn', 'river']) {
    s = table.act('check'); assert.equal(s.toAct, 1);
    s = table.act('check'); assert.equal(s.phase, phase); assert.equal(s.toAct, 4);
  }
  s = table.deal(1); assert.equal(occupied(s).find(p => p.isDealer).seat, 4);
  assert.equal(occupied(s).find(p => p.isSB).seat, 4); assert.equal(s.toAct, 4);
  assert.deepEqual(table.participants.map(p => Array.from(p.hole)), [[51,49],[50,48]]);
});

test('transition from three players to heads-up avoids charging the surviving big blind twice', () => {
  const table = controlledBetting({ current: 0, actors: [{seat:0},{seat:2},{seat:5}] });
  table.deal(5);
  table.participants[0].chips=0;
  const s=table.deal(0);
  assert.equal(occupied(s).find(p=>p.isDealer).seat,5);
  assert.equal(occupied(s).find(p=>p.isSB).seat,5);
  assert.equal(occupied(s).find(p=>p.isBB).seat,2);
  assert.equal(s.toAct,5);
});

test('live best hand hint reaches only its owner and matches the engine on the flop', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '6000' } }, async server => {
    const a = await server.connect(names[0]); const b = await server.connect(names[1]);
    let state = await a.waitState(active);
    for (const p of occupied(state)) assert.equal(p.isYou ? true : p.myBest, p.isYou ? true : null, 'opponents never receive a hint');
    while (state.phase === 'preflop') {
      const actor = actorClient(state, [a, b]); const me = player(state, actor.name);
      const mark = a.mark(); actor.send({ type: 'act', action: me.bet < state.currentBet ? 'call' : 'check' });
      state = await a.waitState(next => next.phase !== 'preflop' || next.actions.length > state.actions.length, 'preflop advances', 2000, mark);
    }
    assert.equal(state.phase, 'flop');
    const mine = occupied(state).find(p => p.isYou);
    const expected = bestHand([...mine.cards, ...state.board].map(card => {
      const ranks = ['2','3','4','5','6','7','8','9','10','J','Q','K','A']; const suits = ['♠','♥','♦','♣'];
      return ranks.indexOf(card.slice(0, -1)) * 4 + suits.indexOf(card.slice(-1));
    }));
    if (expected.score[0] === 0) assert.equal(mine.myBest, null, 'high card is not highlighted');
    else {
      assert.equal(mine.myBest.desc, expected.desc);
      assert.deepEqual(mine.myBest.cards, expected.cards.map(cardStr));
    }
    assert.ok(occupied(state).filter(p => !p.isYou).every(p => p.myBest === null));
  });
});


test('uncontested winner can reveal and hide either card without revealing the other', async()=>{
 await withServer(async server=>{
  const a=await server.connect(names[0]),b=await server.connect(names[1]);
  const first=await a.waitState(active),loser=actorClient(first,[a,b]),winner=loser===a?b:a;
  loser.send({type:'act',action:'fold'});await settlement(winner,1);await settlement(loser,1);
  const cards=player(winner.state,winner.name).cards;assert.equal(player(winner.state,winner.name).canShowCards,true);
  assert.equal(player(loser.state,winner.name).cards,null);
  let expected=[];
  for(const index of [0,1,0,1]){
   expected=expected.includes(index)?expected.filter(i=>i!==index):[...expected,index].sort();
   const mark=loser.mark();winner.send({type:'show-cards',handNo:1,index});
   const s=await loser.waitState(s=>s.phase==='settlement' && JSON.stringify(player(s,winner.name).shownCardIndices)===JSON.stringify(expected),'winner reveal',3000,mark);
   const shown=player(s,winner.name);for(let i=0;i<2;i++)assert.equal(shown.cards?.[i]??null,shown.shownCardIndices.includes(i)?cards[i]:null);
  }
  assert.equal(player(loser.state,winner.name).cards,null);
 });
});

test('table chat uses authenticated names, shares history and rejects overlong or rapid messages',async()=>{
 await withServer({},async server=>{
  const a=await server.connect(names[0]),b=await server.connect(names[1]);
  a.send({type:'chat',text:'你好 <img src=x>',name:'冒名'});
  const s=await b.waitState(s=>s.chat?.length===1);
  assert.equal(s.chat[0].name,names[0]);assert.equal(s.chat[0].text,'你好 <img src=x>');
  a.send({type:'chat',text:'再发'});
  await a.wait(m=>m.type==='error' && /发送太快/.test(m.msg));
  b.send({type:'chat',text:'a'.repeat(121)});
  await b.wait(m=>m.type==='error' && /120/.test(m.msg));
  assert.equal(b.state.chat.length,1);
 });
});


test('detailed draws are private in actual state serialization and disappear when folded or complete',()=>{
 const ids=text=>text.split(' ').map(c=>'23456789TJQKA'.indexOf(c[0])*4+'shdc'.indexOf(c[1]));
 const rig=controlledBetting({actors:[{hole:ids('8s 9s')},{hole:ids('Kh Kd')}]});
 const mine=rig.draw(0,ids('Ts Js 2h'),'flop');
 assert.deepEqual(mine.players[0].myDrawDetails.map(d=>d.name),['同花顺','同花','顺子']);
 assert.deepEqual(mine.players[1].myDrawDetails,[]);
 const other=rig.draw(1,ids('Ts Js 2h'),'flop');assert.deepEqual(other.players[0].myDrawDetails,[]);assert.deepEqual(other.players[0].myDraws,[]);
 assert.ok(rig.draw(99,ids('Ts Js 2h'),'flop').players.filter(p=>!p.empty).every(p=>p.myDrawDetails.length===0));
 rig.participants[0].folded=true;assert.deepEqual(rig.draw(0,ids('Ts Js 2h'),'flop').players[0].myDrawDetails,[]);
 rig.participants[0].folded=false;assert.deepEqual(rig.draw(0,ids('Ts Js 2h 3c 4d'),'river').players[0].myDrawDetails,[]);
});
