'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const INITIAL = 50000;
function createCashStore(dataDir, names) {
  const file = path.join(dataDir, 'cash.json');
  let saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { rounds: [] };
  if (!saved || !Array.isArray(saved.rounds)) throw Error('五万分记录格式错误');
  let current = null;
  const copy = x => JSON.parse(JSON.stringify(x));
  function save() {
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = file + '.' + crypto.randomUUID() + '.tmp';
    try { fs.writeFileSync(temp, JSON.stringify(saved, null, 2)); fs.renameSync(temp, file); }
    catch (e) { try { fs.unlinkSync(temp); } catch {} throw e; }
  }
  // 身份/手牌无法跨进程恢复，明确结束旧轮并保留明细。
  if (saved.rounds.some(r => r.status === 'active')) {
    for (const r of saved.rounds) if (r.status === 'active') {
      r.status = 'interrupted'; r.endedAt = Date.now();
      for (const q of r.requests || []) if (['pending','approved'].includes(q.status)) { q.status = 'cancelled'; q.reason = '服务中断，未转分'; }
    }
    save();
  }
  function begin() {
    if (!current) { current = { id: crypto.randomUUID(), status: 'active', startedAt: Date.now(), balances: Object.fromEntries(names.map(n => [n, INITIAL])), requests: [], hands: [] }; saved.rounds.push(current); save(); }
    return current;
  }
  function balance(name) { if (!names.includes(name)) throw Error('角色无效'); return begin().balances[name]; }
  function settle(rec) {
    const r = begin();
    for (const e of rec.entries) r.balances[e.name] = e.chipsAfter;
    if (Object.values(r.balances).some(n => !Number.isSafeInteger(n) || n < 0) || Object.values(r.balances).reduce((a,b)=>a+b,0) !== names.length * INITIAL) throw Error('五万分筹码总量校验失败');
    r.hands.push(rec); save();
  }
  function request(borrower, lender, amount, members) {
    const r = begin();
    if (!members.includes(borrower) || !members.includes(lender) || borrower === lender) throw Error('请选择当前牌桌的其他玩家');
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > names.length * INITIAL) throw Error('借分金额必须为有效正整数');
    if (r.requests.some(q => q.borrower === borrower && ['pending','approved'].includes(q.status))) throw Error('请先处理上一笔借分申请');
    const q = { id: crypto.randomUUID(), borrower, lender, amount, status: 'pending', requestedAt: Date.now() };
    r.requests.push(q); save(); return copy(q);
  }
  function decide(name, id, agree) {
    const q = current?.requests.find(q => q.id === id);
    if (!q || q.lender !== name || q.status !== 'pending' || typeof agree !== 'boolean') throw Error('借分申请已失效或无权处理');
    q.status = agree ? 'approved' : 'rejected'; q.decidedAt = Date.now(); save();
  }
  function cancel(name) {
    if (!current) return;
    for (const q of current.requests) if ([q.borrower,q.lender].includes(name) && ['pending','approved'].includes(q.status)) { q.status = 'cancelled'; q.reason = '一方已离桌'; }
    save();
  }
  function apply(members) {
    if (!current) return [];
    const changes = [];
    for (const q of current.requests.filter(q => q.status === 'approved')) {
      if (!members.includes(q.borrower) || !members.includes(q.lender) || current.balances[q.lender] < q.amount) { q.status = 'cancelled'; q.reason = '离桌或到账时余额不足'; }
      else { current.balances[q.lender] -= q.amount; current.balances[q.borrower] += q.amount; q.status = 'completed'; q.completedAt = Date.now(); }
      changes.push(copy(q));
    }
    if (changes.length) save(); return changes;
  }
  function end() { if (current) { current.status = 'finished'; current.endedAt = Date.now(); save(); current = null; } }
  return { balance, settle, request, decide, cancel, apply, end, state: () => current ? copy({ id: current.id, status: current.status, balances: current.balances, requests: current.requests.slice(-50) }) : null, history: () => copy(saved.rounds).reverse() };
}
module.exports = { createCashStore, INITIAL };
