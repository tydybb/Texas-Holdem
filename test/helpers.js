'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const WebSocket = require('ws');

const projectDir = path.resolve(__dirname, '..');
const activePhases = new Set(['preflop', 'flop', 'turn', 'river']);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function removeTemporaryData(dataDir) {
  const root = path.resolve(os.tmpdir());
  const target = path.resolve(dataDir);
  assert.ok(target.startsWith(root + path.sep) && path.basename(target).startsWith('private-poker-test-'),
    `Refusing to remove a non-test data directory: ${target}`);
  fs.rmSync(target, { recursive: true, force: true });
}

async function startServer(options = {}) {
  assert.match(fs.readFileSync(path.join(projectDir, 'server.js'), 'utf8'), /process\.env\.DATA_DIR/,
    'Refusing to run a server that ignores isolated DATA_DIR; real history must remain untouched');
  const dataDir = options.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'private-poker-test-'));
  const sockets = new Set();
  let output = '';
  const child = spawn(process.execPath, [path.join(projectDir, options.lobby ? 'server.js' : 'test/legacy-server.js')], {
    cwd: projectDir,
    env: {
      ...process.env,
      PORT: '0', ROOM_PASSWORD: 'regression-only', DATA_DIR: dataDir,
      DEAL_INTERVAL_MS: '0', START_DELAY_MS: '100', NEXT_HAND_DELAY_MS: '160', ACTION_TIMEOUT_MS: '1500',
      DISCONNECT_KICK_MS: '180', IDLE_KICK_MS: '10000',
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const fixture = {
    child, dataDir,
    diagnostics: () => output,
    async close({ preserveData = false } = {}) {
      for (const client of sockets) client.close();
      sockets.clear();
      if (child.exitCode === null && child.signalCode === null) {
        let timer;
        const ended = once(child, 'exit');
        child.kill();
        await Promise.race([ended, new Promise(resolve => {
          timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000);
        })]);
        clearTimeout(timer);
      }
      if (!preserveData) removeTemporaryData(dataDir);
    },
  };
  try {
    fixture.port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error(`Server startup timed out.\n${output}`)), 6000);
      const inspect = () => {
        const match = output.match(/http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)/);
        if (match && Number(match[1]) > 0) finish(null, Number(match[1]));
      };
      const onExit = (code, signal) => finish(new Error(`Server exited during startup (${code ?? signal}).\n${output}`));
      const onError = error => finish(new Error(`Server spawn failed: ${error.stack}\n${output}`));
      function finish(error, port) {
        clearTimeout(timeout);
        child.stdout.off('data', inspect);
        child.off('exit', onExit);
        child.off('error', onError);
        error ? reject(error) : resolve(port);
      }
      child.stdout.on('data', inspect);
      child.once('exit', onExit);
      child.once('error', onError);
      inspect();
    });
    fixture.url = `http://127.0.0.1:${fixture.port}`;
    const response = await fetch(fixture.url, { signal: AbortSignal.timeout(2000) });
    assert.equal(response.status, 200, `HTTP readiness failed.\n${output}`);
    fixture.fetchJson = async route => {
      const response = await fetch(fixture.url + route, { signal: AbortSignal.timeout(3000) });
      if (response.status !== 200) assert.fail(`Expected successful ${route}, got ${response.status}: ${await response.text()}`);
      return response.json();
    };
    fixture.connect = async name => {
      const client = await connectClient(`ws://127.0.0.1:${fixture.port}`, output);
      sockets.add(client);
      if (name) {
        client.send({ type: 'join', name, password: 'regression-only' });
        const joined = await client.wait(message => message.type === 'joined' || message.type === 'spectating' || message.type === 'hall', 'join response');
        client.name = name;
        client.token = joined.token;
        client.seat = joined.seat;
      }
      return client;
    };
    return fixture;
  } catch (error) {
    await fixture.close();
    throw error;
  }
}

async function connectClient(url, startupOutput) {
  const socket = new WebSocket(url);
  const messages = [];
  const waiters = new Set();
  const listeners = new Set();
  let sequence = 0;
  let lastError = null;
  const client = {
    socket, messages,
    get state() { return messages.findLast(entry => entry.value.type === 'state')?.value; },
    mark: () => sequence,
    send: message => socket.send(JSON.stringify(message)),
    close: () => { socket.terminate(); },
    onState(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    wait(predicate, label = 'message', timeout = 3000, after = 0) {
      const found = messages.findLast(entry => entry.sequence > after && predicate(entry.value));
      if (found) return Promise.resolve(found.value);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, after, resolve: value => { cleanup(); resolve(value); }, reject: error => { cleanup(); reject(error); } };
        const timer = setTimeout(() => waiter.reject(new Error(
          `WebSocket timeout waiting for ${label}; last error=${lastError?.stack || 'none'}; ` +
          `last state=${JSON.stringify(client.state)}; recent messages=${JSON.stringify(messages.slice(-4).map(entry => entry.value))}; startup=${startupOutput}`,
        )), timeout);
        function cleanup() { clearTimeout(timer); waiters.delete(waiter); }
        waiters.add(waiter);
      });
    },
    waitState(predicate, label = 'state', timeout = 3000, after = 0) {
      return client.wait(message => message.type === 'state' && predicate(message), label, timeout, after);
    },
  };
  socket.on('message', raw => {
    const value = JSON.parse(raw.toString());
    messages.push({ sequence: ++sequence, value });
    for (const waiter of [...waiters]) if (sequence > waiter.after && waiter.predicate(value)) waiter.resolve(value);
    if (value.type === 'state') for (const listener of [...listeners]) listener(value);
  });
  socket.on('error', error => {
    lastError = error;
    for (const waiter of [...waiters]) waiter.reject(new Error(`WebSocket ${url} error: ${error.stack}`));
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`WebSocket ${url} connect timeout: ${lastError?.stack || 'no error event'}`)), 2500);
    const onOpen = () => finish();
    const onError = error => finish(new Error(`WebSocket ${url} failed: ${error.stack}`));
    function finish(error) {
      clearTimeout(timer); socket.off('open', onOpen); socket.off('error', onError);
      if (error) { socket.terminate(); reject(error); } else resolve();
    }
    socket.once('open', onOpen); socket.once('error', onError);
  });
  return client;
}

function player(state, name) { return state.players.find(p => !p.empty && p.name === name); }
function sumChips(state) { return state.players.filter(p => !p.empty).reduce((sum, p) => sum + p.chips, 0); }

function autoPlay(clients, strategy = (state, me) => ({ action: me.bet < state.currentBet ? 'call' : 'check' })) {
  const stops = clients.map(client => {
    let lastAction = '';
    const act = state => {
      const me = player(state, client.name);
      if (!activePhases.has(state.phase) || !me?.isYou || state.toAct !== me.seat || me.folded || me.allin) return;
      const key = `${state.handNo}:${state.phase}:${state.toAct}:${state.currentBet}:${me.bet}:${state.actionEndsAt}`;
      if (key === lastAction) return;
      lastAction = key;
      client.send({ type: 'act', ...strategy(state, me, client) });
    };
    const stop = client.onState(act);
    if (client.state) act(client.state);
    return stop;
  });
  return () => stops.forEach(stop => stop());
}

async function withServer(options, run) {
  if (typeof options === 'function') { run = options; options = {}; }
  const fixture = await startServer(options);
  try { return await run(fixture); } finally { await fixture.close(); }
}

async function confirmNext(clients, handNo) {
  await Promise.all(clients.map(client => client.waitState(s => s.phase === 'settlement' && s.handNo === handNo)));
  for (const client of clients) client.send({ type: 'next', handNo });
}

function roomBodySource() {
  const source = fs.readFileSync(path.join(projectDir, 'room.js'), 'utf8').replace(/module.exports.createRoom = function createRoom[^\n]*\n/, '');
  const end = source.lastIndexOf('return {\n  scoreStore:');
  assert.ok(end > 0, 'Room factory test probe boundary must be explicit');
  return source.slice(0, end);
}
module.exports = { startServer, withServer, autoPlay, confirmNext, activePhases, player, sumChips, delay, removeTemporaryData, roomBodySource };
