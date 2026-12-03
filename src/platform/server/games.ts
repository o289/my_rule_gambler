import { GameRegistry } from '../../game-core/game-registry';
import { GAMBLER_GAME_ID } from '../../game/gambler/game-id';
import { PREVIEW_ROOM_PREFIX, Room } from '../../game/gambler/server/room';

const games = new GameRegistry<typeof Room>();
games.register(GAMBLER_GAME_ID, Room);

// The room's game is selected on the server. Existing routes use the registered Gambler definition.
const defaultRoom = games.resolve(GAMBLER_GAME_ID);
if (!defaultRoom) throw new Error('Default game is not registered');

export const serverRoom = defaultRoom;
export { PREVIEW_ROOM_PREFIX };
