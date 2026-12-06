import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceDemo, commandDemo, createRouletteDemo, nextDemoTime, resolveRoulettePreviewPage,
  roulettePreviewHref, roulettePreviewPages, rouletteScenarios, skipDemo, viewRouletteDemo,
} from '../preview-data/roulette-demo';
import { rouletteSettings as settings } from '../../game/roulette/settings';

function step(demo: ReturnType<typeof createRouletteDemo>) {
  const at = nextDemoTime(demo);
  assert.notEqual(at, null);
  return advanceDemo(demo, at ?? 0);
}

test('BETの配置と取消を再生し、リセットで同じ状態に戻す', () => {
  const start = 100_000;
  const original = createRouletteDemo('chips', start, true);
  const initialView = viewRouletteDemo(original);
  const ownBets = (demo: ReturnType<typeof createRouletteDemo>) => viewRouletteDemo(demo).players.find(p => p.id === 'guest')?.bets;
  assert.deepEqual(ownBets(original), []);
  const placed = step(original);
  assert.equal(ownBets(placed)?.[0]?.[1], '100');
  const removed = step(placed);
  assert.deepEqual(ownBets(removed), []);
  assert.equal(step(removed).running, false);
  assert.deepEqual(viewRouletteDemo(createRouletteDemo('chips', start, true)), initialView);
});

test('1ターンを標準時間で進め、公開と配当を同じ出目で検証する', () => {
  const start = createRouletteDemo('turn', 100_000, true);
  const dealer = step(start);
  const spin = step(dealer);
  const due = nextDemoTime(spin) ?? 0;
  assert.equal(due - spin.state.phaseStartedAt, settings.spinMs);
  assert.equal(advanceDemo(spin, due - 1), spin);
  assert.equal(viewRouletteDemo(spin).outcome, null);
  const landing = step(spin);
  assert.equal(viewRouletteDemo(landing).outcome, 7);
  assert.equal(viewRouletteDemo(landing).history.length, 0);
  assert.equal((nextDemoTime(landing) ?? 0) - landing.state.phaseStartedAt, settings.landingMs);
  const paid = step(landing);
  const round = viewRouletteDemo(paid).history[0];
  assert.equal(round?.pocket, 7);
  assert.deepEqual(round?.ledger.slice(0, 2).map(({id, net, balance}) => [id, net, balance]),
    [['wolf', '-100', '900'], ['guest', '100', '1100']]);
  const skipped = skipDemo(dealer, dealer.state.phaseStartedAt + 100);
  assert.equal(skipped.state.phase, 'spinning');
  assert.equal(skipped.state.phaseStartedAt, dealer.state.phaseStartedAt + 100);
  assert.equal((nextDemoTime(skipped) ?? 0) - skipped.state.phaseStartedAt, settings.spinMs);
});

test('全シナリオが検証済みビューを持ち、大勝利・追放・勝利を再現する', () => {
  for (const { id } of rouletteScenarios) {
    const demo = createRouletteDemo(id, 100_000, false);
    assert.ok(viewRouletteDemo(demo));
    assert.equal(nextDemoTime(demo), null);
  }
  const bigWin = step(step(createRouletteDemo('big-win', 100_000, true)));
  const guest = viewRouletteDemo(bigWin).history[0]?.ledger.find(entry => entry.id === 'guest');
  assert.equal(guest?.net, '1100');
  assert.equal(guest?.bigWin, true);
  assert.equal((nextDemoTime(bigWin) ?? 0) - bigWin.state.phaseStartedAt, settings.bigWinMs);
  assert.equal(viewRouletteDemo(createRouletteDemo('expulsion', 100_000, true)).history[0]?.expelled[0]?.id, 'friend');
  assert.equal(viewRouletteDemo(createRouletteDemo('victory', 100_000, true)).winner, 'citizens');
  assert.equal(viewRouletteDemo(createRouletteDemo('discussion', 100_000, true)).phase, 'discussion');
});

test('ディーラーの出目指定と市民の告発をデモ内だけに適用する', () => {
  const now = 100_000;
  const dealer = createRouletteDemo('dealer', now, true);
  const spin = commandDemo(dealer, { type: 'set-pocket', pocket: 12, turn: 1 }, now + settings.cameraMs);
  assert.equal(viewRouletteDemo(spin).outcome, null);
  assert.equal(viewRouletteDemo(step(spin)).outcome, 12);
  const voting = createRouletteDemo('voting', now, true);
  assert.equal(viewRouletteDemo(voting).self?.mayAccuse, true);
  const accused = commandDemo(voting, { type: 'accuse', turn: 1 }, now + 100);
  assert.equal(viewRouletteDemo(accused).self?.mayVote, false);
  assert.equal(viewRouletteDemo(step(accused)).winner, 'citizens');
});

test('ルーレットの個別URLは5ページを解決し、未指定と未知の値は一覧に戻す', () => {
  assert.equal(roulettePreviewHref(), '/?preview=roulette');
  assert.equal(resolveRoulettePreviewPage(null), undefined);
  assert.equal(resolveRoulettePreviewPage(''), undefined);
  assert.equal(resolveRoulettePreviewPage('none'), undefined);

  const expected = [
    ['bet', 'betting', ['bet', 'chips']],
    ['wheel', 'spinning', ['wheel', 'turn']],
    ['settlement', 'settlement', ['settlement']],
    ['decision', 'dealer', ['dealer', 'voting', 'expulsion', 'discussion']],
    ['effects', 'spinning', ['big-win', 'victory']],
  ] as const;
  assert.deepEqual(roulettePreviewPages.map(page => page.id), expected.map(([id]) => id));
  for (const [id, phase, scenarios] of expected) {
    const url = new URL(roulettePreviewHref(id), 'http://localhost');
    assert.equal(url.searchParams.get('preview'), 'roulette');
    assert.equal(url.searchParams.get('demo'), id);
    const page = resolveRoulettePreviewPage(url.searchParams.get('demo'));
    assert.ok(page);
    assert.deepEqual(page.scenarios, scenarios);
    const initial = createRouletteDemo(page.scenarios[0], 100_000, false);
    assert.equal(initial.state.phase, phase);
    assert.equal(nextDemoTime(initial), null);
  }
  assert.deepEqual(roulettePreviewPages.flatMap(page => page.scenarios).sort(), rouletteScenarios.map(s => s.id).sort());
});

test('BET専用デモは金額変更・取消・確定を許可し、再作成すると初期状態に戻る', () => {
  const start = 100_000;
  const initial = createRouletteDemo('bet', start, false);
  const bet = { type: 'set-bet', turn: 1, position: 7, coins: '20' };
  assert.equal(commandDemo(initial, bet, start + 50), initial);

  const running = createRouletteDemo('bet', start, true);
  const placed = commandDemo(running, bet, start + 100);
  const replaced = commandDemo(placed, { ...bet, coins: '40' }, start + 200);
  const cancelled = commandDemo(replaced, { ...bet, coins: '0' }, start + 300);
  const confirmed = commandDemo(cancelled, { type: 'confirm-bets', turn: 1 }, start + 400);
  const ownBets = (demo: ReturnType<typeof createRouletteDemo>) => viewRouletteDemo(demo).players.find(p => p.id === 'guest')?.bets;
  assert.deepEqual(ownBets(placed), [[7, '20']]);
  assert.deepEqual(ownBets(replaced), [[7, '40']]);
  assert.deepEqual(ownBets(cancelled), []);
  assert.equal(viewRouletteDemo(confirmed).self?.mayBet, false);
  assert.equal(step(confirmed).state.phase, 'betting');
  assert.deepEqual(viewRouletteDemo(createRouletteDemo('bet', start, false)), viewRouletteDemo(initial));
  const chips = createRouletteDemo('chips', start, true);
  assert.equal(commandDemo(chips, bet, start + 100), chips);
});

test('ルーレットと配当の個別デモは同じ出目7を使い、同じ的中・外れを再生する', () => {
  const start = 100_000;
  const spinning = createRouletteDemo('wheel', start, true);
  assert.equal(viewRouletteDemo(spinning).outcome, null);
  const landing = step(spinning);
  assert.equal(viewRouletteDemo(landing).outcome, 7);
  const stopped = step(landing);
  assert.equal(stopped.running, false);
  assert.equal(stopped.state.phase, 'landing');

  const payout = createRouletteDemo('settlement', start, true);
  const view = viewRouletteDemo(payout);
  assert.equal(view.outcome, 7);
  assert.deepEqual(view.history[0]?.ledger.slice(0, 2).map(({ id, net }) => [id, net]),
    [['wolf', '-100'], ['guest', '100']]);
  assert.deepEqual(viewRouletteDemo(createRouletteDemo('settlement', start, true)), view);
});
