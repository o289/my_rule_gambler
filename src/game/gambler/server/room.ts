import { GAMBLER_GAME_ID } from '../game-id';
import { gameEnabled } from '../../../game-core/game-availability';
import type { MatchCommand, MatchMessage } from '../../../game-core/match-protocol';
import { DEFAULT_PLAYER_RANGE, supportsPlayerCount } from '../../../game-core/server-game';
import type { MatchData, ServerGame, ServerGames } from '../../../game-core/server-game';
import { COUNTDOWN_MS, MAX_PLAYERS, MIN_PLAYERS } from '../contracts/casino-entry';
import type { CasinoRoomInfo, LobbyState, Seat, ServerMessage as LobbyMessage } from '../contracts/casino-entry';
import { DEFAULT_GAME_RULES, dicePerPlayer, totalStartingDice } from '../contracts/game-rules';
import type { GameRules } from '../contracts/game-rules';
import type { ClientMessage as DiceClientMessage, DiceResult, Frame, GameState, MatchPlayerSetup, MatchSetup, MatchSettlementEvent, RollKind, RollView, ServerMessage as DiceMessage } from '../contracts/dice';
import type { RandomGoalLayout } from '../board/model/goal-layout';
import { createGoalBoard } from '../board/model/goal-layout';
import { cellKey, goalColumn } from '../board/model/board-model';
import type { BoardDefinition } from '../board/model/board-model';
import { rankPlayers } from '../players/model/player-data';
import {
  beginRoll,
  canConfigure,
  createDiceRollRequest,
  confirmRoll,
  finishRoll,
  hasTurn,
  setFirstTurn,
  setRollConfig,
} from './dice-game';
import type { DiceGamePlayer, DiceGameState } from './dice-game';
import { updateLobbyReady } from '../../../game-core/room/lobby';
import { ROOM_SESSION_GRACE_MS, RoomLifecycle } from '../../../game-core/room/room-lifecycle';
import type { RoomOptions } from '../../../game-core/room/room-lifecycle';
import type { TimerHandle } from '../../../game-core/room/ports';
import { finishMatch } from '../../../game-core/room/turn';
import { createLobbyState } from './lobby';
import { gamblerRoomDefinition } from './definition';
import { dealRoundDice } from './dice-round';
import type { RoomRuntime, RollSession } from './ports';
import type { RoomSnapshot } from './room-snapshot';

export { ROOM_SESSION_GRACE_MS };
export type { RoomMode, RoomOptions } from '../../../game-core/room/room-lifecycle';
export const PREVIEW_ROOM_PREFIX = 'dice-preview:';

export interface LobbyPeer {
  readonly protocol: 'lobby';
  send(message: LobbyMessage): void;
  close(code?: number, reason?: string): void;
}

export interface DicePeer {
  readonly protocol: 'dice';
  send(message: DiceMessage | MatchMessage, transient?: boolean): boolean;
  close(code?: number, reason?: string): void;
}

export type RoomPeer = LobbyPeer | DicePeer;
interface MatchParticipant {
  readonly id: string;
  score: number;
  wallet: MatchPlayerSetup['wallet'];
  handDiceIds: string[];
}

interface RollCheckpoint {
  readonly game: DiceGameState;
  readonly rollView: RollView | null;
}

type LobbyCommand = Extract<import('../contracts/casino-entry').ClientMessage, { type: 'ready' | 'set-rules' | 'select-game' | 'clock' }>;
type DiceCommand = Exclude<DiceClientMessage, { type: 'join' }> | MatchCommand;

const legacyGames: ServerGames = {
  enabledIds: gameEnabled(GAMBLER_GAME_ID) ? [GAMBLER_GAME_ID] : [],
  resolve: () => undefined,
};

const ROUND_TRANSITION_DELAY_MS = 720;

interface PendingRound { playerId: string; startAt: number }

interface ParticipantDetails {
  viewedRoll: string | null;
  seenRequests: Set<string>;
}

export class Room extends RoomLifecycle<CasinoRoomInfo, RoomPeer, ParticipantDetails, RoomRuntime> {
  private game: DiceGameState | null = null;
  private boardSeed: number | null = null;
  private boardLayout?: RandomGoalLayout;
  private boardDefinition: BoardDefinition | null = null;
  private roundNumber = 1;
  private usedBoardSeeds = new Set<number>();
  private matchSeats: readonly Seat[] = [];
  private matchParticipants: MatchParticipant[] | null = null;
  private unusedDiceIds: string[] = [];
  private totalDice = 30;
  private rules: GameRules = { ...DEFAULT_GAME_RULES };
  private rulesRevision = 0;
  private selectedGame: LobbyState['selectedGame'];
  private registeredMatch: { id: string; state: MatchData; definition: ServerGame } | null = null;
  private registeredTimer: { handle: TimerHandle; due: number } | null = null;
  private returnedToGameSelection = false;
  private pendingRound: PendingRound | null = null;
  private roundTimer: TimerHandle | null = null;
  private completedRows: string[] = [];
  private matchResult: MatchSetup['result'] = null;
  private rollView: RollView | null = null;
  private rollCheckpoint: RollCheckpoint | null = null;
  private rollSession: RollSession | null = null;
  constructor(
    info: CasinoRoomInfo, runtime: RoomRuntime, options: RoomOptions,
    private readonly definition = gamblerRoomDefinition,
    private readonly games: ServerGames = legacyGames,
  ) {
    super(info, runtime, options, {
      countdownMs: COUNTDOWN_MS,
      minimumPlayers: MIN_PLAYERS,
      maximumPlayers: MAX_PLAYERS,
      newParticipantDetails: () => ({ viewedRoll: null, seenRequests: new Set() }),
    });
    if (this.mode === 'preview') this.initializeGame();
  }

  requireGameSelection() {
    if (this.mode === 'standard' && this.empty && !this.game) this.selectedGame = null;
  }

  snapshot(): RoomSnapshot {
    const stableGame = this.rollCheckpoint?.game ?? this.game;
    const stableRollView = this.rollCheckpoint ? this.rollCheckpoint.rollView : this.rollView;
    return {
      version: 1,
      info: { ...this.info },
      participants: this.participants.map(participant => ({
        id: participant.id, name: participant.name, slot: participant.slot, ready: participant.ready,
        token: participant.token, online: participant.peer !== null, leftAt: participant.leftAt,
        exited: participant.exited, viewedRoll: participant.viewedRoll, dev: participant.dev,
        seenRequests: [...participant.seenRequests],
      })),
      lastOccupiedAt: this.lastOccupiedAt,
      lobby: {
        ...this.lobby,
        startedPlayers: this.lobby.startedPlayers?.map(seat => ({ ...seat })) ?? null,
      },
      rules: { ...this.rules },
      rulesRevision: this.rulesRevision,
      selectedGame: this.selectedGame,
      registeredMatch: this.registeredMatch ? { id: this.registeredMatch.id, state: structuredClone(this.registeredMatch.state) } : undefined,
      returnedToGameSelection: this.returnedToGameSelection,
      game: stableGame ? { ...stableGame, board: [...stableGame.board].map(([key, placement]) => [key, { ...placement }]) } : null,
      boardSeed: this.boardSeed,
      boardLayout: this.boardLayout,
      roundNumber: this.roundNumber,
      usedBoardSeeds: [...this.usedBoardSeeds],
      matchSeats: this.matchSeats.map(seat => ({ ...seat })),
      matchParticipants: this.matchParticipants?.map(player => ({
        id: player.id, score: player.score, wallet: player.wallet.map(coin => ({ ...coin })), handDiceIds: [...player.handDiceIds],
      })) ?? null,
      unusedDiceIds: [...this.unusedDiceIds],
      totalDice: this.totalDice,
      pendingRound: this.pendingRound ? { ...this.pendingRound } : null,
      completedRows: [...this.completedRows],
      matchResult: this.matchResult ? { ...this.matchResult, winners: [...this.matchResult.winners] } : null,
      rollView: stableRollView ? structuredClone(stableRollView) : null,
    };
  }

  static restore(info: CasinoRoomInfo, runtime: RoomRuntime, value: unknown, definition = gamblerRoomDefinition, games: ServerGames = legacyGames) {
    const saved = definition.readRoomSnapshot(value, info);
    if (!saved) return null;
    const selected = saved.selectedGame;
    if (selected != null && selected !== GAMBLER_GAME_ID && !games.resolve(selected)) return null;
    if (saved.lobby.startedPlayers && (selected === null ||
      !supportsPlayerCount(games.resolve(selected ?? GAMBLER_GAME_ID)?.players ?? DEFAULT_PLAYER_RANGE, saved.lobby.startedPlayers.length))) return null;
    if (saved.game !== null && saved.matchSeats.length > DEFAULT_PLAYER_RANGE.max) return null;
    if (saved.lobby.startedPlayers && selected != null && selected !== GAMBLER_GAME_ID
      && saved.registeredMatch?.id !== selected) return null;
    let registeredMatch: Room['registeredMatch'] = null;
    if (saved.registeredMatch) {
      const { id, state } = saved.registeredMatch;
      if (!saved.lobby.startedPlayers || selected !== id || saved.game !== null) return null;
      const registered = games.resolve(id);
      if (!registered) return null;
      const restored = registered.restore(state, saved.lobby.startedPlayers);
      if (restored === undefined) return null;
      registeredMatch = { id, state: restored, definition: registered };
    }
    const room = new Room(info, runtime, { mode: 'standard' }, definition, games);
    room.registeredMatch = registeredMatch;
    const now = runtime.now();
    room.restoreParticipants(saved.participants.map(({ viewedRoll, seenRequests, ...participant }) => ({
      ...participant, details: { viewedRoll, seenRequests: new Set(seenRequests) },
    })), saved.lastOccupiedAt);
    room.lobby = {
      ...saved.lobby,
      startedPlayers: saved.lobby.startedPlayers?.map(seat => ({ ...seat })) ?? null,
    };
    room.rules = saved.rules ? { ...saved.rules } : { ...DEFAULT_GAME_RULES };
    room.rulesRevision = saved.rulesRevision ?? 0;
    room.selectedGame = saved.selectedGame;
    room.returnedToGameSelection = saved.returnedToGameSelection ?? false;
    room.game = saved.game ? { ...saved.game, board: new Map(saved.game.board) } : null;
    room.boardSeed = saved.boardSeed;
    room.boardLayout = saved.boardLayout;
    room.boardDefinition = saved.boardSeed === null ? null : createGoalBoard(saved.boardSeed, room.boardLayout);
    room.roundNumber = saved.roundNumber;
    room.usedBoardSeeds = new Set(saved.usedBoardSeeds);
    room.matchSeats = saved.matchSeats.map(seat => ({ ...seat }));
    room.matchParticipants = saved.matchParticipants?.map(player => ({
      ...player, wallet: player.wallet.map(coin => ({ ...coin })), handDiceIds: [...player.handDiceIds],
    })) ?? null;
    room.unusedDiceIds = [...saved.unusedDiceIds];
    room.totalDice = saved.totalDice ?? (room.matchParticipants
      ? totalStartingDice(room.rules, room.matchParticipants.length) : 30);
    if (saved.pendingRound) room.schedulePendingRound(saved.pendingRound.playerId, Math.max(1, saved.pendingRound.startAt - now), saved.pendingRound.startAt);
    room.completedRows = [...saved.completedRows];
    room.matchResult = saved.matchResult ? { ...saved.matchResult, winners: [...saved.matchResult.winners] } : null;
    room.rollView = saved.rollView ? structuredClone(saved.rollView) : null;
    if (room.lobby.startAt !== null) {
      room.scheduleCountdown(room.lobby.generation, Math.max(1, room.lobby.startAt - now));
    }
    room.refreshRegisteredTimer();
    return room;
  }

  override nextDeadlineAt() {
    const due = Math.min(super.nextDeadlineAt() ?? Infinity, this.pendingRound?.startAt ?? Infinity,
      this.registeredTimer?.due ?? Infinity);
    return Number.isFinite(due) ? due : null;
  }

  protected get canStartCountdown() {
    return this.selectedGame !== null && this.supportsCurrentPlayers(this.selectedGame ?? GAMBLER_GAME_ID, this.lobbyParticipants().filter(seat => seat.online).length)
      && (this.selectedGame !== undefined || this.mode === 'preview' || this.games.enabledIds.includes(GAMBLER_GAME_ID))
      && (this.game?.phase !== 'finished' || !this.participants.some(participant => participant.peer?.protocol === 'dice'));
  }

  private supportsCurrentPlayers(id: string, count = this.participants.length) {
    return supportsPlayerCount(this.games.resolve(id)?.players ?? DEFAULT_PLAYER_RANGE, count);
  }

  private clearUnavailableSelection() {
    if (this.mode === 'preview' || this.started || this.selectedGame === null) return;
    const id = this.selectedGame ?? GAMBLER_GAME_ID;
    const tooManyForLegacy = this.selectedGame === undefined
      && this.participants.length > DEFAULT_PLAYER_RANGE.max;
    if (tooManyForLegacy || (this.selectedGame !== undefined && !this.supportsCurrentPlayers(id))) {
      this.cancelCountdown();
      this.selectedGame = null;
      for (const participant of this.participants) participant.ready = false;
    }
  }

  private cancelRegisteredTimer() {
    if (this.registeredTimer) this.runtime.cancelTimer(this.registeredTimer.handle);
    this.registeredTimer = null;
  }

  private refreshRegisteredTimer() {
    const match = this.registeredMatch;
    const due = match?.definition.timing?.deadline(match.state);
    if (due === null || due === undefined || !Number.isSafeInteger(due) || due < 0) {
      this.cancelRegisteredTimer();
      return;
    }
    if (this.registeredTimer?.due === due) return;
    this.cancelRegisteredTimer();
    const handle = this.runtime.schedule(() => {
      if (this.registeredTimer?.handle !== handle) return;
      this.registeredTimer = null;
      this.advanceRegisteredDeadline();
    }, Math.max(1, due - this.runtime.now()));
    this.registeredTimer = { handle, due };
  }

  private advanceRegisteredDeadline() {
    const match = this.registeredMatch;
    const timing = match?.definition.timing;
    if (!match || !timing) return;
    const due = timing.deadline(match.state);
    const now = this.runtime.now();
    if (due === null || due > now) {
      this.refreshRegisteredTimer();
      return;
    }
    this.cancelRegisteredTimer();
    const state = timing.advance(match.state, now);
    const next = timing.deadline(state);
    if (next !== null && next <= now) throw new Error('The next match deadline must be in the future.');
    this.registeredMatch = { ...match, state };
    this.refreshRegisteredTimer();
    this.publish();
  }

  protected onParticipantsPruned() {
    if (this.mode === 'preview' && this.game) this.game = this.definition.selectTurnAfterPrune(this.game, this.dicePlayers());
  }

  private lobbyState(): LobbyState {
    const state = createLobbyState(this.lobbyParticipants(), this.lobby, this.runtime.now(), this.rules, this.rulesRevision);
    return { ...state, ...(this.selectedGame === undefined ? {} : { selectedGame: this.selectedGame }),
      availableGames: this.games.enabledIds, selectableGames: this.games.enabledIds.filter(id => this.supportsCurrentPlayers(id)) };
  }

  private dicePlayers(): DiceGamePlayer[] {
    const order = this.mode === 'standard'
      ? this.matchSeats.map(seat => seat.id)
      : this.participants.map(participant => participant.id);
    return order.flatMap(id => {
      const participant = this.participants.find(item => item.id === id);
      if (!participant) return [];
      const matchParticipant = this.matchParticipants?.find(item => item.id === id);
      const hasHandDice = this.mode !== 'standard' || Boolean(matchParticipant?.handDiceIds.length);
      return [{ id, online: participant.peer !== null && hasHandDice,
        ...(this.mode === 'standard' ? { hasDice: hasHandDice } : {}) }];
    });
  }

  private gameState(): GameState | null {
    if (!this.game) return null;
    const players = this.mode === 'standard'
      ? this.matchSeats
      : this.participants.map(({ id, name, slot, ready, peer }) => ({ id, name, slot, ready, online: peer !== null }));
    const seats = players.map(player => {
      const participant = this.participants.find(item => item.id === player.id);
      return { id: player.id, name: player.name, online: participant?.peer !== null && participant !== undefined };
    });
    return {
      seats,
      turnId: this.game.turnId,
      turnSequence: this.game.turnSequence,
      turnNotice: this.game.turnNotice,
      phase: this.game.phase,
      revision: this.game.revision,
      config: this.game.config,
      boardSeed: this.boardSeed ?? undefined,
      boardLayout: this.boardLayout,
      placements: [...this.game.board.values()].map(({ row, column, gem, dieId }) => this.mode === 'standard' && dieId
        ? { row, column, gem, dieId }
        : { row, column, gem }),
      results: this.game.results,
      remaining: this.game.remaining,
      placedThisRoll: this.game.placedThisRoll,
      hasLegalPlacement: this.boardDefinition ? this.definition.hasLegalPlacement(this.boardDefinition, this.game) : false,
    };
  }

  private matchState(): MatchSetup | undefined {
    if (this.mode !== 'standard' || !this.matchParticipants) return undefined;
    const ranks = rankPlayers(this.matchParticipants);
    return {
      roundNumber: this.roundNumber,
      totalDice: this.totalDice,
      rules: { ...this.rules },
      unusedDiceCount: this.unusedDiceIds.length,
      placedDiceCount: this.game?.board.size ?? 0,
      completedRows: this.completedRows,
      result: this.matchResult,
      players: this.matchParticipants.flatMap(({ handDiceIds, ...account }) => {
        const seat = this.matchSeats.find(item => item.id === account.id);
        const rank = ranks.get(account.id);
        return seat && rank !== undefined ? [{ ...account, name: seat.name, slot: seat.slot, rank, diceCount: handDiceIds.length }] : [];
      }),
    };
  }

  protected initializeGame() {
    const previous = this.game;
    if (previous && previous.phase !== 'finished') return;
    this.returnedToGameSelection = false;
    const selected = this.selectedGame;
    const registered = selected ? this.games.resolve(selected) : undefined;
    const seats = this.lobby.startedPlayers ?? [];
    if (this.mode === 'standard' && selected && registered) {
      this.matchSeats = seats;
      this.registeredMatch = { id: selected, state: registered.create(seats, this.runtime.now()), definition: registered };
      this.refreshRegisteredTimer();
      this.game = null;
      this.boardSeed = null;
      this.boardLayout = undefined;
      this.boardDefinition = null;
      this.matchParticipants = null;
      this.matchResult = null;
      this.completedRows = [];
      this.unusedDiceIds = [];
      this.rollView = null;
      this.rollCheckpoint = null;
      return;
    }
    this.cancelRegisteredTimer();
    this.registeredMatch = null;
    this.boardSeed = this.nextBoardSeed();
    if (this.mode === 'standard') {
      this.matchSeats = this.lobby.startedPlayers ?? [];
      this.roundNumber = 1;
      this.completedRows = [];
      this.matchResult = null;
      this.initializeMatchParticipants();
      const dealtDice = this.totalDice - this.unusedDiceIds.length;
      this.boardLayout = { version: 1, maxCells: dealtDice };
    }
    this.boardDefinition = createGoalBoard(this.boardSeed, this.boardLayout);
    this.game = previous
      ? { ...this.definition.initialDiceGameState(), revision: previous.revision + 1, turnSequence: previous.turnSequence }
      : this.definition.initialDiceGameState();
    const firstId = this.mode === 'standard' ? this.matchSeats[0]?.id : this.participants[0]?.id;
    if (firstId) this.game = setFirstTurn(this.game, firstId);
  }

  private nextBoardSeed() {
    let seed = this.runtime.createBoardSeed();
    while (this.usedBoardSeeds.has(seed)) seed = (seed + 1) >>> 0;
    this.usedBoardSeeds.add(seed);
    return seed;
  }

  private startNextRound(lastPlayerId: string) {
    this.cancelPendingRound();
    if (this.mode !== 'standard' || !this.game || !this.matchParticipants || !this.boardDefinition) return false;
    const dice = [
      ...this.matchParticipants.flatMap(player => player.handDiceIds),
      ...this.unusedDiceIds,
      ...[...this.game.board.values()].flatMap(placement => placement.dieId ? [placement.dieId] : []),
    ];
    const distribution = dealRoundDice(dice, this.matchParticipants.length, dicePerPlayer(this.rules, this.matchParticipants.length));
    if (!distribution) return false;
    this.matchParticipants = this.matchParticipants.map((player, index) => ({
      ...player,
      handDiceIds: [...(distribution.hands[index] ?? [])],
    }));
    this.unusedDiceIds = [...distribution.unused];
    const nextTurn = this.definition.finishTurnAfterPlacement(this.game, this.dicePlayers(), lastPlayerId);
    this.roundNumber += 1;
    this.completedRows = [];
    this.matchResult = null;
    this.rollSession?.stop();
    this.rollSession = null;
    this.rollView = null;
    this.boardSeed = this.nextBoardSeed();
    this.boardDefinition = createGoalBoard(this.boardSeed, this.boardLayout);
    this.game = {
      ...this.definition.initialDiceGameState(),
      turnId: nextTurn.turnId,
      turnSequence: nextTurn.turnSequence,
      revision: this.game.revision + 1,
      config: this.game.config,
    };
    this.publish();
    return true;
  }

  private cancelPendingRound() {
    if (this.roundTimer !== null) this.runtime.cancelTimer(this.roundTimer);
    this.roundTimer = null;
    this.pendingRound = null;
  }

  private schedulePendingRound(playerId: string, delayMs = ROUND_TRANSITION_DELAY_MS, startAt = this.runtime.now() + delayMs) {
    this.cancelPendingRound();
    const pending = { playerId, startAt };
    this.pendingRound = pending;
    this.roundTimer = this.runtime.schedule(() => {
      if (this.pendingRound !== pending) return;
      this.pendingRound = null;
      this.roundTimer = null;
      this.startNextRound(playerId);
    }, Math.max(1, delayMs));
  }

  private initializeMatchParticipants() {
    const seats = this.matchSeats;
    const perPlayer = dicePerPlayer(this.rules, seats.length);
    this.totalDice = totalStartingDice(this.rules, seats.length);
    const ids = Array.from({ length: this.totalDice }, (_, index) => `${this.info.id}-die-${String(index + 1).padStart(3, '0')}`);
    const distribution = dealRoundDice(ids, seats.length, perPlayer);
    if (!distribution) throw new Error('ダイス配布設定を適用できません。');
    this.matchParticipants = seats.map((seat, playerIndex) => ({
      id: seat.id,
      score: 80,
      wallet: [{ denomination: 50, count: 1 }, { denomination: 10, count: 3 }],
      handDiceIds: [...(distribution.hands[playerIndex] ?? [])],
    }));
    this.unusedDiceIds = [...distribution.unused];
  }

  protected publish(settlement?: MatchSettlementEvent) {
    this.clearUnavailableSelection();
    const lobbyState = this.lobbyState();
    const diceState = this.gameState();
    for (const participant of this.participants) {
      const peer = participant.peer;
      if (!peer) continue;
      if (peer.protocol === 'lobby') peer.send({ type: 'state', state: lobbyState });
      else if (this.returnedToGameSelection) peer.send({ type: 'game-selection-returned' });
      else if (this.registeredMatch) {
        const match = this.registeredMatch;
        peer.send({ type: 'match-state', game: match.id, state: match.definition.view(match.state, participant.id, this.runtime.now()) });
      }
      else if (diceState) peer.send({ type: 'state', state: diceState, roll: this.rollView, match: this.matchState(),
        ...(settlement ? { settlement } : {}) });
    }
  }

  connectLobby(peer: LobbyPeer, token?: string) {
    if (!token && this.started) {
      peer.send({ type: 'error', code: 'STARTED', message: 'このルームはすでにゲームを開始しています。' });
      return null;
    }
    const joined = this.assignParticipant(peer, token);
    if (!joined.participant) {
      const code = joined.error?.code ?? 'JOIN';
      const message = joined.error?.message ?? 'ルームに参加できません。';
      peer.send({ type: 'error', code, message });
      return null;
    }
    const participant = joined.participant;
    joined.previous?.close(4001, 'session replaced');
    this.clearUnavailableSelection();
    if (!joined.previous || joined.previous.protocol === 'dice') {
      const cancelled = this.cancelCountdown();
      if (!cancelled || this.game?.phase === 'finished') this.checkReady();
    }
    peer.send({
      type: 'welcome', playerId: participant.id, token: participant.token,
      room: this.info, state: this.lobbyState(),
    });
    this.publish();
    return participant.id;
  }

  connectDice(peer: DicePeer, options: { token?: string; game?: string; dev?: boolean; boardLayoutVersion?: 1 }) {
    const matchGame = this.registeredMatch?.id ?? GAMBLER_GAME_ID;
    if ((options.game ?? GAMBLER_GAME_ID) !== matchGame) {
      this.sendDiceError(peer, 'GAME', 'このルームで選択されたゲームと一致しません。');
      return null;
    }
    if (this.mode === 'standard') {
      if (!this.registeredMatch && (!this.game || (!this.started && this.game.phase !== 'finished'))) {
        peer.send({ type: 'error', code: 'NOT_STARTED', message: '対戦はまだ始まっていません。' });
        return null;
      }
      if (!options.token) {
        peer.send({ type: 'error', code: 'TOKEN', message: '開始した本人の接続情報が必要です。' });
        return null;
      }
      const member = this.participants.find(item => item.token === options.token && !item.exited);
      if (!member || !this.matchSeats.some(seat => seat.id === member.id)) {
        peer.send({ type: 'error', code: 'PARTICIPANT', message: 'この席は対戦に参加していません。' });
        return null;
      }
      if (this.returnedToGameSelection) {
        peer.send({ type: 'game-selection-returned' });
        return null;
      }
    }
    if (this.boardLayout && options.boardLayoutVersion !== this.boardLayout.version) {
      this.sendDiceError(peer, 'BOARD_VERSION', '新しい盤面で遊ぶには、ページを再読み込みしてください。');
      return null;
    }
    this.advanceRegisteredDeadline();
    const joined = this.assignParticipant(peer, options.token, options.dev === true);
    if (!joined.participant) {
      peer.send({ type: 'error', ...(joined.error ?? { code: 'JOIN', message: 'ルームに参加できません。' }) });
      return null;
    }
    const participant = joined.participant;
    joined.previous?.close(4001, 'session replaced');
    if (this.registeredMatch) {
      const match = this.registeredMatch;
      peer.send({ type: 'match-welcome', playerId: participant.id, game: matchGame,
        state: match.definition.view(match.state, participant.id, this.runtime.now()) });
      this.publish();
      return participant.id;
    }
    if (!this.game) return null;
    if (!this.started && this.game.phase === 'finished') this.cancelCountdown();
    if (this.mode === 'preview' && !this.game.turnId) this.game = setFirstTurn(this.game, participant.id);
    const state = this.gameState();
    if (!state) return null;
    peer.send({
      type: 'welcome', playerId: participant.id, token: participant.token, dev: participant.dev,
      state, roll: this.rollView, match: this.matchState(),
      view: Boolean(this.rollView && !this.rollView.confirmed && participant.viewedRoll !== this.rollView.id),
    });
    this.publish();
    return participant.id;
  }

  commandLobby(playerId: string, peer: LobbyPeer, message: LobbyCommand) {
    const participant = this.participants.find(item => item.id === playerId && item.peer === peer);
    if (!participant) return;
    if (message.type === 'clock') {
      peer.send({ type: 'clock', sentAt: message.sentAt, serverNow: this.runtime.now() });
      return;
    }
    if (message.type === 'select-game') {
      if (this.selectedGame !== null || this.started || this.lobby.startAt !== null
        || this.lobbyState().hostId !== playerId || !this.games.enabledIds.includes(message.game) || !this.supportsCurrentPlayers(message.game)) {
        peer.send({ type: 'error', code: 'GAME_SELECTION', message: 'ホストは選択画面から利用できるゲームを選んでください。' });
        return;
      }
      this.selectedGame = message.game;
      this.publish();
      return;
    }
    if (message.type === 'set-rules') {
      const hostId = this.lobbyState().hostId;
      if ((this.selectedGame ?? GAMBLER_GAME_ID) !== GAMBLER_GAME_ID
        || this.started || this.lobby.startAt !== null || playerId !== hostId
        || message.rulesRevision !== this.rulesRevision) {
        peer.send({ type: 'error', code: 'RULES_LOCKED', message: '現在の状態ではルールを変更できません。' });
        return;
      }
      if (message.rules.victoryPoints === this.rules.victoryPoints && message.rules.startingDice === this.rules.startingDice) return;
      this.rules = { ...message.rules };
      this.rulesRevision += 1;
      this.participants = this.participants.map(item => ({ ...item, ready: false }));
      this.cancelCountdown();
      this.publish();
      return;
    }
    if (message.ready && this.selectedGame === null) {
      peer.send({ type: 'error', code: 'GAME_SELECTION', message: 'ゲームを選択してから準備してください。' });
      return;
    }
    if (message.ready && (message.rulesRevision ?? 0) !== this.rulesRevision) {
      peer.send({ type: 'error', code: 'STALE_RULES', message: 'ルールが更新されました。内容を確認してからREADYしてください。' });
      return;
    }
    const updated = updateLobbyReady(this.participants, playerId, message.ready, this.started);
    if (!updated) return;
    this.participants = updated;
    if (!message.ready) this.cancelCountdown();
    else this.checkReady();
    this.publish();
  }

  exitLobby(playerId: string, peer: LobbyPeer) {
    if (!this.exitParticipant(playerId, peer)) return;
    if (!this.cancelCountdown()) this.checkReady();
    this.publish();
  }

  exitDice(playerId: string, peer: DicePeer) {
    if (this.exitParticipant(playerId, peer)) this.publish();
  }

  commandDice(playerId: string, peer: DicePeer, message: DiceCommand) {
    const participant = this.participants.find(item => item.id === playerId && item.peer === peer);
    if (!participant) return;
    if (message.type === 'match-command') {
      if (!this.registeredMatch || !this.started) return;
      this.advanceRegisteredDeadline();
      const match = this.registeredMatch;
      const updated = match.definition.command(match.state, playerId, message.command, this.runtime.now());
      if (updated !== undefined) {
        this.registeredMatch = { ...match, state: updated };
        this.refreshRegisteredTimer();
        this.publish();
      }
      return;
    }
    if (!this.game || !this.boardDefinition) return;
    if (message.type === 'return-lobby' || message.type === 'return-game-selection') {
      if (this.mode !== 'standard' || this.game.phase !== 'finished' || message.revision !== this.game.revision) {
        this.sendDiceError(peer, 'RESULT', '対戦が終了してから待機室へ戻れます。');
        return;
      }
      if (this.returnedToGameSelection) {
        peer.send({ type: 'game-selection-returned' });
        return;
      }
      if (message.type === 'return-game-selection') {
        this.cancelCountdown();
        this.lobby = { ...this.lobby, startedPlayers: null };
        for (const seat of this.participants) seat.ready = false;
        this.selectedGame = null;
        this.returnedToGameSelection = true;
        this.publish();
        return;
      }
      if (this.started) {
        this.lobby = { ...this.lobby, startedPlayers: null };
        for (const seat of this.participants) seat.ready = false;
      }
      participant.ready = message.ready;
      peer.send({ type: 'lobby-returned', revision: message.revision });
      this.publish();
      return;
    }
    if (this.mode === 'standard' && this.matchResult) return;
    if (message.type === 'confirm') {
      if (this.rollView?.id !== message.rollId || !this.rollView.results.length) return;
      participant.viewedRoll = message.rollId;
      if (this.rollView.confirmed) return;
      const next = confirmRoll(this.game, participant.id, message.rollId, this.rollView.results);
      if (!next) return;
      this.game = this.mode === 'standard' && !this.definition.hasLegalPlacement(this.boardDefinition, next)
        ? this.definition.finishTurnAfterNoLegalPlacement(next, this.dicePlayers(), participant.id)
        : next;
      this.rollView = { ...this.rollView, confirmed: true };
      this.rollCheckpoint = null;
      this.publish();
      return;
    }

    if (!hasTurn(this.game, participant.id)) {
      this.sendDiceError(peer, 'TURN', '手番プレイヤーが操作できます。');
      return;
    }

    switch (message.type) {
      case 'config':
        if (!canConfigure(this.game, participant.dev)) {
          this.sendDiceError(peer, 'CONFIG', '開発設定はロールの開始前に変更できます。');
          return;
        }
        this.game = setRollConfig(this.game, message.config);
        this.publish();
        return;
      case 'roll':
      case 'reroll': {
        if (this.mode === 'standard' && message.turnSequence !== this.game.turnSequence) {
          this.sendDiceError(peer, 'TURN', '手番が更新されました。最新の案内を確認してください。');
          return;
        }
        const kind = message.type === 'roll' ? 'initial' : 'reroll';
        if (kind === 'initial' && this.mode === 'standard'
          && !this.matchParticipants?.find(item => item.id === participant.id)?.handDiceIds.length) {
          this.sendDiceError(peer, 'DICE_EMPTY', '手元にダイスがありません。');
          return;
        }
        const decision = createDiceRollRequest(this.game, participant.id, kind, message.requestId, participant.seenRequests, participant.dev);
        if (decision.status === 'duplicate') return;
        if (decision.status === 'turn') {
          this.sendDiceError(peer, 'TURN', '手番プレイヤーが操作できます。');
          return;
        }
        if (decision.status === 'phase') {
          this.sendDiceError(peer, 'PHASE', '現在の状態では振れません。');
          return;
        }
        if (decision.status === 'place-first') {
          this.sendDiceError(peer, 'PLACE_FIRST', 'このロールで1個以上配置すると、残りを振り直せます。');
          return;
        }
        participant.seenRequests = decision.seen;
        this.startRoll(kind);
        return;
      }
      case 'place': {
        if (this.mode === 'standard' && message.revision !== this.game.revision) return;
        const matchParticipant = this.mode === 'standard'
          ? this.matchParticipants?.find(item => item.id === participant.id)
          : undefined;
        const result = this.definition.placeDie(this.game, this.boardDefinition, message);
        if (result.status === 'ignored') return;
        if (result.status === 'placed' && this.mode === 'standard' && !matchParticipant?.handDiceIds.includes(message.dieId)) {
          this.sendDiceError(peer, 'DICE', 'そのダイスは手元にありません。');
          return;
        }
        if (result.status === 'invalid') {
          this.sendDiceError(peer, 'CELL', '行の左端の空きマスに、指定と同じ宝石のダイスを置けます。');
          return;
        }
        let settlement: ReturnType<typeof gamblerRoomDefinition.settleCompletedRows> | null = null;
        let scoreEvent: MatchSettlementEvent | undefined;
        if (result.status === 'placed' && matchParticipant && this.mode === 'standard') {
          const rowId = this.boardDefinition.rows[message.row]?.id;
          if (!rowId || !this.matchParticipants) return;
          settlement = this.definition.settleCompletedRows(this.boardDefinition, result.state.board, {
            players: this.matchParticipants,
            completedRows: this.completedRows,
            result: this.matchResult,
          }, participant.id, rowId, this.rules.victoryPoints);
          const row = this.boardDefinition.rows.find(item => item.id === rowId);
          const goal = row ? goalColumn(this.boardDefinition, row) : undefined;
          const beforeCompleted = this.completedRows.includes(rowId);
          const afterCompleted = settlement.completedRows.includes(rowId);
          const settledPlayer = settlement.players.find(item => item.id === participant.id);
          const goalPlacement = goal ? result.state.board.get(cellKey({ rowId, columnId: goal.id })) : undefined;
          if (!beforeCompleted && afterCompleted && row && goal && goalPlacement && settledPlayer) {
            const beforeRanks = rankPlayers(this.matchParticipants);
            const afterRanks = rankPlayers(settlement.players);
            const seatById = new Map(this.matchSeats.map(seat => [seat.id, seat]));
            const makeRanks = (ranks: ReadonlyMap<string, number>) => this.matchParticipants?.flatMap(item => {
              const seat = seatById.get(item.id);
              const rank = ranks.get(item.id);
              return seat && rank !== undefined ? [{ id: item.id, name: seat.name, rank }] : [];
            }) ?? [];
            scoreEvent = {
              boardSeed: this.boardSeed ?? 0,
              roundNumber: this.roundNumber,
              revision: result.state.revision,
              playerId: participant.id,
              playerName: seatById.get(participant.id)?.name ?? participant.name,
              rowId,
              columnId: goal.id,
              rowPoints: row.score,
              gem: goalPlacement.gem,
              points: settledPlayer.score - matchParticipant.score,
              gameEnded: settlement.result?.status === 'won',
              beforeRanks: makeRanks(beforeRanks),
              afterRanks: makeRanks(afterRanks),
            };
          }
        }
        this.game = result.state;
        if (result.status === 'placed' && matchParticipant) {
          if (settlement) {
            const settledById = new Map(settlement.players.map(player => [player.id, player]));
            this.matchParticipants = this.matchParticipants?.map(item => {
              const settled = settledById.get(item.id);
              return {
                ...item,
                ...(settled ? { score: settled.score, wallet: settled.wallet } : {}),
                handDiceIds: item.id === participant.id ? item.handDiceIds.filter(id => id !== message.dieId) : item.handDiceIds,
              };
            }) ?? null;
            this.completedRows = [...settlement.completedRows];
            this.matchResult = settlement.result;
          } else {
            matchParticipant.handDiceIds = matchParticipant.handDiceIds.filter(id => id !== message.dieId);
          }
        }
        if (this.mode === 'standard' && result.status === 'placed' && settlement?.result) {
          if (settlement.result.status === 'won') {
            this.game = { ...finishMatch(this.game), turnNotice: null,
              rollId: null, results: [], remaining: [], placedThisRoll: false };
            this.rollSession?.stop();
            this.rollSession = null;
            this.rollView = null;
          }
          this.publish(scoreEvent);
          if (settlement.result.status === 'continue') this.startNextRound(participant.id);
          return;
        }
        if (this.mode === 'standard' && result.status === 'placed'
          && result.state.remaining.length === 0 && !this.matchResult) {
          if (this.rules.startingDice !== 'official'
            && this.matchParticipants?.every(player => player.handDiceIds.length === 0)) {
            this.game = { ...this.game, phase: 'ready', turnId: null, turnNotice: null,
              rollId: null, results: [], remaining: [], placedThisRoll: false };
            this.rollSession?.stop();
            this.rollSession = null;
            this.rollView = null;
            this.rollCheckpoint = null;
            this.publish(scoreEvent);
            this.schedulePendingRound(participant.id);
            return;
          }
          this.game = this.definition.finishTurnAfterPlacement(this.game, this.dicePlayers(), participant.id);
        }
        this.publish(scoreEvent);
        return;
      }
      case 'end-turn': {
        if (this.mode === 'standard' && message.turnSequence !== this.game.turnSequence) return;
        const status = this.definition.endTurnStatus(this.game, this.boardDefinition, message.revision);
        if (status === 'ignored') return;
        if (status === 'place-first') {
          this.sendDiceError(peer, 'PLACE_FIRST', '置けるダイスがあるときは1個以上配置してください。');
          return;
        }
        this.game = this.definition.finishTurn(this.game, this.dicePlayers(), participant.id, this.mode === 'standard');
        this.publish();
        return;
      }
    }
  }

  private startRoll(kind: RollKind) {
    if (!this.game) return;
    const previous = kind === 'reroll' ? this.rollView?.latest.dice.filter(die => this.game?.remaining.includes(die.id)) ?? [] : [];
    const handDiceIds = kind === 'initial' && this.mode === 'standard'
      ? this.matchParticipants?.find(item => item.id === this.game?.turnId)?.handDiceIds ?? []
      : undefined;
    const rollCount = handDiceIds ? Math.min(this.game.config.count, handDiceIds.length) : this.game.config.count;
    if (rollCount === 0) return;
    const rollId = this.runtime.createPlayerId();
    const started = beginRoll(this.game, rollId, kind, rollCount, previous, handDiceIds?.slice(0, rollCount));
    const ids = started.diceIds;
    if (!ids.length) return;
    const config = { count: ids.length, hz: this.game!.config.hz };
    const session = this.runtime.createRoll({ rollId, kind, ids, config }, {
      frame: frame => this.captureRoll(rollId, frame),
      metrics: metrics => this.broadcastMetrics(metrics),
      finished: (frame, results, nudges, deadline) => this.finishRoll(rollId, frame, results, nudges, deadline),
    });
    this.rollCheckpoint = { game: this.game, rollView: this.rollView };
    this.game = { ...started.state, turnNotice: kind === 'initial' ? null : this.game.turnNotice };
    this.rollSession = session;
    this.rollView = {
      id: rollId, kind, config, previous, latest: session.initialFrame,
      results: [], confirmed: false, nudges: 0, deadline: false,
    };
    this.publish();
    session.start();
  }

  private captureRoll(rollId: string, frame: Frame) {
    if (this.rollView?.id !== rollId) return false;
    this.rollView = { ...this.rollView, latest: frame };
    return this.broadcastFrame(frame);
  }

  private finishRoll(rollId: string, frame: Frame, results: readonly DiceResult[], nudges: number, deadline: boolean) {
    if (this.rollView?.id !== rollId || !this.game) return;
    this.rollView = { ...this.rollView, latest: frame, results, nudges, deadline };
    this.game = finishRoll(this.game, rollId);
    this.rollSession = null;
    this.publish();
  }

  private broadcastFrame(frame: Frame) {
    let sent = false;
    for (const participant of this.participants) {
      if (participant.peer?.protocol === 'dice' && participant.peer.send({ type: 'frame', frame }, true)) sent = true;
    }
    return sent;
  }

  private broadcastMetrics(metrics: import('../contracts/dice').Metrics) {
    for (const participant of this.participants) {
      if (participant.dev && participant.peer?.protocol === 'dice') participant.peer.send({ type: 'metrics', metrics }, true);
    }
  }

  private sendDiceError(peer: DicePeer, code: string, message: string) {
    peer.send({ type: 'error', code, message });
  }

  protected disposeGame() {
    this.cancelRegisteredTimer();
    this.cancelPendingRound();
    this.rollSession?.stop();
    this.rollSession = null;
  }
}
