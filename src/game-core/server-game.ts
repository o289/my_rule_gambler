export function isGameId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80;
}

export type MatchData = null | boolean | number | string | readonly MatchData[] | { readonly [key: string]: MatchData };

export interface MatchSeat { readonly id: string; readonly name: string; readonly slot: number }

export interface PlayerRange { readonly min: number; readonly max: number }

export const COMMON_LOBBY_CAPACITY = 8;
export const DEFAULT_PLAYER_RANGE: PlayerRange = { min: 2, max: 6 };

export function supportsPlayerCount(range: PlayerRange, count: number) {
  return count >= range.min && count <= range.max;
}

export interface ServerGame {
  readonly players?: PlayerRange;
  readonly timing?: {
    deadline(state: MatchData): number | null;
    // Convert the due state into its next phase. Its next deadline, if any, is after now.
    advance(state: MatchData, now: number): MatchData;
  };
  // Only the projected state may leave the server.
  view(state: MatchData, playerId: string, now?: number): MatchData;
  create(seats: readonly MatchSeat[], now: number): MatchData;
  restore(data: unknown, seats: readonly MatchSeat[]): MatchData | undefined;
  command(state: MatchData, playerId: string, command: unknown, now: number): MatchData | undefined;
}

export interface ServerGames {
  readonly enabledIds: readonly string[];
  resolve(id: string): ServerGame | undefined;
}
