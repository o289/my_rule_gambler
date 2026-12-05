import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import type { ServerGame } from '../../game-core/server-game';
import type { MatchMessage } from '../../game-core/match-protocol';
import { Room } from '../../game/gambler/server/room';
import type { DicePeer, LobbyPeer } from '../../game/gambler/server/room';
import type { RoomRuntime } from '../../game/gambler/server/ports';
import { readServerMessage } from '../../game/gambler/contracts/casino-entry';
import type { ServerMessage } from '../../game/gambler/contracts/casino-entry';
import { makeRouletteGame } from '../../game/roulette/server/definition';
import { rouletteSettings } from '../../game/roulette/settings';
import { GameRoomObject } from '../../platform/cloudflare/game-room';
import { makeServerGames } from '../../platform/server/games';

const info = { id: 'c028563f', name: '8席のテスト卓' };

function readPhase(value: unknown) {
  if (typeof value !== 'object' || value === null || !('deadline' in value) || !('step' in value)
    || !(value.deadline === null || typeof value.deadline === 'number') || typeof value.step !== 'number'
    || !('owner' in value) || typeof value.owner !== 'string'
    || !('secret' in value) || typeof value.secret !== 'string') return undefined;
  return { deadline: value.deadline, step: value.step, owner: value.owner, secret: value.secret };
}

const timedGame: ServerGame = {
  players: { min: 3, max: 8 },
  create: (seats, now) => ({ deadline: now + 100, step: 0, owner: seats[0]?.id ?? '', secret: 'owner-only' }),
  restore: readPhase,
  command: () => undefined,
  view(state, viewer) {
    const phase = readPhase(state);
    return phase ? { step: phase.step, ...(phase.owner === viewer ? { clue: phase.secret } : {}) } : null;
  },
  timing: {
    deadline: state => readPhase(state)?.deadline ?? null,
    advance(state) {
      const phase = readPhase(state);
      return phase ? { ...phase, deadline: null, step: phase.step + 1 } : state;
    },
  },
};
const games = makeServerGames([['timed-game', timedGame]], () => true);

class Lobby implements LobbyPeer {
  readonly protocol = 'lobby';
  readonly messages: ServerMessage[] = [];
  send(message: ServerMessage) {
    assert.ok(readServerMessage(JSON.parse(JSON.stringify(message))));
    this.messages.push(message);
  }
  close() {}
  get welcome() {
    const welcome = this.messages.find(message => message.type === 'welcome');
    assert.ok(welcome);
    return welcome;
  }
  get state() {
    const states = this.messages.filter(message => message.type === 'state');
    return states.at(-1)?.state ?? this.welcome.state;
  }
}

class Match implements DicePeer {
  readonly protocol = 'dice';
  readonly messages: MatchMessage[] = [];
  send(message: Parameters<DicePeer['send']>[0]) {
    if (message.type === 'match-state' || message.type === 'match-welcome') this.messages.push(message);
    return true;
  }
  close() {}
}

function fixture(registry = games) {
  let now = Date.now();
  let sequence = 0;
  let timerId = 0;
  const timers = new Map<number, { callback: () => void; due: number }>();
  const runtime: RoomRuntime = {
    now: () => now,
    createPlayerId: () => `player-${++sequence}`,
    createToken: () => String(sequence).padStart(32, 'x'),
    createBoardSeed: () => 17,
    schedule: (callback, ms) => { const id = ++timerId; timers.set(id, { callback, due: now + ms }); return id; },
    cancelTimer: id => { if (typeof id === 'number') timers.delete(id); },
    createRoll: () => { throw new Error('Unexpected dice roll'); },
    allowPreviewDev: false,
  };
  const room = new Room(info, runtime, { mode: 'standard', countdownMs: 5 }, undefined, registry);
  function join() {
    const peer = new Lobby();
    room.connectLobby(peer);
    return peer;
  }
  function ready(peer: Lobby) {
    room.commandLobby(peer.welcome.playerId, peer, { type: 'ready', ready: true });
  }
  return { room, runtime, join, ready, timers, advance(ms: number) {
    now += ms;
    for (const [id, { callback, due }] of timers) if (now >= due) { timers.delete(id); callback(); }
  } };
}

test('8席のロビーで人数範囲を検証し、選択後に上限を超えてもダイスを開始しない', t => {
  const f = fixture();
  t.after(() => f.room.dispose());
  f.room.requireGameSelection();
  const host = f.join();
  assert.deepEqual(host.state.selectableGames, []);
  const players = [host, ...Array.from({ length: 5 }, f.join)];
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'dice' });
  players.forEach(f.ready);
  assert.equal(host.state.phase, 'countdown');
  players.push(f.join());
  assert.deepEqual(host.state.selectableGames, ['timed-game']);
  players.push(f.join());
  assert.equal(host.state.phase, 'waiting');
  assert.equal(host.state.selectedGame, null);
  assert.deepEqual(host.state.selectableGames, ['timed-game']);
  assert.deepEqual(host.state.seats.map(seat => seat.slot), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(f.join().messages.at(-1)?.type, 'error');
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'dice' });
  players.forEach(f.ready);
  f.advance(10);
  assert.equal(host.state.phase, 'waiting');
  assert.equal(host.state.selectedGame, null);
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'timed-game' });
  players.forEach(f.ready);
  f.advance(10);
  assert.equal(host.state.startedPlayers?.length, 8);
  const restored = Room.restore(info, f.runtime, f.room.snapshot(), undefined, games);
  assert.ok(restored);
  restored.dispose();
});

test('個別の表示状態だけを送信し、再接続と復元が重なっても締切を重複処理しない', t => {
  const f = fixture();
  t.after(() => f.room.dispose());
  f.room.requireGameSelection();
  const host = f.join();
  const guest = f.join();
  assert.ok(!host.state.selectableGames?.includes('timed-game'));
  const third = f.join();
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'timed-game' });
  for (const peer of [host, guest, third]) f.ready(peer);
  f.advance(5);
  const first = new Match();
  const second = new Match();
  f.room.connectDice(first, { token: host.welcome.token, game: 'timed-game' });
  f.room.connectDice(second, { token: guest.welcome.token, game: 'timed-game' });
  assert.deepEqual(first.messages[0]?.state, { step: 0, clue: 'owner-only' });
  assert.deepEqual(second.messages[0]?.state, { step: 0 });
  assert.ok(second.messages.every(message => JSON.stringify(message.state) === '{"step":0}'));
  const snapshot = f.room.snapshot();
  f.room.dispose();
  const restored = Room.restore(info, f.runtime, snapshot, undefined, games);
  assert.ok(restored);
  t.after(() => restored.dispose());
  assert.ok(restored.nextDeadlineAt());
  const callback = [...f.timers.values()][0]?.callback;
  assert.ok(callback);
  f.advance(101);
  callback();
  const returning = new Match();
  restored.connectDice(returning, { token: guest.welcome.token, game: 'timed-game' });
  assert.deepEqual(returning.messages[0]?.state, { step: 1 });
  assert.deepEqual(readPhase(restored.snapshot().registeredMatch?.state)?.step, 1);
});

test('Cloudflareの復元済み締切はアラームで一度だけ進行し保存する', async t => {
  const f = fixture();
  t.after(() => f.room.dispose());
  f.room.requireGameSelection();
  const host = f.join();
  const peers = [host, f.join(), f.join()];
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'timed-game' });
  peers.forEach(f.ready);
  f.advance(5);
  const snapshot = f.room.snapshot();
  const state = readPhase(snapshot.registeredMatch?.state);
  assert.ok(state);
  const values = new Map<string, unknown>([['room', info], ['room-state', {
    ...snapshot, registeredMatch: { id: 'timed-game', state: { ...state, deadline: Date.now() - 10 } },
  }]]);
  const object = new GameRoomObject({
    storage: {
      async get<T>(key: string) { return values.get(key) as T | undefined; },
      async put(key, value) { values.set(key, structuredClone(value)); },
      async deleteAll() { values.clear(); },
    },
    blockConcurrencyWhile: callback => callback(),
  }, {}, games);
  await object.fetch(new Request('https://room.internal/dice-ws?room=c028563f'));
  await delay(5);
  await object.alarm();
  await object.alarm();
  const persisted = values.get('room-state');
  assert.ok(typeof persisted === 'object' && persisted !== null && 'registeredMatch' in persisted);
  const match = persisted.registeredMatch;
  assert.ok(typeof match === 'object' && match !== null && 'state' in match);
  assert.deepEqual(readPhase(match.state), { ...state, step: 1, deadline: null });
});

test('ルーレットの出目は締切後に全員へ同時公開し、再接続しても精算は一度だけ行う', t => {
  const game = makeRouletteGame(() => 0);
  const registry = makeServerGames([['roulette', game]], () => true);
  const f = fixture(registry);
  t.after(() => f.room.dispose());
  f.room.requireGameSelection();
  const host = f.join();
  const guests = [f.join(), f.join()];
  f.room.commandLobby(host.welcome.playerId, host, { type: 'select-game', game: 'roulette' });
  for (const peer of [host, ...guests]) f.ready(peer);
  f.advance(5);
  const first = new Match();
  const second = new Match();
  f.room.connectDice(first, { token: host.welcome.token, game: 'roulette' });
  f.room.connectDice(second, { token: guests[0]?.welcome.token, game: 'roulette' });
  assert.match(JSON.stringify(first.messages[0]?.state), /"self":\{.*?"role":"wolf"/);
  assert.match(JSON.stringify(second.messages[0]?.state), /"self":\{.*?"role":"citizen"/);
  f.advance(rouletteSettings.bettingMs);
  f.advance(rouletteSettings.dealerMs);
  for (const peer of [first, second]) {
    const state = JSON.stringify(peer.messages.at(-1)?.state);
    assert.match(state, /"phase":"spinning"/);
    assert.match(state, /"outcome":null/);
    assert.doesNotMatch(state, /"spin":|"rigged":|"ballots":/);
  }

  const snapshot = JSON.parse(JSON.stringify(f.room.snapshot()));
  f.room.dispose();
  const restored = Room.restore(info, f.runtime, snapshot, undefined, registry);
  assert.ok(restored);
  t.after(() => restored.dispose());
  const returning = new Match();
  restored.connectDice(returning, { token: host.welcome.token, game: 'roulette' });
  assert.match(JSON.stringify(returning.messages.at(-1)?.state), /"outcome":null/);

  const callback = [...f.timers.values()][0]?.callback;
  assert.ok(callback);
  f.advance(rouletteSettings.spinMs);
  callback();
  assert.match(JSON.stringify(returning.messages.at(-1)?.state), /"phase":"landing"/);
  assert.match(JSON.stringify(returning.messages.at(-1)?.state), /"outcome":0/);
  assert.match(JSON.stringify(returning.messages.at(-1)?.state), /"history":\[\]/);
  f.advance(rouletteSettings.landingMs);
  const late = new Match();
  restored.connectDice(late, { token: guests[0]?.welcome.token, game: 'roulette' });
  for (const peer of [returning, late]) {
    const state = JSON.stringify(peer.messages.at(-1)?.state);
    assert.match(state, /"phase":"settlement"/);
    assert.match(state, /"outcome":0/);
    assert.match(state, /"history":\[\{"turn":1,"pocket":0/);
  }
  assert.equal(restored.nextDeadlineAt(), f.runtime.now() + rouletteSettings.settlementMs);
});
