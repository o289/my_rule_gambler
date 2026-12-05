import type { ServerGame } from '../../../game-core/server-game';
import { makeServerGames } from '../../../platform/server/games';

const counter: ServerGame = {
  create: () => 0,
  view: state => state,
  restore: data => typeof data === 'number' && Number.isSafeInteger(data) && data >= 0 ? data : undefined,
  command: (state, _playerId, command) => typeof state === 'number' && Number.isSafeInteger(state + 1)
    && command === 'increment' ? state + 1 : undefined,
};

export const counterGames = makeServerGames(
  [['counter', counter], ['disabled-counter', counter]],
  id => id === 'dice' || id === 'counter',
);
