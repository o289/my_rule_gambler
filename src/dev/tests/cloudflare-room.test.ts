import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameRoomObject } from '../../platform/cloudflare/game-room';
import { createCloudflareRoomRuntime } from '../../platform/cloudflare/room-runtime';
import { Room } from '../../game/gambler/server/room';
import type { LobbyPeer, DicePeer } from '../../game/gambler/server/room';
import type { ServerMessage } from '../../game/gambler/contracts/casino-entry';
import { counterGames } from './fixtures/registered-counter';

class MemoryStorage {
  private readonly values = new Map<string, unknown>();
  async get<T>(key: string) { return this.values.get(key) as T | undefined; }
  async put(key: string, value: unknown) { this.values.set(key, value); }
  async deleteAll() { this.values.clear(); }
  get size() { return this.values.size; }
}

test('GameRoomObjectは同じIDの部屋情報の二重予約を拒む', async () => {
  const storage = new MemoryStorage();
  const object = new GameRoomObject({ storage, blockConcurrencyWhile: callback => callback() });
  const request = () => new Request('https://room.internal/__create', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'a1b2c3d4', name: 'test room' }),
  });
  assert.equal((await object.fetch(request())).status, 201);
  assert.equal((await object.fetch(request())).status, 409);
});

test('GameRoomObjectは旧IDへの応答前に中断された解散を完了する', async () => {
  const storage = new MemoryStorage();
  await storage.put('room', { id: 'a1b2c3d4', name: 'test room' });
  await storage.put('room-state', { version: 1 });
  await storage.put('room-status', 'closing');
  const object = new GameRoomObject({ storage, blockConcurrencyWhile: callback => callback() });
  const response = await object.fetch(new Request('https://room.internal/casino-ws?room=a1b2c3d4'));
  assert.equal(response.status, 404);
  assert.equal(storage.size, 0, 'the retry removes metadata, status, and snapshots together');
});

test('GameRoomObjectは保存されたゲーム状態がなく部屋情報だけある旧形式を読み込める', async () => {
  const storage = new MemoryStorage();
  await storage.put('room', { id: 'a1b2c3d4', name: 'legacy room' });
  const object = new GameRoomObject({ storage, blockConcurrencyWhile: callback => callback() });
  const response = await object.fetch(new Request('https://room.internal/dice-ws?room=a1b2c3d4'));
  assert.equal(response.status, 426, 'the old room metadata still initializes an empty Room');
  assert.equal(storage.size, 1, 'a read-only compatibility check does not rewrite legacy data');
});

test('GameRoomObjectは未知の保存形式を拒み、対戦状態を保つ', async () => {
  const storage = new MemoryStorage();
  const unknownSnapshot = { version: 2, marker: 'must remain intact' };
  await storage.put('room', { id: 'a1b2c3d4', name: 'newer snapshot' });
  await storage.put('room-state', unknownSnapshot);
  const object = new GameRoomObject({ storage, blockConcurrencyWhile: callback => callback() });
  const response = await object.fetch(new Request('https://room.internal/casino-ws?room=a1b2c3d4'));
  assert.equal(response.status, 503);
  assert.deepEqual(await storage.get('room-state'), unknownSnapshot);
});

test('GameRoomObjectは登録済みゲームの保存を復元し、不明なゲームIDと不正な固有状態を保持する', async () => {
  let now = Date.now();
  let deadline: (() => void) | undefined;
  const runtime = {
    ...createCloudflareRoomRuntime({
      schedule: callback => { deadline = callback; return 1; },
      cancelTimer: () => { deadline = undefined; },
    }),
    now: () => now,
    createPlayerId: (() => { let sequence = 0; return () => `p-${++sequence}`; })(),
    createToken: (() => { let sequence = 0; return () => String(++sequence).padStart(32, 't'); })(),
  };
  const info = { id: 'a1b2c3d4', name: 'registered room' };
  const room = new Room(info, runtime, { mode: 'standard', countdownMs: 1 }, undefined, counterGames);
  const lobby: ServerMessage[] = [];
  const host: LobbyPeer = { protocol: 'lobby', send: message => lobby.push(message), close() {} };
  const guest: LobbyPeer = { protocol: 'lobby', send() {}, close() {} };
  room.requireGameSelection();
  const hostId = room.connectLobby(host);
  const guestId = room.connectLobby(guest);
  const welcome = lobby.find(message => message.type === 'welcome');
  assert.ok(hostId && guestId && welcome);
  room.commandLobby(hostId, host, { type: 'select-game', game: 'counter' });
  room.commandLobby(hostId, host, { type: 'ready', ready: true });
  room.commandLobby(guestId, guest, { type: 'ready', ready: true });
  assert.ok(deadline);
  now += 2;
  deadline();
  const game: DicePeer = { protocol: 'dice', send: () => true, close() {} };
  assert.equal(room.connectDice(game, { game: 'counter', token: welcome.token }), hostId);
  room.commandDice(hostId, game, { type: 'match-command', command: 'increment' });
  const snapshot = room.snapshot();
  room.dispose();
  assert.deepEqual(snapshot.registeredMatch, { id: 'counter', state: 1 });

  const request = () => new Request('https://room.internal/dice-ws?room=a1b2c3d4');
  for (const [data, code] of [
    [snapshot, 426],
    [{ ...snapshot, selectedGame: 'missing', registeredMatch: { id: 'missing', state: 1 } }, 503],
    [{ ...snapshot, registeredMatch: { id: 'counter', state: 'broken' } }, 503],
  ] as const) {
    const storage = new MemoryStorage();
    await storage.put('room', info);
    await storage.put('room-state', data);
    const object = new GameRoomObject({ storage, blockConcurrencyWhile: callback => callback() }, {}, counterGames);
    assert.equal((await object.fetch(request())).status, code);
    const saved = await storage.get<typeof snapshot>('room-state');
    assert.deepEqual(saved?.registeredMatch, data.registeredMatch);
    if (code === 503) assert.deepEqual(saved, data);
  }
});
