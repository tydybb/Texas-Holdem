'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTournament, settleTournament, closeTournament, blindAt } = require('../tournament');
const { withServer, startServer, autoPlay, player, delay, confirmNext } = require('./helpers');

test('blind schedule increases every five minutes and stays finite', () => {
  assert.deepEqual(blindAt(0), { level: 1, sb: 10, bb: 20 });
  assert.equal(blindAt(299999).bb, 20);
  assert.equal(blindAt(300000).bb, 40);
  assert.equal(blindAt(1500000).bb, 200);
  assert.ok(Number.isSafeInteger(blindAt(Number.MAX_SAFE_INTEGER).bb));
});

test('membership changes cancel votes and stale votes cannot enter a mode', async () => {
  await withServer({ env: { START_DELAY_MS: '10000' } }, async server => {
    const a = await server.connect('大橙子'), b = await server.connect('力文');
    a.send({ type: 'mode-propose' });
    const old = (await a.waitState(s => s.modeVote)).modeVote;
    const mark = a.mark(); const c = await server.connect('飞哥');
    await a.waitState(s => !s.modeVote, 'join cancels', 3000, mark);
    b.send({ type: 'mode-vote', id: old.id, agree: true });
    await b.wait(m => m.type === 'error' && /失效/.test(m.msg));
    assert.equal(a.state.mode, 'normal');
    a.send({ type: 'mode-propose' });
    const next = await a.waitState(s => s.modeVote && s.modeVote.id !== old.id);
    assert.equal(next.modeVote.voters.length, 3);
    const leaveMark = a.mark(); c.send({ type: 'leave' });
    await a.waitState(s => !s.modeVote, 'leave cancels', 3000, leaveMark);
  });
});

test('unanimous entry and exit during a hand wait for settlement and restore daily balances', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '10000' } }, async server => {
    const a = await server.connect('大橙子'), b = await server.connect('力文');
    const playing = await a.waitState(s => s.phase === 'preflop');
    a.send({ type: 'mode-propose' }); const vote = (await a.waitState(s => s.modeVote)).modeVote;
    b.send({ type: 'mode-vote', id: vote.id, agree: true });
    const pending = await a.waitState(s => s.modeVote?.approved);
    assert.equal(pending.mode, 'normal'); assert.equal(pending.handNo, playing.handNo);
    const actor = playing.toAct === a.seat ? a : b; actor.send({ type: 'act', action: 'fold' });
    const settled = await a.waitState(s => s.phase === 'settlement');
    assert.equal(settled.mode, 'normal');
    assert.ok(settled.winnerDetails.length > 0);
    a.send({ type: 'next', handNo: settled.handNo });
    await a.waitState(s => s.phase === 'settlement' && player(s, a.name).nextConfirmed);
    await delay(150);
    assert.equal(a.state.mode, 'normal');
    assert.deepEqual(a.state.winnerDetails, settled.winnerDetails);
    b.send({ type: 'next', handNo: settled.handNo });
    await a.waitState(s => s.mode === 'tournament');
    const daily = await server.fetchJson('/api/scores');
    const round = await a.waitState(s => s.mode === 'tournament' && s.phase === 'preflop');
    a.send({ type: 'mode-propose' }); const exit = (await a.waitState(s => s.modeVote?.target === 'normal')).modeVote;
    b.send({ type: 'mode-vote', id: exit.id, agree: true });
    await a.waitState(s => s.modeVote?.target === 'normal' && s.modeVote.approved);
    assert.equal(a.state.mode, 'tournament');
    (round.toAct === a.seat ? a : b).send({ type: 'act', action: 'fold' });
    const restored = await a.waitState(s => s.mode === 'normal' && s.handNo === round.handNo);
    for (const name of [a.name, b.name]) assert.equal(player(restored, name).chips, daily.players.find(p => p.name === name).chips);
    assert.deepEqual(await server.fetchJson('/api/scores'), daily);
    assert.equal((await server.fetchJson('/api/tournaments'))[0].status, 'aborted');
  });
});

test('blind timer never changes current hand, next hand applies elapsed level; disconnected players recover', async () => {
  await withServer({ env: { START_DELAY_MS: '500', TOURNAMENT_BLIND_MS: '800', ACTION_TIMEOUT_MS: '10000', DISCONNECT_KICK_MS: '50' } }, async server => {
    const a = await server.connect('大橙子'), b = await server.connect('力文');
    await enter([a, b]);
    const initial = await a.waitState(s => s.mode === 'tournament' && s.phase === 'preflop');
    b.close(); await delay(120);
    assert.ok(player(a.state, b.name));
    const resumed = await server.connect(); resumed.name = b.name; resumed.seat = b.seat;
    resumed.send({ type: 'rejoin', token: b.token });
    await resumed.wait(m => m.type === 'joined');
    const after = await a.waitState(s => s.tournament?.target.level > initial.tournament.level, 'timer advanced', 3000);
    assert.equal(after.bb, initial.bb); assert.equal(after.minRaise, initial.minRaise);
    (after.toAct === a.seat ? a : resumed).send({ type: 'act', action: 'fold' });
    const settled = await a.waitState(s => s.phase === 'settlement');
    await confirmNext([a, resumed], settled.handNo);
    const next = await a.waitState(s => s.handNo > settled.handNo);
    assert.ok(next.bb > initial.bb); assert.equal(next.minRaise, next.bb);
  });
});

test('withdrawal ranks, cannot re-enter or require next confirmation; restart preserves independent archive', async () => {
  let server = await startServer({ env: { START_DELAY_MS: '10000' } });
  try {
    const a = await server.connect('大橙子'), b = await server.connect('力文'), c = await server.connect('飞哥');
    await enter([a, b, c]);
    b.send({ type: 'leave' });
    await a.waitState(s => s.tournament?.players.some(p => p.name === b.name && p.status === 'withdrawn'));
    const spectator = await server.connect(b.name);
    assert.equal(spectator.seat, undefined);
    const archive = (await server.fetchJson('/api/tournaments'))[0];
    assert.equal(archive.players.find(p => p.name === b.name).rank, 3);
    const dataDir = server.dataDir;
    await server.close({ preserveData: true });
    server = await startServer({ dataDir });
    const records = await server.fetchJson('/api/tournaments');
    assert.equal(records[0].status, 'interrupted');
    assert.equal(records[0].players.find(p => p.name === b.name).rank, 3);
    assert.equal(records[0].players.find(p => p.name === a.name).rank, null);
    const returned = await server.connect(a.name); await returned.waitState(s => s.mode === 'normal');
    assert.equal(player(returned.state, a.name).chips, 1000);
  } finally { await server.close(); }
});

test('queued room member must consent and becomes a contestant at safe switch', async () => {
  await withServer({ env: { ACTION_TIMEOUT_MS: '10000' } }, async server => {
    const a = await server.connect('大橙子'), b = await server.connect('力文');
    const current = await a.waitState(s => s.phase === 'preflop');
    const c = await server.connect('飞哥'); assert.equal(c.seat, undefined);
    a.send({ type: 'mode-propose' }); const vote = (await a.waitState(s => s.modeVote)).modeVote;
    assert.equal(vote.voters.length, 3);
    b.send({ type: 'mode-vote', id: vote.id, agree: true });
    c.send({ type: 'mode-vote', id: vote.id, agree: true });
    await a.waitState(s => s.modeVote?.approved);
    (current.toAct === a.seat ? a : b).send({ type: 'act', action: 'fold' });
    await confirmNext([a, b], current.handNo);
    const entered = await a.waitState(s => s.mode === 'tournament');
    assert.equal(entered.tournament.players.length, 3);
    assert.equal(player(entered, c.name).chips, 1000);
    await c.wait(m => m.type === 'joined');
    assert.equal((await server.fetchJson('/api/history'))[0].revealed.length, 0);
  });
});
test('same-hand elimination ranks by opening stack, equal stacks tie; winner finalizes', () => {
  const t = createTournament('t', ['A', 'B', 'C', 'D'], 0);
  settleTournament(t, [{ name: 'A', chips: 4000, startingChips: 1000 }, { name: 'B', chips: 0, startingChips: 1500 }, { name: 'C', chips: 0, startingChips: 750 }, { name: 'D', chips: 0, startingChips: 750 }], 1);
  assert.equal(t.status, 'finished');
  assert.deepEqual(t.players.map(p => p.rank), [1, 2, 3, 3]);
});
test('early exit labels remaining ranks and does not invent normal completion', () => {
  const t = createTournament('t', ['A', 'B'], 0);
  closeTournament(t, 'aborted', 1);
  assert.equal(t.status, 'aborted');
  assert.deepEqual(t.players.map(p => p.rank), [1, 1]);
});

test('elimination keeps earlier ranks and survivors only confirm; finished match cannot restart or rebuy', async () => {
  await withServer({ env: { START_DELAY_MS: '500', ACTION_TIMEOUT_MS: '10000' } }, async server => {
    const clients = await Promise.all(['大橙子', '力文', '飞哥'].map(n => server.connect(n)));
    await enter(clients);
    const stop = autoPlay(clients, (s, me) => ({ action: 'raise', amount: me.bet + me.chips }));
    try {
      let hand = 0, settled;
      for (let i = 0; i < 20; i++) {
        settled = await clients[0].waitState(s => s.mode === 'tournament' && s.phase === 'settlement' && s.handNo > hand);
        hand = settled.handNo;
        for (const p of settled.players.filter(p => !p.empty && p.chips === 0)) {
          assert.equal(p.nextRequired, false); assert.equal(p.canRebuy, false); assert.ok(p.tournamentRank > 1);
        }
        if (settled.tournament.status === 'finished') break;
        const survivors = clients.filter(c => player(settled, c.name).nextRequired);
        await confirmNext(survivors, hand);
      }
      assert.equal(settled.tournament.status, 'finished');
      assert.equal(settled.tournament.players.filter(p => p.rank === 1).length, 1);
      assert.ok(settled.players.filter(p => !p.empty).every(p => !p.nextRequired));
      for (const c of clients) { c.send({ type: 'next', handNo: hand }); c.send({ type: 'ready' }); }
      await delay(80); assert.equal(clients[0].state.handNo, hand);
      assert.equal(clients[0].state.phase, 'settlement');
      const history = (await server.fetchJson('/api/tournaments'))[0];
      assert.equal(history.status, 'finished');
      assert.ok(history.players.every(p => p.rank !== null));
    } finally { stop(); }
  });
});

async function enter(clients) {
  const mark = clients[0].mark();
  clients[0].send({ type: 'mode-propose' });
  const s = await clients[0].waitState(s => s.modeVote, 'new vote', 3000, mark);
  for (const c of clients.slice(1)) c.send({ type: 'mode-vote', id: s.modeVote.id, agree: true });
  return clients[0].waitState(s => s.mode === 'tournament');
}
test('unanimous vote, late spectator, no rebuy, independent ledger, unanimous exit', async () => {
  await withServer({ env: { START_DELAY_MS: '800' } }, async server => {
    const a = await server.connect('大橙子'), b = await server.connect('力文');
    const before = await server.fetchJson('/api/scores');
    a.send({ type: 'mode-propose' });
    const vote = (await a.waitState(s => s.modeVote)).modeVote;
    await delay(50); assert.equal(a.state.mode, 'normal');
    b.send({ type: 'mode-vote', id: vote.id, agree: false });
    await a.waitState(s => !s.modeVote, 'rejected', 3000, a.mark());
    const entered = await enter([a, b]);
    assert.equal(player(entered, a.name).chips, 1000);
    const c = await server.connect('飞哥');
    await c.waitState(s => s.mode === 'tournament');
    assert.equal(c.seat, undefined);
    a.send({ type: 'rebuy' });
    await a.wait(m => m.type === 'error' && /补分/.test(m.msg));
    const stop = autoPlay([a, b], (s, me) => ({ action: 'raise', amount: me.bet + me.chips }));
    await a.waitState(s => s.phase === 'settlement'); stop();
    const after = await server.fetchJson('/api/scores');
    assert.deepEqual(after, before);
    assert.deepEqual(await server.fetchJson('/api/history'), []);
    const records = await server.fetchJson('/api/tournaments');
    assert.equal(records.length, 1); assert.equal(records[0].hands.length, 1);
    a.send({ type: 'mode-propose' });
    const exit = (await a.waitState(s => s.modeVote?.target === 'normal')).modeVote;
    b.send({ type: 'mode-vote', id: exit.id, agree: true });
    await delay(50); assert.equal(a.state.mode, 'tournament');
    c.send({ type: 'mode-vote', id: exit.id, agree: true });
    const restored = await a.waitState(s => s.mode === 'normal');
    assert.equal(player(restored, a.name).chips, 1000);
    assert.equal(player(restored, b.name).chips, 1000);
  });
});
