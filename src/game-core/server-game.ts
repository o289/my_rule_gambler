export function isGameId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 80;
}

export type MatchData = null | boolean | number | string | readonly MatchData[] | { readonly [key: string]: MatchData };

export interface MatchSeat { readonly id: string; readonly name: string; readonly slot: number }

export interface ServerGame {
  create(seats: readonly MatchSeat[]): MatchData;
  restore(data: unknown, seats: readonly MatchSeat[]): MatchData | undefined;
  command(state: MatchData, playerId: string, command: unknown): MatchData | undefined;
}

export interface ServerGames {
  readonly enabledIds: readonly string[];
  resolve(id: string): ServerGame | undefined;
}
