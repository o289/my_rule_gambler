interface TurnState {
  readonly turnId: string | null;
  readonly turnSequence: number;
}

export function setFirstTurn<TState extends TurnState>(state: TState, playerId: string): TState {
  return state.turnId === null ? { ...state, turnId: playerId, turnSequence: state.turnSequence + 1 } : state;
}

export function nextTurn<TPlayer>(
  players: readonly TPlayer[],
  isCurrent: (player: TPlayer) => boolean,
  isAvailable: (player: TPlayer) => boolean,
  isEligibleOffline: (player: TPlayer) => boolean,
) {
  const current = players.findIndex(isCurrent);
  const ordered = current < 0 ? players : [...players.slice(current + 1), ...players.slice(0, current + 1)];
  return ordered.find(isAvailable) ?? ordered.find(isEligibleOffline);
}

export function advanceTurn<TState extends TurnState>(state: TState, turnId: string | null): TState {
  return { ...state, turnId, turnSequence: state.turnSequence + 1 };
}

export function finishMatch<TState extends TurnState>(state: TState) {
  return { ...state, phase: 'finished' as const, turnId: null };
}
