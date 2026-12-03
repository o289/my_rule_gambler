import { StrictMode } from 'react';
import PlayersScreen from '../../game/gambler/players/ui/main';
import { SAMPLE_BOARD } from '../../dev/preview-data/sample-board';
import { DEMO_PLAYERS } from '../../dev/preview-data/players-demo';
import { PlayerInfoStore } from '../../game/gambler/players/model/player-data';

const store = new PlayerInfoStore(DEMO_PLAYERS);

export default function PlayersPreview() {
  return <StrictMode><PlayersScreen board={SAMPLE_BOARD} store={store} /></StrictMode>;
}
