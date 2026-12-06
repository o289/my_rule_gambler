import assert from 'node:assert/strict';
import { test } from 'node:test';
import { betTable } from '../../game/roulette/bets';
import { betBoardPoint, betBoardTiles, betBoardTileSelected, pickBoardBet } from '../../game/roulette/ui/bet-board';

function expectBet(x: number, y: number, kind: string, pockets: readonly number[]) {
  const position = pickBoardBet(x, y);
  assert.notEqual(position, undefined);
  const bet = betTable.find(entry => entry.id === position);
  assert.equal(bet?.kind, kind);
  assert.deepEqual(bet?.pockets, pockets);
}

test('全BETのチップ配置点が盤面で同じBETを選択する', () => {
  const points = new Set<string>();
  for (const bet of betTable) {
    const point = betBoardPoint(bet.id);
    assert.ok(point, `Missing position for ${bet.id} ${bet.kind}`);
    const key = `${point.x}:${point.y}`;
    assert.ok(!points.has(key), `Duplicate chip position for ${bet.id} at ${key}`);
    assert.equal(pickBoardBet(point.x, point.y), bet.id);
    points.add(key);
  }
});

test('数字・辺・交点と下辺の境界で正しいBETを選ぶ', () => {
  expectBet(74, 170, 'straight', [1]);
  expectBet(74, 142, 'split', [1, 2]);
  expectBet(100, 170, 'split', [1, 4]);
  expectBet(100, 142, 'corner', [1, 2, 4, 5]);
  expectBet(74, 190, 'straight', [1]);
  expectBet(74, 191, 'street', [1, 2, 3]);
  expectBet(100, 198, 'six-line', [1, 2, 3, 4, 5, 6]);
  expectBet(74, 205, 'dozen', Array.from({ length: 12 }, (_, i) => i + 1));
});

test('0の縁と外側BETの位置を区別し、盤面の余白を無視する', () => {
  expectBet(28, 114, 'straight', [0]);
  expectBet(48, 58, 'split', [0, 3]);
  expectBet(48, 114, 'split', [0, 2]);
  expectBet(48, 170, 'split', [0, 1]);
  expectBet(48, 86, 'trio', [0, 2, 3]);
  expectBet(48, 142, 'trio', [0, 1, 2]);
  expectBet(48, 198, 'first-four', [0, 1, 2, 3]);
  expectBet(698, 58, 'column', [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36]);
  expectBet(412, 265, 'black', [2, 4, 6, 8, 10, 11, 13, 15, 17, 20, 22, 24, 26, 28, 29, 31, 33, 35]);
  for (const [x, y] of [[7, 114], [725, 114], [114, 10], [114, 288], [-1, -1], [768, 320]] as const) {
    assert.equal(pickBoardBet(x, y), undefined);
  }
});

test('選択した外側BETと対応する数字だけをハイライトする', () => {
  const red = betTable.find(entry => entry.kind === 'red');
  assert.ok(red);
  const selected = betBoardTiles.filter(tile => betBoardTileSelected(tile, red)).map(tile => tile.id);
  assert.deepEqual(selected, [...red.pockets, red.id]);
});
