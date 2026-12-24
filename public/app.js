/* Game decisions stay on the server. This client renders scores and sends intent. */
'use strict';
const $ = id => document.getElementById(id);
const NAMES = ['大橙子', '力文', '飞哥', '王总', '宝哥'];
const INITIALS = { 大橙子: '橙', 力文: '力', 飞哥: '飞', 王总: '王', 宝哥: '宝' };
const PHASE_NAMES = { waiting: '等待入座', preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌', settlement: '本局结算' };
const CARD_ASSET_VERSION = encodeURIComponent(document.documentElement.dataset.version || 'local');
const CARD_SUITS = {
  '♣': { code: 'C', path: 'M12 2a4 4 0 0 0-3.7 5.5A4.8 4.8 0 1 0 9.5 16c-.1 2-1 3.4-2.5 5h10c-1.5-1.6-2.4-3-2.5-5a4.8 4.8 0 1 0 1.2-8.5A4 4 0 0 0 12 2Z' },
  '♦': { code: 'D', path: 'M12 2 22 12 12 22 2 12Z' },
  '♥': { code: 'H', path: 'M12 21C9 18.6 2 13.2 2 7.7A5.2 5.2 0 0 1 12 5.6a5.2 5.2 0 0 1 10 2.1C22 13.2 15 18.6 12 21Z' },
  '♠': { code: 'S', path: 'M12 2C9 6.5 2 10.2 2 15a5 5 0 0 0 8 4c-.2 1.1-1.1 2.1-2 3h8c-.9-.9-1.8-1.9-2-3a5 5 0 0 0 8-4C22 10.2 15 6.5 12 2Z' }
};
let ws = null;
let token = localStorage.getItem('poker_token') || null;
let state = null;
let mySeat = null;
let myName = '';
let spectating = false;
let chosenName = null;
let lobby = { taken: [], spectating: [] };
let reconnectTimer = null;
let reconnectAttempt = 0;
let intentionalLeave = false;
let joining = false;
let awaitingRejoin = Boolean(token);
let actionPending = false;
let allInIntent = null;
let rebuyPending = false;
let nextPending = false;
let raiseKey = '';
let foldArmTimer = null;
function disarmFold() { clearTimeout(foldArmTimer); $('a-fold').classList.remove('armed'); $('a-fold').textContent = '弃牌'; }
let serverOffset = 0;
let toastTimer = null;
let leaveArmTimer = null;
let lastRevealKey = '';
let scoreData = null;
let scoreRequest = 0;
let historyReturnFocus = null;
const MOBILE_PAGES = [{ id: 'game', label: '牌局', hint: '牌桌与操作' }, { id: 'scores', label: '成绩', hint: '我的信息与今日成绩' }, { id: 'activity', label: '动态', hint: '好友与牌桌消息' }];
let mobilePage = 0;
let lastPersonalTurn = null;
let audioBaseline = false;
let animationBaseline = true;
let scrollHandNo = null;
let scrolledResultKey = null;
let betHandNo = null;
let betPhase = null;
const historyActionOpen = new Set();
const boardSlots = [];
const seatNodes = new Map();
const markupKeys = new WeakMap();

// Keep existing card nodes during unrelated state updates and running animations.
function patchHTML(element, key, html = key) {
  if (markupKeys.get(element) === key) return;
  element.innerHTML = html;
  markupKeys.set(element, key);
}
function renderCardGroup(element, cards = [], small = false, hiddenCount = 0) {
  const key = hiddenCount ? `hidden:${hiddenCount}` : `cards:${small}:${cards.join('|')}`;
  patchHTML(element, key, hiddenCount ? renderHiddenCards(hiddenCount) : renderCards(cards, small));
}
function getAnimationPlan(previous, next) {
  if (animationBaseline || !previous) { animationBaseline = false; return { hand: false, board: [] }; }
  const newHand = next.handNo !== previous.handNo;
  const hand = newHand && next.handNo > 0 && ['preflop', 'flop', 'turn', 'river'].includes(next.phase);
  const oldBoard = newHand ? [] : previous.board;
  return { hand, board: next.board.map((card, i) => oldBoard[i] === card ? -1 : i).filter(i => i >= 0) };
}
function animateCard(card, event, order) {
  if (!card || card.dataset.dealEvent === event || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  card.dataset.dealEvent = event;
  card.dataset.dealCount = String(Number(card.dataset.dealCount || 0) + 1);
  const baseTransform = window.getComputedStyle?.(card).transform || 'none';
  if(card.animate && window.innerWidth>960 && event.startsWith('board:')){
    card.animate([{opacity:0,transform:'perspective(600px) rotateY(-88deg) translateY(-6px)'},{opacity:1,transform:'perspective(600px) rotateY(0deg) translateY(0)'}],{duration:430,delay:order*95,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});
  } else if (card.animate) {
    card.animate([{ opacity: 0, transform: `translateY(-18px) rotate(-9deg) scale(.92)${baseTransform === 'none' ? '' : ' ' + baseTransform}` }, { opacity: 1, transform: baseTransform }], { duration: 420, delay: order * 65, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' });
  } else {
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = `dealEnter 420ms ease ${order * 65}ms backwards`;
  }
}
function animateNewCards(plan) {
  if (plan.hand && !state.dealing) {
    let order = 0;
    const dealer = state.players.find(player => player.isDealer)?.seat;
    const dealOrder = [...state.players];
    if (Number.isInteger(dealer)) dealOrder.sort((a, b) => ((a.seat - dealer + 5) % 6) - ((b.seat - dealer + 5) % 6));
    for (let cardIndex = 0; cardIndex < 2; cardIndex++) {
      for (const player of dealOrder) {
        if (player.empty || !player.cardCount) continue;
        const group = player.isYou ? $('my-cards') : seatNodes.get(player.seat)?.cards;
        const card = group?.querySelectorAll('.pcard')[cardIndex];
        if (card) animateCard(card, `hand:${state.handNo}:seat:${player.seat}:card:${cardIndex}`, order++);
      }
    }
  }
  plan.board.forEach((index, order) => animateCard(boardSlots[index]?.querySelectorAll('.pcard')[0], `board:${state.handNo}:${index}:${state.board[index]}`, order));
}

function setInfoPanel(open,restoreFocus=false) {
  const visible=Boolean(open && window.innerWidth>960);
  $('app').classList.toggle('info-open',visible);
  $('h-info').setAttribute('aria-expanded',String(visible));
  $('h-info').textContent=visible?'收起信息':'信息';
  if(restoreFocus && window.innerWidth>960)$('h-info').focus();
}
$('h-info').onclick=()=>setInfoPanel(!$('app').classList.contains('info-open'));
$('info-close').onclick=()=>setInfoPanel(false,true);
document.addEventListener?.('keydown',event=>{if(event.key==='Escape' && $('app').classList.contains('info-open'))setInfoPanel(false,true);});
window.addEventListener('resize',()=>{if(window.innerWidth<=960)setInfoPanel(false);});
function unlockAudio() { window.PokerAudio?.unlock(); }
function playAudio(kind) { window.PokerAudio?.play(kind); }
function updateSoundButton() {
  const enabled = window.PokerAudio?.enabled !== false;
  $('h-sound').textContent = enabled ? '音效开启' : '音效关闭';
  $('h-sound').setAttribute('aria-pressed', String(!enabled));
  $('h-sound').setAttribute('aria-label', enabled ? '音效开启，点击静音' : '音效关闭，点击开启');
}
function syncViewport() {
  const viewport = window.visualViewport;
  // Pinch zoom should enlarge the existing interface rather than relayout a smaller one.
  if (viewport && Math.abs((viewport.scale || 1) - 1) > .01) return;
  const height = viewport?.height || window.innerHeight;
  if (!Number.isFinite(height) || height <= 0) return;
  document.documentElement.style.setProperty('--viewport-height', `${height}px`);
  document.documentElement.style.setProperty('--viewport-top', `${Math.max(0, viewport?.offsetTop || 0)}px`);
  $('app').classList.toggle('compact-game', window.innerWidth >= 480 && window.innerWidth <= 960 && height <= 500);
  syncGameScroll();
}
window.addEventListener('resize', syncViewport);
window.addEventListener('orientationchange', syncViewport);
window.visualViewport?.addEventListener('resize', syncViewport);
window.visualViewport?.addEventListener('scroll', syncViewport);
syncViewport();
function setMobilePage(index) {
  mobilePage = (index + MOBILE_PAGES.length) % MOBILE_PAGES.length;
  const page = MOBILE_PAGES[mobilePage];
  $('app').dataset.page = page.id;
  $('page-label').textContent = page.label;
  $('page-position').textContent = `${mobilePage + 1} / ${MOBILE_PAGES.length}`;
  $('page-status').textContent = page.hint;
  $('page-dots').innerHTML = MOBILE_PAGES.map((p, i) => `<i class="${i === mobilePage ? 'selected' : ''}"></i>`).join('');
  $('page-prev').setAttribute('aria-label', '上一页：' + MOBILE_PAGES[(mobilePage + 2) % 3].label);
  $('page-next').setAttribute('aria-label', '下一页：' + MOBILE_PAGES[(mobilePage + 1) % 3].label);
  syncGameScroll();
}
function syncGameScroll() {
  if (!state || $('app').classList.contains('hidden')) return;
  $('game-scroll').scrollTop = 0;
}
function changeMobilePage(direction) { unlockAudio(); setMobilePage(mobilePage + direction); playAudio('check'); }
$('page-prev').onclick = () => changeMobilePage(-1);
$('page-next').onclick = () => changeMobilePage(1);
$('h-sound').onclick = () => { window.PokerAudio?.toggle(); unlockAudio(); updateSoundButton(); };
document.addEventListener?.('pointerdown', unlockAudio, { passive: true });

function playStateSounds(previous, next) {
  // The first snapshot is a baseline, including spectators joining mid-hand.
  if (audioBaseline || !previous) { audioBaseline = false; return; }
  const active = ['preflop', 'flop', 'turn', 'river'].includes(next.phase);
  if (active && next.handNo > 0 && previous?.handNo !== next.handNo) playAudio('deal');
  const me = next.players.find(p => p.seat === mySeat && !p.empty);
  const wasMe = previous?.players.find(p => p.seat === mySeat && !p.empty);
  const nowMyTurn = active && next.toAct === mySeat && me?.inHand && !me.folded && !me.allin;
  const wasMyTurn = previous?.toAct === mySeat && wasMe?.inHand && !wasMe.folded && !wasMe.allin;
  if (nowMyTurn && (!wasMyTurn || previous?.handNo !== next.handNo)) playAudio('turn');
  if (next.phase === 'settlement' && (previous?.phase !== 'settlement' || previous?.handNo !== next.handNo)) playAudio('win');
}
function playLogSound(text) {
  if (!NAMES.some(name => String(text).startsWith(name + ' '))) return;
  if (/弃牌$/.test(text)) playAudio('fold');
  else if (/过牌$/.test(text)) playAudio('check');
  else if (/ (?:全下跟注|跟注|全下到|加注到) \d+$/.test(text) || / (?:全下加注|加注) \+\d+，(?:全下到|加注到) \d+$/.test(text)) { if (!window.PokerTableEffects) playAudio('chips'); }
  else if (/ 补充 \d+ 分，已记入当日成绩$/.test(text)) playAudio('rebuy');
}

function esc(value) { return String(value ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c])); }
function number(value) { return Number(value || 0).toLocaleString('zh-CN'); }
function signed(value) { return (Number(value) > 0 ? '+' : '') + number(value); }
function beijingDate() { return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10); }
function showToast(text) {
  clearTimeout(toastTimer); $('toast').textContent = text; $('toast').classList.remove('hidden');
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 4500);
}
function setConnection(text, status) {
  $('connection').textContent = text; $('connection').className = 'connection ' + status;
  for (const id of ['gate-connection', 'hall-connection']) {
    $(id).textContent = text;
    $(id).classList.toggle('online', status === 'online');
  }
  updateJoinBtn();
  $('enter-aquarium').disabled = !connected(); window.PokerAquarium?.connection(connected());
  for (const room of ['normal','tournament','cash']) $('enter-' + room).disabled = !connected();
}
function connected() { return Boolean(ws && ws.readyState === 1 && !awaitingRejoin); }
function send(payload) {
  if (!connected()) { showToast('连接正在恢复，请稍候再操作。'); return false; }
  try { ws.send(JSON.stringify(payload)); return true; } catch { showToast('发送失败，正在恢复连接。'); return false; }
}
function connect() {
  clearTimeout(reconnectTimer); reconnectTimer = null;
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws = socket; setConnection(reconnectAttempt ? '正在重连…' : '正在连接…', 'connecting');
  socket.onopen = () => {
    if (socket !== ws) return;
    reconnectAttempt = 0; awaitingRejoin = Boolean(token);
    if (awaitingRejoin) { animationBaseline = true; scrolledResultKey = null; }
    setConnection(token ? '正在恢复座位…' : '已连接', token ? 'connecting' : 'online');
    if (token) socket.send(JSON.stringify({ type: 'rejoin', token }));
    if (state) render();
  };
  socket.onmessage = event => {
    if (socket !== ws) return;
    let message; try { message = JSON.parse(event.data); } catch { return; }
    switch (message.type) {
      case 'lobby': renderLobby(message); renderHall(message.rooms || []); break;
      case 'hall': enterHall(message); break;
      case 'aquarium-enter':
        enterHall(message); $('hall').classList.add('hidden');window.PokerAquarium?.enter(message.name,send);window.PokerAquarium?.connection(connected());break;
      case 'aquarium-state': window.PokerAquarium?.update(message);break;
      case 'logged-out': resetSession(); break;
      case 'joined':
      case 'spectating':
        window.PokerTableEffects?.reset();
        audioBaseline = awaitingRejoin;
        token = message.token; localStorage.setItem('poker_token', token);
        myName = message.name || chosenName || myName; spectating = message.type === 'spectating';
        mySeat = spectating ? null : message.seat;
        joining = awaitingRejoin = intentionalLeave = false; actionPending = rebuyPending = false;
        $('gate').classList.add('hidden'); $('hall').classList.add('hidden'); $('app').classList.remove('hidden');
        $('spec-banner').classList.toggle('hidden', !spectating); $('g-err').textContent = '';
        setConnection('已连接', 'online'); if (state) render(); break;
      case 'state':
        {
        const previousState = state;
        const animations = getAnimationPlan(state, message);
        playStateSounds(state, message);
        state = message; actionPending = rebuyPending = nextPending = false;
        if (Number.isFinite(message.serverTime)) serverOffset = message.serverTime - Date.now();
        render(); window.fitPokerTable?.(); window.PokerChat?.update(message);
        if (window.PokerTableEffects) window.PokerTableEffects.update(previousState, message, () => animateNewCards(animations));
        else animateNewCards(animations);
        syncGameScroll(); break;
        }
      case 'hole': break; // The state snapshot owns card rendering and the synchronized deal timeline.
      case 'log': appendLog(message.text); playLogSound(message.text); break;
      case 'error':
        joining = actionPending = rebuyPending = nextPending = false;
        if (message.code === 'SESSION_EXPIRED') { resetSession(); setConnection('已连接', 'online'); }
        showErr(message.msg || '操作暂时无法完成'); if (state) render(); break;
      case 'kicked':
        resetSession({ preserveStoredToken: message.code === 'SESSION_REPLACED' });
        showErr(message.reason || '你已离开牌桌，请重新入座。'); break;
    }
  };
  socket.onclose = () => {
    if (socket !== ws) return;
    closeAllIn();
    if (intentionalLeave) { setConnection('已离桌 · 选择角色可重新连接', 'offline'); return; }
    joining = false; setConnection('连接中断 · 自动重连', 'offline'); if (state) renderActions();
    const delay = Math.min(800 * (2 ** reconnectAttempt++), 5000);
    reconnectTimer = setTimeout(connect, delay);
  };
  socket.onerror = () => { if (socket === ws) setConnection('连接不稳定 · 正在恢复', 'offline'); };
}
function resetSession({ preserveStoredToken = false } = {}) {
  window.PokerTableEffects?.reset();
  closeAllIn();
  window.PokerAquarium?.leave();
  token = null;
  // Another page owns this shared token after takeover. Clear only this page's memory.
  if (!preserveStoredToken) localStorage.removeItem('poker_token');
  mySeat = null; myName = ''; state = null; spectating = false;
  joining = awaitingRejoin = actionPending = rebuyPending = nextPending = false; raiseKey = lastRevealKey = ''; chosenName = null;
  lastPersonalTurn = null; audioBaseline = false; setMobilePage(0);
  animationBaseline = true;
  scrollHandNo = null; scrolledResultKey = null;
  document.querySelectorAll('.role').forEach(btn => {
    btn.classList.remove('selected');
    btn.setAttribute('aria-pressed', 'false');
  });
  $('g-pass').value = '';
  setPassVisible(false);
  $('hall').classList.add('hidden'); $('cash-overlay').classList.add('hidden'); $('app').classList.add('hidden'); $('gate').classList.remove('hidden'); $('hist-overlay').classList.add('hidden'); $('mode-overlay').classList.add('hidden'); seenModeVote = null; modeRecordRequest++;
  renderCardGroup($('my-cards')); $('log').innerHTML = ''; $('h-leave').classList.remove('armed'); $('h-leave').textContent = '离桌'; updateJoinBtn();
}
function showErr(text) {
  if (!$('gate').classList.contains('hidden')) $('g-err').textContent = text;
  showToast(text); updateJoinBtn();
}
function renderLobby(message) {
  lobby = message;
  document.querySelectorAll('.role').forEach(btn => {
    const taken = (message.taken || []).includes(btn.dataset.name) || (message.spectating || []).includes(btn.dataset.name);
    btn.classList.toggle('taken', taken); btn.disabled = taken;
    if (taken && chosenName === btn.dataset.name && !joining) { chosenName = null; btn.classList.remove('selected'); }
    btn.setAttribute('aria-pressed', String(btn.dataset.name === chosenName));
    const hint = btn.querySelector('small');
    if (hint) hint.textContent = taken ? '已在线' : '';
  }); updateJoinBtn();
}
function updateJoinBtn() {
  $('g-join').disabled = !chosenName || !connected() || joining;
  $('g-join').textContent = joining ? '正在进入…' : '进入大厅';
}
function setPassVisible(visible) {
  $('g-pass').type = visible ? 'text' : 'password';
  $('show-pass').setAttribute('aria-pressed', String(visible));
  $('show-pass').setAttribute('aria-label', visible ? '隐藏口令' : '显示口令');
}
$('show-pass').onclick = () => setPassVisible($('g-pass').type === 'password');
document.querySelectorAll('.role').forEach(btn => {
  btn.onclick = () => {
    unlockAudio();
    if (btn.classList.contains('taken')) return;
    document.querySelectorAll('.role').forEach(other => { other.classList.remove('selected'); other.setAttribute('aria-pressed', 'false'); });
    btn.classList.add('selected'); btn.setAttribute('aria-pressed', 'true'); chosenName = btn.dataset.name; $('g-err').textContent = '';
    playAudio('check');
    if (intentionalLeave && (!ws || ws.readyState > 1)) { intentionalLeave = false; connect(); }
    updateJoinBtn();
  };
});
$('g-join').onclick = () => {
  unlockAudio();
  if (!chosenName || joining) return; intentionalLeave = false;
  if (!connected()) { if (!ws || ws.readyState > 1) connect(); showToast('正在连接，连接恢复后即可入座。'); return; }
  if (send({ type: 'join', name: chosenName, password: $('g-pass').value })) { joining = true; updateJoinBtn(); }
};
$('g-pass').addEventListener('keydown', event => { if (event.key === 'Enter') $('g-join').click(); });
$('h-leave').onclick = () => {
  const button = $('h-leave');
  if (!button.classList.contains('armed')) {
    button.classList.add('armed'); button.textContent = '确认离桌';
    leaveArmTimer = setTimeout(() => { button.classList.remove('armed'); button.textContent = '离桌'; }, 3000); return;
  }
  if (state?.room) { clearTimeout(leaveArmTimer); send({ type: 'return-hall' }); return; }
  clearTimeout(leaveArmTimer); clearTimeout(reconnectTimer); intentionalLeave = true;
  if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'leave' }));
  resetSession();
  setConnection(ws && ws.readyState === 1 ? '已连接' : '已离桌', ws && ws.readyState === 1 ? 'online' : 'offline');
};

function renderSuit(suit, className) {
  const symbol = CARD_SUITS[suit];
  return symbol ? `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${symbol.path}"></path></svg>` : `<span class="${className}" aria-hidden="true">${esc(suit)}</span>`;
}
// Positions in a 48 x 60 box, with lower pips turned towards the opposite corner.
const PIP_ROWS = {
  2: [[8,1],[52,1]],
  3: [[8,1],[30,1],[52,1]],
  4: [[8,2],[52,2]],
  5: [[8,2],[30,1],[52,2]],
  6: [[8,2],[30,2],[52,2]],
  7: [[8,2],[19,1],[30,2],[52,2]],
  8: [[8,2],[19,1],[30,2],[41,1],[52,2]],
  9: [[8,2],[23,2],[30,1],[37,2],[52,2]],
  10: [[8,2],[16,1],[23,2],[37,2],[44,1],[52,2]]
};
function cardPips(rank, suit) {
  const scale = Number(rank) >= 9 ? .63 : .75;
  const pips = PIP_ROWS[rank].map(([y,n]) => (n === 2 ? [9,39] : [24]).map(x =>
    `<path transform="translate(${x} ${y}) scale(${scale} ${y > 30 ? -scale : scale}) translate(-12 -12)" d="${CARD_SUITS[suit].path}"/>`
  ).join('')).join('');
  return `<svg class="number-pips" viewBox="0 0 48 60" aria-hidden="true">${pips}</svg>`;
}
function renderCard(card, small = false) {
  if (card == null) return renderHiddenCards(1);
  const value = String(card); const suit = value.slice(-1); const rank = value.slice(0, -1); const red = suit === '♥' || suit === '♦';
  const court = CARD_SUITS[suit] && ['J', 'Q', 'K'].includes(rank);
  const index = `<span class="card-rank">${esc(rank)}</span>${renderSuit(suit, 'card-mark')}`;
  const pips = !small && PIP_ROWS[rank] ? cardPips(rank, suit) : '';
  const art = court ? `<img class="card-court" src="/cards/${CARD_SUITS[suit].code}-${rank}.svg?v=${CARD_ASSET_VERSION}" alt="" decoding="async" draggable="false">` : renderSuit(suit, 'card-suit') + pips;
  return `<div class="pcard${small ? ' small' : ''}${red ? ' red' : ''}${court ? ' face-card' : ''}" role="img" aria-label="${esc(value)}"><span class="card-corner" aria-hidden="true">${index}</span><span class="card-art" aria-hidden="true">${art}</span>${small ? '' : `<span class="card-corner bottom" aria-hidden="true">${index}</span>`}</div>`;
}
// Own live hand strength; settlement already highlights the winners instead.
function myBestCards() {
  const best = ['preflop', 'flop', 'turn', 'river'].includes(state?.phase) && !spectating ? self()?.myBest : null;
  return best?.cards || [];
}
function renderCards(cards, small = false) { return (cards || []).map(card => renderCard(card, small)).join(''); }
function renderHiddenCards(count) { return Array.from({ length: count }, () => '<div class="pcard hidden-card small" aria-label="未公开手牌"><span>♠</span></div>').join(''); }
function self() { return state && state.players.find(player => !player.empty && player.seat === mySeat); }
function visualIndex(seat) {
  const occupied = (state?.players || []).filter(player => !player.empty);
  const anchor = occupied.some(player => player.seat === mySeat) ? mySeat : occupied[0]?.seat ?? 0;
  const ordered = occupied.sort((a, b) => ((a.seat - anchor + 6) % 6) - ((b.seat - anchor + 6) % 6));
  const layouts = { 1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
  const index = ordered.findIndex(player => player.seat === seat);
  return index < 0 ? (seat - anchor + 6) % 6 : layouts[ordered.length][index];
}
function actionLabel(row) {
  switch (row.action) {
    case 'sb': return `小盲 +${number(row.paid)}`;
    case 'bb': return `大盲 +${number(row.paid)}`;
    case 'raise': return `${row.allin ? '全下加注' : '加注'} +${number(row.increment)} · 至${number(row.to)}`;
    case 'call': return `${row.allin ? '全下跟注' : '跟注'} +${number(row.paid)} · 至${number(row.to)}`;
    case 'check': return row.automatic ? '自动过牌' : '过牌';
    case 'fold': return row.reason === 'timeout' ? '超时弃牌' : row.reason === 'leave' ? '离桌弃牌' : row.automatic ? '自动弃牌' : '弃牌';
    default: return '已行动';
  }
}
function renderActionGroups(actions, filter = '') {
  const rows = [...(actions || [])].filter(row => !filter || row.name === filter).sort((a, b) => a.seq - b.seq);
  if (!rows.length) return '<p class="empty-tip">本局暂无符合筛选的下注动作。</p>';
  const streets = new Map();
  for (const row of rows) { if (!streets.has(row.phase)) streets.set(row.phase, []); streets.get(row.phase).push(row); }
  return [...streets].map(([phase, entries]) => `<section class="bet-street" data-phase="${esc(phase)}"><h4>${esc(PHASE_NAMES[phase] || phase)}</h4>${entries.map(row => `<div class="bet-action-row" data-name="${esc(row.name)}" data-phase="${esc(row.phase)}" data-seq="${esc(row.seq)}"><div class="bet-action-top"><b>${esc(row.name)}</b><span>${esc(actionLabel(row))}</span></div><div class="bet-action-meta">实际投入 +${number(row.paid)} · 本轮累计 ${number(row.to)}</div></div>`).join('')}</section>`).join('');
}
function renderBetDetails() {
  if (!state) return;
  if (betHandNo !== state.handNo || (state.phase === 'waiting' && betPhase !== 'waiting')) { $('bet-details').open = false; $('bet-player').value = ''; betHandNo = state.handNo; }
  betPhase = state.phase;
  const actions = state.actions || []; const filter = $('bet-player').value;
  $('bet-summary').textContent = `下注明细 · 第 ${number(state.handNo)} 局 · ${number(actions.length)} 次动作`;
  const players = state.players.filter(player => !player.empty && (!filter || player.name === filter));
  const totals = players.map(player => `<div class="bet-player-row" data-name="${esc(player.name)}"><b>${esc(player.name)}</b><span>本轮 ${number(player.bet)} · 本局净投入 ${number(player.totalBet)}</span>${player.lastRaise ? `<small>曾加注 +${number(player.lastRaise.increment)} · 至${number(player.lastRaise.to)}</small>` : ''}</div>`).join('');
  patchHTML($('bet-list'), `<div class="bet-player-totals">${totals}</div>${renderActionGroups(actions, filter)}`);
}
$('bet-player').addEventListener('change', renderBetDetails);
function renderBoard() {
  if (!boardSlots.length) {
    for (let i = 0; i < 5; i++) {
      const slot = document.createElement('div'); slot.className = 'card-slot';
      boardSlots.push(slot); $('board').appendChild(slot);
    }
  }
  const best = new Set(['showdown', 'settlement'].includes(state.phase) ? (state.winnerDetails || []).filter(w => w.reason === 'showdown').flatMap(w => w.bestCards || []) : []);
  const mine = new Set(myBestCards());
  $('my-cards').querySelectorAll('.pcard').forEach(card=>card.classList.remove('draw-support'));
  const owner=self();
  const draws=!spectating && owner?.inHand && !owner.folded && ['flop','turn'].includes(state.phase) && !state.dealing ? owner.myDrawDetails || [] : [];
  const drawIndex=draws.length ? state.board.length : -1;
  const distinctOuts=new Set(draws.flatMap(draw=>draw.outs || [])).size;
  boardSlots.forEach((slot, index) => {
    const card = state.board[index];
    slot.className = `card-slot${card ? ' filled' : ''}${card && best.has(card) ? ' winning-card' : ''}${card && mine.has(card) ? ' my-best' : ''}`;
    const guide=index===drawIndex;
    slot.classList.toggle('has-draw-guide',guide);
    slot.dataset.slot=String(index+1);
    const guidance=guide ? '<section class="draw-guide" aria-label="仅自己可见的下一张听牌提示"><div class="draw-guide-heading"><strong>下一张机会</strong><span>仅你可见</span></div>'+draws.map((draw,i)=>'<button type="button" class="draw-option" data-draw="'+i+'" title="可能牌面：'+esc((draw.outs||[]).join('、'))+'；牌型改善不代表一定获胜"><span><b>'+esc(draw.name)+'</b><small>'+number(draw.count)+' 张</small></span><em>'+esc(draw.needed)+'</em></button>').join('')+'<p class="draw-guide-note">'+number(distinctOuts)+' 张未知牌可改善 · 非胜率</p></section>' : '';
    patchHTML(slot, card || guidance, card ? renderCard(card) : guidance || '<span aria-hidden="true">♠</span>');
    slot.querySelectorAll('.draw-option').forEach(button=>{
      const highlight=enabled=>{
        const support=new Set(enabled ? draws[Number(button.dataset.draw)]?.supportCards || [] : []);
        boardSlots.forEach((node,i)=>node.classList.toggle('draw-support',support.has(state.board[i])));
        $('my-cards').querySelectorAll('.pcard').forEach((node,i)=>node.classList.toggle('draw-support',support.has(owner?.cards?.[i])));
      };
      button.onmouseenter=()=>highlight(true);button.onmouseleave=()=>highlight(false);
      button.onfocus=()=>highlight(true);button.onblur=()=>highlight(false);
    });
  });
}
function renderWinners() {
  const details = ['showdown', 'settlement'].includes(state.phase) ? state.winnerDetails || [] : [];
  $('table-details').textContent = details.length ? '赢家与结算明细' : '下注与结算明细';
  $('winner-panel').classList.toggle('hidden', details.length === 0);
  $('winner-panel').innerHTML = details.length ? '<div class="winner-panel-heading"><span>本局结果</span><small>WINNING HANDS</small></div>' + details.map(winner => {
    const showdown = winner.reason === 'showdown';
    const pools = showdown && winner.poolNames?.length ? `<div class="winner-pools">${winner.poolNames.map(esc).join(' · ')}</div>` : '';
    const bestCards = showdown ? (winner.bestCards || []).slice(0, 5) : [];
    const used = new Set(bestCards);
    const publicCards = showdown && state.board?.length ? `<div class="winner-board" aria-label="公共牌，金色表示组成该赢家牌型"><span class="result-card-label">公共牌（本牌型）</span><div class="winner-board-cards">${state.board.map(card => `<span class="winner-board-card ${used.has(card) ? 'winning-card' : 'unused-card'}" data-card="${esc(card)}" title="${used.has(card) ? '用于本牌型' : '未用于本牌型'}">${renderCard(card, true)}</span>`).join('')}</div></div>` : '';
    const result = showdown ? `<strong class="best-hand-desc">${esc(winner.desc || '摊牌获胜')}</strong><div class="winner-hand-layout">${publicCards}</div>` : '<p class="fold-result">其余玩家弃牌获胜，无需亮牌</p>';
    return `<article class="winner-result"><div class="winner-title"><b>${esc(winner.name)}</b><span>+${number(winner.win)} 分</span></div>${pools}${result}</article>`;
  }).join('') + (details.some(w => w.reason === 'showdown') ? `<section class="showdown-comparison"><h3>比牌手牌</h3>${(state.revealed || []).map(player => `<div class="comparison-player"><div><b>${esc(player.name)}</b><span>${esc(player.desc || '')}</span></div><div class="comparison-cards">${renderCards((player.cards || []).slice(0, 2), true)}</div></div>`).join('')}</section>` : '') : '';
  if (['showdown','settlement'].includes(state.phase) && state.voluntaryReveals?.length) {
    $('winner-panel').innerHTML += `<section class="showdown-comparison"><h3>自愿亮牌</h3>${state.voluntaryReveals.map(player => `<div class="comparison-player"><b>${esc(player.name)}</b><div class="comparison-cards">${renderCards(player.cards, true)}</div></div>`).join('')}</section>`;
  }
  if ($('table-detail-dialog').open) $('result-detail-copy').innerHTML = $('winner-panel').innerHTML;
}
function render() {
  if (allInIntent && allInIntent.key !== allInKey()) closeAllIn();
  if (!state) return;
  const s = state; const revealing = s.phase === 'showdown' || s.phase === 'settlement';
  $('h-phase').textContent = `${s.handNo ? '第 ' + s.handNo + ' 局 · ' : ''}${PHASE_NAMES[s.phase] || s.phase}`;
  renderTournament(); renderCash(); renderBoard(); renderWinners();
  if (s.room) $('h-leave').textContent = $('h-leave').classList.contains('armed') ? '确认返回' : '大厅';
  const totalPot=Number(s.pot || 0)+s.players.filter(p=>!p.empty).reduce((sum,p)=>sum+Number(p.bet || 0),0);
  $('pot').innerHTML = '总底池 <strong>'+number(totalPot)+'</strong>'; $('pot-chips').classList.toggle('hidden', !(totalPot > 0));
  document.querySelector('.table-heading h2').textContent = (s.mode==='tournament'?'锦标赛':s.room==='cash'?'五万分':'日常')+' · 盲注 '+number(s.sb)+' / '+number(s.bb);
  const table = document.querySelector('.table-outer');
  table.classList.toggle('cash-table', s.room === 'cash');
  table.classList.toggle('adaptive-seats', s.players.some(player => !player.empty));
  table.classList.toggle('has-bet-actions', s.players.some(player => !player.empty && (player.lastAction || player.lastRaise)));
  for (const player of s.players) {
    let node = seatNodes.get(player.seat);
    if (!node) {
      const el = document.createElement('div'); const info = document.createElement('div'); const cards = document.createElement('div');
      const turnClock = document.createElement('div'); turnClock.className = 'seat-turn-clock hidden';
      const betTarget = document.createElement('span'); betTarget.className = 'seat-bet-target'; betTarget.setAttribute('aria-hidden','true');
      el.appendChild(turnClock); el.appendChild(info); el.appendChild(cards); table.appendChild(el);
      el.appendChild(betTarget);
      node = { el, info, cards, turnClock }; seatNodes.set(player.seat, node);
    }
    const { el, info, cards } = node;
    const borrowable = s.room === 'cash' && !player.empty && !player.isYou && !player.departed;
    info.classList.toggle('borrowable', borrowable); info.setAttribute('tabindex', borrowable ? '0' : '-1');
    info.setAttribute('role', borrowable ? 'button' : 'group');
    info.setAttribute('title', borrowable ? `点击向${player.name}申请借分` : '');
    info.onclick = borrowable ? () => openCash(player.name) : null;
    info.onkeydown = event => { if (borrowable && ['Enter',' '].includes(event.key)) { event.preventDefault(); openCash(player.name); } }; const visual = visualIndex(player.seat);
    el.dataset.seat = String(player.seat); el.dataset.visual = String(visual);
    el.className = `seat seat-${visual}${player.empty ? ' empty-seat' : ''}${player.folded ? ' folded' : ''}${s.toAct === player.seat ? ' active' : ''}${player.isYou ? ' self-seat' : ''}`;
    const allIn = !player.empty && player.allin && s.phase !== 'waiting';
    const winner = !player.empty && revealing && (s.winnerDetails || []).some(detail => detail.name === player.name);
    // One frame effect at a time; retain the all-in text as action history.
    el.classList.toggle('winner-seat', winner);
    el.classList.toggle('all-in', Boolean(allIn && !winner));
    info.className = player.empty ? 'open-seat' : `seat-info${borrowable ? ' borrowable' : ''}`; cards.className = 'seat-cards';
    if (player.empty) {
      patchHTML(info, '<span>＋</span><small>虚位以待</small>'); renderCardGroup(cards); cards.classList.add('hidden');
    }
    else {
      const cardCount = player.isYou ? 0 : player.cardCount || 0;
      const visibleCards = cardCount && revealing && player.cards?.length ? player.cards : [];
      renderCardGroup(cards, visibleCards, true, cardCount && !visibleCards.length ? cardCount : 0);
      cards.classList.toggle('hidden', !cardCount);
      const badges = (player.isDealer ? '<span class="badge badge-d" title="庄家">D</span>' : '') + (player.isSB ? '<span class="badge badge-sb" title="小盲">SB</span>' : '') + (player.isBB ? '<span class="badge badge-bb" title="大盲">BB</span>' : '');
      const status = player.departed ? '已退出' : player.preparationRequired ? (player.ready ? '已准备' : '未准备') : s.mode === 'tournament' && player.tournamentRank !== null && player.tournamentRank !== undefined ? `第 ${player.tournamentRank} 名 · ${s.tournament?.status === 'running' ? '出局观战' : '比赛结束'}` : !player.connected ? '断线保留' : player.folded ? '已弃牌' : player.allin ? '已全下' : s.toAct === player.seat ? '思考中' : '已入座';
      const lastAction = player.lastAction && (revealing || player.lastAction.phase === s.phase) ? player.lastAction : null;
      const lastRaise = player.lastRaise && (revealing || player.lastRaise.phase === s.phase) ? player.lastRaise : null;
      const action = lastAction ? `${player.departed || !player.connected ? status + ' · ' : ''}${actionLabel(lastAction)}` : status;
      const totals = `本轮 ${number(player.bet)} · 本局净投入 ${number(player.totalBet)}`;
      const raisedBefore = lastRaise && (!lastAction || lastAction.seq !== lastRaise.seq) ? `<div class="seat-raise">曾加注 +${number(lastRaise.increment)} · 至${number(lastRaise.to)}</div>` : '';
      info.classList.toggle('is-raise', lastAction?.action === 'raise');
      info.setAttribute('aria-label', `${player.name} · ${status} · ${action} · ${totals}`);
      patchHTML(info, `<div class="seat-top"><span class="seat-avatar avatar-${NAMES.indexOf(player.name)}">${esc(INITIALS[player.name] || '友')}</span><div class="seat-meta"><div class="name">${esc(player.name)}${player.isYou ? '<small>我</small>' : ''}</div><div class="chips">${number(player.chips)} <small>分</small></div></div><div class="badges">${badges}</div></div>${allIn ? '<div class="seat-allin">梭哈 · ALL IN</div>' : ''}<div class="seat-status"><span class="seat-action">${esc(action)}</span></div><div class="seat-round">本轮 ${number(player.bet)}</div><div class="seat-totals">本局净投入 ${number(player.totalBet)}</div>${raisedBefore}`);
    }
  }
  if (revealing && s.revealed?.length) {
    const key = `${s.handNo}:${JSON.stringify(s.revealed)}`;
    if (key !== lastRevealKey) { appendLog('摊牌：' + s.revealed.map(r => `${r.name} ${(r.cards || []).join(' ')}（${r.desc || ''}）`).join('；')); lastRevealKey = key; }
  }
  const me = self(); const daily = me?.daily || { net: 0, hands: 0, rebuyCount: 0, rebuyTotal: 0 };
  $('me-info').innerHTML = me ? `<div class="my-name">${esc(me.name)}<span>${me.departed ? '已离桌' : '已入座'}</span></div><div class="my-balance"><strong>${number(me.chips)}</strong><span>可用分数</span></div><div class="info-facts"><span>本局投入<b>${number(me.bet)}</b></span><span>盲注<b>${number(s.sb)} / ${number(s.bb)}</b></span><span>今日净变化<b class="${daily.net >= 0 ? 'up' : 'down'}">${signed(daily.net)}</b></span><span>今日补分<b>${number(daily.rebuyCount)} 次</b></span></div>` : `<div class="my-name">${esc(myName || '好友')}<span>观战中</span></div><p class="score-note">${s.mode === 'tournament' ? '本场只能观战，退出锦标赛后可参与日常牌局。' : '本局结束后自动入座。你的角色已保留。'}</p><div class="info-facts"><span>盲注<b>${number(s.sb)} / ${number(s.bb)}</b></span></div>`;
  const canRebuy = Boolean(me && me.canRebuy);
  $('rebuy-bar').classList.toggle('hidden', !canRebuy);
  $('rebuy').classList.toggle('hidden', !canRebuy); $('rebuy-hint').classList.toggle('hidden', !canRebuy);
  $('rebuy').textContent = rebuyPending ? '正在补分…' : '补充 1000 分'; $('rebuy').disabled = rebuyPending || !connected();
  const ownCards = !spectating && me && me.cardCount && me.cards?.length ? me.cards : null;
  $('my-hand').classList.toggle('hidden', !ownCards); renderCardGroup($('my-cards'), ownCards || []);
  $('hand-status').textContent = s.dealing ? '正在发牌，请稍候' : me?.folded ? '本局已弃牌' : revealing ? '本局已结束' : me?.allin ? '已全下，等待摊牌' : s.toAct === mySeat ? '现在轮到你' : '等待其他好友行动';
  $('my-hand').classList.toggle('folded-hand', Boolean(me?.folded));
  const liveBest = myBestCards(); const bestDesc = liveBest.length ? me.myBest.desc : '';
  $('my-hand-label').textContent = bestDesc ? bestDesc.split(' · ')[0] : '我的手牌';
  $('my-hand-label').setAttribute('title', bestDesc);
  const draws=!spectating && !me?.folded && ['flop','turn'].includes(s.phase) ? me?.myDraws || [] : [];
  $('my-draw-hint').textContent=draws.length ? '听 '+draws.join(' / ') : '';
  $('my-draw-hint').title='下一张公牌可能改善的牌型，不代表保证获胜';
  $('my-hand').classList.toggle('has-made-hand', Boolean(bestDesc));
  $('my-hand').classList.toggle('can-show-cards', Boolean(me?.canShowCards));
  if (me?.canShowCards) $('hand-status').textContent = '点手牌亮出 / 收起';
  const shown = me?.shownCardIndices || [];
  $('my-cards').querySelectorAll('.pcard').forEach((card, index) => {
    const enabled = Boolean(me?.canShowCards);
    card.classList.toggle('shown-card', enabled && shown.includes(index));
    card.classList.toggle('my-best', liveBest.includes(ownCards?.[index]));
    card.setAttribute('role', enabled ? 'button' : 'img');
    card.setAttribute('tabindex', enabled ? '0' : '-1');
    card.setAttribute('aria-pressed', String(enabled && shown.includes(index)));
    card.setAttribute('aria-label', `${ownCards?.[index] || ''}${enabled ? (shown.includes(index) ? '，已亮出，点击收起' : '，未亮出，点击亮牌') : ''}`);
    const toggle = () => { if (state && self()?.canShowCards && connected()) send({type:'show-cards',handNo:state.handNo,index}); };
    card.onclick = enabled ? toggle : null;
    card.onkeydown = enabled ? event => { if (['Enter',' '].includes(event.key)) {event.preventDefault();toggle();} } : null;
  });
  $('score-date').textContent = s.scoreDate || beijingDate();
  $('daily-scores').innerHTML = s.players.filter(p => !p.empty).map(p => `<div class="daily-row"><span>${esc(p.name)}${p.isYou ? '<small>我</small>' : ''}</span><b class="${(p.daily?.net || 0) >= 0 ? 'up' : 'down'}">${signed(p.daily?.net || 0)}</b></div>`).join('') || '<p class="score-note">好友入座后显示成绩。</p>';
  $('spectator-count').textContent = s.spectators?.length ? `${s.spectators.length} 位观战` : '实时记录'; renderBetDetails(); renderActions(); updateCountdowns(); window.PokerDesktop?.update(s, me, spectating);
}
function renderActions() {
  if (!state) return;
  renderNextConfirmation();
  renderPreparation();
  const s = state; const me = self(); const myTurn = !spectating && me && me.inHand && !me.folded && !me.allin && !me.departed && s.toAct === mySeat;
  $('player-dock').classList.toggle('has-actions', Boolean(myTurn));
  $('player-dock').classList.toggle('has-rebuy', Boolean(me?.canRebuy));
  const turnKey = myTurn ? [s.handNo, s.phase, s.toAct, s.actionEndsAt].join(':') : null;
  if (myTurn && turnKey !== lastPersonalTurn && window.innerWidth <= 960 && (mobilePage !== 0 || !$('hist-overlay').classList.contains('hidden'))) {
    closeHistory(); setMobilePage(0); showToast('轮到你行动，已返回牌局。');
  }
  lastPersonalTurn = turnKey;
  $('action-bar').classList.toggle('hidden', !myTurn);
  if (!myTurn) { raiseKey = ''; disarmFold(); return; }
  const toCall = Math.max(0, s.currentBet - me.bet); const maximum = me.bet + me.chips; const minimum = Math.min(s.currentBet + s.minRaise, maximum);
  $('a-check').classList.toggle('hidden', toCall > 0); $('a-call').classList.toggle('hidden', toCall <= 0);
  $('a-call').textContent = toCall >= me.chips ? `全下跟注 ${number(me.chips)}` : `跟注 ${number(toCall)}`;
  const slider = $('a-amount'); const key = [s.handNo, s.phase, s.toAct, s.currentBet, s.minRaise, me.bet, me.chips].join(':');
  if (key !== raiseKey) { slider.min = minimum; slider.max = maximum; slider.step = 1; slider.value = minimum; raiseKey = key; }
  updateBetLabel();
  const pending = actionPending || !connected();
  ['a-fold', 'a-check', 'a-call', 'a-allin'].forEach(id => { $(id).disabled = pending; });
  $('a-raise').disabled = pending || maximum <= s.currentBet || me.canRaise === false;
  slider.disabled = pending || maximum <= s.currentBet || me.canRaise === false;
  [['a-min',0,'最小'],['a-half',.5,'半池'],['a-pot',1,'满池']].forEach(([id,fraction,label]) => {
    const amount=quickBetAmount(fraction);
    $(id).disabled=slider.disabled; $(id).textContent=label+' 至'+number(amount);
    $(id).setAttribute('aria-label',label+'，加注至 '+number(amount)+'，投入 '+number(amount-me.bet)+'，点击下注');
  });
  $('a-allin').disabled = pending || (maximum > s.currentBet && me.canRaise === false);
  $('action-hint').textContent = actionPending ? '操作已发送，请稍候…' : !connected() ? '恢复连接后继续操作' : '轮到你行动';
  $('hand-status').textContent = actionPending ? '操作已发送…' : !connected() ? '正在恢复连接…' : '现在轮到你';
}
function nextSeats() { return (state?.players || []).filter(p => !p.empty && p.nextRequired); }
function renderPreparation() {
  const waiting = state?.phase === 'waiting' && ['cash','tournament'].includes(state.room);
  const me = self(); const required = (state?.players || []).filter(p => p.preparationRequired);
  $('prepare-bar').classList.toggle('hidden', !waiting);
  $('prepare-progress').textContent = `已准备 ${required.filter(p => p.ready).length} / ${required.length}`;
  $('prepare-waiting').textContent = required.length < 2 ? '至少两位玩家，全员准备后开局' : `等待：${required.filter(p => !p.ready || !p.connected).map(p => p.name).join('、') || '全员已准备，即将开局'}`;
  $('prepare-hand').classList.toggle('hidden', !me?.preparationRequired);
  $('prepare-hand').disabled = !connected() || me?.ready || Boolean(state?.persistenceError);
  $('prepare-hand').textContent = me?.ready ? '已准备 · 等待好友' : '准备';
}
$('prepare-hand').onclick = () => {
  if (state?.phase === 'waiting' && self()?.preparationRequired && !self().ready && connected()) send({type:'ready',handNo:state.handNo});
};
function renderNextConfirmation() {
  const settling = state?.phase === 'settlement' && (!state.tournament || state.tournament.status === 'running');
  const me = self(); const required = nextSeats(); const pending = required.filter(p => !p.nextConfirmed);
  $('next-bar').classList.toggle('hidden', !settling);
  $('next-waiting').classList.toggle('hidden', !settling);
  $('player-dock').classList.toggle('has-next', settling);
  $('next-progress').textContent = `已确认 ${required.length - pending.length} / ${required.length}`;
  $('next-waiting').textContent = pending.length ? `等待：${pending.map(p => p.name + (!p.connected ? '（断线）' : '')).join('、')}` : '所有玩家已确认';
  $('next-hand').classList.toggle('hidden', !me?.nextRequired);
  $('next-hand').disabled = !connected() || nextPending || !me?.nextRequired || Boolean(me?.nextConfirmed) || Boolean(state?.persistenceError);
  $('next-hand').textContent = me?.nextConfirmed ? '已确认 · 等待好友' : nextPending ? '正在确认…' : state?.modeVote?.approved && state.modeVote.target === 'tournament' ? '下一局 · 进入锦标赛' : '下一局';
}
$('next-hand').onclick = () => {
  const me = self();
  if (state?.phase !== 'settlement' || !me?.nextRequired || me.nextConfirmed || nextPending || state.persistenceError) return;
  if (send({ type: 'next', handNo: state.handNo })) { nextPending = true; renderNextConfirmation(); }
};
function secondsUntil(timestamp) { return Math.max(0, Math.ceil((timestamp - (Date.now() + serverOffset)) / 1000)); }
function updateCountdowns() {
  if (!state) return;
  const s = state; const me = self(); let text;
  updateTournamentClock();
  const actor = ['preflop', 'flop', 'turn', 'river'].includes(s.phase) && s.actionEndsAt ? s.players.find(p => !p.empty && p.seat === s.toAct) : null;
  const seconds = actor ? secondsUntil(s.actionEndsAt) : 0;
  if (actor) {
    const timeLeft = Math.max(0, s.actionEndsAt - Date.now() - serverOffset);
    $('game-page').style.setProperty('--turn-left', Math.min(1, timeLeft / s.actionTimeoutMs));
  }
  const timeoutAction = actor?.bet < s.currentBet ? '超时弃牌' : '超时过牌';
  const clockHTML = `<b>${seconds}</b><small>${timeoutAction}</small>`;
  for (const [seat, node] of seatNodes) {
    const active = Boolean(actor && seat === actor.seat);
    node.turnClock.classList.toggle('hidden', !active);
    node.turnClock.classList.toggle('urgent', active && seconds <= 10);
    if (active) { patchHTML(node.turnClock, clockHTML); node.turnClock.setAttribute('aria-label', `剩余 ${seconds} 秒，${timeoutAction}`); }
  }
  if (s.phase === 'waiting') text = s.startAt ? `自动开局 · ${secondsUntil(s.startAt)} 秒` : '等待至少两位好友入座';
  else if (s.phase === 'settlement') { const required = nextSeats(); text = `下一局已确认 ${required.filter(p => p.nextConfirmed).length} / ${required.length}`; }
  else if (s.phase === 'showdown') text = '摊牌时刻';
  else text = s.toAct === mySeat ? '轮到你行动' : `${s.players.find(p => p.seat === s.toAct)?.name || '好友'}正在思考`;
  if (s.tournament && s.tournament.status !== 'running') text = '锦标赛结束 · 查看名次';
  if (s.dealing) text = '正在发牌 · 请稍候';
  $('table-countdown').textContent = actor ? `${text} · ${seconds} 秒` : text;
  $('table-countdown').classList.toggle('urgent', Boolean(actor && seconds <= 10));
  patchHTML($('action-countdown'), actor ? clockHTML : '');
  $('action-countdown').classList.toggle('urgent', Boolean(actor && seconds <= 10));
  $('action-countdown').setAttribute('aria-label', actor ? `剩余 ${seconds} 秒，${timeoutAction}` : '');
  const playingMe = me && me.inHand && !me.folded && !me.allin && s.toAct === mySeat;
  $('page-status').textContent = playingMe ? `轮到你${s.actionEndsAt ? ' · ' + secondsUntil(s.actionEndsAt) + ' 秒' : ''}` : MOBILE_PAGES[mobilePage].hint;
  const latestRaise = ['preflop', 'flop', 'turn', 'river'].includes(s.phase) && s.lastRaise?.phase === s.phase && Number.isFinite(s.lastRaise.increment) && s.lastRaise.increment > 0 ? s.lastRaise : null;
  $('table-notice').classList.toggle('has-raise', Boolean(latestRaise));
  $('table-notice').textContent = s.tournament && s.tournament.status !== 'running' ? '比赛结束，名次已保存。右上角投票退出可恢复日常模式。' : s.tournament && !me?.inHand && (!me || me.tournamentRank != null) ? '本场只能观战 · 比赛分数不计入日常成绩' : latestRaise ? `最近加注：${latestRaise.name} ${latestRaise.allin ? '全下加注' : '加注'} +${number(latestRaise.increment)} · 本轮至 ${number(latestRaise.to)}` : me?.canRebuy ? '分数归零？点击「补充 1000 分」，继续好局。' : s.phase === 'settlement' ? '本局结果保留，所有在桌玩家确认后开始下一局。' : spectating ? '你的角色已保留，下一局开始时自动入座。' : s.phase === 'waiting' ? (s.startAt ? '好友已齐，准备发牌。' : ['cash','tournament'].includes(s.room) ? '所有在桌且有筹码的玩家点击准备后开局。' : '两位有分数且在线的好友入座后自动开始。') : `盲注 ${number(s.sb)} / ${number(s.bb)} · 纯游戏分数`;
}
setInterval(updateCountdowns, 250);
$('a-amount').addEventListener('input', updateBetLabel);
function updateBetLabel() {
  const slider = $('a-amount');
  const value = Number(slider.value);
  const range = slider.max - slider.min;
  slider.style.setProperty('--raised', (range > 0 ? (value - slider.min) / range * 100 : 0) + '%');
  $('a-amt-label').textContent = '至 '+number(value)+' · 投入 '+number(Math.max(0,value-(self()?.bet || 0)));
}
function quickBetAmount(fraction) {
  const me=self();
  const maximum=me.bet+me.chips, minimum=Math.min(state.currentBet+state.minRaise,maximum);
  const call=Math.max(0,state.currentBet-me.bet);
  const pot=Number(state.pot || 0)+state.players.filter(p=>!p.empty).reduce((sum,p)=>sum+Number(p.bet || 0),0);
  const amount=fraction===0?minimum:state.currentBet+Math.floor((pot+call)*fraction);
  return Math.max(minimum,Math.min(maximum,amount));
}
function chooseBet(fraction) {
  if (!self() || $('a-amount').disabled || state.toAct !== mySeat || !connected() || actionPending) return;
  const amount=quickBetAmount(fraction);
  $('a-amount').value=amount;updateBetLabel();
  act('raise',amount);
}
$('a-min').onclick=()=>chooseBet(0);
$('a-half').onclick=()=>chooseBet(.5);
$('a-pot').onclick=()=>chooseBet(1);
// Desktop shortcuts: F fold, C check/call, R raise, A all-in, 1/2/3 quick bets.
const ACTION_KEYS = { f: 'a-fold', c: null, r: 'a-raise', a: 'a-allin', 1: 'a-min', 2: 'a-half', 3: 'a-pot' };
function handleActionKeys(event) {
  const key = event.key?.toLowerCase();
  if (!(key in ACTION_KEYS) || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if ($('action-bar').classList.contains('hidden') || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && document.activeElement !== $('a-amount')) return;
  if ([...document.querySelectorAll('dialog')].some(dialog => dialog.open) || ['hist-overlay', 'mode-overlay', 'cash-overlay'].some(id => !$(id).classList.contains('hidden'))) return;
  const button = $(ACTION_KEYS[key] || ($('a-check').classList.contains('hidden') ? 'a-call' : 'a-check'));
  if (button.disabled) return;
  event.preventDefault(); button.click();
}
document.addEventListener?.('keydown', handleActionKeys);
function allInKey() {
  const me = self();
  if (!state || !me || !connected() || actionPending || state.toAct !== mySeat || !me.inHand || me.folded || me.allin || !['preflop','flop','turn','river'].includes(state.phase)) return null;
  return JSON.stringify([state.room, state.handNo, state.phase, state.toAct, state.actionEndsAt, state.currentBet, me.chips, me.bet, me.canRaise]);
}
function closeAllIn() {
  allInIntent = null;
  if ($('allin-dialog').open) $('allin-dialog').close();
}
$('allin-cancel').onclick = closeAllIn;
$('allin-dialog').addEventListener('cancel', () => { allInIntent = null; });
$('allin-confirm').onclick = () => {
  const intent = allInIntent;
  const valid = intent && intent.key === allInKey() && (!state.actionEndsAt || secondsUntil(state.actionEndsAt) > 0);
  closeAllIn();
  if (valid) act(intent.action, intent.amount, true);
};
function act(action, amount, confirmed = false) {
  const me = self(); if (!me || state.toAct !== mySeat || me.folded || me.allin || !me.inHand || actionPending) return;
  const fullStack = action === 'raise' ? amount >= me.bet + me.chips : action === 'call' && state.currentBet - me.bet >= me.chips;
  if (fullStack && !confirmed) {
    const key = allInKey(); if (!key || (action === 'raise' && me.canRaise === false)) return;
    allInIntent = { key, action, amount };
    $('allin-description').textContent = `将投入剩余全部 ${number(me.chips)} 分，本轮总下注 ${number(me.bet + me.chips)} 分。确定全下吗？`;
    if (!$('allin-dialog').open) $('allin-dialog').showModal();
    $('allin-cancel').focus();
    return;
  }
  if (send({ type: 'act', action, ...(amount === undefined ? {} : { amount }) })) { actionPending = true; renderActions(); }
}
$('a-fold').onclick = () => {
  // Folding when a free check is available is almost always a misclick.
  const free = state && self() && state.currentBet <= self().bet;
  if (free && !$('a-fold').classList.contains('armed')) {
    $('a-fold').classList.add('armed'); $('a-fold').textContent = '可免费过牌\n确认弃牌';
    clearTimeout(foldArmTimer); foldArmTimer = setTimeout(disarmFold, 2500); return;
  }
  disarmFold(); act('fold');
};
$('a-check').onclick = () => act('check'); $('a-call').onclick = () => act('call');
$('a-raise').onclick = () => act('raise', Number($('a-amount').value));
$('a-allin').onclick = () => {
  const me = self(); if (!me) return;
  const maximum = me.bet + me.chips;
  if (maximum <= state.currentBet) act('call');
  else if (me.canRaise !== false) act('raise', maximum);
};
$('rebuy').onclick = () => {
  if (!self()?.canRebuy || rebuyPending) return;
  if (send({ type: 'rebuy' })) { rebuyPending = true; $('rebuy').disabled = true; $('rebuy').textContent = '正在补分…'; }
};
function appendLog(text) {
  const box = $('log'); const row = document.createElement('div'); row.textContent = text; box.appendChild(row);
  while (box.children.length > 60) box.removeChild(box.firstChild); box.scrollTop = box.scrollHeight;
}
function timeLabel(value) {
  if (!value) return ''; if (/^\d\d:\d\d/.test(value)) return value;
  const date = new Date(value); if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
}
async function loadScores(date) {
  const request = ++scoreRequest;
  scoreData = null;
  $('score-summary').innerHTML = '';
  $('hist-list').innerHTML = '<div class="empty-tip">正在读取成绩…</div>';
  try {
    const response = await fetch('/api/scores?date=' + encodeURIComponent(date)); if (!response.ok) throw new Error('scores');
    const data = await response.json(); if (request !== scoreRequest) return;
    scoreData = data; const selected = data.date || date;
    const dates = [...new Set([data.today || beijingDate(), selected, ...(data.dates || [])])].sort().reverse();
    $('hist-date').innerHTML = dates.map(day => `<option value="${esc(day)}"${day === selected ? ' selected' : ''}>${esc(day)}${day === data.today ? ' · 今天' : ''}</option>`).join(''); $('hist-date').value = selected;
    $('hist-note').textContent = `${data.archived ? '历史日期 · ' : ''}北京时间每日计分，跨午夜对局归属开局日期。补分不计入净变化。`; renderScores();
  } catch {
    if (request !== scoreRequest) return;
    scoreData = null;
    $('score-summary').innerHTML = ''; $('hist-list').innerHTML = '<div class="empty-tip">成绩暂时未能加载，请切换日期或稍后重新打开。</div>';
  }
}
function renderHistoryHands(event, filter) {
  const participants = (event.entries || []).filter(p => !filter || p.name === filter);
  return `<section class="history-hands" aria-label="本局玩家手牌"><h4>玩家手牌</h4>${participants.map(p => {
    const shown = !p.folded && (event.revealed || []).find(row => row.name === p.name);
    const cards = shown?.cards?.length === 2 ? shown.cards : [null, null];
    const wonPot = (event.winners || []).some(w => w.name === p.name && w.win > 0);
    const outcome = p.change > 0 ? 'win' : p.change < 0 ? 'loss' : 'even';
    const crown = wonPot ? '<svg class="history-crown" viewBox="0 0 24 24" role="img" aria-label="底池赢家"><path d="M3 6l5 4 4-7 4 7 5-4-2 13H5z"/><path d="M5 22h14"/></svg>' : '';
    return `<div class="history-hand-row outcome-${outcome}${wonPot ? ' pot-winner' : ''}"><div class="history-player-name">${crown}<b>${esc(p.name)}</b></div><div class="history-hole-cards">${renderCards(cards, true)}</div><div class="history-outcome"><span>${p.change > 0 ? '赢' : p.change < 0 ? '输' : '持平'}</span><strong>${signed(p.change)}<small>分</small></strong></div><div class="history-hand-note">${shown ? esc(shown.desc || '已摊牌') : p.folded ? '弃牌 · 未公开' : '未公开或历史未留存'}${p.departed ? ' · 已离桌' : ''}${wonPot && p.change <= 0 ? ' · 赢得部分底池' : ''}</div><div class="history-stakes"><span>投入 <b>${number(p.betTotal)}</b></span>${p.refund > 0 ? '<span>退回 <b>' + number(p.refund) + '</b></span>' : ''}<span>剩余 <b>${number(p.chipsAfter)}</b></span></div></div>`;
  }).join('')}</section>`;
}
function renderScores() {
  if (!scoreData) return;
  const filter = $('hist-player').value; const players = (scoreData.players || []).filter(p => !filter || p.name === filter);
  $('score-summary').innerHTML = players.map(p => `<article class="score-person"><div class="score-person-top"><strong>${esc(p.name)}</strong><b class="${p.net >= 0 ? 'up' : 'down'}">${signed(p.net)}</b></div><div class="score-person-meta"><span>${number(p.hands)} 局 · ${number(p.wins)} 次胜出</span><span>余 ${number(p.chips)} 分</span></div><div class="score-rebuy">补分 ${number(p.rebuyCount)} 次 / ${number(p.rebuyTotal)} 分</div></article>`).join('') || '<div class="empty-tip">这一天还没有对局成绩。</div>';
  const events = (scoreData.events || []).filter(e => !filter || e.name === filter || (e.entries || []).some(p => p.name === filter) || (e.actions || []).some(row => row.name === filter));
  $('hist-list').innerHTML = events.map(event => {
    if (event.type === 'rebuy') return `<article class="hrec rebuy-record"><div class="record-top"><strong>补分 · ${esc(event.name)}</strong><time>${esc(timeLabel(event.time))}</time></div><p>补分 +${number(event.amount)} 分 <span>单独记录，不计净变化</span></p></article>`;
    const handId = String(event.id || `${event.day || scoreData.date || ''}:${event.handNo}`);
    const actions = Array.isArray(event.actions) ? `<details class="hand-actions" data-hand-id="${esc(handId)}"${historyActionOpen.has(handId) ? ' open' : ''}><summary>下注动作 · ${number(event.actions.filter(row => !filter || row.name === filter).length)} 次</summary><div class="hand-action-list">${renderActionGroups(event.actions, filter)}</div></details>` : '<p class="bet-note">此历史对局未保存下注动作。</p>';
    return `<article class="hrec"><div class="record-top"><strong>第 ${number(event.handNo)} 局</strong><time>${esc(timeLabel(event.time))}</time></div><div class="result-card-label">公牌${event.board?.length ? '' : ' · 本局未发出'}</div><div class="history-board">${renderCards(event.board || [], true)}<span>底池 ${number(event.pot)}</span></div><div class="winners">胜出 · ${(event.winners || []).map(p => `${esc(p.name)} +${number(p.win)}`).join('、')}</div>${renderHistoryHands(event, filter)}${actions}</article>`;
  }).join('') || '<div class="empty-tip">暂无明细记录。</div>';
}
$('hist-list').addEventListener('toggle', event => {
  const detail = event.target;
  if (!detail.classList?.contains('hand-actions')) return;
  detail.open ? historyActionOpen.add(detail.dataset.handId) : historyActionOpen.delete(detail.dataset.handId);
}, true);
async function openHistory(source) {
  unlockAudio(); historyReturnFocus = source; $('hist-overlay').classList.remove('hidden'); $('hist-close').focus();
  await loadScores($('hist-date').value || state?.scoreDate || beijingDate());
}
$('h-history').onclick = () => openHistory($('h-history'));
$('scores-history').onclick = () => openHistory($('scores-history'));
function closeHistory() { $('hist-overlay').classList.add('hidden'); historyReturnFocus?.focus(); syncGameScroll(); }
$('hist-close').onclick = closeHistory;
$('hist-overlay').addEventListener('click', event => { if (event.target === $('hist-overlay')) closeHistory(); });
$('hist-date').addEventListener('change', () => loadScores($('hist-date').value)); $('hist-player').addEventListener('change', renderScores);
document.addEventListener?.('keydown', event => {
  if (!$('cash-overlay').classList.contains('hidden')) { handleCashKeys(event); return; }
  if (!$('mode-overlay').classList.contains('hidden')) { handleModeKeys(event); return; }
  if ($('hist-overlay').classList.contains('hidden')) return;
  if (event.key === 'Escape') closeHistory();
  if (event.key === 'Tab') {
    const summaries = [...$('hist-list').querySelectorAll('.hand-actions > summary')].filter(summary => summary.getClientRects().length > 0);
    const controls = [$('hist-close'), $('hist-date'), $('hist-player'), ...summaries]; const index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1).focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0].focus(); }
  }
});
let seenModeVote = null;
let acknowledgedEntryVote = null;
let modeRecordRequest = 0;
function openMode() {
  closeHistory(); $('mode-overlay').classList.remove('hidden'); $('mode-close').focus();
}
function closeMode() { $('mode-overlay').classList.add('hidden'); $('h-mode').focus(); syncGameScroll(); }
function tournamentRanks(t) {
  const labels = { running: '进行中', finished: '已结束', aborted: '提前结束', interrupted: '服务中断' };
  const statuses = { playing: '参赛中', eliminated: '出局', withdrawn: '退赛', winner: '冠军', aborted: '提前结束', interrupted: '未完成' };
  const rows = [...(t.players || [])].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || b.chips - a.chips);
  return '<article class="tournament-result"><h3>' + esc(labels[t.status] || t.status) + '</h3>' + rows.map(p => '<div class="tournament-rank"><b>' + (p.rank == null ? '—' : '#' + number(p.rank)) + '</b><strong>' + esc(p.name) + '</strong><span>' + esc(statuses[p.status] || '') + '</span><em>' + number(p.chips) + ' 分</em></div>').join('') + '<p class="score-note">同局出局按局初筹码排序，相同则并列；提前结束按剩余筹码排名。</p></article>';
}
function updateTournamentClock() {
  const t = state?.tournament; if (!t) return;
  $('tournament-blinds').textContent = '锦标赛 · LV ' + t.level + ' · ' + number(state.sb) + '/' + number(state.bb);
  const secs = t.nextBlindAt ? secondsUntil(t.nextBlindAt) : 0;
  $('tournament-clock').textContent = t.status !== 'running' ? '比赛结束 · 名次已保存' : t.target.level > t.level ? '下局升至 ' + number(t.target.sb) + '/' + number(t.target.bb) : t.nextBlindAt ? '升盲 ' + String(Math.floor(secs / 60)).padStart(2, '0') + ':' + String(secs % 60).padStart(2, '0') : '已达最高盲注';
}
function renderTournament() {
  const t = state?.tournament, vote = state?.modeVote;
  $('h-mode').textContent = vote ? '模式投票' : t ? '退出比赛' : '锦标赛';
  $('h-mode').setAttribute('aria-label', vote ? '查看模式投票' : t ? '发起退出锦标赛投票' : '发起锦标赛模式投票');
  $('h-mode').classList.toggle('mode-active', Boolean(t || vote));
  if (state?.room) { $('h-mode').classList.toggle('hidden', state.room === 'normal'); $('h-mode').textContent = state.room === 'cash' ? '借分' : '名次'; $('h-mode').setAttribute('aria-label', $('h-mode').textContent); }
  $('tournament-strip').classList.toggle('hidden', !t);
  $('spec-banner').textContent = t ? '锦标赛已开始，本场只可观战' : '观战中，本局结束后自动入座';
  $('mode-vote-panel').classList.toggle('hidden', !vote);
  $('mode-title').textContent = vote ? (vote.target === 'tournament' ? '进入锦标赛？' : '退出锦标赛？') : '比赛名次与记录';
  if (vote) {
    const me = vote.voters.find(p => p.name === myName);
    $('mode-vote-description').textContent = vote.approved ? (vote.target === 'tournament' ? '全员已同意，请看完本局结果，全部点击「下一局」后进入锦标赛。' : '全员已同意，当前局结束后切换。') : vote.initiator + ' 发起' + (vote.target === 'tournament' ? '进入锦标赛' : '退出锦标赛并恢复日常筹码') + '，需全部在场成员同意。';
    patchHTML($('mode-voters'), vote.voters.map(p => '<span class="' + (p.agreed ? 'agreed' : '') + '">' + esc(p.name) + ' · ' + (p.agreed ? '已同意' : '待确认') + '</span>').join(''));
    $('mode-yes').disabled = !connected() || !me || me.agreed || vote.approved;
    $('mode-no').disabled = !connected() || !me || vote.approved;
    if (seenModeVote !== vote.id) { seenModeVote = vote.id; openMode(); }
    if (vote.approved && vote.target === 'tournament' && acknowledgedEntryVote !== vote.id) {
      acknowledgedEntryVote = vote.id; closeMode();
    }
  } else if (seenModeVote) { seenModeVote = null; closeMode(); }
  patchHTML($('mode-ranks'), t ? tournamentRanks(t) : '<p class="score-note">当前没有进行中的比赛。可在大厅进入锦标赛。</p>');
  const finished = Boolean(state?.room === 'tournament' && t && t.status !== 'running');
  $('tournament-finish').classList.toggle('hidden', !finished); $('mode-finish-confirm').classList.toggle('hidden', !finished);
  if (finished) { const mine = t.players.find(p => p.name === myName); $('finish-summary').textContent = mine?.rank ? `比赛结束 · 你是第 ${mine.rank} 名` : '比赛结束 · 查看最终名次'; }
  updateTournamentClock();
}
$('h-mode').onclick = () => { unlockAudio(); if (state?.room === 'cash') { openCash(); return; } if (state?.room === 'tournament') { openMode(); return; } if (state?.modeVote) openMode(); else send({ type: 'mode-propose' }); };
$('mode-yes').onclick = () => { if (state?.modeVote) send({ type: 'mode-vote', id: state.modeVote.id, agree: true }); };
$('mode-no').onclick = () => { if (state?.modeVote) send({ type: 'mode-vote', id: state.modeVote.id, agree: false }); };
$('mode-close').onclick = closeMode;
$('mode-overlay').addEventListener('click', event => { if (event.target === $('mode-overlay')) closeMode(); });
$('tournament-ranking').onclick = openMode;
async function loadTournamentRecords() {
  const request = ++modeRecordRequest;
  $('mode-records').textContent = '正在读取比赛记录…';
  try {
    const response = await fetch('/api/tournaments'); if (!response.ok) throw Error('records');
    const records = await response.json(); if (request !== modeRecordRequest) return;
    $('mode-records').innerHTML = records.map(t => '<details class="tournament-history"><summary>' + esc(new Date(t.startedAt).toLocaleString('zh-CN')) + ' · ' + number(t.players.length) + ' 人 · ' + number(t.hands.length) + ' 局</summary>' + tournamentRanks(t) + '</details>').join('') || '<p class="score-note">暂无比赛记录。</p>';
  } catch { if (request === modeRecordRequest) $('mode-records').textContent = '记录加载失败，请重试。'; }
}
$('mode-load-records').onclick = loadTournamentRecords;
$('tournament-records').onclick = () => { openMode(); loadTournamentRecords(); };
function handleModeKeys(event) {
  if ($('mode-overlay').classList.contains('hidden')) return;
  if (event.key === 'Escape') closeMode();
  if (event.key === 'Tab') {
    const controls = [...$('mode-overlay').querySelectorAll('button, summary')].filter(el => !el.disabled && el.getClientRects().length);
    const index = controls.indexOf(document.activeElement);
    if (event.shiftKey && index <= 0) { event.preventDefault(); controls.at(-1)?.focus(); }
    else if (!event.shiftKey && index === controls.length - 1) { event.preventDefault(); controls[0]?.focus(); }
  }
}

const notifiedLoans = new Set();
function renderHall(rooms) {
  if (!rooms.length) return;
  for (const room of rooms) {
    const label = room.phase === 'waiting' ? '等待开局' : room.phase === 'settlement' ? '结算中' : '正在打牌';
    const status = $('room-' + room.id + '-status');
    status.classList.toggle('occupied', room.count > 0);
    status.textContent = room.count + ' 人 · ' + label;
    status.title = room.names.join('、');
    $('room-' + room.id + '-players').textContent = room.names.join('、');
    if (room.id === 'tournament') $('enter-tournament').textContent = room.tournamentStatus ? '观战锦标赛' : '进入锦标赛';
    $('enter-' + room.id).disabled = !connected();
  }
}
function enterHall(message) {
  window.PokerTableEffects?.reset();
  closeAllIn();
  window.PokerAquarium?.leave();
  token = message.token; localStorage.setItem('poker_token', token); myName = message.name; mySeat = null; state = null;
  joining = awaitingRejoin = intentionalLeave = actionPending = rebuyPending = nextPending = false;
  spectating = false; animationBaseline = true; audioBaseline = true; scrollHandNo = null; scrolledResultKey = null; lastPersonalTurn = null; seenModeVote = null;
  $('gate').classList.add('hidden'); $('app').classList.add('hidden'); $('hall').classList.remove('hidden');
  for (const id of ['hist-overlay','mode-overlay','cash-overlay']) $(id).classList.add('hidden');
  $('hall-portrait').className = 'portrait avatar-' + NAMES.indexOf(myName);
  $('hall-player').textContent = myName;
  $('log').innerHTML = '';
  $('h-leave').classList.remove('armed'); setMobilePage(0); setInfoPanel(false); setConnection('已连接','online'); renderHall(message.rooms || []);
}
for (const room of ['normal','tournament','cash']) $('enter-' + room).onclick = () => { if (send({ type:'enter-room',room })) $('enter-' + room).disabled = true; };
$('enter-aquarium').onclick = () => send({type:'enter-aquarium'});
$('hall-logout').onclick = () => { send({type:'leave'}); resetSession(); };
$('hall-history').onclick = () => openHistory($('hall-history'));
$('finish-confirm').onclick = $('mode-finish-confirm').onclick = () => send({type:'tournament-confirm'});
function openCash(name) {
  if (state?.room !== 'cash') return;
  renderCash(); if (name) $('borrow-lender').value = name;
  $('cash-overlay').classList.remove('hidden'); $('cash-close').focus();
}
function closeCash() { $('cash-overlay').classList.add('hidden'); $('h-mode').focus(); }
function renderCash() {
  if (state?.room !== 'cash') return;
  const others = [...state.players.filter(p => !p.empty && !p.departed && !p.isYou), ...(state.spectators || [])].filter(p => p.name !== myName);
  const previous = $('borrow-lender').value;
  patchHTML($('borrow-lender'), [...new Set(others.map(p => p.name))].map(name => '<option value="' + esc(name) + '">' + esc(name) + '</option>').join(''));
  if (others.some(p => p.name === previous)) $('borrow-lender').value = previous;
  $('cash-total').textContent = '本轮总量 ' + number(state.cash?.total || 250000) + ' 分（含未入桌及离桌账户）；全员离开后重置。';
  const status = { pending:'等待同意',approved:'已同意 · 下局到账',completed:'已到账',rejected:'已拒绝',cancelled:'已取消' };
  patchHTML($('borrow-requests'), [...(state.cash?.requests || [])].reverse().map(q => '<article class="borrow-request"><strong>' + esc(q.borrower) + ' 向 ' + esc(q.lender) + ' 借 ' + number(q.amount) + ' 分</strong><p>' + esc(status[q.status] || q.status) + (q.reason ? ' · ' + esc(q.reason) : '') + '</p>' + (q.status === 'pending' && q.lender === myName ? '<div class="mode-vote-actions"><button class="btn primary" data-loan="' + esc(q.id) + '" data-agree="true">同意借出</button><button class="btn danger" data-loan="' + esc(q.id) + '" data-agree="false">拒绝</button></div>' : '') + '</article>').join('') || '<p class="score-note">暂无借分记录。点击其他玩家的座位即可申请。</p>');
  const incoming = state.cash?.requests.filter(q => q.status === 'pending' && q.lender === myName) || [];
  $('h-mode').textContent = incoming.length ? '借分(' + incoming.length + ')' : '借分';
  for (const q of incoming) if (!notifiedLoans.has(q.id)) { notifiedLoans.add(q.id); showToast(`${q.borrower} 向你借 ${number(q.amount)} 分，请点击右上角「借分」处理。`); }
}
$('borrow-form').addEventListener('submit', event => { event.preventDefault(); const amount = Number($('borrow-amount').value); if (!Number.isSafeInteger(amount) || amount <= 0) { showToast('请输入正整数金额'); return; } send({type:'borrow-request',lender:$('borrow-lender').value,amount}); });
$('borrow-requests').addEventListener('click', event => { const button = event.target.closest('[data-loan]'); if (button) send({type:'borrow-decide',id:button.dataset.loan,agree:button.dataset.agree==='true'}); });
$('cash-close').onclick = closeCash;
$('cash-overlay').addEventListener('click', event => { if(event.target === $('cash-overlay')) closeCash(); });
function handleCashKeys(event) {
  if (event.key === 'Escape') closeCash();
  if (event.key === 'Tab') { const controls=[...$('cash-overlay').querySelectorAll('button,select,input')].filter(el=>!el.disabled&&el.getClientRects().length);const index=controls.indexOf(document.activeElement);if(event.shiftKey&&index<=0){event.preventDefault();controls.at(-1)?.focus();}else if(!event.shiftKey&&index===controls.length-1){event.preventDefault();controls[0]?.focus();} }
}
setMobilePage(0); updateSoundButton(); connect();

// Fit the whole table into the space left by the hand and action dock.
if (typeof ResizeObserver !== 'undefined') {
  const wrap=document.querySelector('.table-wrap'),table=document.querySelector('.table-outer');
  const fit=()=>{
    if(!wrap.clientHeight||!wrap.clientWidth)return;
    const height=wrap.clientHeight,width=wrap.clientWidth;
    const compact=window.innerWidth>500 && (window.visualViewport?.height || window.innerHeight)<=500;
    table.classList.toggle('dense-table',height<330);
    table.classList.toggle('roomy-table',window.innerWidth>960 && height>=480);
    table.classList.toggle('grand-table',window.innerWidth>960 && height>=650);
    const middle=Math.min(height*.36,height<330?76:window.innerWidth>960?140:86);
    const side=(height-middle-16)/2;
    table.style.height=height+'px';table.style.gridTemplateRows=side+'px '+middle+'px '+side+'px';
    table.style.width=width+'px';table.style.transform='none';
  };
  window.fitPokerTable = fit;
  new ResizeObserver(() => {
    fit();
    window.PokerChat?.placeBubbles();
  }).observe(wrap);
  fit();
  $('table-details').onclick=()=>{$('result-detail-copy').innerHTML=$('winner-panel').classList.contains('hidden')?'':$('winner-panel').innerHTML;$('bet-details').open=true;$('table-detail-dialog').showModal();};
  $('table-detail-close').onclick=()=>$('table-detail-dialog').close();
}


$('hall-fairness').onclick = () => { if (!$('fairness-dialog').open) $('fairness-dialog').showModal(); };
$('fairness-close').onclick = () => $('fairness-dialog').close();
$('fairness-dialog').addEventListener('click', event => {
  if (event.target !== $('fairness-dialog')) return;
  const rect = $('fairness-dialog').getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $('fairness-dialog').close();
});
