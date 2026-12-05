import { lazy } from 'react';
import type { ComponentType } from 'react';
import { GameRegistry } from '../game-core/game-registry';
import { GAMBLER_GAME_ID } from '../game/gambler/game-id';

interface BrowserGame {
  id: string;
  name: string;
  screen: ComponentType<{ room: string | null }>;
}

export const browserGames: readonly BrowserGame[] = [
  { id: GAMBLER_GAME_ID, name: 'ギャンブラー', screen: lazy(() => import('../game/gambler/ui/Game')) },
  { id: 'roulette', name: 'ルーレット × 人狼', screen: lazy(() => import('../game/roulette/ui/Game')) },
  // game:create browser entries
];

export const gameScreens = new GameRegistry<BrowserGame['screen']>();
for (const game of browserGames) gameScreens.register(game.id, game.screen);
