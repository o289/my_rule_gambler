import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveGameLocation } from '../../app/game-location';
import { GameRegistry } from '../../game-core/game-registry';
import { GAMBLER_GAME_ID } from '../../game/gambler/game-id';

test('登録ゲームのURLはルームの有無とは独立し、古い招待URLや未登録ゲームはカジノに進む', () => {
  const games = new GameRegistry<object>();
  const gambler = {};
  games.register(GAMBLER_GAME_ID, gambler);
  const resolve = (url: string) => resolveGameLocation(new URLSearchParams(url), games);

  assert.deepEqual(resolve('?game=dice'), { game: gambler, room: null });
  assert.deepEqual(resolve('?game=dice&room=malformed'), { game: gambler, room: null });
  for (const url of ['?game=dice&room=a1b2c3d4', '?room=A1B2C3D4&game=dice']) {
    assert.deepEqual(resolve(url), { game: gambler, room: 'a1b2c3d4' });
  }
  assert.equal(resolve('?room=a1b2c3d4'), null);
  assert.equal(resolve('?preview=dice'), null);
  assert.equal(resolve('?game=unregistered&room=a1b2c3d4'), null);
});
