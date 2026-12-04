import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import floorImage from '../../../shared/assets/casino-entry/casino-floor.webp';
import { GAMBLER_GAME_ID } from '../../../game/gambler/game-id';
import './game-floor.css';

const tables = [
  { id: GAMBLER_GAME_ID, name: 'ギャンブラー', symbol: '◇', available: true },
  { id: 'roulette', name: 'ルーレット', symbol: '◎', available: false },
  { id: 'card-table', name: 'カードゲーム', symbol: '♠', available: false },
] as const;

export function GameFloor({ room, canSelect, online, problem, blocked, onSelect, leave }: {
  room: ReactNode;
  canSelect: boolean;
  online: boolean;
  problem: string;
  blocked: boolean;
  onSelect: (game: string) => void;
  leave: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => { if (!blocked) heading.current?.focus({ preventScroll: true }); }, [blocked]);

  return <main className="game-floor" inert={blocked}>
    <header className="game-floor-header">
      <div className="game-floor-sign">
        <h1 ref={heading} tabIndex={-1}>ゲームを選択</h1>
        <button className="casino-plain game-floor-exit" type="button" onClick={leave}>退室</button>
      </div>
      <div className="game-floor-room">{room}</div>
      <p className="game-floor-status" role="status">
        {problem || (!online ? 'ルームに再接続しています…' : !canSelect ? 'ホストがゲームを選択するまでお待ちください。' : '')}
      </p>
    </header>
    <section className="game-floor-map" aria-label="カジノフロアマップ">
      {!imageFailed && <img src={floorImage} alt="" onError={() => setImageFailed(true)} />}
      {tables.map(table => table.available
        ? <button key={table.id} type="button" className="game-floor-marker" data-table={table.id}
          disabled={!canSelect || !online} onClick={() => onSelect(table.id)}>
          <span aria-hidden="true">{table.symbol}</span>{table.name}
        </button>
        : <div key={table.id} className="game-floor-marker" data-table={table.id}>
          <span aria-hidden="true">{table.symbol}</span>{table.name}<small>Coming soon</small>
        </div>)}
    </section>
  </main>;
}
