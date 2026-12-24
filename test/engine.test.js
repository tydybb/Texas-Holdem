'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { score5, best7, bestHand, scoreNum, handDesc, cardStr, buildPots } = require('../engine');

const ranks = '23456789TJQKA';
const suits = 'shdc';
const cards = text => text.split(' ').map(card => ranks.indexOf(card[0]) * 4 + suits.indexOf(card[1]));
const score = text => score5(cards(text));

test('all nine poker categories outrank every lower category, despite tuple length', () => {
  const hands = [
    'As Kh Qd Jc 9s', // high card
    '2s 2h Ad Kc Qs', // pair
    '2s 2h 3d 3c As',
    '2s 2h 2d Ac Ks',
    '2s 3h 4d 5c 6s',
    'As Js 8s 4s 2s',
    '2s 2h 2d 3c 3s',
    '2s 2h 2d 2c As',
    '2s 3s 4s 5s 6s',
  ];
  hands.forEach((hand, category) => assert.equal(score(hand)[0], category));
  for (let higher = 1; higher < hands.length; higher++) {
    for (let lower = 0; lower < higher; lower++) {
      assert.ok(scoreNum(score(hands[higher])) > scoreNum(score(hands[lower])),
        `${handDesc(score(hands[higher]))} must beat ${handDesc(score(hands[lower]))}`);
    }
  }
});

test('kickers break ties in descending order and suits never break ties', () => {
  assert.ok(scoreNum(score('As Ah Kd Qc 9s')) > scoreNum(score('Ad Ac Kh Qs 8d')));
  assert.ok(scoreNum(score('Ks Kh 2d 2c As')) > scoreNum(score('Qs Qh Jd Jc As')));
  assert.ok(scoreNum(score('5s 5h 5d 2c 2s')) > scoreNum(score('4s 4h 4d Ac As')));
  assert.equal(scoreNum(score('As Ah Kd Qc 9s')), scoreNum(score('Ad Ac Kh Qs 9d')));
});

test('ace-low straight and straight flush lose to six-high', () => {
  assert.equal(score('As 2h 3d 4c 5s')[0], 4);
  assert.equal(score('As 2h 3d 4c 5s')[1], 3);
  assert.ok(scoreNum(score('2s 3h 4d 5c 6s')) > scoreNum(score('As 2h 3d 4c 5s')));
  assert.equal(score('As 2s 3s 4s 5s')[0], 8);
  assert.ok(scoreNum(score('2s 3s 4s 5s 6s')) > scoreNum(score('As 2s 3s 4s 5s')));
});

test('best7 handles five through seven cards and finds stronger short tuples', () => {
  assert.equal(scoreNum(best7(cards('As Kh Qd Jc 9s'))), scoreNum(score('As Kh Qd Jc 9s')));
  assert.equal(best7(cards('As Ah Kd Qc Js 9h'))[0], 1);
  assert.equal(best7(cards('2s 2h 2d 2c As Kh Qd'))[0], 7);
  assert.equal(best7(cards('Ts Js Qs Ks As 2h 3d'))[0], 8);
  assert.equal(cardStr(cards('As')[0]), 'A♠');
  assert.match(handDesc(best7(cards('Ts Js Qs Ks As 2h 3d'))), /同花顺/);
});

test('unequal all-ins retain departed contributors and fold dead money into eligible pots', () => {
  const short = { name: 'short', seat: 0, totalBet: 50, folded: false, allin: true, departed: true };
  const medium = { name: 'medium', seat: 1, totalBet: 100, folded: false, allin: true };
  const deep = { name: 'deep', seat: 2, totalBet: 200, folded: false };
  const folded = { name: 'folded', seat: 3, totalBet: 200, folded: true, departed: true };
  const pots = buildPots([short, medium, deep, folded]);
  assert.equal(pots.reduce((sum, pot) => sum + pot.amount, 0), 550);
  const amounts = new Map(pots.map(pot => [pot.eligible.map(p => p.name).sort().join(','), pot.amount]));
  assert.equal(amounts.get('deep,medium,short'), 200);
  assert.equal(amounts.get('deep,medium'), 150);
  assert.equal(amounts.get('deep'), 200);
  assert.ok(pots.flatMap(pot => pot.eligible).includes(short), 'departed all-in keeps winning eligibility');
  assert.ok(!pots.flatMap(pot => pot.eligible).includes(folded));
  assert.equal(short.totalBet, 50, 'building pots does not consume contribution snapshots');
});

test('folded unmatched excess stays accounted for rather than disappearing', () => {
  const live = { name: 'live', seat: 0, totalBet: 20, folded: false };
  const folded = { name: 'folded', seat: 1, totalBet: 50, folded: true, departed: true };
  const pots = buildPots([live, folded]);
  assert.equal(pots.reduce((sum, pot) => sum + pot.amount, 0), 70);
  assert.equal(pots.filter(pot => pot.eligible.includes(live)).reduce((sum, pot) => sum + pot.amount, 0), 40);
  assert.equal(pots.filter(pot => pot.eligible.length === 0).reduce((sum, pot) => sum + pot.amount, 0), 30);
});

test('bestHand returns the actual royal flush five while retaining best7 scores', () => {
  assert.equal(typeof bestHand, 'function', 'export bestHand for showdown display');
  const input = cards('Ts Js Qs Ks As 2h 3d');
  const result = bestHand(input);
  assert.deepEqual(result.score, best7(input));
  assert.deepEqual(result.cards, cards('As Ks Qs Js Ts'));
  assert.match(result.desc, /同花顺/);
  assert.deepEqual(input, cards('Ts Js Qs Ks As 2h 3d'), 'selection does not alter the original cards');
});

test('bestHand orders wheel and repeated ranks deterministically without showing unused cards', () => {
  assert.equal(typeof bestHand, 'function', 'export bestHand for showdown display');
  const wheel = cards('Ah As 2d 3h 4c 5s Kd');
  assert.deepEqual(bestHand(wheel).cards, cards('5s 4c 3h 2d As'));
  assert.deepEqual(bestHand([...wheel].reverse()).cards, bestHand(wheel).cards);
  const fullHouse = bestHand(cards('Ks Kh Kd As Ah 2c 3s'));
  assert.deepEqual(fullHouse.cards, cards('Ks Kh Kd As Ah'));
  assert.deepEqual(fullHouse.score, score('Ks Kh Kd As Ah'));
  const quads = bestHand(cards('2s 2h 2d 2c As Kh Qd'));
  assert.deepEqual(quads.cards, cards('2s 2h 2d 2c As'));
  assert.deepEqual(score5(quads.cards), quads.score);
});

test('bestHand describes made ranks and kickers in readable showdown text', () => {
  assert.equal(bestHand(cards('As Ah Kd Qc Js 9h 2d')).desc, '一对 A · K Q J 踢脚');
  assert.equal(bestHand(cards('As 2h 3d 4c 5s Kh Qd')).desc, '顺子 · 5 高');
  assert.equal(bestHand(cards('Ks Kh Kd As Ah 2c 3s')).desc, '葫芦 · K 三条 / A 一对');
  assert.match(handDesc(score('As Ah Kd Qc Js')), /^一对\(/, 'legacy handDesc remains compatible');
});

test('next card hints identify direct draws and never promise runner-runner or river upgrades',()=>{
 const {nextCardHints}=require('../engine');
 assert.ok(nextCardHints(cards('As Ks 9s 2s 3d')).includes('同花'));
 assert.ok(nextCardHints(cards('As 2d 3h 4c 9s')).includes('顺子'));
 assert.ok(nextCardHints(cards('5s 6d 8h 9c Ks')).includes('顺子'));
 assert.ok(!nextCardHints(cards('As Ks 9s 2d 3d')).includes('同花'));
 assert.deepEqual(nextCardHints(cards('As Ks 9s 2s 3d 4c 5h')),[]);
 assert.equal(nextCardHints(cards('As Ah Ad Kc Ks'))[0],'四条');
});

test('draw hints omit ordinary pairing and two-pair possibilities',()=>{
 const {nextCardHints}=require('../engine');
 assert.deepEqual(nextCardHints(cards('8s Js 2h 5d Ac')),[]);
 assert.ok(nextCardHints(cards('8s Js 2h 5d Ac 9h')).every(h=>!['一对','两对','三条'].includes(h)));
});

test('personal draws list all categories, exact outs, wheel and double-ended ranks',()=>{
 const {nextCardDraws}=require('../engine');
 const draws=nextCardDraws(cards('8s 9s'),cards('Ts Js 2h'));
 assert.deepEqual(draws.map(d=>d.name),['同花顺','同花','顺子']);
 assert.equal(draws[0].count,2);assert.deepEqual(draws[0].outs.map(c=>c.slice(0,-1)),['7','Q']);
 assert.equal(draws[1].count,9);assert.equal(draws[1].needed,'任意♠');
 assert.equal(draws[2].count,8);assert.equal(draws[2].needed,'7 / Q');
 const wheel=nextCardDraws(cards('As 2h'),cards('3d 4c Ks')).find(d=>d.name==='顺子');
 assert.equal(wheel.count,4);assert.equal(wheel.needed,'5');
 assert.equal(new Set(draws.flatMap(d=>d.outs)).size,15,'overlapping categories must not double count outs');
});
test('draws omit shared-board upgrades, ordinary pairing, runner-runner and river',()=>{
 const {nextCardDraws}=require('../engine');
 assert.deepEqual(nextCardDraws(cards('2s 3h'),cards('8s 9d Th Jc')),[]);
 assert.ok(!nextCardDraws(cards('As 2h'),cards('9s 9h 9d 3c')).some(d=>d.name==='四条'),'quad board with personal kicker is not a personal improvement');
 assert.deepEqual(nextCardDraws(cards('As Ks'),cards('9s 3d 2c')),[]);
 assert.deepEqual(nextCardDraws(cards('8s Js'),cards('2h 5d Ac')),[]);
 assert.deepEqual(nextCardDraws(cards('As Ks'),cards('9s 2s 3d 4c 5h')),[]);
});
test('draws can include full house and quads, never expose known cards as outs',()=>{
 const {nextCardDraws}=require('../engine');const hole=cards('As Ah'),board=cards('Ad Kc 2s');
 const draws=nextCardDraws(hole,board);
 assert.deepEqual(draws.map(d=>d.name),['四条','葫芦']);
 assert.equal(draws[0].count,1);assert.equal(draws[1].count,6);
 assert.ok(draws.every(d=>d.outs.every(c=>![...hole,...board].map(cardStr).includes(c))));
});
