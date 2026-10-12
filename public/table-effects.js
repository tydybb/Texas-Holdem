/* Presentation only: authoritative turns and deadlines are never delayed. */
(() => {
  let handKey = '', actionTimer, revealTimer, revealing = false, baseline = true;
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
  const table = () => document.querySelector('.table-outer');
  function reset() {
    for (const id of timers) clearTimeout(id); timers.clear(); revealing = false; baseline = true;
    document.querySelectorAll('.action-float,.showdown-title,.showdown-burst,.victory-title').forEach(el => el.remove());
    table()?.classList.remove('turn-transition','reveal-pending');
  }
  function victory(next) {
    const names = [...new Set((next.winnerDetails || []).filter(w => w.win > 0).map(w => w.name))];
    if (!names.length) return;
    const el = document.createElement('div'); el.className = 'victory-title';
    el.textContent = `🏆 ${names.join('、')} 胜利`;
    table()?.appendChild(el); later(() => el.remove(),2400);
  }
  function update(previous, next) {
    const root = table(); if (!root) return;
    const key = `${next.room}:${next.handNo}`;
    if (key !== handKey) { reset(); handKey = key; }
    const skip = baseline; baseline = false;
    if (skip || !previous || previous.room !== next.room || previous.handNo !== next.handNo || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lastSeq = Math.max(0, ...(previous.actions || []).map(a => a.seq));
    const actions = (next.actions || []).filter(a => a.seq > lastSeq && ['call','raise','check','fold'].includes(a.action));
    for (const row of actions) {
      const seat = root.querySelector(`.seat[data-seat="${row.seat}"]`); if (!seat) continue;
      const el = document.createElement('div'); el.className = 'action-float' + (row.allin ? ' action-float-allin' : '') + ([2,3,4].includes(Number(seat.dataset.visual)) ? ' action-float-down' : '');
      const amount = Number(row.paid || 0).toLocaleString('zh-CN');
      el.textContent = row.allin ? `全下 ${amount}` : row.action === 'raise' ? `${row.to === row.increment ? '下注' : '加注 +'}${Number(row.increment || 0).toLocaleString('zh-CN')}` : row.action === 'call' ? `跟注 ${amount}` : row.action === 'fold' ? '弃牌' : '过牌';
      const info = seat.querySelector('.seat-info');
      if (info) el.style.top = (info.offsetTop + ([2,3,4].includes(Number(seat.dataset.visual)) ? info.offsetHeight - 12 : 12)) + 'px';
      seat.appendChild(el); later(() => el.remove(), 1100);
    }
    if (actions.length) {
      root.classList.add('turn-transition'); clearTimeout(actionTimer);
      actionTimer = later(() => root.classList.remove('turn-transition'), 650);
    }
    const showdown = ['showdown','settlement'].includes(next.phase) && (next.revealed || []).length > 0;
    if (showdown && !['showdown','settlement'].includes(previous.phase)) {
      revealing = true; root.classList.add('reveal-pending');
      const title = document.createElement('div'); title.className = 'showdown-title'; title.textContent = '开牌'; root.appendChild(title);
      const burst = document.createElement('div'); burst.className = 'showdown-burst'; burst.setAttribute('aria-hidden','true');
      for (let i = 0; i < 24; i++) {
        const coin = document.createElement('i'); const angle = i * Math.PI * 2 / 24;
        coin.className = 'showdown-coin'; coin.textContent = '♦';
        coin.style.setProperty('--coin-x', `${Math.cos(angle) * (90 + (i % 3) * 22)}px`);
        coin.style.setProperty('--coin-y', `${Math.sin(angle) * (58 + (i % 4) * 14)}px`);
        coin.style.setProperty('--coin-spin', `${180 + i * 47}deg`);
        if (actions.length) coin.style.animationDelay = '650ms';
        burst.appendChild(coin);
      }
      root.appendChild(burst);
      if (actions.length) title.style.animationDelay = '650ms';
      clearTimeout(revealTimer);
      revealTimer = later(() => { revealing = false; root.classList.remove('reveal-pending'); title.remove(); burst.remove(); victory(next); }, actions.length ? 1550 : 900);
    } else if (revealing) root.classList.add('reveal-pending');
    else if (next.phase === 'settlement' && !['showdown','settlement'].includes(previous.phase)) later(() => victory(next), actions.length ? 650 : 0);
  }
  window.PokerTableEffects = { update, reset };
})();
