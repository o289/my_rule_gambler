import assert from 'node:assert/strict';
import { test } from 'node:test';
import { betTable, payout } from '../../game/roulette/bets';
import type { RouletteState } from '../../game/roulette/model';
import { rouletteSettings as settings } from '../../game/roulette/settings';
import { makeRouletteGame, projectRoulette } from '../../game/roulette/server/definition';
import { advanceRoulette, applyCommand, createRoulette, npcSpin } from '../../game/roulette/server/rules';
import { readSnapshot } from '../../game/roulette/server/snapshot';

const seats = (count: number) => Array.from({ length: count }, (_, slot) => ({ id: `p${slot}`, name: `Player ${slot}`, slot }));
const zero = () => 0;
const last = () => 0.999;
function position(kind: string, ...pockets: number[]) {
  const bet = betTable.find(entry => entry.kind === kind && (pockets.length === 0 || entry.pockets.join() === pockets.join()));
  assert.ok(bet, `missing ${kind}: ${pockets}`);
  return bet.id;
}
function advance(state: RouletteState, random = zero) {
  assert.notEqual(state.deadline, null);
  const next = advanceRoulette(state, state.deadline ?? 0, random);
  assert.deepEqual(readSnapshot(JSON.parse(JSON.stringify(next))), next);
  return next;
}
function command(state: RouletteState, id: string, payload: object, random = zero) {
  const now = state.phaseStartedAt + (state.phase === 'dealer' ? settings.cameraMs : 0);
  return applyCommand(state, id, { turn: state.turn, ...payload }, now, random);
}
function accept(state: RouletteState, id: string, payload: object) {
  const next = command(state, id, payload);
  assert.ok(next, JSON.stringify(payload));
  return next;
}

test('欧州式の全BET種とゼロ周辺に対応し、元本と重複的中を精算する', () => {
  const cases = [
    ['straight', [0], 35], ['split', [0, 1], 17], ['split', [0, 2], 17], ['split', [0, 3], 17],
    ['trio', [0, 1, 2], 11], ['trio', [0, 2, 3], 11], ['first-four', [0, 1, 2, 3], 8],
    ['street', [1, 2, 3], 11], ['corner', [13, 14, 16, 17], 8], ['six-line', [1, 2, 3, 4, 5, 6], 5],
  ] as const;
  for (const [kind, pockets, multiplier] of cases) {
    const id = position(kind, ...pockets);
    assert.equal(payout([[id, '10']], pockets[0]).returned, BigInt(multiplier + 1) * 10n);
  }
  const standard = ['dozen', 'column', 'red', 'black', 'odd', 'even', 'low', 'high'];
  for (const kind of standard) {
    const id = position(kind);
    assert.equal(payout([[id, '10']], 0).net, -10n);
  }
  const column = betTable[position('column')];
  assert.deepEqual(column?.pockets, [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34]);
  assert.deepEqual(payout([[position('straight', 0), '10'], [position('split', 0, 1), '20'], [position('red'), '10']], 0),
    { returned: 720n, net: 680n, bestMultiplier: 35 });
  assert.equal(betTable.some(bet => bet.kind === 'split' && bet.pockets.join() === '3,4'), false);
  assert.equal(payout([[position('straight', 0), '100000000000000000000']], 0).returned, 3600000000000000000000n);
});

test('全人数でランダム配役を定義し、BET変更・ALL IN・確定・時間切れを適用する', () => {
  for (let count = 3; count <= 8; count += 1) {
    const setup = createRoulette(seats(count), 10, last);
    assert.equal(setup.players.filter(player => player.role === 'wolf').length, 1);
    assert.equal(setup.players.at(-1)?.role, 'wolf');
    assert.equal(setup.players.filter(player => player.role === 'dealer').length, count === 3 ? 0 : 1);
    assert.deepEqual(readSnapshot(setup, seats(count)), setup);
  }
  const spot = position('straight', 0);
  const red = position('red');
  let state = createRoulette(seats(4), 100, zero);
  assert.equal(state.deadline, 100 + settings.bettingMs);
  assert.equal(command(state, 'p1', {type:'set-bet', position: spot, coins: 10}), undefined, 'dealer may not bet');
  assert.equal(command(state, 'p2', {type:'set-bet', position: spot, coins: 11}), undefined);
  state = accept(state, 'p2', {type:'set-bet', position: spot, coins: 10});
  state = accept(state, 'p2', {type:'set-bet', position: red, coins: 20});
  state = accept(state, 'p2', {type:'set-bet', position: red, coins: 0});
  state = accept(state, 'p2', {type:'set-bet', position: red, coins: 'all-in'});
  assert.deepEqual(state.players[2]?.bets, [[spot, '10'], [red, '990']]);
  assert.equal(command(state, 'p2', {type:'set-bet', position: spot, coins: 20}), undefined);
  state = accept(state, 'p2', {type:'confirm-bets'});
  assert.equal(command(state, 'p2', {type:'set-bet', position: spot, coins: 0}), undefined);
  assert.equal(command(state, 'p3', {type:'confirm-bets', turn: 2}), undefined);
  assert.equal(applyCommand(state, 'p3', {type:'confirm-bets', turn:1}, state.deadline ?? 0, zero), undefined);
  state = advance(state);
  assert.equal(state.phase, 'dealer');
  assert.equal(state.deadline, state.phaseStartedAt + settings.dealerMs);
  assert.ok(state.players.filter(player => player.role !== 'dealer').every(player => player.confirmed));
  assert.deepEqual(advance(state).spin, { pocket: 0, rigged: false });
});

test('出目・役職・投票を必要な相手と時点にだけ配信し、観戦者は操作できない', () => {
  let state = createRoulette(seats(5), 0, zero);
  const definition = makeRouletteGame(zero);
  assert.deepEqual(projectRoulette(state,'p0').self?.allies, [{id:'p1',role:'dealer'}]);
  assert.deepEqual(projectRoulette(state,'p1').self?.allies, [{id:'p0',role:'wolf'}]);
  assert.deepEqual(projectRoulette(state,'p2').self?.allies, []);
  assert.equal(projectRoulette(state,'stranger').self, null);
  const bet = position('straight', 36);
  state = accept(state, 'p2', {type:'set-bet', position:bet, coins:100});
  state = advance(state);
  assert.equal(command(state, 'p0', {type:'set-pocket', pocket:36}), undefined);
  assert.equal(applyCommand(state, 'p1', {type:'set-pocket', pocket:36, turn:state.turn}, state.phaseStartedAt, zero), undefined);
  state = accept(state, 'p1', {type:'set-pocket', pocket:36});
  assert.equal(state.deadline, state.phaseStartedAt + settings.spinMs);
  const visible = JSON.stringify(definition.view(state,'p2'));
  assert.equal(projectRoulette(state,'p2').outcome, null);
  assert.doesNotMatch(visible, /"spin":|"rigged":|"ballots":/);
  const landing = advance(state);
  assert.equal(projectRoulette(landing, 'p2').outcome, 36);
  assert.equal(landing.deadline, landing.phaseStartedAt + settings.landingMs);
  assert.equal(landing.history.length, 0);
  const settled = advance(landing);
  assert.equal(projectRoulette(settled,'p2').outcome, 36);
  assert.equal(settled.history[0]?.ledger.find(entry => entry.id === 'p2')?.net, '3500');
  assert.equal(settled.deadline, settled.phaseStartedAt + settings.bigWinMs);
  assert.equal(advanceRoulette(settled, state.deadline ?? 0, zero), settled);
  state = advance(advance(settled));
  assert.equal(command(state, 'p0', {type:'accuse'}), undefined);
  assert.equal(command(state, 'p1', {type:'vote', target:'p0'}), undefined);
  assert.equal(command(state, 'p2', {type:'vote', target:'p2'}), undefined);
  state = accept(state, 'p2', {type:'accuse'});
  state = accept(state, 'p3', {type:'accuse'});
  assert.equal(command(state,'p2',{type:'abstain'}), undefined);
  assert.doesNotMatch(JSON.stringify(definition.view(state,'p4')), /"ballots":|"accuse"/);
  assert.equal(advance(state).winner, 'citizens');
  assert.equal(command(advance(state), 'p3', {type:'abstain'}), undefined);
});

function voting(count: number) {
  let state = createRoulette(seats(count), 0, zero);
  for (let i = 0; i < 6; i += 1) state = advance(state);
  assert.equal(state.phase, 'voting');
  return state;
}

test('告発失敗後に過半数を再計算し、棄権と無効票を正しく扱う', () => {
  let state = voting(7);
  state = accept(state,'p2',{type:'accuse'});
  state = accept(state,'p3',{type:'accuse'});
  state = accept(state,'p0',{type:'vote',target:'p2'});
  for (const id of ['p4','p5','p6']) state = accept(state,id,{type:'vote',target:'p0'});
  const outcome = advance(state);
  assert.equal(outcome.winner, 'citizens');
  assert.deepEqual(outcome.history[0]?.expelled.map(item => [item.id,item.role]), [['p2','citizen'],['p3','citizen'],['p0','wolf']]);
  const viewer = projectRoulette(outcome, 'p2');
  assert.equal(viewer.self?.mayVote, false);
  assert.equal(viewer.players.find(player => player.id === 'p2')?.revealedRole, 'citizen');
  assert.deepEqual(viewer.history[0]?.expelled[0], { id: 'p2', role: 'citizen' });
  assert.doesNotMatch(JSON.stringify(viewer), /"reason"|"rigged"|"ballots"/);

  state = voting(5);
  for (const id of ['p2','p3']) state = accept(state,id,{type:'vote',target:'p0'});
  assert.equal(advance(state).winner, null, 'two votes are not a majority of four live voters');
  state = accept(state,'p4',{type:'vote',target:'p0'});
  assert.equal(advance(state).winner, 'citizens');

  state = voting(4);
  state = accept(state,'p2',{type:'accuse'});
  state = accept(state,'p3',{type:'vote',target:'p0'});
  assert.equal(advance(state).winner, 'wolves', 'the instant win is resolved before the vote');
});

test('破産の同時成立では市民を優先し、20ターン目の順位では単独1位だけが人狼勝利になる', () => {
  let state = createRoulette(seats(4),0,zero);
  const bet = position('straight', 36);
  for (const id of ['p0','p2']) state = accept(state,id,{type:'set-bet',position:bet,coins:'all-in'});
  state = advance(advance(advance(advance(state))));
  assert.equal(state.winner,'citizens');
  assert.deepEqual(state.history[0]?.expelled.map(entry => entry.id), ['p0','p2']);

  for (const wolfWins of [false,true]) {
    state = createRoulette(seats(4),0,zero);
    if (wolfWins) state = accept(state,'p0',{type:'set-bet',position:position('straight',0),coins:10});
    while (state.deadline !== null) state = advance(state);
    assert.equal(state.turn,20);
    assert.equal(state.winner,wolfWins ? 'wolves' : 'citizens');
    assert.equal(state.history.length,20);
  }
});

test('NPCは全出目から有利な指定を選べ、通常抽選も行う', () => {
  let state = createRoulette(seats(3),0,zero);
  assert.deepEqual(npcSpin(state.players,last), {pocket:36,rigged:false});
  state = accept(state,'p0',{type:'set-bet',position:position('straight',12),coins:'all-in'});
  assert.deepEqual(npcSpin(state.players,zero), {pocket:12,rigged:true});
  assert.deepEqual(npcSpin(state.players,last), {pocket:36,rigged:false});
});

test('復元時に不正な席・不正なBET・偽の出目・期限を拒否する', () => {
  const state = createRoulette(seats(4),10,zero);
  assert.equal(readSnapshot(state,seats(3)),undefined);
  assert.equal(readSnapshot({...state, deadline:10}),undefined);
  assert.equal(readSnapshot({...state, spin:{pocket:37,rigged:true}}),undefined);
  const [first,...other] = state.players;
  assert.equal(readSnapshot({...state, players:[{...first,bets:[[0,'1010']]},...other]}),undefined);
});
