import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { projectRoulette } from '../../game/roulette/server/definition';
import { advanceRoulette, applyCommand, createRoulette } from '../../game/roulette/server/rules';
import { readSnapshot } from '../../game/roulette/server/snapshot';
import { rouletteSettings as settings } from '../../game/roulette/settings';
import { readRouletteView } from '../../game/roulette/ui/match-view';
import { betBoard } from '../../game/roulette/ui/bet-board';
import { dealerSeat, rouletteWheel, tableCameraFov, tableCameraPose, tableCameraVerticalOffset } from '../../game/roulette/ui/table-camera';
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

test('縦長・横長で真上から対象全体を収め、盤面の番号方向を保つ', () => {
  for (const [width, height] of [[320, 844], [1440, 900], [844, 390]] as const) {
    const camera = new PerspectiveCamera(tableCameraFov, width / height, 0.1, 100);
    camera.setViewOffset(width, height, 0, Math.round(height * tableCameraVerticalOffset), width, height);
    for (const [phase, object] of [
      ['betting', { ...betBoard, halfWidth: betBoard.width / 2, halfDepth: betBoard.depth / 2 }],
      ['spinning', { ...rouletteWheel, y: 0.23, halfWidth: rouletteWheel.radius, halfDepth: rouletteWheel.radius }],
    ] as const) {
      const pose = tableCameraPose(phase, 1, 0, settings.cameraMs, camera.aspect);
      assert.equal(pose.position[0], object.x);
      assert.equal(pose.position[2], object.z);
      camera.position.set(...pose.position);
      camera.up.set(...pose.up);
      camera.lookAt(...pose.target);
      camera.updateMatrixWorld();
      for (const x of [-object.halfWidth, object.halfWidth]) {
        for (const z of [-object.halfDepth, object.halfDepth]) {
          const screen = new Vector3(object.x + x, object.y, object.z + z).project(camera);
          assert.ok(Math.abs(screen.x) < 1 && Math.abs(screen.y) < 1 && Math.abs(screen.z) < 1);
        }
      }
      const near = new Vector3(object.x, object.y, object.z + object.halfDepth).project(camera);
      const far = new Vector3(object.x, object.y, object.z - object.halfDepth).project(camera);
      assert.ok(far.y > near.y);
    }
  }
});

test('フェーズと経過時刻から同じ移行姿勢を再現し、着地・精算中はホイールの真上を保つ', () => {
  const move = settings.cameraMs;
  for (const aspect of [0.48, 1.6]) {
    const bet = tableCameraPose('betting', 1, 0, move, aspect);
    const wheel = tableCameraPose('spinning', 1, 0, move, aspect);
    const dealer = tableCameraPose('voting', 1, 0, move, aspect);
    assert.equal(dealer.target[2], dealerSeat.z);
    assert.ok(dealer.position[1] > dealer.target[1] && dealer.position[2] > dealer.target[2]);
    assert.deepEqual(tableCameraPose('dealer', 1, -500, move, aspect), bet);
    const halfway = tableCameraPose('dealer', 1, move / 2, move, aspect);
    assert.ok(halfway.target[0] < bet.target[0] && halfway.target[0] > wheel.target[0]);
    assert.deepEqual(tableCameraPose('dealer', 1, move / 2, move, aspect), halfway);
    assert.deepEqual(tableCameraPose('dealer', 1, move, move, aspect), wheel);
    assert.deepEqual(tableCameraPose('landing', 1, 10, move, aspect), wheel);
    assert.deepEqual(tableCameraPose('settlement', 1, 900, move, aspect), wheel);
    assert.deepEqual(tableCameraPose('discussion', 1, 0, move, aspect), wheel);
    assert.deepEqual(tableCameraPose('discussion', 1, move, move, aspect), dealer);
    assert.deepEqual(tableCameraPose('expulsion', 1, 0, move, aspect), dealer);
    assert.deepEqual(tableCameraPose('betting', 2, 0, move, aspect), dealer);
    assert.deepEqual(tableCameraPose('betting', 2, move, move, aspect), bet);
    assert.deepEqual(tableCameraPose('finished', 1, 0, move, aspect, 'wheel'), wheel);
    assert.deepEqual(tableCameraPose('finished', 1, 0, move, aspect, 'dealer'), dealer);
    assert.deepEqual(tableCameraPose('finished', 1, 0, move, aspect), dealer);
  }
});

test('抽選直後と投票後に終了した対戦は直前の視点を復元する', () => {
  const seats = ['host', 'dealer', 'guest', 'other'].map((id, slot) => ({ id, name: id, slot }));
  const setup = () => createRoulette(seats, 100, () => 0);
  const advance = (state: ReturnType<typeof setup>) => advanceRoulette(state, state.deadline ?? 0, () => 0.2);

  const allIn = applyCommand(setup(), 'guest', { type: 'set-bet', turn: 1, position: 0, coins: 'all-in' }, 110, () => 0);
  assert.ok(allIn);
  const wheel = advance(advance(advance(advance(allIn))));
  assert.equal(wheel.phase, 'finished');
  assert.equal(wheel.finalView, 'wheel');
  const restored = readSnapshot(JSON.parse(JSON.stringify(wheel)), seats);
  assert.ok(restored);
  assert.equal(readRouletteView(projectRoulette(restored, 'guest'))?.finalView, 'wheel');

  const dealer = advance(setup());
  const rigged = applyCommand(dealer, 'dealer', { type: 'set-pocket', turn: 1, pocket: 7 },
    dealer.phaseStartedAt + settings.cameraMs, () => 0);
  assert.ok(rigged);
  const voting = advance(advance(advance(advance(rigged))));
  assert.equal(voting.phase, 'voting');
  const accused = applyCommand(voting, 'guest', { type: 'accuse', turn: 1 }, voting.phaseStartedAt, () => 0);
  assert.ok(accused);
  const finished = advance(accused);
  assert.equal(finished.phase, 'finished');
  assert.equal(readRouletteView(projectRoulette(finished, 'guest'))?.finalView, 'dealer');

  const { finalView, ...legacy } = finished;
  assert.equal(finalView, 'dealer');
  const oldSnapshot = readSnapshot(legacy, seats);
  assert.ok(oldSnapshot);
  const oldView = readRouletteView(projectRoulette(oldSnapshot, 'guest'));
  assert.ok(oldView);
  assert.equal(oldView.finalView, undefined);
  assert.equal(readRouletteView({ ...projectRoulette(finished, 'guest'), finalView: 'unknown' }), undefined);
});
