import {
  cancelLobbyCountdown,
  initialLobbyCountdownState,
  resolveLobbyCountdown,
  scheduleLobbyCountdown,
} from './lobby';
import type { LobbyCountdownState, LobbyParticipant } from './lobby';
import { availableSeatSlot, reconnectGraceExpired, roomGraceExpired } from './participant-lifecycle';
import type { RoomRuntime, TimerHandle } from './ports';

export const ROOM_SESSION_GRACE_MS = 90_000;
export type RoomMode = 'standard' | 'preview';
export interface RoomOptions {
  readonly mode: RoomMode;
  readonly countdownMs?: number;
}

interface RoomPeer {
  readonly protocol: string;
  close(code?: number, reason?: string): void;
}

interface Participant<TPeer extends RoomPeer> {
  id: string;
  name: string;
  slot: number;
  ready: boolean;
  token: string;
  peer: TPeer | null;
  leftAt: number | null;
  exited: boolean;
  dev: boolean;
}

interface RoomLifecycleOptions<TDetails> {
  readonly countdownMs: number;
  readonly minimumPlayers: number;
  readonly maximumPlayers: number;
  readonly newParticipantDetails: () => TDetails;
}

export abstract class RoomLifecycle<
  TInfo,
  TPeer extends RoomPeer,
  TDetails extends object,
  TRuntime extends RoomRuntime,
> {
  protected participants: Array<Participant<TPeer> & TDetails> = [];
  protected lastOccupiedAt: number;
  private countdown: TimerHandle | null = null;
  protected lobby: LobbyCountdownState = initialLobbyCountdownState();
  private disposed = false;
  readonly mode: RoomMode;
  private readonly countdownMs: number;

  constructor(
    readonly info: TInfo,
    protected readonly runtime: TRuntime,
    options: RoomOptions,
    private readonly lifecycle: RoomLifecycleOptions<TDetails>,
  ) {
    this.mode = options.mode;
    this.countdownMs = options.countdownMs ?? lifecycle.countdownMs;
    this.lastOccupiedAt = runtime.now();
  }

  protected abstract publish(): void;
  protected abstract initializeGame(): void;
  protected abstract get canStartCountdown(): boolean;
  protected abstract onParticipantsPruned(): void;

  get empty() { return this.participants.length === 0; }
  get started() { return this.lobby.startedPlayers !== null; }

  protected lobbyParticipants(): LobbyParticipant[] {
    return this.participants.map(({ id, name, slot, ready, peer }) => ({ id, name, slot, ready,
      online: this.started ? peer !== null : peer?.protocol === 'lobby',
    }));
  }

  protected assignParticipant(peer: TPeer, token?: string, dev = false) {
    if (this.disposed) return { participant: null, error: { code: 'ROOM_CLOSED', message: 'このルームは終了しています。' } };
    let participant = token ? this.participants.find(item => item.token === token) : undefined;
    if (token && (!participant || participant.exited)) {
      return { participant: null, error: { code: 'TOKEN', message: '前回のセッションは終了しています。' } };
    }
    if (participant?.peer === null && reconnectGraceExpired(participant.leftAt, this.runtime.now(), ROOM_SESSION_GRACE_MS)) {
      return { participant: null, error: { code: 'TOKEN', message: '前回のセッションは終了しています。' } };
    }
    if (!participant) {
      const slot = availableSeatSlot(this.participants, this.lifecycle.maximumPlayers);
      if (slot === null) return { participant: null, error: { code: 'FULL', message: `このルームの定員は${this.lifecycle.maximumPlayers}名です。` } };
      participant = {
        id: this.runtime.createPlayerId(), name: `PLAYER ${slot + 1}`, slot, ready: false,
        token: this.runtime.createToken(), peer: null, leftAt: null, exited: false,
        dev: false, ...this.lifecycle.newParticipantDetails(),
      };
      this.participants.push(participant);
    }
    const previous = participant.peer;
    participant.peer = peer;
    participant.leftAt = null;
    participant.dev = this.mode === 'preview' && this.runtime.allowPreviewDev && dev;
    this.lastOccupiedAt = this.runtime.now();
    return { participant, previous, error: null };
  }

  protected cancelCountdown() {
    const active = this.lobby.startAt !== null;
    if (this.countdown !== null) this.runtime.cancelTimer(this.countdown);
    this.countdown = null;
    this.lobby = cancelLobbyCountdown(this.lobby);
    return active;
  }

  protected checkReady() {
    if (!this.canStartCountdown) return;
    const next = scheduleLobbyCountdown(this.lobby, this.lobbyParticipants(), this.runtime.now(), this.countdownMs, this.lifecycle.minimumPlayers);
    if (next === this.lobby) return;
    this.lobby = next;
    this.scheduleCountdown(next.generation, this.countdownMs);
  }

  protected scheduleCountdown(generation: number, delayMs: number) {
    const timer = this.runtime.schedule(() => {
      if (this.countdown !== timer) return;
      if (this.lobby.startAt !== null && this.runtime.now() >= this.lobby.startAt && !this.canStartCountdown) {
        this.cancelCountdown();
        this.publish();
        return;
      }
      const resolution = resolveLobbyCountdown(this.lobby, this.lobbyParticipants(), generation, this.runtime.now(), this.lifecycle.minimumPlayers);
      if (resolution.status === 'stale') return;
      if (resolution.status === 'early') {
        this.countdown = null;
        this.scheduleCountdown(generation, resolution.remainingMs);
        return;
      }
      this.countdown = null;
      this.lobby = resolution.state;
      if (resolution.status === 'started') this.initializeGame();
      this.publish();
    }, Math.max(1, delayMs));
    this.countdown = timer;
  }

  protected exitParticipant(playerId: string, peer: TPeer) {
    const participant = this.participants.find(item => item.id === playerId && item.peer === peer);
    if (!participant) return false;
    participant.exited = true;
    participant.peer = null;
    this.participants = this.participants.filter(item => item !== participant);
    this.lastOccupiedAt = this.runtime.now();
    return true;
  }

  disconnect(playerId: string, peer: TPeer) {
    const participant = this.participants.find(item => item.id === playerId && item.peer === peer);
    if (!participant) return;
    participant.peer = null;
    participant.leftAt = this.runtime.now();
    this.lastOccupiedAt = participant.leftAt;
    if (!this.started && !this.cancelCountdown()) this.checkReady();
    this.publish();
  }

  prune(now: number) {
    const remaining = this.participants.filter(participant => participant.peer || !reconnectGraceExpired(participant.leftAt, now, ROOM_SESSION_GRACE_MS));
    if (remaining.length !== this.participants.length) {
      this.participants = remaining;
      this.onParticipantsPruned();
      this.publish();
    }
    return remaining.length === 0 && roomGraceExpired(this.lastOccupiedAt, now, ROOM_SESSION_GRACE_MS);
  }

  nextDeadlineAt() {
    const deadlines = this.participants.flatMap(participant => participant.peer === null
      ? [participant.leftAt === null ? this.lastOccupiedAt + ROOM_SESSION_GRACE_MS : participant.leftAt + ROOM_SESSION_GRACE_MS]
      : []);
    if (this.lobby.startAt !== null) deadlines.push(this.lobby.startAt);

    return deadlines.length ? Math.min(...deadlines) : null;
  }

  protected restoreParticipants(
    saved: readonly (Omit<Participant<TPeer>, 'peer'> & { online: boolean; details: TDetails })[],
    lastOccupiedAt: number,
  ) {
    const now = this.runtime.now();
    this.participants = saved.map(({ online, details, ...participant }) => ({
      ...participant,
      ...details,
      peer: null,
      leftAt: online ? now : participant.leftAt,
    }));
    this.lastOccupiedAt = saved.some(participant => participant.online) ? now : lastOccupiedAt;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelCountdown();
    this.disposeGame();
    for (const participant of this.participants) participant.peer?.close(1001, 'room disposed');
    this.participants = [];
  }

  protected abstract disposeGame(): void;
}
