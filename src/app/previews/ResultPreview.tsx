import { useState } from 'react';
import { DEFAULT_GAME_RULES } from '../../game/gambler/contracts/game-rules';
import { GameFloor } from '../../features/casino-entry/ui/game-floor';
import { VipLobby } from '../../features/casino-entry/ui/casino-flow';
import type { ConnectionView } from '../../features/casino-entry/ui/connection';
import { FinalResults } from '../../game/gambler/dice/ui/final-results';
import '../../game/gambler/dice/ui/style.css';

const room = { id: '00000000', name: 'プレビュー卓' };
const players = [
  { id: 'player-one', slot: 0, name: 'PLAYER 1', rank: 1, score: 510 },
  { id: 'player-two', slot: 1, name: 'PLAYER 2', rank: 2, score: 350 },
];
const playerId = 'player-one';

export default function ResultPreview() {
  const [ready, setReady] = useState<boolean | null>(null);
  const [selectingGame, setSelectingGame] = useState(false);
  if (selectingGame) return <div className="casino-flow">
    <GameFloor room={<span>ルームID {room.id}</span>} canSelect online problem="" blocked={false}
      leave={() => setSelectingGame(false)}
      onSelect={() => { setSelectingGame(false); setReady(false); }} />
  </div>;
  if (ready !== null) {
    const info: ConnectionView = {
      status: 'online', playerId, room, problem: '', clockOffset: 0,
      lobby: {
        phase: 'waiting', startedPlayers: null, hostId: playerId, startAt: null, serverTime: 0,
        rules: DEFAULT_GAME_RULES, rulesRevision: 0,
        seats: players.map(({ id, name, slot }) => ({ id, name, slot, online: true, ready: id === playerId && ready })),
      },
    };
    return <div className="casino-flow">
      <VipLobby info={info} room={room} setReady={setReady} leave={() => setReady(null)} blocked={false} deadline={null} enteringGame={false} />
    </div>;
  }
  return <main className="dice-salon">
    <header className="salon-header">
      <div className="salon-mark"><span aria-hidden="true">◇</span>ATELIER NOIR</div>
      <span className="room-chip">{room.id}</span>
    </header>
    <FinalResults players={players} winners={[playerId]} onReturn={setReady} onSelectGame={() => setSelectingGame(true)} />
  </main>;
}
