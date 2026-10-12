'use strict';

// Self-contained smoke run: ephemeral port and temporary data, with no writes to real history.
const assert = require('node:assert/strict');
const { withServer, autoPlay, confirmNext, activePhases, sumChips } = require('./helpers');

(async () => {
  await withServer(async server => {
    const clients = [];
    for (const name of ['大橙子', '力文', '飞哥']) clients.push(await server.connect(name));
    await clients[0].waitState(state => state.handNo === 1 && activePhases.has(state.phase), 'automatic opening hand');
    const stop = autoPlay(clients);
    try {
      for (const handNo of [1, 2]) {
        const settled = await clients[0].waitState(state => state.phase === 'settlement' && state.handNo === handNo,
          `smoke hand ${handNo} settlement`, 4000);
        assert.equal(sumChips(settled), 3000);
        if (handNo === 1) await confirmNext(clients, handNo);
      }
    } finally { stop(); }
    const history = await server.fetchJson('/api/history');
    const scores = await server.fetchJson('/api/scores');
    assert.equal(history.length, 2);
    assert.equal(scores.events.filter(event => event.type === 'hand').length, 2);
    assert.equal(scores.players.reduce((sum, row) => sum + row.net, 0), 0);
    console.log('冒烟通过：首局自动开始、全员确认后完成第二局，结算筹码守恒，临时战绩与积分已保存。');
  });
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
