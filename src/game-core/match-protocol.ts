import { isGameId } from './server-game';
import type { MatchData } from './server-game';

export interface MatchCommand { type: 'match-command'; command: unknown }

export type MatchMessage =
  | { type: 'match-welcome'; playerId: string; game: string; state: MatchData }
  | { type: 'match-state'; game: string; state: MatchData };

export function readMatchCommand(value: unknown): MatchCommand | null {
  return typeof value === 'object' && value !== null && 'type' in value && value.type === 'match-command' && 'command' in value
    ? { type: 'match-command', command: value.command } : null;
}

export function readMatchMessage(value: unknown) {
  if (typeof value !== 'object' || value === null || !('type' in value) || !('game' in value)
    || !isGameId(value.game) || !('state' in value)) return null;
  const { game, state } = value;
  if (value.type === 'match-welcome' && 'playerId' in value && typeof value.playerId === 'string') {
    return { type: 'match-welcome', game, state, playerId: value.playerId } as const;
  }
  return value.type === 'match-state' ? { type: 'match-state', game, state } as const : null;
}
