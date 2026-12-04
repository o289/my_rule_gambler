import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { FinalResults } from '../../game/gambler/dice/ui/final-results';

function resultButtons(onReturn: (ready: boolean) => void, connected = true, pending = false, onSelectGame: () => void = () => {}) {
  const view = FinalResults({
    players: [
      { id: 'p1', name: 'Player One', rank: 1, score: 510, slot: 0 },
      { id: 'p2', name: 'Player Two', rank: 2, score: 430, slot: 1 },
    ],
    winners: ['p1'], connected, pending, onReturn, onSelectGame,
  });
  const section = Children.toArray(view.props.children);
  const actions = section.find(item => isValidElement<{ className?: string; children?: ReactNode }>(item)
    && item.props.className === 'final-results-actions');
  if (!isValidElement<{ children?: ReactNode }>(actions)) throw new Error('Expected result actions');
  return Children.toArray(actions.props.children).filter(isValidElement) as ReactElement<{
    disabled: boolean;
    onClick: () => void;
    children: ReactNode;
  }>[];
}

test('最終結果の各ボタンは再戦、待機室、ゲーム選択を個別に要求する', () => {
  const requested: (boolean | string)[] = [];
  const buttons = resultButtons(ready => requested.push(ready), true, false, () => requested.push('selection'));
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0]?.props.children, 'もう一度プレイする');
  assert.equal(buttons[1]?.props.children, '部屋に戻る');
  assert.equal(buttons[2]?.props.children, '別のゲームをプレイ');
  assert.ok(buttons.every(button => !button.props.disabled));
  buttons[0]?.props.onClick();
  buttons[1]?.props.onClick();
  buttons[2]?.props.onClick();
  assert.deepEqual(requested, [true, false, 'selection']);
});

test('結果画面で未接続または移動処理中ならボタンを無効にする', () => {
  for (const state of [{ connected: false, pending: false }, { connected: true, pending: true }]) {
    const buttons = resultButtons(() => {}, state.connected, state.pending);
    assert.ok(buttons.every(button => button.props.disabled));
  }
});
