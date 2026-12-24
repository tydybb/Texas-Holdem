'use strict';

const RANK_NAMES = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_NAMES = ['♠', '♥', '♦', '♣'];
const HAND_NAMES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'];

function cardStr(card) { return RANK_NAMES[card >> 2] + SUIT_NAMES[card & 3]; }

function score5(cards) {
  if (cards.length !== 5) throw new Error('牌型评估需要五张牌');
  const ranks = cards.map(c => c >> 2).sort((a, b) => b - a);
  const flush = cards.every(c => (c & 3) === (cards[0] & 3));
  const unique = [...new Set(ranks)];
  let straightHigh = null;
  if (unique.length === 5) {
    if (unique[0] - unique[4] === 4) straightHigh = unique[0];
    else if (unique.join(',') === '12,3,2,1,0') straightHigh = 3;
  }
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) || 0) + 1);
  const groups = [...counts].map(([rank, count]) => ({ rank, count }))
    .sort((a, b) => b.count - a.count || b.rank - a.rank);
  if (flush && straightHigh !== null) return [8, straightHigh];
  if (groups[0].count === 4) return [7, groups[0].rank, groups[1].rank];
  if (groups[0].count === 3 && groups[1].count === 2) return [6, groups[0].rank, groups[1].rank];
  if (flush) return [5, ...ranks];
  if (straightHigh !== null) return [4, straightHigh];
  if (groups[0].count === 3) return [3, groups[0].rank, groups[1].rank, groups[2].rank];
  if (groups[0].count === 2 && groups[1].count === 2) return [2, Math.max(groups[0].rank, groups[1].rank), Math.min(groups[0].rank, groups[1].rank), groups[2].rank];
  if (groups[0].count === 2) return [1, groups[0].rank, ...groups.slice(1).map(g => g.rank)];
  return [0, ...ranks];
}

// 固定六位：牌型等级永远先于踢脚比较，不能比较变长数字。
function scoreNum(score) {
  let value = 0;
  for (let i = 0; i < 6; i++) value = value * 15 + (score[i] ?? 0);
  return value;
}

function bestHand(cards) {
  if (cards.length < 5 || cards.length > 7) throw new Error('比牌需要五至七张牌');
  // Stable suit order chooses the same physical five when equal ranks offer
  // several equivalent combinations; suits never change the poker score.
  cards = [...cards].sort((a, b) => a - b);
  let best = null;
  let selected = null;
  let value = -1;
  for (let a = 0; a < cards.length - 4; a++)
    for (let b = a + 1; b < cards.length - 3; b++)
      for (let c = b + 1; c < cards.length - 2; c++)
        for (let d = c + 1; d < cards.length - 1; d++)
          for (let e = d + 1; e < cards.length; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            const score = score5(five);
            const candidate = scoreNum(score);
            if (candidate > value) { value = candidate; best = score; selected = five; }
          }
  const rankOrder = best[0] === 4 || best[0] === 8
    ? best[1] === 3 ? [3, 2, 1, 0, 12] : Array.from({ length: 5 }, (_, index) => best[1] - index)
    : best.slice(1);
  selected.sort((a, b) => rankOrder.indexOf(a >> 2) - rankOrder.indexOf(b >> 2) || (a & 3) - (b & 3));
  return { score: best, cards: selected, desc: showdownDesc(best) };
}

function best7(cards) { return bestHand(cards).score; }

function handDesc(score) {
  return HAND_NAMES[score[0]] + '(' + score.slice(1).map(r => RANK_NAMES[r]).join('') + ')';
}

function showdownDesc(score) {
  const ranks = score.slice(1).map(rank => RANK_NAMES[rank]);
  const kickers = from => ranks.slice(from).join(' ') + ' 踢脚';
  switch (score[0]) {
    case 1: return `一对 ${ranks[0]} · ${kickers(1)}`;
    case 2: return `两对 ${ranks[0]}、${ranks[1]} · ${kickers(2)}`;
    case 3: return `三条 ${ranks[0]} · ${kickers(1)}`;
    case 4: return `顺子 · ${ranks[0]} 高`;
    case 6: return `葫芦 · ${ranks[0]} 三条 / ${ranks[1]} 一对`;
    case 7: return `四条 ${ranks[0]} · ${kickers(1)}`;
    case 8: return `同花顺 · ${ranks[0]} 高`;
    default: return `${HAND_NAMES[score[0]]} · ${ranks.join(' ')}`;
  }
}

function buildPots(participants) {
  const contributions = participants.filter(p => p.totalBet > 0).map(p => ({ p, remaining: p.totalBet }));
  const pots = [];
  while (contributions.some(c => c.remaining > 0)) {
    const level = Math.min(...contributions.filter(c => c.remaining > 0).map(c => c.remaining));
    const contributors = contributions.filter(c => c.remaining > 0);
    const eligible = contributors.map(c => c.p).filter(p => !p.folded);
    const amount = level * contributors.length;
    for (const contribution of contributors) contribution.remaining -= level;
    const previous = pots[pots.length - 1];
    if (previous && previous.eligible.length === eligible.length && previous.eligible.every(p => eligible.includes(p))) previous.amount += amount;
    else pots.push({ amount, eligible });
  }
  return pots;
}

// Enumerate hypothetical next cards from public information only. These are
// possible improvements, not guaranteed winning outs or knowledge of the deck.
function nextCardDraws(hole, board) {
  if(hole.length!==2 || ![3,4].includes(board.length)) return [];
  const known=[...hole,...board], current=bestHand(known).score[0];
  const groups=new Map();
  for(let candidate=0;candidate<52;candidate++) {
    if(known.includes(candidate))continue;
    const after=[...known,candidate], boardAfter=[...board,candidate];
    const shared=boardAfter.length===5?score5(boardAfter):null;
    for(let a=0;a<after.length-4;a++)for(let b=a+1;b<after.length-3;b++)
    for(let c=b+1;c<after.length-2;c++)for(let d=c+1;d<after.length-1;d++)for(let e=d+1;e<after.length;e++) {
      const five=[after[a],after[b],after[c],after[d],after[e]];
      if(!five.includes(candidate))continue;
      const score=score5(five),category=score[0];
      if(category<4 || category<=current)continue;
      // A private kicker next to four board cards is not a personal quad draw.
      const core=category===7?five.filter(card=>(card>>2)===score[1]):five;
      if(!core.some(card=>hole.includes(card)))continue;
      if(shared && scoreNum(shared)>=scoreNum(score))continue;
      // A straight-flush out also completes both the flush and the straight.
      for(const target of category===8?[8,5,4]:[category]) {
        if(target<=current)continue;
        if(!groups.has(target))groups.set(target,{outs:new Set(),support:new Set()});
        const group=groups.get(target);group.outs.add(candidate);
        for(const card of core)if(card!==candidate)group.support.add(card);
      }
    }
  }
  return [...groups].sort(([a],[b])=>b-a).map(([category,group])=>{
    const outs=[...group.outs].sort((a,b)=>a-b);
    const suit=outs[0]&3;
    const anySuit=category===5 && outs.every(card=>(card&3)===suit) && outs.length===13-known.filter(card=>(card&3)===suit).length;
    const ranks=[...new Set(outs.map(card=>card>>2))];
    const needed=anySuit?'任意'+SUIT_NAMES[suit]:ranks.map(rank=>{
      const matching=outs.filter(card=>(card>>2)===rank);
      return matching.length===4-known.filter(card=>(card>>2)===rank).length?RANK_NAMES[rank]:matching.map(cardStr).join('、');
    }).join(' / ');
    return {category,name:HAND_NAMES[category],count:outs.length,needed,outs:outs.map(cardStr),supportCards:[...group.support].map(cardStr)};
  });
}
function nextCardHints(cards) {
  return nextCardDraws(cards.slice(0,2),cards.slice(2)).map(draw=>draw.name);
}

module.exports = { nextCardHints, nextCardDraws, cardStr, score5, scoreNum, best7, bestHand, handDesc, buildPots };
