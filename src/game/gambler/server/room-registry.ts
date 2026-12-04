import { GAMBLER_GAME_ID } from '../game-id';
import { RoomRegistry as CommonRoomRegistry } from '../../../game-core/room/room-registry';
import type { ServerGames } from '../../../game-core/server-game';
import type { RoomRuntime } from './ports';
import { PREVIEW_ROOM_PREFIX, Room } from './room';

export { MAX_ROOMS, NORMAL_ROOM_ID } from '../../../game-core/room/room-registry';

export class RoomRegistry extends CommonRoomRegistry<Room> {
  constructor(runtime: RoomRuntime, countdownMs?: number, private readonly games?: ServerGames) {
    super((info, options) => new Room(info, runtime, options, undefined, games), PREVIEW_ROOM_PREFIX, countdownMs);
  }

  hasGame(id: string) { return id === GAMBLER_GAME_ID || Boolean(this.games?.resolve(id)); }
}
