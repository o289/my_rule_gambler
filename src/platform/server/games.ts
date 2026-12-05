import { GameRegistry } from '../../game-core/game-registry';
import { gameEnabled } from '../../game-core/game-availability';
import { COMMON_LOBBY_CAPACITY, isGameId } from '../../game-core/server-game';
import type { ServerGame, ServerGames } from '../../game-core/server-game';
import { GAMBLER_GAME_ID } from '../../game/gambler/game-id';
import { serverGame as scaffold_roulette } from '../../game/roulette/server/definition';
// game:create server imports

export function makeServerGames(
  definitions: readonly (readonly [string, ServerGame])[],
  enabled: (id: string) => boolean = gameEnabled,
): ServerGames {
  const games = new GameRegistry<ServerGame>();
  for (const [id, game] of definitions) {
    if (!isGameId(id) || id === GAMBLER_GAME_ID) throw new Error(`Invalid registered game ID: ${id}`);
    const range = game.players;
    if (range && (!Number.isInteger(range.min) || !Number.isInteger(range.max)
      || range.min < 2 || range.max < range.min || range.max > COMMON_LOBBY_CAPACITY)) {
      throw new Error(`Invalid player range for game: ${id}`);
    }
    games.register(id, game);
  }
  return {
    enabledIds: [GAMBLER_GAME_ID, ...definitions.map(([id]) => id)].filter(enabled),
    resolve: id => games.resolve(id),
  };
}

// The existing Gambler room adapts the legacy match protocol and save data.
export const serverGames = makeServerGames([
  ['roulette', scaffold_roulette],
  // game:create server entries
]);
