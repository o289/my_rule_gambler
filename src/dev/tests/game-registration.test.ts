import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameRegistry } from '../../game-core/game-registry';
import { updateLobbyReady } from '../../game-core/room/lobby';
import type { RoomRuntime } from '../../game-core/room/ports';
import { RoomLifecycle } from '../../game-core/room/room-lifecycle';
import { RoomRegistry } from '../../game-core/room/room-registry';
import { advanceTurn, finishMatch, nextTurn, setFirstTurn } from '../../game-core/room/turn';

interface TestPeer {
  protocol: 'lobby';
  publish(state: TestState): void;
  close(): void;
}

interface TestState {
  phase: 'waiting' | 'playing' | 'finished';
  turnId: string | null;
  turnSequence: number;
  winner: string | null;
}

class TestGameRoom extends RoomLifecycle<{ id: string; name: string }, TestPeer, Record<never, never>, RoomRuntime> {
  state: TestState = { phase: 'waiting', turnId: null, turnSequence: 0, winner: null };
  protected get canStartCountdown() { return this.state.phase === 'waiting'; }
  protected disposeGame() {}
  protected onParticipantsPruned() {}

  protected initializeGame() {
    const first = this.lobby.startedPlayers?.[0];
    if (first) this.state = setFirstTurn({ ...this.state, phase: 'playing' }, first.id);
  }

  protected publish() {
    for (const participant of this.participants) participant.peer?.publish(this.state);
  }

  join(peer: TestPeer, token?: string) {
    return this.assignParticipant(peer, token).participant;
  }

  ready(id: string) {
    const updated = updateLobbyReady(this.participants, id, true, this.started);
    if (updated) this.participants = updated;
    this.checkReady();
  }

  play(id: string) {
    if (this.state.phase !== 'playing' || this.state.turnId !== id) return;
    const next = nextTurn(this.participants, player => player.id === id, player => player.peer !== null, () => false);
    this.state = this.state.turnSequence === 2
      ? { ...finishMatch(this.state), winner: id }
      : advanceTurn(this.state, next?.id ?? null);
    this.publish();
  }

  save() {
    return {
      state: this.state,
      lastOccupiedAt: this.lastOccupiedAt,
      lobby: this.lobby,
      participants: this.participants.map(({ peer, ...participant }) => ({
        ...participant, online: peer !== null, details: {},
      })),
    };
  }

  restore(saved: ReturnType<TestGameRoom['save']>) {
    this.state = saved.state;
    this.lobby = saved.lobby;
    this.restoreParticipants(saved.participants, saved.lastOccupiedAt);
  }
}

test('追加のテスト用ゲームが同じ登録・参加・手番・終了・復元の処理を使える', () => {
  let now = 0;
  let sequence = 0;
  const timers = new Set<() => void>();
  const runtime: RoomRuntime = {
    now: () => now,
    createPlayerId: () => `player-${++sequence}`,
    createToken: () => `token-${sequence}`,
    allowPreviewDev: false,
    schedule: callback => { timers.add(callback); return callback; },
    cancelTimer: token => { if (typeof token === 'function') for (const callback of timers) if (token === callback) timers.delete(callback); },
  };
  const games = new GameRegistry<typeof TestGameRoom>();
  games.register('test-game', TestGameRoom);
  const game = games.resolve('test-game');
  assert.ok(game);
  const registry = new RoomRegistry(
    (info, options) => new game(info, runtime, options, {
      countdownMs: 1, minimumPlayers: 2, maximumPlayers: 2, newParticipantDetails: () => ({}),
    }),
    'test:',
  );
  const info = { id: '01234567', name: 'Test room' };
  const updates: TestState[] = [];
  const peer = (): TestPeer => ({ protocol: 'lobby', publish: state => updates.push(state), close() {} });
  const room = registry.create(info);
  assert.ok(room);
  const first = room.join(peer());
  const second = room.join(peer());
  assert.ok(first && second);
  room.ready(first.id);
  room.ready(second.id);
  const timer = [...timers][0];
  assert.ok(timer);
  now += 1;
  timer();
  assert.equal(room.state.turnId, first.id);
  room.play(first.id);
  assert.equal(room.state.turnId, second.id);
  room.play(second.id);
  assert.deepEqual(updates.at(-1), { phase: 'finished', turnId: null, turnSequence: 2, winner: second.id });

  const saved = room.save();
  registry.dispose();
  const restored = new game(info, runtime, { mode: 'standard' }, {
    countdownMs: 1, minimumPlayers: 2, maximumPlayers: 2, newParticipantDetails: () => ({}),
  });
  restored.restore(saved);
  assert.equal(restored.join(peer(), first.token)?.id, first.id);
  assert.deepEqual(restored.state, saved.state);
  restored.dispose();
});
