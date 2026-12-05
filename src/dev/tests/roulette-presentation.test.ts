import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectRoulette } from '../../game/roulette/server/definition';
import { advanceRoulette, createRoulette } from '../../game/roulette/server/rules';
import { rouletteSettings as settings } from '../../game/roulette/settings';
import { readRouletteView } from '../../game/roulette/ui/match-view';
import { pocketAngle, wheelMotion, wheelPockets } from '../../game/roulette/ui/wheel-motion';

test('公開ビューは実行時に検証し、着地時点まで出目を表示しない', () => {
  const seats = ['host', 'guest', 'other'].map((id, slot) => ({ id, name: id, slot }));
  const random = () => 0;
  const betting = createRoulette(seats, 100, random);
  const dealer = advanceRoulette(betting, betting.deadline ?? 0, random);
  const spin = advanceRoulette(dealer, dealer.deadline ?? 0, random);
  const deadline = spin.deadline ?? 0;
  const joined = (state: typeof spin, now: number) => readRouletteView(JSON.parse(JSON.stringify(projectRoulette(state, 'guest', now))));
  assert.equal(deadline - spin.phaseStartedAt, 22_000);
  assert.equal(joined(spin, deadline - 1)?.outcome, null);
  assert.equal(joined(spin, deadline - 1)?.serverTime, deadline - 1);
  const landing = advanceRoulette(spin, deadline, random);
  assert.equal(joined(landing, deadline)?.outcome, 0);
  assert.equal(joined(landing, deadline)?.history.length, 0);
  assert.equal(landing.deadline, deadline + 1_000);
  const settlement = advanceRoulette(landing, deadline + 1_000, random);
  assert.equal(joined(settlement, deadline + 1_000)?.history[0]?.pocket, 0);
  assert.equal(readRouletteView({ ...projectRoulette(spin, 'guest'), outcome: 37 }), undefined);
});

test('全37ポケットで回転から着地を連続させ、公開出目に着地して再接続後も同じ位置に置く', () => {
  const turn = 8;
  const spinning = wheelMotion('spinning', turn, settings.spinMs, settings.spinMs, settings.landingMs, null);
  for (const [index, pocket] of wheelPockets.entries()) {
    const start = wheelMotion('landing', turn, 0, settings.spinMs, settings.landingMs, pocket);
    const end = wheelMotion('landing', turn, settings.landingMs, settings.spinMs, settings.landingMs, pocket);
    const settled = wheelMotion('settlement', turn, 0, settings.spinMs, settings.landingMs, pocket);
    assert.equal(start.rotation, spinning.rotation);
    assert.equal(start.angle, spinning.angle);
    const difference = end.angle - end.rotation - pocketAngle(index);
    assert.ok(Math.abs(Math.sin(difference)) < 1e-9 && Math.cos(difference) > 0.99999999);
    assert.deepEqual(end, settled);
  }
});
