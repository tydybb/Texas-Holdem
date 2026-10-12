'use strict';

const BLIND_INTERVAL_MS = 5 * 60 * 1000;
const SMALL_BLINDS = [10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000];
function blindAt(elapsed, interval = BLIND_INTERVAL_MS) {
  const index = Math.min(SMALL_BLINDS.length - 1, Math.max(0, Math.floor(elapsed / interval)));
  return { level: index + 1, sb: SMALL_BLINDS[index], bb: SMALL_BLINDS[index] * 2 };
}
function createTournament(id, names, now = Date.now()) {
  return { id, startedAt: now, endedAt: null, status: 'running', players: names.map(name => ({ name, chips: 1000, rank: null, status: 'playing' })), hands: [] };
}
function rankGroup(group, base, value) {
  group.sort((a, b) => value(b) - value(a));
  group.forEach((p, i) => { p.rank = i && value(p) === value(group[i - 1]) ? group[i - 1].rank : base + i; });
}
function settleTournament(t, entries, now = Date.now()) {
  if (t.status !== 'running') return;
  const opening = new Map(entries.map(p => [p.name, p.startingChips ?? p.chips]));
  for (const p of t.players.filter(p => p.rank === null)) {
    const entry = entries.find(e => e.name === p.name);
    if (entry) { p.chips = entry.chips; if (entry.departed) p.status = 'withdrawn'; }
  }
  const alive = t.players.filter(p => p.rank === null && p.chips > 0 && p.status !== 'withdrawn');
  const out = t.players.filter(p => p.rank === null && !alive.includes(p));
  rankGroup(out, alive.length + 1, p => opening.get(p.name) ?? p.chips);
  for (const p of out) { if (p.status !== 'withdrawn') p.status = 'eliminated'; p.endedAt = now; }
  if (alive.length <= 1) {
    if (alive[0]) { alive[0].rank = 1; alive[0].status = 'winner'; }
    t.status = 'finished'; t.endedAt = now;
  }
}
function closeTournament(t, status = 'aborted', now = Date.now()) {
  if (t.status !== 'running') return;
  t.status = status; t.endedAt = now;
  const remaining = t.players.filter(p => p.rank === null);
  // 中断不能把未完成的手牌结果伪造成最终名次。
  if (status !== 'interrupted') rankGroup(remaining, 1, p => p.chips);
  for (const p of remaining) p.status = status;
}
module.exports = { BLIND_INTERVAL_MS, SMALL_BLINDS, blindAt, createTournament, settleTournament, closeTournament };
