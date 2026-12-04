import { GameRegistry } from '../../game-core/game-registry';
import { gameEnabled } from '../../game-core/game-availability';
import { isGameId } from '../../game-core/server-game';
import type { ServerGame, ServerGames } from '../../game-core/server-game';
import { GAMBLER_GAME_ID } from '../../game/gambler/game-id';
// game:create server imports

export function makeServerGames(
  definitions: readonly (readonly [string, ServerGame])[],
  enabled: (id: string) => boolean = gameEnabled,
): ServerGames {
  const games = new GameRegistry<ServerGame>();
  for (const [id, game] of definitions) {
    if (!isGameId(id) || id === GAMBLER_GAME_ID) throw new Error(`Invalid registered game ID: ${id}`);
    games.register(id, game);
  }
  return {
    enabledIds: [GAMBLER_GAME_ID, ...definitions.map(([id]) => id)].filter(enabled),
    resolve: id => games.resolve(id),
  };
}

// The existing Gambler room adapts the legacy match protocol and save data.
export const serverGames = makeServerGames([
  // game:create server entries
]);
