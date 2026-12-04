import { GameRoomObject as GameRoomImplementation } from '../../../platform/cloudflare/game-room';
import type { RoomObjectState } from '../../../platform/cloudflare/game-room';
import { counterGames } from './registered-counter';

export { default, DiceProbeRoom } from '../../../platform/cloudflare/dice-probe/worker';

export class GameRoomObject extends GameRoomImplementation {
  constructor(state: RoomObjectState) {
    super(state, {}, counterGames);
  }
}
