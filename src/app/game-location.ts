import type { GameRegistry } from '../game-core/game-registry';
import { NORMAL_ROOM_ID } from '../game-core/room/room-registry';

export function resolveGameLocation<TGame>(params: URLSearchParams, games: GameRegistry<TGame>) {
  const game = games.resolve(params.get('game'));
  if (!game) return null;
  const room = params.get('room')?.toLowerCase() ?? '';
  return { game, room: NORMAL_ROOM_ID.test(room) ? room : null };
}
