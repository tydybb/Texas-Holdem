/** 私人德州扑克：服务端裁决，筹码仅为游戏分数。 */
'use strict';
module.exports.createRoom = function createRoom({ kind = 'legacy', dataDir, sharedScores, onChange = () => {}, onPlayerRemoved = () => {} } = {}) {

const { EventEmitter } = require('node:events');
const { createCashStore } = require('./cash');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { cardStr, bestHand, scoreNum, buildPots, nextCardDraws } = require('./engine');
const { createScoreStore, dayKey } = require('./scores');
const { BLIND_INTERVAL_MS, SMALL_BLINDS, blindAt, createTournament, settleTournament, closeTournament } = require('./tournament');
const APP_VERSION = require(path.join(__dirname, 'package.json')).version;

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT ?? 8080);
const ROOM_PASSWORD = process.env.ROOM_PASSWORD || '8888';
const ALLOWED_NAMES = ['大橙子', '力文', '飞哥', '王总', '宝哥'];
const MAX_SEATS = 6;
const START_CHIPS = kind === 'cash' ? 50000 : 1000;
let SB = 10;
let BB = 20;
function duration(name, fallback) {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} 必须为非负整数`);
  return value;
}
const ACTION_TIMEOUT_MS = duration('ACTION_TIMEOUT_MS', 60000);
const DISCONNECT_KICK_MS = duration('DISCONNECT_KICK_MS', 10000);
const TOURNAMENT_DISCONNECT_KICK_MS = duration('TOURNAMENT_DISCONNECT_KICK_MS', 60000);
const IDLE_KICK_MS = duration('IDLE_KICK_MS', 300000);
const DEAL_INTERVAL_MS = duration('DEAL_INTERVAL_MS', 180);
const START_DELAY_MS = duration('START_DELAY_MS', 3000);
const TOURNAMENT_BLIND_MS = Math.max(1, duration('TOURNAMENT_BLIND_MS', BLIND_INTERVAL_MS));
const DATA_DIR = path.resolve(dataDir || process.env.DATA_DIR || path.join(__dirname, 'data'));
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
let history = [];
if (fs.existsSync(HISTORY_FILE)) {
  history = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
  if (!Array.isArray(history)) throw new Error('对局记录格式错误，请先检查 history.json');
}
history = history.slice(-500);
const scores = (typeof sharedScores !== 'undefined' && sharedScores) || createScoreStore({ dataDir: DATA_DIR, names: ALLOWED_NAMES, startChips: 1000, legacyHistory: history });

const TOURNAMENT_FILE = path.join(DATA_DIR, 'tournaments.json');
let tournaments = fs.existsSync(TOURNAMENT_FILE) ? JSON.parse(fs.readFileSync(TOURNAMENT_FILE, 'utf8')) : [];
if (!Array.isArray(tournaments) || tournaments.some(t => !t || !Array.isArray(t.players) || !Array.isArray(t.hands))) throw new Error('比赛记录格式错误，请检查 tournaments.json');
// 进程无法恢复进行中的底牌；保留已结算记录并明确标记中断。
if (tournaments.some(t => t.status === 'running')) {
  for (const t of tournaments) closeTournament(t, 'interrupted');
  saveTournaments();
}
let tournament = null;
let modeVote = null;
let blindLevel = 1;

const cash = kind === 'cash' ? createCashStore(DATA_DIR, ALLOWED_NAMES) : null;
const players = new Map();
const spectators = new Map();
const chatMessages = []; let chatSeq = 0;
const seats = new Array(MAX_SEATS).fill(null);
// 本局快照独立于在线座位，离桌玩家的下注和全下资格一直保留到结算。
let handParticipants = [];
let handDay = dayKey();
let handId = null;
let phase = 'waiting';
let handNo = history.reduce((max, rec) => Math.max(max, Number(rec.handNo) || 0), 0);
let deck = [];
let board = [];
let pot = 0;
let currentBet = 0;
let minRaise = BB;
let lastRaise = null;
let handActions = [];
let dealerSeat = -1;
let actorSeat = null;
let actionTimer = null;
let dealing = null;
let dealTimer = null;
let actionEndsAt = null;
let startTimer = null;
let startAt = null;
const nextHandAt = null; // 保留协议字段；结算没有自动续局计时。
let voluntaryReveals = new Map();
let revealedHands = [];
let winnerDetails = [];
let logLines = [];
let persistenceError = null;

const activePhases = new Set(['preflop', 'flop', 'turn', 'river']);
const isPlaying = () => activePhases.has(phase);
const seatPlayer = seat => seats[seat] ? players.get(seats[seat]) : null;
const seatedPlayers = () => seats.map((_, seat) => seatPlayer(seat)).filter(Boolean);
const inHandPlayers = () => handParticipants;

function send(ws, obj) { if (ws?.readyState === 1) ws.send(JSON.stringify(obj)); }
function log(text) {
  logLines.push(text);
  if (logLines.length > 100) logLines.shift();
  for (const player of [...players.values(), ...spectators.values()]) if (player.connected) send(player.ws, { type: 'log', text });
}
function clearActionTimer() {
  clearTimeout(actionTimer); actionTimer = null; actionEndsAt = null;
}
function failPersistence(error) {
  persistenceError = '成绩保存失败，牌桌已暂停，请检查服务日志后重新启动';
  clearActionTimer();
  clearTimeout(startTimer); startTimer = null; startAt = null;
  console.error(error); log(persistenceError); broadcastAll();
}
function applyLoans() {
  if (!cash || isPlaying()) return true;
  try {
    for (const q of cash.apply(roomMembers().map(p => p.name))) log(q.status === 'completed' ? q.lender + ' 借给 ' + q.borrower + ' ' + q.amount + ' 分，已到账' : '借分取消：' + q.reason);
    for (const p of seatedPlayers()) p.chips = cash.balance(p.name);
    return true;
  } catch (error) { failPersistence(error); return false; }
}
function resetEmptyRoom() {
  if (kind === 'legacy' || roomMembers().length || isPlaying()) return;
  cash?.end(); tournament = null; phase = 'waiting'; handParticipants = []; board = []; pot = 0; currentBet = 0;
  revealedHands = []; voluntaryReveals.clear(); winnerDetails = []; handActions = []; actorSeat = null; clearActionTimer();
  clearTimeout(startTimer); startTimer = null; startAt = null;
}
function saveTournaments() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = path.join(DATA_DIR, '.tournaments-' + process.pid + '-' + crypto.randomUUID() + '.tmp');
  try { fs.writeFileSync(temp, JSON.stringify(tournaments, null, 2), 'utf8'); fs.renameSync(temp, TOURNAMENT_FILE); }
  catch (error) { try { fs.unlinkSync(temp); } catch {} throw error; }
}
function roomMembers() { return [...players.values(), ...spectators.values()]; }
function cancelModeVote() {
  if (modeVote) { modeVote = null; log('房间成员变化，模式投票已取消，请重新发起'); }
}
function isContender(p) { return !tournament || (tournament.status === 'running' && tournament.players.some(r => r.name === p.name && r.rank === null) && p.chips > 0); }
function updateTournament(entries) {
  if (!tournament || tournament.status !== 'running') return;
  settleTournament(tournament, entries, Date.now());
  saveTournaments();
}
function tournamentState() {
  if (!tournament) return null;
  const target = blindAt(Date.now() - tournament.startedAt, TOURNAMENT_BLIND_MS);
  const nextBlindAt = tournament.status === 'running' && target.level < SMALL_BLINDS.length ? tournament.startedAt + target.level * TOURNAMENT_BLIND_MS : null;
  return { id: tournament.id, startedAt: tournament.startedAt, status: tournament.status, players: tournament.players,
    level: blindLevel, target, nextBlindAt, intervalMs: TOURNAMENT_BLIND_MS };
}
function applyModeSwitch() {
  if (!modeVote?.approved || isPlaying() || persistenceError) return false;
  const entering = modeVote.target === 'tournament';
  // 同意切换不等于已经看完结果；入赛必须经过当前日常局的全员续局确认。
  if (entering && phase === 'settlement' && seatedPlayers().some(p => !p.nextConfirmed)) return false;
  if (entering && roomMembers().length < 2) { modeVote = null; return false; }
  clearTimeout(startTimer); startTimer = null; startAt = null; clearActionTimer();
  if (entering) {
    // 投票期间的观战者也属于本次参赛名单；先完成普通局记账，再切换筹码。
    seatSpectators();
    tournament = createTournament(crypto.randomUUID(), seatedPlayers().map(p => p.name), Date.now());
    tournaments.push(tournament); saveTournaments();
  } else {
    closeTournament(tournament, 'aborted'); saveTournaments(); tournament = null;
  }
  modeVote = null; SB = 10; BB = 20; blindLevel = 1;
  handParticipants = []; board = []; pot = 0; currentBet = 0; minRaise = BB;
  lastRaise = null; handActions = []; revealedHands = []; voluntaryReveals.clear(); winnerDetails = []; actorSeat = null; phase = 'waiting';
  for (const p of seatedPlayers()) {
    p.chips = entering ? START_CHIPS : scores.getBalance(p.name, dayKey()); p.balanceDay = dayKey();
    p.inHand = false; p.hole = null; p.bet = 0; p.totalBet = 0; p.refunded = 0;
    p.folded = false; p.allin = false; p.lastAction = null; p.lastRaise = null; p.nextConfirmed = false;
    if (requiresPreparation()) p.ready = false;
    p.isDealer = false; p.isSB = false; p.isBB = false;
    clearTimeout(p.disconnectTimer); clearTimeout(p.idleTimer);
    if (!entering && !p.connected) scheduleDisconnect(p);
  }
  if (!entering) for (const sp of spectators.values()) if (!sp.connected) scheduleDisconnect(sp);
  log(entering ? '锦标赛开始：每人 1000 分，禁止补分，五分钟升盲；比赛成绩独立记录' : '已恢复日常模式及当日筹码');
  tryStart(); broadcastAll(); return true;
}
function handleModeRequest(member, msg) {
  if (!member || persistenceError) return;
  if (msg.type === 'mode-propose') {
    if (modeVote) { actionError(member, '已有模式投票，请先处理当前投票'); return; }
    if (!tournament && roomMembers().length < 2) { actionError(member, '至少两人才能开始锦标赛'); return; }
    modeVote = { id: crypto.randomUUID(), target: tournament ? 'normal' : 'tournament', initiator: member.name,
      voters: roomMembers().map(p => ({ name: p.name, agreed: p === member })), approved: false };
  } else {
    if (!modeVote || modeVote.id !== msg.id || typeof msg.agree !== 'boolean' || modeVote.approved) { actionError(member, '投票已失效'); return; }
    const voter = modeVote.voters.find(v => v.name === member.name);
    if (!voter) return;
    if (!msg.agree) { log(member.name + ' 拒绝切换模式，投票结束'); modeVote = null; broadcastAll(); return; }
    voter.agreed = true;
  }
  modeVote.approved = modeVote.voters.every(v => v.agreed);
  if (modeVote.approved) log(modeVote.target === 'tournament' ? '全员同意进入锦标赛，请看完本局结果并全部点击下一局后进入' : '全员同意切换模式，将在当前牌局结束后生效');
  if (!applyModeSwitch()) broadcastAll();
}
function shuffleDeck() {
  const cards = Array.from({ length: 52 }, (_, index) => index);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}
function nextSeatAmong(candidates, from) {
  for (let offset = 1; offset <= MAX_SEATS; offset++) {
    const seat = (from + offset + MAX_SEATS) % MAX_SEATS;
    if (candidates.some(p => p.seat === seat)) return seat;
  }
  return null;
}
function newPlayer(token, name, ws, seat, balanceDay = dayKey()) {
  return {
    token, name, ws, seat, connected: true, chips: cash ? cash.balance(name) : kind === 'tournament' ? START_CHIPS : scores.getBalance(name, balanceDay), balanceDay,
    inHand: false, bet: 0, totalBet: 0, refunded: 0, folded: false, allin: false, hasActed: false,
    lastAction: null, lastRaise: null,
    actedAtBet: null, hole: null, departed: false, ready: !['cash', 'tournament'].includes(kind), nextConfirmed: false,
    disconnectTimer: null, idleTimer: null, isDealer: false, isSB: false, isBB: false,
  };
}
function refreshDailyBalances(today = dayKey()) {
  if (isPlaying() || tournament || kind === 'cash' || kind === 'tournament') return;
  for (const p of seatedPlayers()) {
    if (p.balanceDay !== today) {
      p.chips = scores.getBalance(p.name, today); p.balanceDay = today; p.allin = false;
      log(`${p.name} 新一天开始，筹码重置为 ${START_CHIPS}`);
    }
  }
}
function seatSpectators(date = dayKey()) {
  if (tournament) return;
  for (const [token, sp] of spectators) {
    if (!sp.connected && !modeVote?.approved) continue;
    const seat = seats.findIndex(value => value === null);
    if (seat === -1) break;
    const p = newPlayer(token, sp.name, sp.ws, seat, date);
    p.connected = sp.connected;
    clearTimeout(sp.idleTimer); clearTimeout(sp.disconnectTimer);
    spectators.delete(token); players.set(token, p); seats[seat] = token;
    send(p.ws, { type: 'joined', token, seat, name: p.name, sb: SB, bb: BB, startChips: START_CHIPS });
    log(`${p.name} 已入座，将参与下一局`);
  }
}
const eligiblePlayers = () => seatedPlayers().filter(p => (p.connected || tournament) && p.chips > 0 && !p.departed && isContender(p));
const requiresPreparation = () => ['cash', 'tournament'].includes(kind);
const preparationPlayers = () => seatedPlayers().filter(p => !p.departed && p.chips > 0 && isContender(p));
const allPrepared = () => preparationPlayers().length >= 2 && preparationPlayers().every(p => p.connected && p.ready);
function tryStart() {
  if (phase !== 'waiting' || persistenceError || (tournament && tournament.status !== 'running')) return;
  const today = dayKey();
  try { seatSpectators(today); refreshDailyBalances(today); }
  catch (error) { failPersistence(error); return; }
  if (!applyLoans()) return;
  if (eligiblePlayers().length < 2 || (requiresPreparation() && !allPrepared())) {
    clearTimeout(startTimer); startTimer = null; startAt = null; return;
  }
  if (startTimer !== null) return;
  startAt = Date.now() + START_DELAY_MS;
  log(requiresPreparation() ? '全员已准备，即将开局' : '玩家已就位，即将自动开局');
  startTimer = setTimeout(() => { startTimer = null; startAt = null; startHand(); }, START_DELAY_MS);
}
function startHand() {
  if (phase === 'waiting' && requiresPreparation() && !allPrepared()) { tryStart(); broadcastAll(); return; }
  if (isPlaying() || persistenceError || (tournament && tournament.status !== 'running')) return;
  if (tournament) { const blind = blindAt(Date.now() - tournament.startedAt, TOURNAMENT_BLIND_MS); SB = blind.sb; BB = blind.bb; blindLevel = blind.level; }
  if (!applyLoans()) return;
  if (kind === 'tournament' && !tournament && eligiblePlayers().length >= 2) {
    tournament = createTournament(crypto.randomUUID(), eligiblePlayers().map(p => p.name), Date.now());
    tournaments.push(tournament); saveTournaments(); SB = 10; BB = 20; blindLevel = 1;
  }
  const openingDay = dayKey();
  clearTimeout(startTimer); startTimer = null; startAt = null;
  try { seatSpectators(openingDay); refreshDailyBalances(openingDay); }
  catch (error) { failPersistence(error); return; }
  const eligible = eligiblePlayers();
  const previousBigBlind = handParticipants.find(p => p.isBB)?.seat;
  for (const p of seatedPlayers()) {
    p.inHand = false; p.hole = null; p.bet = 0; p.totalBet = 0; p.refunded = 0; p.folded = false;
    p.allin = false; p.isDealer = false; p.isSB = false; p.isBB = false;
    p.lastAction = null; p.lastRaise = null; p.nextConfirmed = false;
    if (requiresPreparation()) p.ready = false;
    clearTimeout(p.idleTimer); p.idleTimer = null;
  }
  handParticipants = [];
  board = []; pot = 0; currentBet = 0; minRaise = BB; lastRaise = null; revealedHands = []; voluntaryReveals.clear(); winnerDetails = [];
  handActions = [];
  if (eligible.length < 2) {
    phase = 'waiting'; actorSeat = null; clearActionTimer();
    for (const p of seatedPlayers()) if (!p.connected) scheduleDisconnect(p);
    for (const p of seatedPlayers()) startIdleTimer(p);
    log('等待至少两位有筹码的在线玩家，入座或补分后自动开局');
    broadcastAll(); return;
  }
  handDay = openingDay; handId = crypto.randomUUID(); handNo++; phase = 'preflop';
  for (const p of seatedPlayers()) if (!p.connected) scheduleDisconnect(p);
  deck = shuffleDeck(); logLines = []; handParticipants = eligible;
  dealerSeat = nextSeatAmong(eligible, dealerSeat);
  // On transition to heads-up, the previous BB becomes the button/SB when
  // still eligible, so that player does not pay the big blind twice in a row.
  if (eligible.length === 2 && eligible.some(p => p.seat === previousBigBlind)) dealerSeat = previousBigBlind;
  for (const p of eligible) {
    p.startingChips = p.chips; p.inHand = true; p.hasActed = false; p.actedAtBet = null; p.hole = [];
  }
  // Deal one card at a time clockwise, starting left of the button (BB heads-up).
  const dealOrder = [...eligible].sort((a, b) =>
    ((a.seat - dealerSeat + MAX_SEATS - 1) % MAX_SEATS) - ((b.seat - dealerSeat + MAX_SEATS - 1) % MAX_SEATS));
  for (let round = 0; round < 2; round++) for (const p of dealOrder) p.hole.push(deck.pop());
  const sbSeat = eligible.length === 2 ? dealerSeat : nextSeatAmong(eligible, dealerSeat);
  const bbSeat = nextSeatAmong(eligible, sbSeat);
  seatPlayer(dealerSeat).isDealer = true; seatPlayer(sbSeat).isSB = true; seatPlayer(bbSeat).isBB = true;
  postBlind(seatPlayer(sbSeat), SB, 'sb'); postBlind(seatPlayer(bbSeat), BB, 'bb'); currentBet = BB;
  log(`第 ${handNo} 局开始 · 小盲 ${SB} / 大盲 ${BB}`);
  for (const p of handParticipants) send(p.ws, { type: 'hole', cards: p.hole.map(cardStr), handNo });
  clearActionTimer(); actorSeat = null;
  if (DEAL_INTERVAL_MS > 0) {
    const startedAt = Date.now();
    dealing = { startedAt, endsAt: startedAt + (dealOrder.length * 2 - 1) * DEAL_INTERVAL_MS + 380,
      interval: DEAL_INTERVAL_MS, flightMs: 230, seats: dealOrder.map(p => p.seat) };
    dealTimer = setTimeout(() => {
      dealTimer = null; dealing = null;
      if (persistenceError || !isPlaying()) return;
      advanceActor(bbSeat); broadcastAll();
    }, dealing.endsAt - startedAt);
  } else advanceActor(bbSeat);
  broadcastAll();
}
function recordAction(p, action, paid = 0, increment = 0, options = {}) {
  const automatic = options.automatic === true;
  const entry = {
    seq: handActions.length + 1, seat: p.seat, name: p.name, phase, action,
    paid, increment, to: p.bet, allin: !!p.allin, automatic,
  };
  if (automatic && ['timeout', 'leave'].includes(options.reason)) entry.reason = options.reason;
  handActions.push(entry); p.lastAction = entry;
  if (action === 'raise') p.lastRaise = entry;
}
function postBlind(p, amount, action) {
  const pay = Math.min(amount, p.chips);
  p.chips -= pay; p.bet += pay; p.totalBet += pay; p.allin = p.chips === 0;
  recordAction(p, action, pay);
}
function needAction(p) { return p.inHand && !p.departed && !p.folded && !p.allin && (!p.hasActed || p.bet < currentBet); }
function canRaise(p) { return p.actedAtBet === null || currentBet - p.actedAtBet >= minRaise; }
function beginTurn() {
  clearActionTimer();
  const p = seatPlayer(actorSeat);
  if (!p || !needAction(p)) { advanceActor(actorSeat ?? dealerSeat); return; }
  actionEndsAt = Date.now() + ACTION_TIMEOUT_MS;
  actionTimer = setTimeout(() => {
    if (!isPlaying() || actorSeat !== p.seat || seatPlayer(p.seat) !== p) return;
    log(`${p.name} 行动超时，自动${p.bet < currentBet ? '弃牌' : '过牌'}`);
    applyAction(p, p.bet < currentBet ? 'fold' : 'check', undefined, { automatic: true, reason: 'timeout' });
  }, ACTION_TIMEOUT_MS);
}
function advanceActor(from) {
  if (!isPlaying() || dealing) return;
  const live = handParticipants.filter(p => !p.folded);
  if (live.length <= 1) { endBettingRound(); return; }
  const actionable = live.filter(p => !p.allin && !p.departed);
  if (actionable.length <= 1 && (!actionable.length || actionable[0].bet >= Math.max(...live.filter(p => p !== actionable[0]).map(p => p.bet)))) {
    endBettingRound(); return;
  }
  for (let offset = 1; offset <= MAX_SEATS; offset++) {
    const seat = (from + offset + MAX_SEATS) % MAX_SEATS;
    const p = seatPlayer(seat);
    if (p && needAction(p)) { actorSeat = seat; beginTurn(); return; }
  }
  endBettingRound();
}
function collectBets() { for (const p of inHandPlayers()) { pot += p.bet; p.bet = 0; } }
function clearBets() {
  currentBet = 0; minRaise = BB; lastRaise = null;
  for (const p of inHandPlayers()) {
    p.bet = 0; p.hasActed = false; p.actedAtBet = null; p.lastAction = null; p.lastRaise = null;
  }
}
function burnDeal(count) { deck.pop(); for (let i = 0; i < count; i++) board.push(deck.pop()); }
function refundUncalled() {
  const sorted = [...handParticipants].sort((a, b) => b.totalBet - a.totalBet);
  if (!sorted.length) return;
  const excess = sorted[0].totalBet - (sorted[1]?.totalBet || 0);
  if (excess > 0) {
    sorted[0].totalBet -= excess; sorted[0].chips += excess; sorted[0].refunded += excess; pot -= excess;
    log(`${sorted[0].name} 未被跟注的 ${excess} 筹码退回`);
  }
}
function endBettingRound() {
  if (!isPlaying()) return;
  clearActionTimer(); actorSeat = null; collectBets();
  const live = handParticipants.filter(p => !p.folded);
  if (live.length === 0) {
    for (const p of handParticipants) { p.chips += p.totalBet; p.refunded += p.totalBet; p.totalBet = 0; }
    pot = 0; log('本局所有玩家已离桌，下注退回，等待下一局'); finishHand([]); return;
  }
  if (live.length === 1) {
    refundUncalled();
    const winner = live[0]; winner.chips += pot;
    revealedHands = []; voluntaryReveals.clear();
    winnerDetails = [{ name: winner.name, win: pot, reason: 'fold' }];
    log(`${winner.name} 赢得底池 ${pot} 筹码`); finishHand([{ name: winner.name, win: pot }]); return;
  }
  const actionable = live.filter(p => !p.allin && !p.departed);
  if (actionable.length <= 1) {
    while (board.length < 5) burnDeal(board.length === 0 ? 3 : 1);
    showdown(); return;
  }
  if (phase === 'river') { showdown(); return; }
  clearBets();
  if (phase === 'preflop') { burnDeal(3); phase = 'flop'; }
  else if (phase === 'flop') { burnDeal(1); phase = 'turn'; }
  else if (phase === 'turn') { burnDeal(1); phase = 'river'; }
  log(`${{ flop: '翻牌', turn: '转牌', river: '河牌' }[phase]} · ${board.map(cardStr).join(' ')}`);
  advanceActor(dealerSeat); broadcastAll();
}
function actionError(p, msg) { send(p.ws, { type: 'error', code: 'ILLEGAL_ACTION', msg }); }
function applyAction(p, action, amount, options = {}) {
  if (persistenceError) { actionError(p, persistenceError); return; }
  if (dealing) { actionError(p, '正在发牌，请等待发牌结束'); return; }
  if (!isPlaying() || seatPlayer(actorSeat) !== p || !needAction(p)) { actionError(p, '当前未轮到你行动'); return; }
  if (!['fold', 'check', 'call', 'raise'].includes(action)) { actionError(p, '行动无效'); return; }
  if (action === 'check' && p.bet < currentBet) { actionError(p, '需要跟注或弃牌，当前不能过牌'); return; }
  let target;
  if (action === 'raise') {
    if (!Number.isSafeInteger(amount) || amount < 0) { actionError(p, '加注分数必须是非负整数'); return; }
    const maximum = p.bet + p.chips;
    target = Math.min(amount, maximum);
    if (target <= currentBet) {
      if (target !== maximum || maximum <= p.bet) { actionError(p, '加注必须超过当前下注'); return; }
      action = 'call';
    } else {
      if (!canRaise(p)) { actionError(p, '不足额全下未重新开放加注，可跟注或弃牌'); return; }
      if (target - currentBet < minRaise && target !== maximum) { actionError(p, `本次最小加注到 ${currentBet + minRaise}`); return; }
    }
  }
  // 合法性检查通过才停止计时，非法请求不会令行动停滞。
  clearActionTimer();
  const chipsBefore = p.chips;
  const increment = action === 'raise' ? target - currentBet : 0;
  if (action === 'fold') { p.folded = true; log(`${p.name} 弃牌`); }
  else if (action === 'check') log(`${p.name} 过牌`);
  else if (action === 'call') {
    const pay = Math.min(Math.max(0, currentBet - p.bet), p.chips);
    p.chips -= pay; p.bet += pay; p.totalBet += pay; p.allin = p.chips === 0;
    log(`${p.name} ${p.allin ? '全下跟注' : '跟注'} ${pay}`);
  } else {
    const pay = target - p.bet;
    p.chips -= pay; p.bet = target; p.totalBet += pay; p.allin = p.chips === 0;
    if (increment >= minRaise) {
      minRaise = increment;
      for (const q of handParticipants) if (q !== p && !q.folded && !q.allin) { q.hasActed = false; q.actedAtBet = null; }
    }
    currentBet = target;
    lastRaise = { seat: p.seat, name: p.name, phase, increment, to: target, allin: p.allin };
    log(`${p.name} ${p.allin ? '全下加注' : '加注'} +${increment}，加注到 ${target}`);
  }
  recordAction(p, action, chipsBefore - p.chips, increment, options);
  p.hasActed = true; p.actedAtBet = currentBet;
  advanceActor(p.seat); broadcastAll();
}
function showdown() {
  collectBets(); refundUncalled();
  const live = handParticipants.filter(p => !p.folded);
  const hands = new Map(live.map(p => [p, bestHand([...p.hole, ...board])]));
  revealedHands = live.map(p => ({
    name: p.name, cards: p.hole.map(cardStr), desc: hands.get(p).desc,
    bestCards: hands.get(p).cards.map(cardStr), score: hands.get(p).score,
  }));
  const winMap = new Map();
  for (const [index, pool] of buildPots(handParticipants).entries()) {
    const eligible = pool.eligible.length ? pool.eligible : live;
    const poolName = index === 0 ? '主池' : '边池 ' + index;
    let winners = []; let best = -1;
    for (const p of eligible) {
      const value = scoreNum(hands.get(p).score);
      if (value > best) { best = value; winners = [p]; }
      else if (value === best) winners.push(p);
    }
    winners.sort((a, b) => ((a.seat - dealerSeat + MAX_SEATS - 1) % MAX_SEATS) - ((b.seat - dealerSeat + MAX_SEATS - 1) % MAX_SEATS));
    const share = Math.floor(pool.amount / winners.length);
    let remainder = pool.amount % winners.length;
    for (const p of winners) {
      const win = share + (remainder-- > 0 ? 1 : 0);
      p.chips += win;
      const detail = winMap.get(p.name) || {
        name: p.name, win: 0, reason: 'showdown', desc: hands.get(p).desc,
        bestCards: hands.get(p).cards.map(cardStr), poolNames: [],
      };
      detail.win += win; detail.poolNames.push(poolName); winMap.set(p.name, detail);
    }
    log(`${poolName} ${pool.amount} 筹码 → ${winners.map(p => p.name).join('、')}`);
  }
  winnerDetails = [...winMap.values()];
  finishHand(winnerDetails.map(({ name, win }) => ({ name, win })));
}
function recordHistory(results) {
  const rec = {
    id: handId, day: handDay, time: new Date().toISOString(), handNo,
    board: board.map(cardStr), pot, winners: results,
    entries: handParticipants.map(p => ({ name: p.name, change: (results.find(r => r.name === p.name)?.win || 0) - p.totalBet, chipsAfter: p.chips, betTotal: p.totalBet + p.refunded, refund: p.refunded, folded: p.folded, departed: p.departed })),
    revealed: revealedHands, winnerDetails, actions: handActions,
  };
  if (tournament) {
    tournament.hands.push({ ...rec, mode: 'tournament', tournamentId: tournament.id, sb: SB, bb: BB });
    updateTournament(handParticipants.map(p => ({ name: p.name, chips: p.chips, startingChips: p.startingChips, departed: p.departed })));
    return;
  }
  if (cash) { cash.settle(rec); return; }
  scores.recordHand(rec);
  history.push(rec); history = history.slice(-500);
  const temp = path.join(DATA_DIR, `.history-${process.pid}-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, JSON.stringify(history, null, 2), 'utf8'); fs.renameSync(temp, HISTORY_FILE);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* 无临时文件 */ }
    console.error('对局日志写入失败，完整成绩已保存在 scores.json', error); log('对局日志写入失败，完整成绩已保存');
  }
}
function finishHand(results) {
  try { recordHistory(results); }
  catch (error) { failPersistence(error); return; }
  clearActionTimer(); actorSeat = null; phase = 'settlement';
  for (const p of handParticipants) p.inHand = false;
  for (const p of seatedPlayers()) {
    p.nextConfirmed = false;
    if (!tournament && kind !== 'tournament') { clearTimeout(p.disconnectTimer); p.disconnectTimer = null; }
    clearTimeout(p.idleTimer); p.idleTimer = null;
  }
  if (applyModeSwitch()) return;
  log(tournament?.status === 'finished' ? '锦标赛结束，名次已保存。全员投票退出可恢复日常模式' : '本局结算完成，等待每位玩家点击下一局');
  broadcastAll();
  tryNextHand();
}
function tryNextHand() {
  if (phase !== 'settlement' || persistenceError || (tournament && tournament.status !== 'running')) return;
  if (seatedPlayers().some(p => isContender(p) && !p.nextConfirmed)) return;
  if (applyModeSwitch()) return;
  startHand();
}
// Only the owner receives this hint; it is derived from their own hole cards.
const drawCache = new WeakMap();
function drawsFor(p) {
  if (!p.hole || p.folded || !['flop','turn'].includes(phase)) return [];
  const cards=[...p.hole,...board], key=cards.join(',');
  if(drawCache.get(p)?.key!==key) drawCache.set(p,{key,hints:nextCardDraws(p.hole,board)});
  return drawCache.get(p).hints;
}
function bestFor(p) {
  if (!p.hole?.length || p.folded) return null;
  if (board.length >= 3) { const best = bestHand([...p.hole, ...board]); return best.score[0] ? { desc: best.desc, cards: best.cards.map(cardStr) } : null; }
  if (p.hole[0] >> 2 === p.hole[1] >> 2) return { desc: `口袋对子 ${cardStr(p.hole[0]).slice(0, -1)}`, cards: p.hole.map(cardStr) };
  return null;
}
function canRevealOwnCards(p) {
  return !!p && phase === 'settlement' && !p.departed && handParticipants.includes(p) && !!p.hole && !revealedHands.some(row => row.name === p.name);
}
function publicStateFor(viewer) {
  const scoreDate = isPlaying() ? handDay : dayKey();
  const dayScores = scores.getSummary(scoreDate).players;
  const visibleSnapshot = isPlaying() || phase === 'settlement';
  const ps = [];
  for (let seat = 0; seat < MAX_SEATS; seat++) {
    const p = seatPlayer(seat) || (visibleSnapshot && handParticipants.find(q => q.seat === seat));
    if (!p) { ps.push({ seat, empty: true }); continue; }
    let cards = viewer === p && p.hole ? p.hole.map(cardStr) : null;
    if (phase === 'settlement' && p.hole && revealedHands.some(row => row.name === p.name)) cards = p.hole.map(cardStr);
    const shown = voluntaryReveals.get(p.name) || [];
    if (phase === 'settlement' && viewer !== p && shown.length && p.hole) cards = p.hole.map((card, index) => shown.includes(index) ? cardStr(card) : null);
    const daily = dayScores.find(row => row.name === p.name);
    ps.push({
      seat, name: p.name, chips: p.chips, bet: p.bet, totalBet: p.totalBet,
      connected: p.connected, departed: p.departed, folded: p.folded, allin: p.allin,
      lastAction: p.lastAction || null, lastRaise: p.lastRaise || null,
      inHand: p.inHand, isDealer: p.isDealer, isSB: p.isSB, isBB: p.isBB,
      ready: p.ready === true, preparationRequired: requiresPreparation() && phase === 'waiting' && preparationPlayers().includes(p), nextConfirmed: p.nextConfirmed === true,
      nextRequired: phase === 'settlement' && players.get(p.token) === p && !p.departed && isContender(p),
      tournamentRank: tournament?.players.find(r => r.name === p.name)?.rank ?? null,
      cardCount: p.hole ? 2 : 0, cards, isYou: viewer === p, myBest: viewer === p ? bestFor(p) : null, myDraws: viewer === p ? drawsFor(p).map(draw=>draw.name) : [], myDrawDetails: viewer === p ? drawsFor(p) : [],
      shownCardIndices: shown, canShowCards: viewer === p && canRevealOwnCards(p),
      canRebuy: !cash && kind !== 'tournament' && !tournament && !p.departed && p.chips === 0 && !p.inHand && !persistenceError,
      canRaise: p.inHand && canRaise(p), daily: { net: daily?.net || 0, rebuyCount: daily?.rebuyCount || 0, rebuyTotal: daily?.rebuyTotal || 0, hands: daily?.hands || 0 },
    });
  }
  return {
    type: 'state', room: kind === 'legacy' ? null : kind, mode: kind === 'cash' ? 'cash' : tournament || kind === 'tournament' ? 'tournament' : 'normal', cash: cash ? { id: cash.state()?.id, total: 50000 * ALLOWED_NAMES.length, requests: cash.state()?.requests.slice(-50) || [], balances: cash.state()?.balances || {} } : null, tournament: tournamentState(), modeVote, phase, handNo, board: board.map(cardStr), pot, currentBet, minRaise, lastRaise, actions: handActions,
    sb: SB, bb: BB, toAct: actorSeat, players: ps, startChips: START_CHIPS,
    log: logLines.slice(-30), voluntaryReveals: phase === 'settlement' ? handParticipants.filter(p => voluntaryReveals.has(p.name)).map(p => ({name:p.name, cards:p.hole.map((card,index) => voluntaryReveals.get(p.name).includes(index) ? cardStr(card) : null)})) : [], revealed: revealedHands, winnerDetails, serverTime: Date.now(),
    startAt, nextHandAt, actionEndsAt, actionTimeoutMs: ACTION_TIMEOUT_MS, dealing, scoreDate, persistenceError,
    chat: chatMessages,
    spectators: [...spectators.values()].map(p => ({ name: p.name, connected: p.connected })),
  };
}
function broadcastAll() {
  for (const p of players.values()) if (p.connected) send(p.ws, publicStateFor(p));
  for (const p of spectators.values()) if (p.connected) send(p.ws, publicStateFor(null));
  broadcastLobby();
}
function broadcastLobby() {
  const msg = { type: 'lobby', taken: seatedPlayers().map(p => p.name), spectating: [...spectators.values()].map(p => p.name), phase, seated: players.size };
  for (const client of wss.clients) send(client, msg);
  onChange();
}
function startIdleTimer(p) {
  if (tournament || cash) return;
  clearTimeout(p.idleTimer); p.idleTimer = null;
  if (phase === 'waiting' && p.chips === 0) {
    p.idleTimer = setTimeout(() => {
      if (players.get(p.token) === p && phase === 'waiting' && p.chips === 0) removePlayer(p.token, '长时间未补分，已离开牌桌');
    }, IDLE_KICK_MS);
  }
}
function removePlayer(token, reason) {
  const leaving = players.get(token) || spectators.get(token);
  if (leaving && cash) cash.cancel(leaving.name);
  if (players.has(token) || spectators.has(token)) cancelModeVote();
  const queued = spectators.get(token);
  if (queued) {
    clearTimeout(queued.disconnectTimer); clearTimeout(queued.idleTimer); spectators.delete(token);
    onPlayerRemoved(token);
    send(queued.ws, { type: 'kicked', reason }); resetEmptyRoom(); broadcastAll(); return;
  }
  const p = players.get(token);
  if (!p) return;
  clearTimeout(p.disconnectTimer); clearTimeout(p.idleTimer);
  const wasActor = actorSeat === p.seat;
  if (isPlaying() && handParticipants.includes(p) && !p.allin && !p.folded) {
    p.folded = true;
    recordAction(p, 'fold', 0, 0, { automatic: true, reason: 'leave' });
  }
  p.departed = true; p.connected = false; send(p.ws, { type: 'kicked', reason }); p.ws = null;
  seats[p.seat] = null; players.delete(token);
  onPlayerRemoved(token);
  if (tournament && !isPlaying()) updateTournament([{ name: p.name, chips: p.chips, startingChips: p.chips, departed: true }]);
  else if (tournament) { const row = tournament.players.find(r => r.name === p.name); if (row && row.rank === null) row.status = 'withdrawn'; saveTournaments(); }
  log(`${p.name} ${reason}`);
  if (isPlaying()) {
    if (handParticipants.filter(q => !q.folded).length <= 1 || wasActor || !handParticipants.some(needAction)) {
      clearActionTimer(); advanceActor(p.seat);
    }
  } else if (phase === 'waiting') tryStart();
  else if (phase === 'settlement') tryNextHand();
  resetEmptyRoom(); broadcastAll();
}

function scheduleDisconnect(p) {
  const tournamentRoom = !!tournament || kind === 'tournament';
  // Keep the original deadline when a hand starts or ends while disconnected.
  if (tournamentRoom && p.disconnectTimer) return;
  clearTimeout(p.disconnectTimer); p.disconnectTimer = null;
  if (!tournamentRoom && phase === 'settlement' && players.get(p.token) === p) return;
  p.disconnectTimer = setTimeout(() => {
    p.disconnectTimer = null;
    if (p.connected) return;
    if (!tournamentRoom && phase === 'settlement' && players.get(p.token) === p) return;
    removePlayer(p.token, '断线超时，已离开牌桌');
  }, tournamentRoom ? TOURNAMENT_DISCONNECT_KICK_MS : DISCONNECT_KICK_MS);
}

function publicHistoryRecord(record) {
  // Only complete, explicit fold flags prove an uncontested ending. Leave
  // incomplete legacy outcomes intact instead of guessing how they finished.
  if (!Array.isArray(record.entries) || !record.entries.length ||
      !record.entries.every(entry => typeof entry.folded === 'boolean') ||
      record.entries.filter(entry => !entry.folded).length > 1) return record;
  const visible = { ...record, revealed: [] };
  if (Array.isArray(record.winnerDetails)) {
    visible.winnerDetails = record.winnerDetails.map(({ name, win }) => ({ name, win, reason: 'fold' }));
  }
  return visible;
}

const server = new EventEmitter();
const handleHttp = (req, res) => {
  const url = new URL(req.url, 'http://room');
  if (url.pathname === '/api/cash') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(cash ? cash.history().map(r => ({ ...r, hands: r.hands.map(publicHistoryRecord) })) : [])); return; }
  if (url.pathname === '/api/tournaments') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(tournaments.slice().reverse().map(t => ({ ...t, hands: t.hands.map(publicHistoryRecord) })))); return;
  }
  if (url.pathname === '/api/history') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(history.slice().reverse().map(publicHistoryRecord))); return;
  }
  if (url.pathname === '/api/scores') {
    try {
      const summary = scores.getSummary(url.searchParams.get('date') || dayKey());
      summary.events = summary.events.map(publicHistoryRecord);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(summary));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: error.message }));
    }
    return;
  }
  let requested;
  try { requested = decodeURIComponent(url.pathname); }
  catch { res.writeHead(400); res.end('Invalid path'); return; }
  const publicRoot = path.join(__dirname, 'public');
  const file = path.resolve(publicRoot, '.' + (requested === '/' ? '/index.html' : requested));
  const relativePublic = path.relative(publicRoot, file).replaceAll('\\', '/').toLowerCase();
  if (/^(library\/|models\/tigerfish\/|asset-library\.|tigerfish\.|fish-3d\.|fish-model\.|fish-bandages\.)/.test(relativePublic)) {
    res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('预览已关闭，请从大厅进入正式鱼缸。'); return;
  }
  if (!file.startsWith(publicRoot + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('Not Found'); return;
  }
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  if (file === path.join(publicRoot, 'index.html')) {
    res.end(fs.readFileSync(file, 'utf8').replaceAll('{{APP_VERSION}}', APP_VERSION)); return;
  }
  fs.createReadStream(file).pipe(res);
};
const wss = new EventEmitter(); wss.clients = new Set();
wss.on('connection', ws => {
  let token = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  broadcastLobby();
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); }
    catch { send(ws, { type: 'error', msg: '消息格式无效' }); return; }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    const p = token ? players.get(token) : null;
    const sp = token ? spectators.get(token) : null;
    if ((p || sp) && (p || sp).ws !== ws) { send(ws, { type: 'error', code: 'SESSION_EXPIRED', msg: '会话已在其他连接恢复' }); return; }
    try {
      switch (msg.type) {
        case 'join': {
          if (p || sp) { send(ws, { type: 'error', msg: '当前连接已加入牌桌' }); return; }
          if (String(msg.password || '') !== ROOM_PASSWORD) { send(ws, { type: 'error', msg: '房间口令错误' }); return; }
          const name = String(msg.name || '').trim();
          if (!ALLOWED_NAMES.includes(name)) { send(ws, { type: 'error', msg: '请选择有效角色' }); return; }
          if ([...players.values(), ...spectators.values()].some(q => q.name === name)) { send(ws, { type: 'error', msg: `${name} 已在牌桌或等待队列中` }); return; }
          const nextToken = crypto.randomBytes(16).toString('hex');
          cancelModeVote();
          if (phase === 'waiting' && !tournament) {
            const seat = seats.findIndex(value => value === null);
            if (seat === -1) { send(ws, { type: 'error', msg: '牌桌已满' }); return; }
            const q = newPlayer(nextToken, name, ws, seat);
            token = nextToken; players.set(token, q); seats[seat] = token;
            send(ws, { type: 'joined', token, seat, name, sb: SB, bb: BB, startChips: START_CHIPS });
            log(`${name} 入座`); startIdleTimer(q); tryStart();
          } else {
            token = nextToken;
            const queued = { token, name, ws, connected: true, disconnectTimer: null, idleTimer: null };
            spectators.set(token, queued);
            if (!tournament) queued.idleTimer = setTimeout(() => removePlayer(nextToken, '等待下一局超时，已离开队列'), IDLE_KICK_MS);
            send(ws, { type: 'spectating', token, name }); log(tournament ? `${name} 正在观战锦标赛` : `${name} 加入队列，下一局自动入座`);
          }
          broadcastAll(); break;
        }
        case 'rejoin': {
          if (p || sp) { send(ws, { type: 'error', msg: '当前连接已有会话' }); return; }
          const recoveredToken = String(msg.token || '');
          const q = players.get(recoveredToken) || spectators.get(recoveredToken);
          if (!q) { send(ws, { type: 'error', code: 'SESSION_EXPIRED', msg: '会话已失效，请重新选择角色' }); return; }
          const previous = q.ws;
          token = recoveredToken; q.ws = ws; q.connected = true;
          clearTimeout(q.disconnectTimer); q.disconnectTimer = null;
          if (previous && previous !== ws) {
            send(previous, { type: 'kicked', code: 'SESSION_REPLACED', reason: '角色已在另一个页面恢复，此页面已返回入口' });
            previous.close();
          }
          if (spectators.has(token)) send(ws, { type: 'spectating', token, name: q.name });
          else {
            send(ws, { type: 'joined', token, seat: q.seat, name: q.name, sb: SB, bb: BB, startChips: START_CHIPS });
            if (q.hole) send(ws, { type: 'hole', cards: q.hole.map(cardStr), handNo }); startIdleTimer(q);
          }
          log(`${q.name} 已恢复连接`); tryStart(); broadcastAll(); break;
        }
        case 'borrow-request':
        case 'borrow-decide': {
          const member = p || sp;
          if (!cash || !member || persistenceError) { send(ws, { type: 'error', msg: '仅五万分牌桌可借分' }); break; }
          try {
            if (msg.type === 'borrow-request') cash.request(member.name, String(msg.lender || ''), msg.amount, roomMembers().map(q => q.name));
            else cash.decide(member.name, msg.id, msg.agree);
          } catch (error) { if (error.code) failPersistence(error); else send(ws, { type: 'error', msg: error.message }); break; }
          if (phase === 'waiting') tryStart(); broadcastAll(); break;
        }
        case 'mode-propose':
        case 'mode-vote':
          if (kind !== 'legacy') { send(ws, { type: 'error', msg: '请返回大厅选择其他模式' }); break; }
          handleModeRequest(p || sp, msg); break;
        case 'chat': {
          const member=p||sp;
          if(!member || member.departed) break;
          const text=typeof msg.text==='string' ? msg.text.trim().replace(/[\u0000-\u001f\u007f]/g,' ') : '';
          if(!text || text.length>120) { send(ws,{type:'error',msg:'聊天内容请控制在 1–120 个字'}); break; }
          if(member.lastChatAt && Date.now()-member.lastChatAt<1000) { send(ws,{type:'error',msg:'发送太快，请稍后再试'}); break; }
          member.lastChatAt=Date.now();
          chatMessages.push({id:++chatSeq,name:member.name,text,time:member.lastChatAt});
          if(chatMessages.length>80) chatMessages.shift();
          broadcastAll(); break;
        }
        case 'act':
          if (!p) { send(ws, { type: 'error', msg: '等待入座后才能行动' }); return; }
          applyAction(p, String(msg.action || ''), msg.amount); break;
        case 'show-cards': {
          if (!canRevealOwnCards(p) || msg.handNo !== handNo || (msg.index !== 0 && msg.index !== 1)) {
            send(ws, { type: 'error', msg: '仅可在本局结算时选择亮出自己尚未公开的手牌' }); break;
          }
          const previous = voluntaryReveals.get(p.name) || [];
          const shown = previous.includes(msg.index) ? previous.filter(i => i !== msg.index) : [...previous, msg.index].sort();
          if (shown.length) voluntaryReveals.set(p.name, shown); else voluntaryReveals.delete(p.name);
          log(`${p.name} ${shown.includes(msg.index) ? '亮出' : '收起'}第 ${msg.index + 1} 张手牌`); broadcastAll();
          break;
        }
        case 'rebuy': {
          if (tournament || kind === 'tournament' || cash) { send(ws, { type: 'error', msg: cash ? '五万分模式不能补分，可向其他玩家申请借分' : '锦标赛禁止补分，出局后只能观战' }); return; }
          if (!p || p.departed) { send(ws, { type: 'error', msg: '请先入座' }); return; }
          if (persistenceError) { actionError(p, persistenceError); return; }
          if (p.inHand) { actionError(p, '本局结算后才能补分'); return; }
          const rebuyDay = dayKey();
          refreshDailyBalances(rebuyDay);
          // 未参加本手的归零玩家可以随时补分，不影响当前参与者。
          if (p.balanceDay !== rebuyDay) {
            p.chips = scores.getBalance(p.name, rebuyDay); p.balanceDay = rebuyDay; p.allin = false;
          }
          if (p.chips !== 0) { actionError(p, '仅筹码归零时可补分'); broadcastAll(); return; }
          p.chips = scores.rebuy(p.name, rebuyDay); p.balanceDay = rebuyDay; p.allin = false;
          clearTimeout(p.idleTimer); p.idleTimer = null;
          log(`${p.name} 补充 ${START_CHIPS} 分，已记入当日成绩`); tryStart(); broadcastAll(); break;
        }
        case 'next':
          if (!p || !isContender(p) || phase !== 'settlement' || msg.handNo !== handNo || persistenceError) {
            send(ws, { type: 'error', msg: '请在当前局结算后确认下一局' }); break;
          }
          if (!p.nextConfirmed) { p.nextConfirmed = true; log(`${p.name} 已确认下一局`); }
          tryNextHand(); broadcastAll(); break;
        case 'ready':
          if (requiresPreparation()) {
            if (!p || phase !== 'waiting' || msg.handNo !== handNo || !preparationPlayers().includes(p)) { send(ws, {type:'error', msg:'请在等待开局时准备'}); break; }
            p.ready = true;
          }
          if (p) { tryStart(); broadcastAll(); } break;
        case 'leave':
          if (token) removePlayer(token, '离开了牌桌'); token = null; break;
      }
    } catch (error) { failPersistence(error); }
  });
  ws.on('error', () => { /* close 事件统一处理会话和计时 */ });
  ws.on('close', () => {
    if (!token) return;
    const q = players.get(token) || spectators.get(token);
    if (!q || q.ws !== ws) return;
    q.connected = false; if (requiresPreparation() && phase === 'waiting') q.ready = false; scheduleDisconnect(q);
    log(`${q.name} 连接中断，正在等待重连`); tryStart(); broadcastAll();
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 30000);
heartbeat.unref();
// 午夜不打断当前手牌；等待期和结算后的新局才刷新桌上分数。
const dayTimer = setInterval(() => {
  if (tournament) { broadcastAll(); return; }
  if (phase === 'waiting' && !persistenceError && seatedPlayers().some(p => p.balanceDay !== dayKey())) {
    tryStart(); broadcastAll();
  }
}, 1000);
dayTimer.unref();
server.on('close', () => {
  clearInterval(heartbeat); clearInterval(dayTimer); clearActionTimer();
  clearTimeout(dealTimer); dealing = null;
  clearTimeout(startTimer);
  for (const p of [...players.values(), ...spectators.values()]) { clearTimeout(p.disconnectTimer); clearTimeout(p.idleTimer); }
});
return {
  scoreStore: scores,
  pendingScoreDay() { return isPlaying() ? handDay : null; },
  tournamentResults() { return tournaments.map(t => ({ id: t.id, status: t.status, players: t.players.map(p => ({ name: p.name, rank: p.rank })) })); },
  connect(ws) { wss.clients.add(ws); ws.once('close', () => wss.clients.delete(ws)); wss.emit('connection', ws); },
  handleHttp,
  summary() { return { id: kind, phase, count: roomMembers().length, names: roomMembers().map(p => p.name), tournamentStatus: tournament?.status || null }; },
  close() { server.emit('close'); },
};
};
