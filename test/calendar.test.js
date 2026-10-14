'use strict';
const { roomBodySource } = require('./helpers');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const OLD_DAY = '2026-10-10';
const NEW_DAY = '2026-10-11';
const BEFORE_MIDNIGHT = Date.parse(`${OLD_DAY}T15:59:59.999Z`);
const AFTER_MIDNIGHT = Date.parse(`${OLD_DAY}T16:00:00.000Z`);
const ROOT = path.resolve(__dirname, '..');

// Execute the real server and score store with memory-only disk, sockets and
// timers. The appended probe remains in this test; production has no test API.
function room() {
  let clock = BEFORE_MIDNIGHT;
  let clockReads = [];
  class CalendarDate extends Date {
    constructor(...args) {
      if (!args.length) {
        if (clockReads.length) clock = clockReads.shift();
        super(clock);
      } else super(...args);
    }
    static now() { return clock; }
  }
  const files = new Map();
  const memoryFs = {
    existsSync: file => files.has(file),
    mkdirSync() {},
    readFileSync(file) {
      if (!files.has(file)) {
        const error = new Error('Memory file does not exist');
        error.code = 'ENOENT';
        throw error;
      }
      return files.get(file);
    },
    writeFileSync(file, value) { files.set(file, value); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { files.delete(file); },
  };
  const quiet = { log() {}, error() {} };
  const scoreContext = vm.createContext({ kind: 'legacy', dataDir: undefined, onChange() {},
    module: { exports: {} }, Date: CalendarDate, console: quiet, process: { pid: process.pid },
    require: name => name === 'node:fs' ? memoryFs : require(name),
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'scores.js'), 'utf8'), scoreContext);
  class MemoryServer extends EventEmitter {
    listen(...args) { args.at(-1)(); }
    address() { return { port: 0 }; }
  }
  class MemoryWebSocketServer extends EventEmitter {
    constructor() { super(); this.clients = new Set(); }
  }
  const timer = () => ({ unref() {} });
  const context = vm.createContext({ kind: 'legacy', dataDir: undefined, onChange() {},
    module: { exports: {} }, __dirname: ROOT, Date: CalendarDate, console: quiet,
    process: { env: { DEAL_INTERVAL_MS: '0', DATA_DIR: path.join(ROOT, 'memory-calendar-data') }, pid: process.pid },
    setTimeout: timer, clearTimeout() {}, setInterval: timer, clearInterval() {},
    require: name => {
      if (name === 'node:fs') return memoryFs;
      if (name === 'node:http') return { createServer: () => new MemoryServer() };
      if (name === 'ws') return { WebSocketServer: MemoryWebSocketServer };
      if (name === './scores') return scoreContext.module.exports;
      if (name === './cash') return require('../cash');
      if (name === './tournament') return require('../tournament');
      if (name === './engine') return require(path.join(ROOT, 'engine.js'));
      return require(name);
    },
  });
  const probe = `
    globalThis.calendarProbe = {
      startHand, applyAction, newPlayer, players, seats, scores, wss, handleModeRequest, publicStateFor,
      state: () => ({ phase, handDay, handParticipants, persistenceError }),
    };
  `;
  vm.runInContext(roomBodySource() + probe, context);
  const api = context.calendarProbe;
  return {
    ...api,
    crossMidnightOnNextReads() { clockReads = [BEFORE_MIDNIGHT, AFTER_MIDNIGHT]; },
    setTime(value) { clock = Date.parse(value); clockReads = []; },
    seed(entries) {
      api.scores.recordHand({
        id: 'calendar-seed', day: OLD_DAY, time: `${OLD_DAY}T15:50:00.000Z`,
        handNo: 1, board: [], pot: 0, winners: [], entries,
      });
    },
    seat(name, seat) {
      const token = `calendar-${seat}`;
      const player = api.newPlayer(token, name, { readyState: 1, send() {} }, seat);
      api.players.set(token, player); api.seats[seat] = token;
      return player;
    },
    socket() {
      const ws = new EventEmitter();
      ws.readyState = 1; ws.messages = [];
      ws.send = raw => ws.messages.push(JSON.parse(raw));
      ws.sendMessage = message => ws.emit('message', JSON.stringify(message));
      api.wss.clients.add(ws); api.wss.emit('connection', ws);
      return ws;
    },
  };
}

test('opening date and every opening balance use the same midnight snapshot', () => {
  const server = room();
  server.seed([
    { name: '大橙子', change: -100, chipsAfter: 900, betTotal: 100 },
    { name: '力文', change: 100, chipsAfter: 1100, betTotal: 100 },
  ]);
  server.seat('大橙子', 0); server.seat('力文', 1);
  server.crossMidnightOnNextReads();
  server.startHand();
  const state = server.state();
  assert.equal(state.phase, 'preflop');
  for (const player of state.handParticipants) {
    assert.equal(player.balanceDay, state.handDay, 'new-day hand cannot spend an old-day balance');
    const expected = state.handDay === NEW_DAY ? 1000 : player.name === '大橙子' ? 900 : 1100;
    assert.equal(player.chips + player.totalBet, expected);
  }
});

test('tournament spans midnight without resetting chips or writing daily hands, exit restores new day balance', () => {
  const server = room();
  const a = server.seat('大橙子', 0), b = server.seat('力文', 1);
  server.handleModeRequest(a, { type: 'mode-propose' });
  const vote = server.publicStateFor(a).modeVote;
  server.handleModeRequest(b, { type: 'mode-vote', id: vote.id, agree: true });
  assert.equal(server.publicStateFor(a).mode, 'tournament');
  server.startHand();
  let current = server.publicStateFor(a);
  server.applyAction(current.toAct === a.seat ? a : b, 'fold');
  const balances = [a.chips, b.chips];
  assert.notEqual(balances[0], 1000);
  server.setTime(`${OLD_DAY}T16:00:01.000Z`);
  server.startHand();
  assert.equal(a.chips + a.totalBet, balances[0]);
  assert.equal(b.chips + b.totalBet, balances[1]);
  current = server.publicStateFor(a);
  server.applyAction(current.toAct === a.seat ? a : b, 'fold');
  assert.equal(server.scores.getSummary(OLD_DAY).events.length, 0);
  assert.equal(server.scores.getSummary(NEW_DAY).events.length, 0);
  server.handleModeRequest(a, { type: 'mode-propose' });
  server.handleModeRequest(b, { type: 'mode-vote', id: server.publicStateFor(a).modeVote.id, agree: true });
  assert.equal(server.publicStateFor(a).mode, 'normal');
  assert.equal(a.chips, 1000); assert.equal(b.chips, 1000);
  assert.equal(a.balanceDay, NEW_DAY);
});

test('a valid zero-balance rebuy spanning midnight does not pause the table', () => {
  const server = room();
  server.seed([{ name: '大橙子', change: -1000, chipsAfter: 0, betTotal: 1000 }]);
  const ws = server.socket();
  ws.sendMessage({ type: 'join', name: '大橙子', password: '8888' });
  assert.ok(ws.messages.some(message => message.type === 'joined'));
  server.crossMidnightOnNextReads();
  ws.sendMessage({ type: 'rebuy' });
  assert.equal(server.state().persistenceError, null, 'day rollover is not a persistence failure');
  const before = server.scores.getSummary(OLD_DAY).players.find(player => player.name === '大橙子');
  const after = server.scores.getSummary(NEW_DAY).players.find(player => player.name === '大橙子');
  assert.equal(before.rebuyCount, 1);
  assert.equal(before.chips, 1000);
  assert.equal(before.net, -1000);
  assert.equal(after.rebuyCount, 0);
});

test('an active hand settles to its opening day before the next hand resets every stack', () => {
  const server = room();
  server.seed([
    { name: '大橙子', change: -100, chipsAfter: 900, betTotal: 100 },
    { name: '力文', change: 100, chipsAfter: 1100, betTotal: 100 },
  ]);
  const a = server.seat('大橙子', 0);
  server.seat('力文', 1);
  server.startHand();
  assert.equal(server.state().handDay, OLD_DAY);
  server.setTime(`${OLD_DAY}T16:00:02.000Z`);
  server.applyAction(a, 'fold');
  assert.equal(server.state().phase, 'settlement');
  const archived = server.scores.getSummary(OLD_DAY);
  assert.equal(archived.events[0].day, OLD_DAY);
  assert.equal(archived.events[0].entries.find(player => player.name === '大橙子').chipsAfter, 890);
  assert.equal(archived.events[0].entries.find(player => player.name === '力文').chipsAfter, 1110);
  assert.equal(server.scores.getSummary(NEW_DAY).events.length, 0);
  server.startHand();
  assert.equal(server.state().handDay, NEW_DAY);
  for (const player of server.state().handParticipants) {
    assert.equal(player.balanceDay, NEW_DAY);
    assert.equal(player.chips + player.totalBet, 1000);
    const summary = server.scores.getSummary(NEW_DAY).players.find(row => row.name === player.name);
    assert.equal(summary.net, 0);
    assert.equal(summary.rebuyCount, 0);
  }
  assert.equal(server.scores.getSummary(OLD_DAY).events.length, 2);
});
