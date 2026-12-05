import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import floorImage from '../../../shared/assets/casino-entry/casino-floor.webp';
import { browserGames, gameScreens } from '../../../app/games';
import { gameEnabled } from '../../../game-core/game-availability';
import { GAMBLER_GAME_ID } from '../../../game/gambler/game-id';
import './game-floor.css';

const tables = [
  { id: GAMBLER_GAME_ID, name: 'ギャンブラー', symbol: '◇' },
  { id: 'roulette', name: 'ルーレット', symbol: '◎' },
  { id: 'card-table', name: 'カードゲーム', symbol: '♠' },
] as const;

export function GameFloor({ room, availableGames, selectableGames, canSelect, online, problem, blocked, onSelect, leave }: {
  room: ReactNode;
  availableGames?: readonly string[];
  selectableGames?: readonly string[];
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

  const extras = browserGames.filter(game => !tables.some(table => table.id === game.id));
  function gameButton(table: { id: string; name: string; symbol?: string }, marker: boolean) {
    const registered = Boolean(gameScreens.resolve(table.id));
    const enabled = registered && gameEnabled(table.id)
      && (availableGames?.includes(table.id) ?? table.id === GAMBLER_GAME_ID);
    const fits = selectableGames?.includes(table.id) ?? true;
    return <button key={table.id} className={marker ? 'game-floor-marker' : 'game-floor-extra'}
      data-table={table.id} type="button" disabled={!enabled || !fits || !canSelect || !online} onClick={() => onSelect(table.id)}>
      {table.symbol && <span aria-hidden="true">{table.symbol}</span>}{table.name}
      {!enabled && <small><span aria-hidden="true">🔒</span> {registered ? '現在利用できません' : 'Coming soon'}</small>}
      {enabled && !fits && <small>参加人数が条件外です</small>}
    </button>;
  }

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
      {tables.map(table => gameButton(table, true))}
      {extras.length > 0 && <div className="game-floor-extra-tables">{extras.map(game => gameButton(game, false))}</div>}
    </section>
  </main>;
}
