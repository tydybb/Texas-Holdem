'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the actual browser script with controllable network/time and a small DOM.
function browser(options = {}) {
  const elements = new Map();
  class Element {
    constructor(id = '') { this.id = id; this.textContent = ''; this._innerHTML = ''; this.value = ''; this.disabled = false; this.open = false; this.children = []; this.dataset = {}; this.style = { setProperty(name, value) { this[name] = value; }, getPropertyValue(name) { return this[name] || ''; } }; this.listeners = {}; this.classes = new Set(); this.animations = []; this._scrollTop = 0; }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(value) { this._innerHTML = value; this.children = []; for (const match of value.matchAll(/<(?:div|article) class="(pcard[^"]*|winner-result)"[^>]*>/g)) { const el = new Element(); el.className = match[1]; this.appendChild(el); } }
    get className() { return [...this.classes].join(' '); }
    set className(value) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
    get classList() { return { add: (...x) => x.forEach(y => this.classes.add(y)), remove: (...x) => x.forEach(y => this.classes.delete(y)), contains: x => this.classes.has(x), toggle: (x, force) => { const add = force === undefined ? !this.classes.has(x) : force; add ? this.classes.add(x) : this.classes.delete(x); return add; } }; }
    appendChild(el) { el.parent = this; this.children.push(el); return el; }
    removeChild(el) { this.children.splice(this.children.indexOf(el), 1); }
    remove() { if (this.parent) this.parent.removeChild(this); }
    get firstChild() { return this.children[0]; }
    querySelectorAll(selector) { return this.children.flatMap(x => [...((selector === '.hand-actions > summary' ? x.tagName === 'SUMMARY' : x.classList.contains(selector.slice(1))) ? [x] : []), ...x.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    animate(frames, options) { const animation = { frames, options }; this.animations.push(animation); return animation; }
    get isDisplayed() { return !this.classList.contains('hidden') && (this.id !== 'game-scroll' || (!elements.get('app')?.classList.contains('hidden') && (ctx.window.innerWidth > 960 || elements.get('app')?.dataset.page === 'game'))); }
    get scrollTop() { return this._scrollTop; }
    set scrollTop(value) { if (this.isDisplayed) this._scrollTop = value; }
    getClientRects() { return this.isDisplayed ? [this.getBoundingClientRect()] : []; }
    getBoundingClientRect() { return this.rect || (this.classList.contains('winner-result') && this.parent?.rect ? { top: this.parent.rect.top + 60, bottom: this.parent.rect.top + 180, height: 120 } : { top: 0, bottom: 0, height: 0 }); }
    addEventListener(name, cb) { this.listeners[name] = cb; }
    setAttribute(name, value) { this[name] = value; }
    focus() { this.focused = true; document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    click() { if (!this.disabled && this.onclick) return this.onclick(); }
  }
  const get = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const roles = ['大橙子', '力文', '飞哥', '王总', '宝哥'].map(name => { const el = new Element(); el.dataset.name = name; return el; });
  ['app', 'hall', 'cash-overlay', 'spec-banner', 'my-hand', 'action-bar', 'rebuy', 'hist-overlay', 'mode-overlay'].forEach(id => get(id).classList.add('hidden'));
  const documentListeners = new Map();
  const document = { documentElement: get('html'), getElementById: get, createElement: tag => { const el = new Element(); el.tagName = String(tag).toUpperCase(); return el; }, querySelector: selector => get(selector), querySelectorAll: selector => selector === '.role' ? roles : [], addEventListener(name, cb) { documentListeners.set(name, cb); } };
  document.documentElement.dataset.version = options.version || 'test-version';
  const windowListeners = new Map(); const viewportListeners = new Map();
  const viewport = options.noVisualViewport ? null : { height: options.viewportHeight || options.height || 844, offsetTop: options.viewportTop || 0, scale: 1, addEventListener(name, cb) { viewportListeners.set(name, cb); } };
  const store = new Map(options.token ? [['poker_token', options.token]] : []);
  const timers = new Map(); let timerId = 0; let now = options.now || 100000;
  class FakeDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const sockets = [];
  class Socket { constructor() { this.readyState = 0; this.sent = []; sockets.push(this); } send(value) { this.sent.push(JSON.parse(value)); } close() { this.readyState = 3; if (this.onclose) this.onclose(); } }
  const requests = [];
  const ctx = vm.createContext({ document, window: { innerWidth: options.width || 390, innerHeight: options.height || 844, visualViewport: viewport, PokerAudio: options.audio, matchMedia: () => ({ matches: Boolean(options.reducedMotion) }), addEventListener(name, cb) { windowListeners.set(name, cb); } }, location: { protocol: 'http:', host: 'localhost:3000', reload() {} }, localStorage: { getItem: key => store.get(key) || null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) }, WebSocket: Socket, Date: FakeDate, setTimeout: (cb, ms) => { timers.set(++timerId, { cb, at: now + ms }); return timerId; }, clearTimeout: id => timers.delete(id), setInterval: (cb, ms) => { timers.set(++timerId, { cb, at: now + ms, interval: ms }); return timerId; }, clearInterval: id => timers.delete(id), fetch: async url => { requests.push(url); if (options.fetch) return options.fetch(url); return { ok: true, json: async () => options.scores || { today: '2026-10-10', date: '2026-10-10', dates: ['2026-10-10'], players: [], events: [] } }; }, console, alert: () => { throw new Error('native alert must not be used'); } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8'), ctx);
  function open(socket = sockets.at(-1)) { socket.readyState = 1; socket.onopen(); }
  function receive(message, socket = sockets.at(-1)) { socket.onmessage({ data: JSON.stringify(message) }); }
  function advance(ms) { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { if (timer.interval) timer.at = now + timer.interval; else timers.delete(id); timer.cb(); } }
  return { get, roles, sockets, store, requests, open, receive, advance, ctx, viewport, windowListeners, viewportListeners, documentListeners };
}

function state(overrides = {}) {
  const players = Array.from({ length: 6 }, (_, seat) => seat === 0 ? { seat, name: '宝哥', chips: 1000, bet: 10, connected: true, inHand: true, folded: false, allin: false, cards: ['A♠', 'K♥'], cardCount: 2, isYou: true, daily: { net: 0, hands: 0, rebuyCount: 0, rebuyTotal: 0 } } : { seat, empty: true });
  return { type: 'state', phase: 'preflop', handNo: 1, sb: 10, bb: 20, board: [], pot: 30, players, toAct: 0, currentBet: 20, minRaise: 20, scoreDate: '2026-10-10', serverTime: 100000, startAt: null, nextHandAt: null, actionEndsAt: 120000, spectators: [], actions: [], ...overrides };
}
function seated(b) { b.open(); b.receive({ type: 'joined', token: 'session', seat: 0, name: '宝哥', startChips: 1000, sb: 10, bb: 20 }); }

test('hall login keeps role and choosing a room is explicit; hall return clears old hand', () => {
  const b=browser();b.open();b.receive({type:'hall',token:'session',name:'宝哥',rooms:[{id:'normal',phase:'waiting',count:0,names:[]}]});
  assert.equal(b.get('hall').classList.contains('hidden'),false);assert.equal(b.get('app').classList.contains('hidden'),true);
  assert.equal(b.store.get('poker_token'),'session');b.get('enter-cash').click();assert.equal(b.sockets[0].sent.at(-1).room,'cash');
  b.receive({type:'joined',token:'session',name:'宝哥',seat:0});b.receive(state({room:'cash',mode:'cash',cash:{requests:[],balances:{宝哥:50000},total:250000}}));
  assert.equal(b.get('hall').classList.contains('hidden'),true);
  b.receive({type:'hall',token:'session',name:'宝哥',rooms:[]});assert.equal(vm.runInContext('state',b.ctx),null);assert.equal(b.store.get('poker_token'),'session');
});

test('cash seat is an accessible loan entry and tournament finish requires explicit hall confirmation', () => {
  const b=browser();seated(b);const s=state({room:'cash',mode:'cash',cash:{requests:[],total:250000}});
  s.players[1]={...s.players[0],seat:1,name:'力文',isYou:false};b.receive(s);
  assert.equal(vm.runInContext('seatNodes.get(1).info.classList.contains("borrowable")',b.ctx),true);
  vm.runInContext('seatNodes.get(1).info.click()',b.ctx);assert.equal(b.get('cash-overlay').classList.contains('hidden'),false);assert.equal(b.get('borrow-lender').value,'力文');
  b.get('cash-close').click();s.room='tournament';s.mode='tournament';s.phase='settlement';s.tournament={id:'final',status:'finished',level:1,target:{level:1,sb:10,bb:20},players:[{name:'宝哥',rank:1,chips:2000,status:'winner'}]};b.receive(s);
  assert.equal(b.get('mode-finish-confirm').classList.contains('hidden'),false);assert.match(b.get('mode-ranks').innerHTML,/冠军/);
  assert.equal(b.get('mode-overlay').classList.contains('hidden'),true);
  b.receive(s);assert.equal(b.get('mode-overlay').classList.contains('hidden'),true);
  b.get('tournament-ranking').click();assert.equal(b.get('mode-overlay').classList.contains('hidden'),false);
  b.get('mode-close').click();b.receive(s);assert.equal(b.get('mode-overlay').classList.contains('hidden'),true);
  assert.equal(b.sockets[0].sent.some(m=>m.type==='tournament-confirm'),false);
  b.get('mode-finish-confirm').click();assert.equal(b.sockets[0].sent.at(-1).type,'tournament-confirm');
});

test('large turn clock counts server deadline, marks final ten seconds and clears on settlement', () => {
  const b = browser(); seated(b); const s = state({ actionEndsAt: 160000, actionTimeoutMs: 60000 }); b.receive(s);
  assert.equal(Number(b.get('game-page').style.getPropertyValue('--turn-left')), 1);
  assert.match(b.get('action-countdown').innerHTML, /<b>60<\/b>.*超时弃牌/);
  b.advance(51000);
  assert.equal(Number(b.get('game-page').style.getPropertyValue('--turn-left')), .15);
  assert.match(b.get('action-countdown').innerHTML, /<b>9<\/b>/);
  assert.equal(b.get('action-countdown').classList.contains('urgent'), true);
  assert.equal(vm.runInContext('seatNodes.get(0).turnClock.classList.contains("urgent")', b.ctx), true);
  s.currentBet = 10; b.receive(s);
  assert.match(b.get('action-countdown').innerHTML, /超时过牌/);
  s.phase = 'settlement'; s.toAct = null; s.actionEndsAt = null; b.receive(s);
  assert.equal(b.get('action-countdown').innerHTML, '');
  assert.equal(vm.runInContext('seatNodes.get(0).turnClock.classList.contains("hidden")', b.ctx), true);
});

test('mode vote presents all members, sends bound consent and returns to table after switch', () => {
  const b = browser(); seated(b);
  const vote = { id: 'vote-1', target: 'tournament', initiator: '力文', approved: false, voters: [{ name: '宝哥', agreed: false }, { name: '力文', agreed: true }] };
  b.receive(state({ mode: 'normal', modeVote: vote }));
  assert.equal(b.get('mode-overlay').classList.contains('hidden'), false);
  assert.match(b.get('mode-voters').innerHTML, /宝哥.*待确认.*力文.*已同意/);
  b.get('mode-yes').click();
  assert.deepEqual(JSON.parse(JSON.stringify(b.sockets[0].sent.at(-1))), { type: 'mode-vote', id: 'vote-1', agree: true });
  b.receive(state({ modeVote: { ...vote, voters: vote.voters.map(p => ({ ...p, agreed: true })), approved: true } }));
  assert.equal(b.get('mode-yes').disabled, true);
  assert.match(b.get('mode-vote-description').textContent, /看完本局结果.*下一局/);
  assert.equal(b.get('mode-overlay').classList.contains('hidden'), true);
  b.receive(state({ mode: 'normal', modeVote: null }));
  assert.equal(b.get('mode-overlay').classList.contains('hidden'), true);
});

test('tournament clock, spectator copy and final ranks never offer rebuy or next match', () => {
  const b = browser(); b.open(); b.receive({ type: 'spectating', token: 'watch', name: '宝哥' });
  const t = { status: 'running', level: 1, target: { level: 1, sb: 10, bb: 20 }, nextBlindAt: 400000, players: [{ name: '力文', chips: 2000, rank: null, status: 'playing' }] };
  const s = state({ mode: 'tournament', tournament: t, players: [], toAct: null });
  b.receive(s);
  assert.match(b.get('tournament-clock').textContent, /05:00/);
  assert.match(b.get('spec-banner').textContent, /只可观战/);
  assert.doesNotMatch(b.get('table-notice').textContent, /下.*自动入座/);
  t.target = { level: 2, sb: 20, bb: 40 }; b.receive(s);
  assert.equal(b.get('tournament-clock').textContent, '下局升至 20/40');
  t.status = 'finished'; t.players[0].rank = 1; t.players[0].status = 'winner'; s.phase = 'settlement'; b.receive(s);
  assert.match(b.get('mode-ranks').innerHTML, /#1.*力文.*冠军/);
  assert.equal(b.get('next-bar').classList.contains('hidden'), true);
  assert.equal(b.get('rebuy-bar').classList.contains('hidden'), true);
});

test('settlement offers hand-bound next confirmation and shows every pending player without countdown', () => {
  const b = browser(); seated(b);
  const ended = state({ phase: 'settlement', toAct: null });
  Object.assign(ended.players[0], { inHand: false, nextRequired: true, nextConfirmed: false });
  ended.players[1] = { ...ended.players[0], seat: 1, name: '力文', isYou: false, cards: null };
  b.receive(ended);
  assert.equal(b.get('next-bar').classList.contains('hidden'), false);
  assert.equal(b.get('next-hand').textContent, '下一局');
  assert.match(b.get('next-progress').textContent, /0.*2/);
  assert.match(b.get('next-waiting').textContent, /宝哥.*力文/);
  b.get('next-hand').click(); b.get('next-hand').click();
  assert.deepEqual(JSON.parse(JSON.stringify(b.sockets[0].sent.filter(m => m.type === 'next'))), [{ type: 'next', handNo: 1 }]);
  ended.players[0].nextConfirmed = true; b.receive(ended);
  assert.equal(b.get('next-hand').disabled, true);
  assert.match(b.get('next-hand').textContent, /已确认/);
  assert.equal(b.get('next-waiting').textContent.includes('宝哥'), false);
  b.advance(60000); assert.match(b.get('table-countdown').textContent, /1.*2/);
  assert.doesNotMatch(b.get('table-notice').textContent, /自动开始/);
  b.receive(state({ handNo: 2 })); assert.equal(b.get('next-bar').classList.contains('hidden'), true);
});

test('settlement confirmation disables while disconnected and zero stack can rebuy alongside next button', () => {
  const b = browser(); seated(b);
  const ended = state({ phase: 'settlement', toAct: null });
  Object.assign(ended.players[0], { chips: 0, inHand: false, nextRequired: true, nextConfirmed: false, canRebuy: true });
  b.receive(ended);
  assert.equal(b.get('next-hand').disabled, false);
  assert.equal(b.get('rebuy-bar').classList.contains('hidden'), false);
  b.sockets[0].close(); assert.equal(b.get('next-hand').disabled, true);
});

test('all-in has a prominent seat label and highlight until the next hand without exposing hidden cards', () => {
  const b = browser(); seated(b); const s = state({ toAct: 0 });
  s.players[1] = { ...s.players[0], seat: 1, name: '力文', isYou: false, chips: 0, bet: 1000, totalBet: 1000, allin: true, cards: null };
  b.receive(s);
  assert.equal(vm.runInContext('seatNodes.get(1).el.classList.contains("all-in")', b.ctx), true);
  const info = vm.runInContext('seatNodes.get(1).info.innerHTML', b.ctx);
  assert.match(info, /梭哈.*ALL IN/); assert.doesNotMatch(info, /A♠|K♥/);
  s.phase = 'settlement'; s.players[1].inHand = false; b.receive(s);
  assert.equal(vm.runInContext('seatNodes.get(1).el.classList.contains("all-in")', b.ctx), true);
  s.phase = 'preflop'; s.handNo++; s.players[1].allin = false; b.receive(s);
  assert.equal(vm.runInContext('seatNodes.get(1).el.classList.contains("all-in")', b.ctx), false);
  assert.doesNotMatch(vm.runInContext('seatNodes.get(1).info.innerHTML', b.ctx), /ALL IN/);
});

test('full sized number cards print one pip per point and compact cards retain the single suit', () => {
  const b = browser();
  for (let n = 2; n <= 10; n++) {
    for (const suit of ['♣','♦','♥','♠']) {
      const html = vm.runInContext(`renderCard("${n}${suit}")`, b.ctx);
      const field = html.match(/<svg class="number-pips".*?<\/svg>/)[0];
      assert.equal((field.match(/<path /g) || []).length, n);
      assert.doesNotMatch(vm.runInContext(`renderCard("${n}${suit}", true)`, b.ctx), /number-pips/);
    }
  }
});

test('all twelve court cards load their own portrait and numeric cards keep a clear SVG suit', () => {
  const b = browser({ version: '1.0.3' });
  for (const [suit, code] of [['♣', 'C'], ['♦', 'D'], ['♥', 'H'], ['♠', 'S']]) {
    for (const rank of ['J', 'Q', 'K']) {
      const html = vm.runInContext(`renderCard(${JSON.stringify(rank + suit)})`, b.ctx);
      assert.match(html, /class="pcard[^\"]* face-card/);
      assert.match(html, new RegExp(`src="/cards/${code}-${rank}\\.svg\\?v=1\\.0\\.3"`));
      assert.match(html, /class="card-art"/);
      assert.match(html, /class="card-court"[^>]*alt=""/);
      assert.match(html, new RegExp(`aria-label="${rank}${suit}"`));
    }
    for (const rank of ['A', '2', '10']) {
      const html = vm.runInContext(`renderCard(${JSON.stringify(rank + suit)})`, b.ctx);
      assert.doesNotMatch(html, /face-card|card-court|\/cards\//);
      assert.match(html, /<span class="card-art"[^>]*><svg class="card-suit"/);
      assert.match(html, /<span class="card-rank">/);
      assert.match(html, /<svg class="card-mark"/);
    }
  }
});

test('full cards have separated top and bottom indices while miniatures retain one legible index', () => {
  const b = browser();
  const full = vm.runInContext('renderCard("10♥")', b.ctx);
  const small = vm.runInContext('renderCard("Q♠", true)', b.ctx);
  assert.equal((full.match(/class="card-rank"/g) || []).length, 2);
  assert.equal((full.match(/class="card-mark"/g) || []).length, 2);
  assert.equal((small.match(/class="card-rank"/g) || []).length, 1);
  assert.equal((small.match(/class="card-mark"/g) || []).length, 1);
  assert.doesNotMatch(small, /card-corner bottom/);
});

test('portrait resources take the server version from the HTML root', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<html[^>]*data-version="\{\{APP_VERSION\}\}"/);
  const b = browser({ version: 'next build' });
  assert.match(vm.runInContext('renderCard("K♦")', b.ctx), /D-K\.svg\?v=next%20build/);
});

test('court portraits render in public board, showdown seat, comparison and history contexts', () => {
  const b = browser(); seated(b); const s = state({ phase: 'settlement', toAct: null, board: ['J♣', 'Q♦', 'K♥'], winnerDetails: [{ name: '力文', win: 100, reason: 'showdown', desc: '一对', bestCards: ['Q♠', 'Q♦', 'K♥', 'J♣', '10♣'] }] });
  s.players[1] = { seat: 1, name: '力文', connected: true, chips: 1100, cardCount: 2, cards: ['Q♠', 'K♦'] };
  s.revealed = [{name:'力文',cards:['Q♠','K♦'],desc:'一对'}];
  b.receive(s);
  const board = vm.runInContext('boardSlots.map(slot => slot.innerHTML).join("")', b.ctx);
  assert.match(board, /\/cards\/C-J\.svg/); assert.match(board, /\/cards\/D-Q\.svg/); assert.match(board, /\/cards\/H-K\.svg/);
  const seat = vm.runInContext('seatNodes.get(1).cards.innerHTML', b.ctx);
  assert.match(seat, /\/cards\/S-Q\.svg/); assert.match(seat, /\/cards\/D-K\.svg/);
  assert.match(b.get('winner-panel').innerHTML, /\/cards\/S-Q\.svg/);
  vm.runInContext('scoreData = {players:[], events:[{type:"hand", handNo:1, board:["J♥", "K♣"], winners:[], entries:[]}]}; renderScores()', b.ctx);
  const history = b.get('hist-list').innerHTML;
  assert.match(history, /\/cards\/H-J\.svg/); assert.match(history, /\/cards\/C-K\.svg/);
});

test('hidden and uncontested hands do not expose portrait asset names or private ranks', () => {
  const b = browser(); seated(b); const s = state({ phase: 'settlement', toAct: null, revealed: [], winnerDetails: [{ name: '力文', win: 30, reason: 'fold', desc: '一对 K', bestCards: ['K♠', 'K♦', 'Q♥', 'J♣', '10♥'] }] });
  s.players[1] = { seat: 1, name: '力文', connected: true, chips: 1030, cardCount: 2, cards: null };
  b.receive(s);
  const seat = vm.runInContext('seatNodes.get(1).cards.innerHTML', b.ctx);
  assert.equal((seat.match(/未公开手牌/g) || []).length, 2);
  assert.doesNotMatch(seat + b.get('winner-panel').innerHTML, /card-court|face-card|\/cards\/|K♠|Q♥|一对 K/);
});

test('court cards keep their nodes and one deal animation across packets, pages and reconnects', () => {
  const b = browser(); seated(b); b.receive(state({ phase: 'waiting', handNo: 0, toAct: null }));
  const s = state(); s.players[0].cards = ['Q♥', 'K♠']; b.receive(s);
  const cards = b.get('my-cards').querySelectorAll('.pcard');
  assert.ok(cards.every(card => card.classList.contains('face-card')));
  assert.ok(cards.every(card => card.animations.length === 1));
  b.receive(s); vm.runInContext('render()', b.ctx); b.get('page-next').click(); b.get('page-prev').click();
  assert.equal(b.get('my-cards').querySelectorAll('.pcard')[0], cards[0]);
  b.sockets[0].close(); b.advance(1000); b.open(); b.receive({ type: 'joined', token: 'session', seat: 0, name: '宝哥' }); b.receive(s);
  assert.equal(b.get('my-cards').querySelectorAll('.pcard')[0], cards[0]);
  assert.ok(cards.every(card => card.animations.length === 1));
});

test('reserve six structural seat cells and keep my cards in their own hand strip', () => {
  const b = browser(); seated(b); b.receive(state());
  const seats = b.get('.table-outer').querySelectorAll('.seat');
  assert.equal(seats.length, 6);
  assert.equal(seats.find(x => x.dataset.seat === '0' || x.dataset.seat === 0).dataset.visual, '0');
  assert.match(b.get('my-cards').innerHTML, /card-corner/);
  assert.match(b.get('my-cards').innerHTML, /A/);
  assert.doesNotMatch(seats[0].innerHTML, /A♠/);
});

test('countdowns use the server clock and update without another state packet', () => {
  const b = browser(); seated(b); b.receive(state({ phase: 'waiting', serverTime: 500000, startAt: 503000, toAct: null }));
  assert.match(b.get('table-countdown').textContent, /3/);
  b.advance(1100); assert.match(b.get('table-countdown').textContent, /2/);
  b.receive(state({ phase: 'settlement', nextHandAt: 106000, toAct: null }));
  assert.match(b.get('table-countdown').textContent, /下一局已确认/);
  assert.doesNotMatch(b.get('table-countdown').textContent, /秒/);
});

test('settlement render never mutates revealed cards or grows duplicate logs on resize', () => {
  const b = browser(); seated(b); const s = state({ phase: 'settlement', revealed: [{ name: '宝哥', cards: ['A♠', 'K♥'], desc: '高牌' }] });
  b.receive(s); const count = b.get('log').children.length;
  vm.runInContext('render(); render();', b.ctx);
  assert.equal(vm.runInContext('state.revealed.length', b.ctx), 1);
  assert.equal(b.get('log').children.length, count);
});

test('pending action prevents duplicates until the next state arrives', () => {
  const b = browser(); seated(b); b.receive(state());
  b.get('a-call').click(); b.get('a-call').click();
  assert.equal(b.sockets[0].sent.filter(x => x.type === 'act').length, 1);
  b.receive(state({ currentBet: 40 })); b.get('a-call').click();
  assert.equal(b.sockets[0].sent.filter(x => x.type === 'act').length, 2);
});

test('a duplicate state does not reset a chosen raise amount', () => {
  const b = browser(); seated(b); b.receive(state()); b.get('a-amount').value = '200';
  b.receive(state()); assert.equal(String(b.get('a-amount').value), '200');
});

test('canRebuy drives the zero score call to action and sends one rebuy request', () => {
  const b = browser(); seated(b); const s = state(); s.players[0].chips = 0; s.players[0].inHand = false; s.players[0].canRebuy = true; s.toAct = null;
  b.receive(s); assert.equal(b.get('rebuy').classList.contains('hidden'), false);
  assert.match(b.get('rebuy').textContent, /1000/);
  b.get('rebuy').click(); b.get('rebuy').click();
  assert.equal(b.sockets[0].sent.filter(x => x.type === 'rebuy').length, 1);
});

test('both seated and spectator disconnects reconnect with the original token', () => {
  const b = browser({ token: 'old-token' }); b.open(); b.receive({ type: 'spectating', token: 'old-token', name: '宝哥' });
  b.sockets[0].close(); assert.equal(b.store.get('poker_token'), 'old-token');
  b.advance(1000); assert.equal(b.sockets.length, 2); b.open();
  assert.deepEqual(b.sockets[1].sent[0], { type: 'rejoin', token: 'old-token' });
});

test('expired sessions clear token and return to entry without repeated rejoin', () => {
  const b = browser({ token: 'expired' }); b.open(); b.receive({ type: 'error', code: 'SESSION_EXPIRED', msg: '会话已失效，请重新入座' });
  assert.equal(b.store.has('poker_token'), false);
  assert.equal(b.get('gate').classList.contains('hidden'), false);
  b.sockets[0].close(); b.advance(1000); b.open();
  assert.equal(b.sockets.at(-1).sent.filter(x => x.type === 'rejoin').length, 0);
});

test('active table errors and kicked messages are visible toast notices', () => {
  const b = browser(); seated(b); b.receive({ type: 'error', msg: '加注不足' });
  assert.match(b.get('toast').textContent, /加注不足/);
  b.receive({ type: 'kicked', reason: '角色已退出' });
  assert.match(b.get('toast').textContent, /角色已退出/);
  assert.equal(b.store.has('poker_token'), false);
  assert.equal(b.get('app').classList.contains('hidden'), true);
});

test('confirmed leave clears token and cancels automatic reconnect', () => {
  const b = browser(); seated(b); b.get('h-leave').click(); b.get('h-leave').click();
  assert.equal(b.store.has('poker_token'), false);
  b.sockets[0].close(); b.advance(10000); assert.equal(b.sockets.length, 1);
  assert.equal(b.get('app').classList.contains('hidden'), true);
});

test('daily score date fetch renders totals, hand details and rebuy events separately', async () => {
  const b = browser({ scores: { today: '2026-10-10', date: '2026-10-09', archived: true, dates: ['2026-10-10', '2026-10-09'], players: [{ name: '宝哥', net: -50, hands: 2, wins: 1, chips: 950, initialChips: 1000, rebuyCount: 1, rebuyTotal: 1000 }], events: [{ type: 'rebuy', name: '宝哥', amount: 1000, time: '10:00' }, { type: 'hand', handNo: 2, board: ['A♠'], pot: 40, time: '10:01', winners: [{ name: '宝哥', win: 40 }], entries: [{ name: '宝哥', change: -50, chipsAfter: 950, betTotal: 50 }] }] } });
  seated(b); b.receive(state()); b.get('hist-date').value = '2026-10-09'; await b.get('h-history').click();
  assert.match(b.requests.at(-1), /^\/api\/scores\?date=2026-10-09$/);
  assert.match(b.get('hist-list').innerHTML, /补分.*1,?000/);
  assert.match(b.get('hist-list').innerHTML, /第 2 局/);
  assert.match(b.get('score-summary').innerHTML, /-50/);
  assert.match(b.get('score-summary').innerHTML, /补分/);
});

test('log keeps the newest sixty entries', () => {
  const b = browser(); for (let i = 0; i < 100; i++) b.receive({ type: 'log', text: `消息 ${i}` });
  assert.equal(b.get('log').children.length, 60);
  assert.equal(b.get('log').firstChild.textContent, '消息 40');
});

test('short all-in does not reopen raise rights but full-stack call remains available', () => {
  const b = browser(); seated(b); const s = state({ currentBet: 1200 }); s.players[0].canRaise = false;
  b.receive(s); assert.equal(b.get('a-raise').disabled, true); assert.equal(b.get('a-allin').disabled, false);
  b.get('a-allin').click(); assert.equal(b.get('allin-dialog').open, true); b.get('allin-confirm').click(); assert.equal(b.sockets[0].sent.at(-1).action, 'call');
});

test('canRaise false disables aggressive all-in and raise above the current bet', () => {
  const b = browser(); seated(b); const s = state(); s.players[0].canRaise = false;
  b.receive(s); assert.equal(b.get('a-raise').disabled, true); assert.equal(b.get('a-allin').disabled, true);
});

test('a fresh role selection after disconnected leave reconnects the lobby', () => {
  const b = browser(); seated(b); b.get('h-leave').click(); b.get('h-leave').click(); b.sockets[0].close();
  b.roles[0].click(); assert.equal(b.sockets.length, 2);
  b.open(); assert.equal(b.get('g-join').disabled, false);
});

test('failed rebuy gives visible feedback and restores the supplement button', () => {
  const b = browser(); seated(b); const s = state(); s.players[0].chips = 0; s.players[0].inHand = false; s.players[0].canRebuy = true;
  b.receive(s); b.get('rebuy').click(); b.receive({ type: 'error', msg: '稍后再补分' });
  assert.match(b.get('toast').textContent, /稍后再补分/); assert.equal(b.get('rebuy').disabled, false);
});

test('connection failures back off exponentially while preserving a stored session', () => {
  const b = browser({ token: 'retry-token' }); b.sockets[0].close(); b.advance(800); assert.equal(b.sockets.length, 2);
  b.sockets[1].close(); b.advance(800); assert.equal(b.sockets.length, 2);
  b.advance(800); assert.equal(b.sockets.length, 3); assert.equal(b.store.get('poker_token'), 'retry-token');
});

test('date change invalidates old score data during loading and after failure', async () => {
  let failSecond; let calls = 0;
  const data = { today: '2026-10-10', date: '2026-10-09', dates: ['2026-10-10', '2026-10-09'], players: [{ name: '宝哥', net: 88, hands: 1, wins: 1, chips: 1088, rebuyCount: 0, rebuyTotal: 0 }], events: [{ type: 'rebuy', name: '宝哥', amount: 1000, time: '10:00' }] };
  const b = browser({ fetch: () => ++calls === 1 ? Promise.resolve({ ok: true, json: async () => data }) : new Promise((resolve, reject) => { failSecond = reject; }) });
  seated(b); b.receive(state()); b.get('hist-date').value = '2026-10-09'; await b.get('h-history').click();
  assert.match(b.get('score-summary').innerHTML, /\+88/);
  b.get('hist-date').value = '2026-10-10'; const pending = b.get('hist-date').listeners.change();
  b.get('hist-player').value = '宝哥'; b.get('hist-player').listeners.change();
  assert.equal(b.get('score-summary').innerHTML, '');
  assert.match(b.get('hist-list').innerHTML, /正在读取成绩/);
  failSecond(new Error('offline')); await pending;
  b.get('hist-player').listeners.change();
  assert.equal(b.get('hist-date').value, '2026-10-10');
  assert.equal(b.get('score-summary').innerHTML, '');
  assert.match(b.get('hist-list').innerHTML, /未能加载/);
  assert.doesNotMatch(b.get('hist-list').innerHTML, /补分.*宝哥/);
});

test('session replacement clears memory but preserves shared storage without rejoining', () => {
  const b = browser(); seated(b);
  b.receive({ type: 'kicked', code: 'SESSION_REPLACED', reason: '角色已在另一个页面恢复，此页面已返回入口' });
  assert.equal(vm.runInContext('token', b.ctx), null);
  assert.equal(b.store.get('poker_token'), 'session');
  assert.equal(b.get('gate').classList.contains('hidden'), false);
  assert.match(b.get('toast').textContent, /另一个页面/);
  b.sockets[0].close(); b.advance(1000); assert.equal(b.sockets.length, 2); b.open();
  assert.equal(b.sockets[1].sent.filter(message => message.type === 'rejoin').length, 0);
  b.roles[0].click(); assert.equal(b.get('g-join').disabled, false);
});

test('phone starts on game page and arrows cycle game, scores, activity', () => {
  const b = browser(); seated(b);
  assert.equal(b.get('app').dataset.page, 'game'); assert.equal(b.get('page-label').textContent, '牌局');
  b.get('page-next').click(); assert.equal(b.get('app').dataset.page, 'scores'); assert.equal(b.get('page-label').textContent, '成绩');
  b.get('page-next').click(); assert.equal(b.get('app').dataset.page, 'activity');
  b.get('page-next').click(); assert.equal(b.get('app').dataset.page, 'game');
  b.get('page-prev').click(); assert.equal(b.get('app').dataset.page, 'activity');
});

test('ordinary state packets and re-render preserve an information page', () => {
  const b = browser(); seated(b); b.receive(state({ toAct: 1 })); b.get('page-next').click();
  b.receive(state({ toAct: 1, pot: 100 })); vm.runInContext('render(); render();', b.ctx);
  assert.equal(b.get('app').dataset.page, 'scores');
});

test('a new personal turn returns phone to game with feedback exactly once', () => {
  const b = browser(); seated(b); b.receive(state({ toAct: 1 })); b.get('page-next').click();
  b.receive(state()); assert.equal(b.get('app').dataset.page, 'game'); assert.match(b.get('toast').textContent, /轮到你/);
  b.get('page-next').click(); b.receive(state()); assert.equal(b.get('app').dataset.page, 'scores');
});

test('a new turn on desktop does not change the selected mobile view', () => {
  const b = browser({ width: 1440 }); seated(b); b.receive(state({ toAct: 1 })); b.get('page-next').click();
  b.receive(state()); assert.equal(b.get('app').dataset.page, 'scores');
});

test('game page includes the unique rebuy button, private cards and all action controls', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const start = html.indexOf('id="game-page"'); const end = html.indexOf('<aside'); const game = html.slice(start, end);
  assert.ok(start > 0);
  for (const id of ['my-hand', 'my-cards', 'action-bar', 'a-fold', 'a-check', 'a-call', 'a-allin', 'a-raise', 'rebuy']) assert.match(game, new RegExp(`id="${id}"`));
  assert.equal((html.match(/id="rebuy"/g) || []).length, 1);
});

function ancestorIds(html, id) {
  const stack = []; const voidTags = new Set(['meta', 'link', 'input', 'br', 'hr', 'img']);
  for (const match of html.matchAll(/<\/?([a-z][\w:-]*)\b[^>]*>/gi)) {
    const tag = match[1].toLowerCase();
    if (match[0].startsWith('</')) { const index = stack.findLastIndex(entry => entry.tag === tag); if (index >= 0) stack.splice(index); continue; }
    const foundId = match[0].match(/\bid="([^"]+)"/)?.[1];
    if (foundId === id) return stack.map(entry => entry.id).filter(Boolean);
    if (!voidTags.has(tag) && !match[0].endsWith('/>')) stack.push({ tag, id: foundId });
  }
  return [];
}

test('private cards and action controls share a dock outside the independently scrolling table', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  for (const id of ['my-hand', 'my-cards', 'action-bar', 'rebuy-bar', 'table-notice']) {
    const ancestors = ancestorIds(html, id);
    assert.ok(ancestors.includes('player-dock'), `${id} belongs to the visible player dock`);
    assert.ok(!ancestors.includes('game-scroll'), `${id} cannot scroll away with the table`);
  }
  assert.ok(ancestorIds(html, 'winner-panel').includes('game-scroll'));
  const b = browser(); seated(b); b.receive(state({ toAct: 1 })); const cards = b.get('my-cards').querySelectorAll('.pcard');
  b.get('game-scroll').scrollTop = 400; b.receive(state({ toAct: 0 }));
  assert.equal(b.get('my-hand').classList.contains('hidden'), false); assert.equal(b.get('action-bar').classList.contains('hidden'), false);
  assert.equal(b.get('my-cards').querySelectorAll('.pcard')[0], cards[0]);
  assert.equal(b.get('player-dock').classList.contains('has-actions'), true);
  b.receive(resultState()); assert.equal(b.get('player-dock').classList.contains('has-actions'), false);
  assert.equal(b.get('my-hand').classList.contains('hidden'), false);
});

test('visual viewport changes update the shell without resetting pages or repeating card animations', () => {
  const b = browser({ width: 844, height: 390, viewportHeight: 300 }); seated(b); b.receive(state({ toAct: 1 }));
  const rootStyle = b.get('html').style;
  assert.equal(rootStyle.getPropertyValue('--viewport-height'), '300px'); assert.equal(b.get('app').classList.contains('compact-game'), true);
  b.get('page-next').click(); const cards = b.get('my-cards').querySelectorAll('.pcard');
  b.viewport.height = 580; b.viewport.offsetTop = 20; b.viewportListeners.get('resize')();
  assert.equal(rootStyle.getPropertyValue('--viewport-height'), '580px'); assert.equal(rootStyle.getPropertyValue('--viewport-top'), '20px');
  assert.equal(b.get('app').dataset.page, 'scores'); assert.equal(b.get('my-cards').querySelectorAll('.pcard')[0], cards[0]);
  assert.equal(b.get('app').classList.contains('compact-game'), false);
  b.viewport.scale = 2; b.viewport.height = 290; b.viewportListeners.get('resize')();
  assert.equal(rootStyle.getPropertyValue('--viewport-height'), '580px');
  b.viewport.scale = 1; b.viewport.height = 680; b.viewport.offsetTop = 0; b.viewportListeners.get('scroll')();
  assert.equal(rootStyle.getPropertyValue('--viewport-height'), '680px'); assert.equal(rootStyle.getPropertyValue('--viewport-top'), '0px');
});

test('viewport sizing falls back to innerHeight and clears the compact arrangement after desktop resize', () => {
  const b = browser({ width: 844, height: 390, noVisualViewport: true });
  assert.equal(b.get('html').style.getPropertyValue('--viewport-height'), '390px'); assert.equal(b.get('app').classList.contains('compact-game'), true);
  b.ctx.window.innerWidth = 1280; b.ctx.window.innerHeight = 720; b.windowListeners.get('resize')();
  assert.equal(b.get('html').style.getPropertyValue('--viewport-height'), '720px'); assert.equal(b.get('app').classList.contains('compact-game'), false);
});

test('narrow landscape uses the compact layout and keeps its hand feedback during an action', () => {
  const b = browser({ width: 568, height: 320 }); seated(b); b.receive(state());
  assert.equal(b.get('app').classList.contains('compact-game'), true);
  assert.equal(b.get('my-cards').querySelectorAll('.pcard').length, 2);
  assert.equal(b.get('a-raise').disabled, false);
  b.ctx.window.innerWidth = 390; b.ctx.window.innerHeight = 844; b.viewport.height = 540; b.windowListeners.get('resize')();
  assert.equal(b.get('app').classList.contains('compact-game'), false);
});

test('the always-visible hand status reports pending actions and connectivity', () => {
  const b = browser({ width: 568, height: 320 }); seated(b); b.receive(state());
  b.get('a-call').click(); assert.match(b.get('hand-status').textContent, /操作已发送/);
  b.receive(state()); assert.match(b.get('hand-status').textContent, /现在轮到你/);
  b.sockets[0].close(); assert.match(b.get('hand-status').textContent, /恢复连接/);
});

test('audio unlock and mute controls work from explicit user clicks', () => {
  const audio = { enabled: true, unlocked: 0, unlock() { this.unlocked++; }, toggle() { this.enabled = !this.enabled; return this.enabled; }, play() {} };
  const b = browser({ audio }); b.open(); b.roles[0].click(); b.get('g-join').click();
  assert.ok(audio.unlocked > 0); b.get('h-sound').click();
  assert.equal(audio.enabled, false); assert.equal(b.get('h-sound')['aria-pressed'], 'true'); assert.match(b.get('h-sound').textContent, /关闭/);
});

test('audio for deals, turns and settlements only plays on real packet transitions', () => {
  const played = []; const audio = { enabled: true, unlock() {}, toggle() {}, play: kind => played.push(kind) };
  const b = browser({ audio }); seated(b); b.receive(state({ phase: 'waiting', handNo: 0, toAct: null }));
  b.receive(state({ toAct: 1 })); b.receive(state({ toAct: 1 })); vm.runInContext('render();', b.ctx);
  assert.equal(played.filter(x => x === 'deal').length, 1);
  b.receive(state()); b.receive(state()); assert.equal(played.filter(x => x === 'turn').length, 1);
  b.receive(state({ phase: 'settlement', toAct: null })); b.receive(state({ phase: 'settlement', toAct: null }));
  assert.equal(played.filter(x => x === 'win').length, 1);
});

test('fresh spectators and restored sessions do not replay an existing hand sound', () => {
  const played = []; const audio = { enabled: true, unlock() {}, toggle() {}, play: kind => played.push(kind) };
  const b = browser({ audio }); b.open(); b.receive({ type: 'spectating', token: 'watch', name: '飞哥' }); b.receive(state({ toAct: 1 }));
  assert.deepEqual(played, []);
  const restored = browser({ audio, token: 'resume' }); restored.open(); restored.receive({ type: 'joined', token: 'resume', name: '宝哥', seat: 0 });
  restored.receive(state({ phase: 'settlement', toAct: null })); assert.deepEqual(played, []);
});

test('server action logs choose their sound without emitting audio on every state', () => {
  const played = []; const audio = { enabled: true, unlock() {}, toggle() {}, play: kind => played.push(kind) };
  const b = browser({ audio }); seated(b);
  for (const text of ['宝哥 跟注 20', '力文 加注到 100', '飞哥 过牌', '王总 弃牌', '大橙子 补充 1000 分，已记入当日成绩', '第 2 局开始 · 小盲 10 / 大盲 20']) b.receive({ type: 'log', text });
  assert.deepEqual(played, ['chips', 'chips', 'check', 'fold', 'rebuy']);
});

test('explicit raise increment logs play one chips sound each and rendering never repeats it', () => {
  const played = []; const b = browser({ audio: { enabled: true, unlock() {}, play: kind => played.push(kind) } }); seated(b);
  const s = state({ toAct: 2, lastRaise: { seat: 1, name: '力文', phase: 'preflop', increment: 80, to: 100, allin: false } });
  b.receive(s); played.length = 0;
  b.receive({ type: 'log', text: '力文 加注 +80，加注到 100' });
  assert.deepEqual(played, ['chips']);
  b.receive(s); vm.runInContext('render()', b.ctx); b.advance(300);
  assert.deepEqual(played, ['chips']);
  b.receive({ type: 'log', text: '大橙子 全下加注 +60，全下到 160' });
  assert.deepEqual(played, ['chips', 'chips']);
  b.receive({ type: 'log', text: '飞哥 加注到 200' });
  assert.deepEqual(played, ['chips', 'chips', 'chips']);
  b.receive({ type: 'log', text: '最近加注：力文 加注 +80 · 本轮至 100' });
  assert.deepEqual(played, ['chips', 'chips', 'chips']);
});

test('showdown presents winners and board without a best-five strip', () => {
  const b = browser(); seated(b);
  b.receive(state({ phase: 'settlement', toAct: null, board: ['A♥', 'K♥', 'Q♥', 'J♥', '10♥'], winnerDetails: [{ name: '力文', win: 200, reason: 'showdown', desc: '同花顺', bestCards: ['A♥', 'K♥', 'Q♥', 'J♥', '10♥'], poolNames: ['主池'] }, { name: '宝哥', win: 120, reason: 'showdown', desc: '三条', bestCards: ['9♠', '9♥', '9♦', 'K♣', 'Q♦'], poolNames: ['边池 1', '边池 2'] }] }));
  const panel = b.get('winner-panel'); assert.equal(panel.classList.contains('hidden'), false);
  assert.match(panel.innerHTML, /力文/); assert.match(panel.innerHTML, /同花顺/); assert.match(panel.innerHTML, /边池 1.*边池 2/);
  assert.equal(panel.querySelectorAll('.pcard').length, 10);
  assert.match(panel.innerHTML, /aria-label="A♥"/); assert.doesNotMatch(panel.innerHTML, /aria-label="Q♦"/);
  assert.doesNotMatch(panel.innerHTML, /aria-label="A♠"/);
});

test('each showdown winner shows the whole board with only their own contributing public cards highlighted', () => {
  const b = browser(); seated(b); const board = ['A♠', 'K♥', 'Q♣', 'J♦', '2♠'];
  const details = [{ name: '力文', win: 300, reason: 'showdown', desc: '顺子', bestCards: ['A♠', 'K♥', 'Q♣', '10♥', '9♥'], poolNames: ['主池'] }, { name: '宝哥', win: 100, reason: 'showdown', desc: '三条', bestCards: ['J♦', 'J♥', 'J♣', '2♠', 'A♠'], poolNames: ['边池 1'] }];
  b.receive(state({ phase: 'settlement', toAct: null, board, winnerDetails: details }));
  const results = b.get('winner-panel').innerHTML.split('<article class="winner-result">').slice(1);
  assert.equal(results.length, 2);
  const selected = [];
  for (const result of results) {
    assert.match(result, /公共牌（本牌型）/); assert.doesNotMatch(result, /最佳五张/);
    const cards = [...result.matchAll(/class="winner-board-card([^\"]*)" data-card="([^\"]+)"/g)];
    assert.deepEqual(cards.map(match => match[2]), board);
    selected.push(cards.filter(match => match[1].includes('winning-card')).map(match => match[2]));
  }
  assert.deepEqual(selected, [['A♠', 'K♥', 'Q♣'], ['A♠', 'J♦', '2♠']]);
  assert.equal(vm.runInContext('boardSlots.filter(slot => slot.classList.contains("winning-card")).length', b.ctx), 5);
});

test('uncontested results have no public best-hand strip and never highlight stale private best cards', () => {
  const b = browser(); seated(b); const board = ['A♠', 'K♥', 'Q♣', 'J♦', '2♠'];
  b.receive(state({ phase: 'settlement', toAct: null, board, winnerDetails: [{ name: '力文', win: 30, reason: 'fold', desc: '顺子', bestCards: [...board] }] }));
  assert.doesNotMatch(b.get('winner-panel').innerHTML, /winner-board|best-hand-cards|公共牌（本牌型）|顺子/);
  assert.match(b.get('winner-panel').innerHTML, /无需亮牌/);
  assert.equal(vm.runInContext('boardSlots.filter(slot => slot.classList.contains("winning-card")).length', b.ctx), 0);
});

test('winning public card highlights exist only during results and reset before the next hand', () => {
  const b = browser(); seated(b); const details = [{ name: '宝哥', win: 40, reason: 'showdown', desc: '一对', bestCards: ['A♠', 'A♥', 'K♥', 'Q♣', 'J♦'] }];
  b.receive(state({ phase: 'showdown', toAct: null, board: ['A♠', 'K♥', 'Q♣', 'J♦', '2♠'], winnerDetails: details }));
  assert.equal(vm.runInContext('boardSlots.filter(slot => slot.classList.contains("winning-card")).length', b.ctx), 4);
  b.receive(state({ phase: 'preflop', handNo: 2, winnerDetails: details }));
  assert.equal(b.get('winner-panel').classList.contains('hidden'), true);
  b.receive(state({ phase: 'flop', handNo: 2, board: ['A♠', 'K♥', 'Q♣'], winnerDetails: details }));
  assert.equal(vm.runInContext('boardSlots.filter(slot => slot.classList.contains("winning-card")).length', b.ctx), 0);
});

test('latest raise shows authoritative increment and street total independently of my bet and slider', () => {
  const b = browser(); seated(b); const raise = { seat: 1, name: '力文', phase: 'preflop', increment: 80, to: 100, allin: false };
  const s = state({ toAct: 2, currentBet: 100, lastRaise: raise }); s.players[0].bet = 70;
  b.get('a-amount').value = 300; b.receive(s);
  assert.match(b.get('table-notice').textContent, /最近加注：力文 加注 \+80 · 本轮至 100/);
  assert.equal(b.get('table-notice').classList.contains('has-raise'), true);
  b.receive({ ...s, pot: 230, toAct: 3 }); b.advance(300);
  assert.match(b.get('table-notice').textContent, /加注 \+80 · 本轮至 100/);
  b.receive(state({ phase: 'flop', lastRaise: null }));
  assert.doesNotMatch(b.get('table-notice').textContent, /最近加注|\+80/);
  assert.equal(b.get('table-notice').classList.contains('has-raise'), false);
});

test('latest all-in raise remains visible without my turn and stale street details are ignored', () => {
  const b = browser(); seated(b); const raise = { seat: 1, name: '大橙子', phase: 'turn', increment: 60, to: 160, allin: true };
  b.receive(state({ phase: 'turn', toAct: 2, lastRaise: raise }));
  assert.match(b.get('table-notice').textContent, /最近加注：大橙子 全下加注 \+60 · 本轮至 160/);
  assert.equal(b.get('action-bar').classList.contains('hidden'), true);
  b.receive(state({ phase: 'river', toAct: 2, lastRaise: raise }));
  assert.doesNotMatch(b.get('table-notice').textContent, /最近加注/);
});

function actionRow(seq, name, action, overrides = {}) { return { seq, seat: 0, name, phase: 'preflop', action, paid: 0, increment: 0, to: 0, allin: false, automatic: false, ...overrides }; }

test('every occupied seat shows its own latest action, round and hand totals, and earlier personal raise', () => {
  const b = browser(); seated(b); const s = state({ toAct: 1 });
  const rows = [actionRow(1, '宝哥', 'call', { paid: 90, to: 100 }), actionRow(2, '力文', 'raise', { paid: 80, increment: 80, to: 100 }), actionRow(3, '飞哥', 'check'), actionRow(4, '王总', 'fold', { automatic: true, reason: 'timeout' }), actionRow(5, '大橙子', 'sb', { paid: 10, to: 10 })];
  s.players = rows.map((row, seat) => ({ seat, name: row.name, connected: true, chips: 900, bet: row.to, totalBet: row.to + 20, inHand: true, folded: row.action === 'fold', isYou: seat === 0, cardCount: 2, cards: seat === 0 ? ['A♠', 'K♥'] : null, lastAction: row, lastRaise: row.action === 'raise' ? row : seat === 0 ? actionRow(0, row.name, 'raise', { increment: 40, to: 60 }) : null }));
  s.players.push({ seat: 5, empty: true }); b.receive(s);
  const info = seat => vm.runInContext(`seatNodes.get(${seat}).info.innerHTML`, b.ctx);
  assert.match(info(0), /跟注 \+90.*至 ?100/); assert.match(info(0), /曾加注 \+40.*至 ?60/);
  assert.match(info(0), /本轮 ?100/); assert.match(info(0), /本局净投入 ?120/);
  assert.match(info(1), /加注 \+80.*至 ?100/); assert.match(info(2), /过牌/);
  assert.match(info(3), /超时弃牌/); assert.match(info(4), /小盲 \+10/);
  assert.doesNotMatch(info(1), /A♠|K♥|card-court|\/cards\//);
});

test('the game betting ledger keeps all streets, actual payments and raise increments and filters one role', () => {
  const b = browser(); seated(b); const actions = [actionRow(1, '宝哥', 'sb', { paid: 10, to: 10 }), actionRow(2, '力文', 'bb', { paid: 20, to: 20 }), actionRow(3, '宝哥', 'raise', { paid: 90, increment: 80, to: 100 }), actionRow(4, '力文', 'call', { paid: 80, to: 100 }), actionRow(5, '宝哥', 'check', { phase: 'flop' })];
  const s = state({ phase: 'flop', toAct: 1, actions }); b.receive(s);
  let html = b.get('bet-list').innerHTML;
  assert.equal((html.match(/class="bet-action-row"/g) || []).length, 5);
  assert.match(html, /data-phase="preflop"/); assert.match(html, /data-phase="flop"/);
  assert.match(html, /加注 \+80.*至 ?100/); assert.match(html, /实际投入 \+90/);
  assert.ok(html.indexOf('data-seq="1"') < html.indexOf('data-seq="5"'));
  b.receive(s); vm.runInContext('render()', b.ctx);
  assert.equal((b.get('bet-list').innerHTML.match(/class="bet-action-row"/g) || []).length, 5);
  b.get('bet-player').value = '力文'; b.get('bet-player').listeners.change(); html = b.get('bet-list').innerHTML;
  assert.equal((html.match(/class="bet-action-row"/g) || []).length, 2);
  assert.doesNotMatch(html, /data-name="宝哥"/); assert.match(html, /data-name="力文"/);
  assert.equal(vm.runInContext('state.actions.length', b.ctx), 5);
});

test('native betting details preserve expansion and filter across render, pages and reconnect but close once for a new hand', () => {
  const b = browser(); seated(b); const s = state({ toAct: 1, actions: [actionRow(1, '力文', 'raise', { paid: 100, increment: 80, to: 100 })] }); b.receive(s);
  const detail = b.get('bet-details'); detail.open = true; b.get('bet-player').value = '力文';
  b.receive(s); vm.runInContext('render()', b.ctx); b.get('page-next').click(); b.get('page-prev').click();
  assert.equal(detail.open, true); assert.equal(b.get('bet-player').value, '力文');
  b.sockets[0].close(); b.advance(1000); b.open(); b.receive({ type: 'joined', token: 'session', seat: 0, name: '宝哥' }); b.receive(s);
  assert.equal(detail.open, true);
  const next = state({ handNo: 2, toAct: 1 }); b.receive(next); assert.equal(detail.open, false); assert.equal(b.get('bet-player').value, '');
  detail.open = true; b.get('bet-player').value = '宝哥'; b.receive(next); assert.equal(detail.open, true); assert.equal(b.get('bet-player').value, '宝哥');
});

test('betting details live in an explicit dialog outside the fixed table', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.match(html, /<details id="bet-details"/); assert.match(html, /<summary id="bet-summary"/);
  assert.match(html, /<select id="bet-player"/);
  assert.ok(html.indexOf('id="winner-panel"') < html.indexOf('id="bet-details"'));
  assert.ok(html.indexOf('id="table-detail-dialog"') < html.indexOf('id="bet-details"'));
  assert.ok(html.indexOf('id="player-dock"') < html.indexOf('id="bet-details"'));
});

test('historical betting actions use the role filter and leave legacy records clearly marked', () => {
  const b = browser();
  const data = { date: '2026-10-10', players: [], events: [{ type: 'hand', id: 'h1', handNo: 1, board: [], entries: [{ name: '宝哥' }, { name: '力文' }], actions: [actionRow(1, '宝哥', 'raise', { paid: 100, increment: 80, to: 100 }), actionRow(2, '力文', 'call', { paid: 100, to: 100 })] }, { type: 'hand', id: 'old', handNo: 0, entries: [{ name: '宝哥' }], board: [] }] };
  vm.runInContext(`scoreData=${JSON.stringify(data)}; renderScores()`, b.ctx);
  assert.match(b.get('hist-list').innerHTML, /class="hand-actions"/);
  assert.match(b.get('hist-list').innerHTML, /此历史对局未保存下注动作/);
  b.get('hist-player').value = '宝哥'; b.get('hist-player').listeners.change();
  const html = b.get('hist-list').innerHTML;
  assert.equal((html.match(/class="bet-action-row"/g) || []).length, 1);
  assert.match(html, /data-name="宝哥"/); assert.doesNotMatch(html, /data-name="力文"/);
});

test('public betting records escape text, ignore hidden card fields and preserve automatic action reasons', () => {
  const b = browser(); seated(b);
  b.receive(state({ actions: [actionRow(1, '宝哥<img src=x>', 'fold', { automatic: true, reason: 'leave', cards: ['K♠', 'Q♦'] })] }));
  const html = b.get('bet-list').innerHTML;
  assert.match(html, /宝哥&lt;img src=x&gt;/); assert.match(html, /离桌弃牌/);
  assert.doesNotMatch(html, /<img|K♠|Q♦|card-court|\/cards\//);
});

test('historical action disclosures retain their open state when the role filter re-renders', () => {
  const b = browser(); const data = { players: [], events: [{ type: 'hand', id: 'h1', handNo: 1, entries: [{ name: '宝哥' }], actions: [actionRow(1, '宝哥', 'check')] }] };
  vm.runInContext(`scoreData=${JSON.stringify(data)}; renderScores()`, b.ctx);
  b.get('hist-list').listeners.toggle({ target: { classList: { contains: name => name === 'hand-actions' }, dataset: { handId: 'h1' }, open: true } });
  b.get('hist-player').value = '宝哥'; b.get('hist-player').listeners.change();
  assert.match(b.get('hist-list').innerHTML, /data-hand-id="h1" open/);
});

test('settlement labels the refunded hand total as net investment while the ledger keeps actual original payments', () => {
  const b = browser(); seated(b); const s = state({ phase: 'settlement', toAct: null, actions: [actionRow(1, '宝哥', 'sb', { paid: 10, to: 10 }), actionRow(2, '宝哥', 'raise', { paid: 290, increment: 280, to: 300 })] });
  s.players[0].bet = 300; s.players[0].totalBet = 100; b.receive(s);
  assert.match(vm.runInContext('seatNodes.get(0).info.innerHTML', b.ctx), /本局净投入 100/);
  assert.match(b.get('bet-list').innerHTML, /本局净投入 100/);
  assert.match(b.get('bet-list').innerHTML, /实际投入 \+290/);
  const data = { players: [], events: [{ type: 'hand', id: 'refund', handNo: 1, entries: [{ name: '宝哥', betTotal: 300, refund: 200 }], actions: s.actions }] };
  vm.runInContext(`scoreData=${JSON.stringify(data)}; renderScores()`, b.ctx);
  assert.match(b.get('hist-list').innerHTML, /投入 <b>300<\/b>.*退回 <b>200<\/b>/);
});

test('a completed hand returning to waiting clears betting expansion and role once even without a new hand number', () => {
  const b = browser(); seated(b); b.receive(state({ phase: 'settlement', toAct: null, actions: [actionRow(1, '宝哥', 'check')] }));
  b.get('bet-details').open = true; b.get('bet-player').value = '宝哥';
  const waiting = state({ phase: 'waiting', toAct: null, actions: [] }); b.receive(waiting);
  assert.equal(b.get('bet-details').open, false); assert.equal(b.get('bet-player').value, '');
  b.get('bet-details').open = true; b.get('bet-player').value = '力文'; b.receive(waiting);
  assert.equal(b.get('bet-details').open, true); assert.equal(b.get('bet-player').value, '力文');
});

test('history focus trap includes visible native action summaries without intercepting Enter or Space', () => {
  const b = browser(); const first = b.ctx.document.createElement('summary'); const last = b.ctx.document.createElement('summary'); const hidden = b.ctx.document.createElement('summary'); hidden.classList.add('hidden');
  b.get('hist-list').appendChild(first); b.get('hist-list').appendChild(last); b.get('hist-list').appendChild(hidden);
  b.get('hist-overlay').classList.remove('hidden'); vm.runInContext('historyReturnFocus=$("h-history")', b.ctx);
  const key = (value, shiftKey = false) => { let prevented = false; b.documentListeners.get('keydown')({ key: value, shiftKey, preventDefault() { prevented = true; } }); return prevented; };
  b.get('hist-player').focus(); assert.equal(key('Tab'), false, 'native Tab must reach the first history summary');
  first.focus(); assert.equal(key('Enter'), false); assert.equal(key(' '), false);
  last.focus(); assert.equal(key('Tab'), true); assert.equal(b.ctx.document.activeElement, b.get('hist-close'));
  assert.equal(key('Tab', true), true); assert.equal(b.ctx.document.activeElement, last);
  key('Escape'); assert.equal(b.get('hist-overlay').classList.contains('hidden'), true); assert.equal(b.ctx.document.activeElement, b.get('h-history'));
});

test('fold wins never display a hand rank or best cards even if stale detail fields exist', () => {
  const b = browser(); seated(b);
  b.receive(state({ phase: 'settlement', toAct: null, revealed: [], winnerDetails: [{ name: '宝哥', win: 30, reason: 'fold', desc: '皇家同花顺', bestCards: ['A♠', 'K♠', 'Q♠', 'J♠', '10♠'] }] }));
  assert.match(b.get('winner-panel').innerHTML, /其余玩家弃牌获胜，无需亮牌/);
  assert.doesNotMatch(b.get('winner-panel').innerHTML, /皇家同花顺|A♠|K♠/);
  assert.equal(b.get('winner-panel').querySelectorAll('.pcard').length, 0);
});

test('settlement keeps private cards in the one personal hand container', () => {
  const b = browser(); seated(b); b.receive(state({ phase: 'settlement', toAct: null }));
  const seat = b.get('.table-outer').querySelectorAll('.seat').find(x => x.dataset.seat === '0');
  assert.equal(seat.querySelectorAll('.pcard').length, 0);
  assert.equal(b.get('my-cards').querySelectorAll('.pcard').length, 2);
});

test('new hand deals own and hidden opponent cards with staggered timing while actions stay enabled', () => {
  const b = browser(); seated(b); b.receive(state({ phase: 'waiting', handNo: 0, toAct: null }));
  const s = state(); s.players[1] = { seat: 1, name: '力文', chips: 1000, bet: 0, connected: true, inHand: true, cardCount: 2, cards: null };
  b.receive(s); const own = b.get('my-cards').querySelectorAll('.pcard');
  assert.equal(own[0].animations.length, 1); assert.equal(own[1].animations.length, 1);
  assert.ok(own[1].animations[0].options.delay > own[0].animations[0].options.delay);
  const opponent = b.get('.table-outer').querySelectorAll('.seat').find(x => x.dataset.seat === '1').querySelectorAll('.hidden-card');
  assert.equal(opponent.length, 2); assert.equal(opponent[0].animations.length, 1);
  assert.equal(b.get('a-call').disabled, false);
  b.receive(s); vm.runInContext('render();', b.ctx); b.get('page-next').click(); b.get('page-prev').click();
  assert.equal(b.get('my-cards').querySelectorAll('.pcard')[0], own[0]);
  assert.equal(own[0].animations.length, 1);
});

test('flop turn and river only animate newly arrived board cards and retain existing nodes', () => {
  const b = browser(); seated(b); b.receive(state());
  b.receive(state({ phase: 'flop', board: ['A♠', 'K♥', 'Q♣'] }));
  const flop = b.get('board').querySelectorAll('.pcard'); assert.equal(flop.length, 3);
  assert.ok(flop.every(card => card.animations.length === 1));
  assert.ok(flop[2].animations[0].options.delay > flop[0].animations[0].options.delay);
  b.receive(state({ phase: 'turn', board: ['A♠', 'K♥', 'Q♣', 'J♦'] }));
  const turn = b.get('board').querySelectorAll('.pcard'); assert.equal(turn[0], flop[0]); assert.equal(turn[3].animations.length, 1);
  b.receive(state({ phase: 'river', board: ['A♠', 'K♥', 'Q♣', 'J♦', '10♠'] }));
  const river = b.get('board').querySelectorAll('.pcard'); assert.equal(river[0], flop[0]); assert.equal(river[4].animations.length, 1);
  b.receive(state({ phase: 'river', board: ['A♠', 'K♥', 'Q♣', 'J♦', '10♠'] })); vm.runInContext('render();', b.ctx);
  assert.ok(river.every(card => card.animations.length === 1));
});

test('rejoin establishes an animation baseline and does not redeal existing cards', () => {
  const b = browser({ token: 'resume' }); b.open(); b.receive({ type: 'joined', token: 'resume', name: '宝哥', seat: 0 });
  b.receive(state({ phase: 'flop', board: ['A♠', 'K♥', 'Q♣'] }));
  assert.ok(b.get('my-cards').querySelectorAll('.pcard').every(card => card.animations.length === 0));
  assert.ok(b.get('board').querySelectorAll('.pcard').every(card => card.animations.length === 0));
  b.sockets[0].close(); b.advance(1000); b.open(); b.receive({ type: 'joined', token: 'resume', name: '宝哥', seat: 0 });
  b.receive(state({ phase: 'turn', board: ['A♠', 'K♥', 'Q♣', 'J♦'] }));
  assert.ok(b.get('board').querySelectorAll('.pcard').every(card => card.animations.length === 0));
});

test('reduced motion skips all deal animations without changing action availability', () => {
  const b = browser({ reducedMotion: true }); seated(b); b.receive(state({ phase: 'waiting', handNo: 0, toAct: null })); b.receive(state());
  assert.ok(b.get('my-cards').querySelectorAll('.pcard').every(card => card.animations.length === 0));
  assert.equal(b.get('a-call').disabled, false);
});

function resultState() { return state({ phase: 'settlement', toAct: null, winnerDetails: [{ name: '宝哥', win: 100, reason: 'showdown', desc: '顺子 · A 高', bestCards: ['A♠', 'K♥', 'Q♣', 'J♦', '10♠'] }] }); }
function shortGameViewport(b) {
  b.get('game-scroll').rect = { top: 120, bottom: 480, height: 360 };
  b.get('winner-panel').rect = { top: 580, bottom: 750, height: 170 };
}

test('settlement and repeated updates keep the fixed table at zero scroll',()=>{
 const b=browser({width:320});seated(b);b.receive(state());shortGameViewport(b);b.receive(resultState());assert.equal(b.get('game-scroll').scrollTop,0);
 b.get('game-scroll').scrollTop=20;b.receive(resultState());assert.equal(b.get('game-scroll').scrollTop,0);
 assert.equal(b.get('table-details').textContent,'赢家与结算明细');b.receive(state({handNo:2}));assert.equal(b.get('game-scroll').scrollTop,0);assert.equal(b.get('table-details').textContent,'下注与结算明细');
});
test('rejoining settlement leaves both desktop and mobile table unscrolled',()=>{
 for(const width of [320,1440]){const b=browser({width,token:'resume'});b.open();b.receive({type:'joined',token:'resume',name:'宝哥',seat:0});shortGameViewport(b);b.receive(resultState());assert.equal(b.get('game-scroll').scrollTop,0);}
});


test('all-in requires confirmation, cancel sends nothing and stale turn cannot confirm', () => {
  const b=browser(); seated(b); const s=state(); b.receive(s);
  const actions=()=>b.sockets[0].sent.filter(m=>m.type==='act');
  b.get('a-allin').click(); assert.equal(actions().length,0); assert.equal(b.get('allin-dialog').open,true);
  b.get('allin-cancel').click(); assert.equal(actions().length,0); assert.equal(b.get('allin-dialog').open,false);
  b.get('a-allin').click(); b.receive({...s,toAct:1}); b.get('allin-confirm').click(); assert.equal(actions().length,0);
  b.receive(s); b.get('a-allin').click(); b.get('allin-confirm').click(); b.get('allin-confirm').click();
  assert.equal(actions().length,1); assert.equal(actions()[0].amount,1010);
});
test('full stack raise, Escape and disconnect respect all-in confirmation', () => {
  const b=browser(); seated(b); b.receive(state()); b.get('a-amount').value=1010;
  b.get('a-raise').click(); assert.equal(b.get('allin-dialog').open,true);
  b.get('allin-dialog').listeners.cancel(); b.get('allin-dialog').close(); b.get('allin-confirm').click();
  assert.equal(b.sockets[0].sent.some(m=>m.type==='act'),false);
  b.get('a-allin').click(); b.sockets[0].close(); assert.equal(b.get('allin-dialog').open,false);
});
test('winner frame replaces all-in frame for all winners and clears next hand', () => {
  const b=browser(); seated(b); const s=state();
  s.players[0].allin=true; s.players[1]={...s.players[0],seat:1,name:'力文',isYou:false};
  b.receive(s); const classes=i=>vm.runInContext(`seatNodes.get(${i}).el.className`,b.ctx);
  assert.match(classes(0),/all-in/);
  s.phase='settlement';s.winnerDetails=[{name:'宝哥',win:100,reason:'fold'},{name:'力文',win:100,reason:'showdown',bestCards:[]}];
  b.receive(s);
  for(const i of [0,1]) {assert.match(classes(i),/winner-seat/); assert.doesNotMatch(classes(i),/all-in/);}
  s.handNo++;s.phase='preflop';s.players[0].allin=false;s.players[1].allin=false;b.receive(s);
  for(const i of [0,1]) assert.doesNotMatch(classes(i),/winner-seat|all-in/);
});

test('comparison shows both hole cards of every revealed player, including losing players', () => {
  const b=browser(); seated(b);
  const revealed=[{name:'力文',cards:['A♠','A♥'],desc:'一对 A'},{name:'宝哥',cards:['K♠','Q♥'],desc:'高牌 K'}];
  b.receive(state({phase:'settlement',toAct:null,board:['2♠','3♥','7♣','8♦','10♠'],revealed,winnerDetails:[{name:'力文',win:40,reason:'showdown',desc:'一对 A',bestCards:[]}]}));
  const html=b.get('winner-panel').innerHTML;
  for(const card of revealed.flatMap(p=>p.cards)) assert.ok(html.includes(`aria-label="${card}"`));
  assert.match(html,/高牌 K/); assert.equal((html.match(/class="comparison-player"/g)||[]).length,2);
  assert.doesNotMatch(html,/最佳五张|best-hand-cards/);
  b.receive(state({phase:'settlement',revealed,winnerDetails:[{name:'力文',win:30,reason:'fold'}]}));
  assert.doesNotMatch(b.get('winner-panel').innerHTML,/comparison-player|aria-label="A♠"/);
});

test('voluntary single-card reveal keeps the other card hidden in seat and details', () => {
  const b=browser();seated(b);const s=state({phase:'settlement',toAct:null,winnerDetails:[{name:'宝哥',win:30,reason:'fold'}],voluntaryReveals:[{name:'力文',cards:[null,'K♥']}]});
  s.players[1]={...s.players[0],seat:1,name:'力文',isYou:false,folded:true,cards:[null,'K♥']};
  s.players[0].folded=true;s.players[0].canShowCards=true;s.players[0].shownCardIndices=[0];
  b.receive(s);const cards=b.get('my-cards').querySelectorAll('.pcard');assert.equal(cards[0].classList.contains('shown-card'),true);assert.equal(cards[1].classList.contains('shown-card'),false);
  cards[1].click();assert.equal(b.sockets[0].sent.at(-1).type,'show-cards');assert.equal(b.sockets[0].sent.at(-1).index,1);cards[0].click();assert.equal(b.sockets[0].sent.at(-1).index,0);
  const html=b.get('winner-panel').innerHTML;assert.match(html,/自愿亮牌/);assert.match(html,/aria-label="K♥"/);assert.doesNotMatch(html,/null/);
  b.receive(s);assert.equal((b.get('winner-panel').innerHTML.match(/自愿亮牌/g)||[]).length,1);
});

test('daily history pairs revealed hands with players and never uses folded or private entry cards',()=>{
 const b=browser();
 vm.runInContext(`scoreData={players:[],events:[{type:'hand',handNo:1,board:['2♠','3♥','4♣'],entries:[{name:'宝哥',folded:false,change:10},{name:'力文',folded:true,change:-10,cards:['K♠','K♥']}],revealed:[{name:'宝哥',cards:['A♠','A♥'],desc:'一对 A'},{name:'力文',cards:['K♠','K♥'],desc:'一对 K'}]}]};renderScores()`,b.ctx);
 const html=b.get('hist-list').innerHTML;assert.match(html,/公牌/);assert.match(html,/aria-label="2♠"/);assert.match(html,/aria-label="A♠"/);assert.match(html,/aria-label="A♥"/);assert.match(html,/弃牌 · 未公开/);assert.doesNotMatch(html,/K♠|一对 K/);
 b.get('hist-player').value='力文';vm.runInContext('renderScores()',b.ctx);assert.doesNotMatch(b.get('hist-list').innerHTML,/aria-label="A♠"/);
});

test('daily result cards distinguish pot winners from net profit and preserve investment details',()=>{
 const b=browser();vm.runInContext(`scoreData={players:[],events:[{type:'hand',handNo:1,board:[],winners:[{name:'宝哥',win:20},{name:'力文',win:200}],entries:[{name:'宝哥',change:-80,betTotal:100,chipsAfter:920},{name:'力文',change:180,betTotal:20,chipsAfter:1180},{name:'飞哥',change:0,betTotal:10,refund:10,chipsAfter:1000}]}]};renderScores()`,b.ctx);
 const html=b.get('hist-list').innerHTML;assert.match(html,/outcome-loss pot-winner/);assert.match(html,/赢得部分底池/);assert.match(html,/outcome-win pot-winner/);assert.match(html,/outcome-even/);assert.match(html,/剩余 <b>920/);assert.match(html,/投入 <b>20/);assert.match(html,/退回 <b>10/);assert.doesNotMatch(html,/class="entries"/);
});

test('deal animation begins left of dealer and completes each round before the next', () => {
  const b=browser(); seated(b); b.receive(state({phase:'waiting',handNo:0,toAct:null}));
  const s=state(); s.players[0].isDealer=true;
  s.players[4]={seat:4,name:'力文',chips:1000,bet:0,connected:true,inHand:true,cardCount:2,cards:null};
  b.receive(s);
  const own=b.get('my-cards').querySelectorAll('.pcard');
  const other=b.get('.table-outer').querySelectorAll('.seat').find(x=>x.dataset.seat==='4').querySelectorAll('.pcard');
  assert.deepEqual([other[0],own[0],other[1],own[1]].map(c=>c.animations[0].options.delay),[0,65,130,195]);
});

test('departed tournament seat displays exited status ahead of rank and previous action',()=>{
 const b=browser();seated(b);const s=state({mode:'tournament',phase:'settlement',toAct:null,tournament:{status:'running',players:[],level:1,target:{level:1}}});
 s.players[1]={seat:1,name:'力文',chips:100,bet:0,departed:true,connected:false,tournamentRank:3,folded:true,lastAction:{action:'fold'}};
 b.receive(s);assert.match(vm.runInContext('seatNodes.get(1).info.innerHTML',b.ctx),/已退出/);
});

test('adaptive seats keep clockwise order with two facing, three corners, four opponents across',()=>{
 const b=browser();seated(b);
 for(const [seats,expected] of [[[0,4],[0,3]],[[0,2,5],[0,2,4]],[[0,1,3,5],[0,2,3,4]],[[0,1,2,4,5],[0,1,2,4,5]]]) {
  const s=state();s.players=s.players.map(p=>seats.includes(p.seat)?{seat:p.seat,name:'玩家'+p.seat,isYou:p.seat===0,connected:true,chips:1000,bet:0}: {seat:p.seat,empty:true});
  b.receive(s);
  assert.deepEqual(seats.map(seat=>vm.runInContext(`visualIndex(${seat})`,b.ctx)),expected);
 }
 vm.runInContext('mySeat=3',b.ctx);
 const s=state();s.players=s.players.map(p=>[1,3,5].includes(p.seat)?{seat:p.seat,name:'玩家'+p.seat,connected:true,chips:1000,bet:0}:{seat:p.seat,empty:true});b.receive(s);
 assert.deepEqual([3,5,1].map(seat=>vm.runInContext(`visualIndex(${seat})`,b.ctx)),[0,2,4]);
});

test('quick bets display legal totals and submit once immediately',()=>{
 for(const [id,amount] of [['a-min',40],['a-half',55],['a-pot',90]]) {
  const b=browser();seated(b);const s=state();s.players[1]={seat:1,name:'力文',chips:980,bet:20,inHand:true,connected:true};b.receive(s);
  assert.match(b.get(id).textContent,new RegExp('至'+amount));
  const sent=b.sockets[0].sent.length;b.get(id).click();
  assert.equal(b.sockets[0].sent.length,sent+1);
  assert.equal(b.sockets[0].sent.at(-1).amount,amount);
  assert.equal(b.sockets[0].sent.at(-1).action,'raise');
  b.get(id).click();assert.equal(b.sockets[0].sent.length,sent+1);
 }
});
test('quick bets retain all-in confirmation and respect raise rights',()=>{
 const b=browser();seated(b);b.receive(state({pot:10000}));const sent=b.sockets[0].sent.length;
 b.get('a-pot').click();assert.equal(Number(b.get('a-amount').value),1010);
 assert.equal(b.get('allin-dialog').open,true);assert.equal(b.sockets[0].sent.length,sent);
 b.get('allin-cancel').click();assert.equal(b.sockets[0].sent.length,sent);
 const s=state();s.players[0].canRaise=false;b.receive(s);b.get('a-min').click();assert.equal(b.sockets[0].sent.length,sent);
});

test('table total pot includes current street bets and does not count collected bets twice',()=>{
 const b=browser();seated(b);const s=state({pot:30});s.players[1]={seat:1,name:'力文',chips:980,bet:20,connected:true};b.receive(s);
 assert.match(b.get('pot').innerHTML,/总底池 <strong>60<\/strong>/);
 s.pot=60;s.players[0].bet=0;s.players[1].bet=0;s.phase='flop';b.receive(s);
 assert.match(b.get('pot').innerHTML,/总底池 <strong>60<\/strong>/);
});

test('own made hand is named and its cards highlighted only during live streets', () => {
 const b=browser();seated(b);const s=state({phase:'flop',board:['A♦','7♣','2♥'],currentBet:0});
 s.players[0].bet=0;s.players[0].myBest={desc:'一对 A · K 7 2 踢脚',cards:['A♠','A♦','K♥','7♣','2♥']};b.receive(s);
 assert.equal(b.get('my-hand-label').textContent,'一对 A');
 assert.equal(b.get('my-hand').classList.contains('has-made-hand'),true);
 assert.deepEqual([...vm.runInContext('boardSlots.map(slot=>slot.classList.contains("my-best"))',b.ctx)],[true,true,true,false,false]);
 s.phase='settlement';s.toAct=null;s.winnerDetails=[];b.receive(s);
 assert.equal(b.get('my-hand-label').textContent,'我的手牌');
 assert.deepEqual([...vm.runInContext('boardSlots.map(slot=>slot.classList.contains("my-best"))',b.ctx)],[false,false,false,false,false]);
});

test('folding while a free check is available needs a second click; owing chips folds at once',()=>{
 const b=browser();seated(b);const s=state({currentBet:20});s.players[0].bet=20;b.receive(s);const sent=b.sockets[0].sent.length;
 b.get('a-fold').click();assert.equal(b.sockets[0].sent.length,sent);assert.match(b.get('a-fold').textContent,/免费过牌/);
 b.get('a-fold').click();assert.equal(b.sockets[0].sent.at(-1).action,'fold');
 const c=browser();seated(c);c.receive(state());c.get('a-fold').click();assert.equal(c.sockets[0].sent.at(-1).action,'fold');
 const d=browser();seated(d);d.receive(s);d.get('a-fold').click();d.advance(2600);assert.equal(d.get('a-fold').textContent,'弃牌');
});

test('keyboard shortcuts act only on own turn and never while typing or in dialogs',()=>{
 const b=browser({width:1440});seated(b);const key=k=>vm.runInContext('handleActionKeys',b.ctx)({key:k,preventDefault(){}});
 const s=state();s.toAct=1;s.players[1]={seat:1,name:'力文',chips:980,bet:20,connected:true,inHand:true};b.receive(s);
 const sent=b.sockets[0].sent.length;key('c');assert.equal(b.sockets[0].sent.length,sent);
 b.receive(state());b.get('hist-overlay').classList.remove('hidden');key('c');assert.equal(b.sockets[0].sent.length,sent);
 b.get('hist-overlay').classList.add('hidden');key('c');assert.equal(b.sockets[0].sent.at(-1).action,'call');
});


test('private board guide occupies the next undealt slot, lists all types and clears on fold/river/spectating',()=>{
 const b=browser({width:1440});seated(b);const s=state({phase:'flop',board:['10♠','J♠','2♥']});
 s.players[0].cards=['8♠','9♠'];s.players[0].myDrawDetails=[{name:'同花顺',count:2,needed:'7♠ / Q♠',outs:['7♠','Q♠']},{name:'同花',count:9,needed:'任意♠',outs:['7♠','Q♠','A♠']},{name:'顺子',count:8,needed:'7 / Q',outs:['7♥','Q♥']}];b.receive(s);
 let slots=vm.runInContext('boardSlots',b.ctx);assert.equal(slots[3].classList.contains('has-draw-guide'),true);
 for(const name of ['同花顺','同花','顺子','仅你可见'])assert.ok(slots[3].innerHTML.includes(name));
 s.phase='turn';s.board.push('3♦');b.receive(s);assert.equal(slots[3].classList.contains('has-draw-guide'),false);assert.equal(slots[4].classList.contains('has-draw-guide'),true);
 s.players[0].folded=true;b.receive(s);assert.ok(slots.every(slot=>!slot.classList.contains('has-draw-guide')));
 s.players[0].folded=false;s.phase='river';s.board.push('4♣');b.receive(s);assert.ok(slots.every(slot=>!slot.classList.contains('has-draw-guide')));
 s.phase='flop';s.board=s.board.slice(0,3);vm.runInContext('spectating=true',b.ctx);b.receive(s);assert.ok(slots.every(slot=>!slot.classList.contains('has-draw-guide')));
});
