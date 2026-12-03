import { RoomRegistry as CommonRoomRegistry } from '../../../game-core/room/room-registry';
import type { RoomRuntime } from './ports';
import { PREVIEW_ROOM_PREFIX, Room } from './room';

export { MAX_ROOMS, NORMAL_ROOM_ID } from '../../../game-core/room/room-registry';

export class RoomRegistry extends CommonRoomRegistry<Room> {
  constructor(runtime: RoomRuntime, countdownMs?: number, roomType = Room) {
    super((info, options) => new roomType(info, runtime, options), PREVIEW_ROOM_PREFIX, countdownMs);
  }
}
