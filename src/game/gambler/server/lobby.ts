import type { LobbyState } from '../contracts/casino-entry';
import { DEFAULT_GAME_RULES } from '../contracts/game-rules';
import type { GameRules } from '../contracts/game-rules';
import type { LobbyCountdownState, LobbyParticipant } from '../../../game-core/room/lobby';

export function createLobbyState(
  participants: readonly LobbyParticipant[],
  countdown: LobbyCountdownState,
  serverTime: number,
  rules: GameRules = DEFAULT_GAME_RULES,
  rulesRevision = 0,
): LobbyState {
  const seats = participants.map(({ id, name, slot, ready, online }) => ({ id, name, slot, ready, online }));
  const started = countdown.startedPlayers !== null;
  const phase = started ? 'started' : countdown.startAt !== null ? 'countdown' : 'waiting';
  return {
    seats,
    startedPlayers: countdown.startedPlayers?.map(seat => ({ ...seat })) ?? null,
    phase,
    hostId: seats.find(seat => seat.online)?.id ?? null,
    startAt: started ? null : countdown.startAt,
    serverTime,
    rules: { ...rules },
    rulesRevision,
  };
}
