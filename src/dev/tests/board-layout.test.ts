import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canPlaceGem, canSelect, cellKey, goalColumn, initialState, nextOpenCell, playableColumns, requiredGemAt, updateBoard,
} from '../../game/gambler/board/model/board-model';
import type { BoardDefinition } from '../../game/gambler/board/model/board-model';
import { createGoalBoard } from '../../game/gambler/board/model/goal-layout';

test('同じシードで、6種類の行の長さと段階的に上がる既定の得点を持つ同じ盤面を作る', () => {
  const layouts = new Set<string>();
  for (const seed of [0, 1, 2, 74, 9010, 0xffff_ffff]) {
    const board = createGoalBoard(seed);
    assert.deepEqual(board, createGoalBoard(seed));
    const rows = board.rows.map(row => ({ row, length: playableColumns(board, row).length }));
    rows.sort((left, right) => left.length - right.length);
    assert.deepEqual(rows.map(item => item.length), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(rows.map(item => item.row.score), [-10, 10, 20, 30, 50, 100]);
    layouts.add(board.rows.map(row => row.goalColumnId).join(','));
    for (const { row, length } of rows) {
      assert.equal(goalColumn(board, row)?.id, board.columns[length - 1]?.id);
      for (const column of board.columns.slice(length)) {
        const cell = { rowId: row.id, columnId: column.id };
        assert.equal(canSelect(board, cell), false);
        assert.equal(requiredGemAt(board, cell), undefined);
      }
    }
  }
  assert.ok(layouts.size > 1);
});

test('新方式は同じシードと上限で再現でき、得点と長さが同じ行も別々に生成する', () => {
  const layout = { version: 1, maxCells: 30 } as const;
  const board = createGoalBoard(17, layout);
  assert.deepEqual(board, createGoalBoard(17, layout));
  assert.deepEqual(board.rows.map(row => [row.score, playableColumns(board, row).length]),
    [[60, 3], [90, 5], [90, 5], [20, 2], [-60, 1], [50, 3]]);
  const duplicatePenalty = createGoalBoard(795, layout).rows.filter(row => row.score === -10);
  assert.equal(duplicatePenalty.length, 2);
  assert.notEqual(duplicatePenalty[0]?.id, duplicatePenalty[1]?.id);
});

test('新方式はダイス数の上限、得点ごとの長さと従来の色パターンを守る', () => {
  const countCells = (board: BoardDefinition) => board.rows.reduce((sum, row) => sum + playableColumns(board, row).length, 0);
  assert.equal(countCells(createGoalBoard(245, { version: 1, maxCells: 30 })), 30);
  assert.equal(countCells(createGoalBoard(245, { version: 1, maxCells: 102 })), 31);
  for (const maxCells of [6, 16, 28, 30, 102]) {
    for (let index = 0; index < 128; index += 1) {
      const seed = Math.imul(index, 0x9e3779b9) >>> 0;
      const board = createGoalBoard(seed, { version: 1, maxCells });
      const legacy = createGoalBoard(seed);
      assert.ok(countCells(board) <= maxCells);
      assert.equal(new Set(board.rows.map(row => row.id)).size, 6);
      const negativeCount = board.rows.filter(row => row.score < 0).length;
      assert.ok(negativeCount === 1 || negativeCount === 2);
      for (const row of board.rows) {
        const playable = playableColumns(board, row);
        const length = playable.length;
        assert.deepEqual(playable, board.columns.slice(0, length));
        assert.equal(goalColumn(board, row), playable.at(-1));
        assert.equal(Math.abs(row.score % 10), 0);
        assert.ok(row.score >= -100 && row.score <= 120 && row.score !== 0);
        assert.ok(length >= 1 && length <= 6);
        if (row.score < 0) assert.equal(length, 1);
        if (row.score === 10) assert.ok(length <= 3);
        if (row.score === 100) assert.ok(length >= 5);
        if (row.score >= 110) assert.equal(length, 6);
        for (const column of playable) {
          const cell = { rowId: row.id, columnId: column.id };
          const legacyGem = requiredGemAt(legacy, cell);
          if (legacyGem) assert.equal(requiredGemAt(board, cell), legacyGem);
        }
      }
    }
  }
});

test('現行形式と旧形式の行で、得点マス・配置不可マス・指定宝石を扱える', () => {
  const board: BoardDefinition = {
    columns: [
      { id: 'first', gem: 'ruby' },
      { id: 'middle', gem: 'sapphire' },
      { id: 'end', gem: 'amethyst' },
      { id: 'outside', gem: 'diamond' },
    ],
    rows: [
      { id: 'current', goalColumnId: 'end', score: 30,
        cells: { middle: { blocked: true }, end: { requiredGem: 'ruby' }, outside: { gem: 'diamond' } } },
      { id: 'legacy', score: 20, cells: { outside: { blocked: true } } },
      { id: 'empty', goalColumnId: 'unknown', score: 0 },
    ],
  };
  const [current, legacy, empty] = board.rows;
  assert.ok(current && legacy && empty);
  assert.equal(goalColumn(board, legacy)?.id, 'end');
  assert.equal(goalColumn(board, empty), undefined);

  const first = { rowId: current.id, columnId: 'first' };
  const end = { rowId: current.id, columnId: 'end' };
  const outside = { rowId: current.id, columnId: 'outside' };
  const state = initialState(board);
  assert.equal(state.occupied.has(cellKey(outside)), false);
  assert.equal(canSelect(board, outside), false);
  assert.equal(canPlaceGem(board, state.occupied, outside, 'diamond'), false);
  assert.equal(requiredGemAt(board, end), 'ruby');
  assert.equal(canPlaceGem(board, state.occupied, end, 'ruby'), false);

  const wrong = { ...state, selection: first, gem: 'sapphire' as const };
  assert.equal(updateBoard(board, wrong, { type: 'place' }), wrong);
  const skipped = { ...state, selection: end };
  assert.equal(updateBoard(board, skipped, { type: 'place' }), skipped);
  const placed = updateBoard(board, { ...state, selection: first }, { type: 'place' });
  assert.equal(placed.occupied.get(cellKey(first)), 'ruby');
  assert.deepEqual(nextOpenCell(board, placed.occupied, current.id), end);
  const full = updateBoard(board, { ...placed, selection: end }, { type: 'place' });
  assert.equal(full.occupied.get(cellKey(end)), 'ruby');
  assert.equal(nextOpenCell(board, full.occupied, current.id), undefined);
});
