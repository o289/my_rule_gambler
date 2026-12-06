import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { gameScreens } from './games';
import { resolveGameLocation } from './game-location';
import './style.css';

const Dice = lazy(() => import('./previews/DicePreview'));
const Casino = lazy(() => import('./previews/CasinoEntryPreview'));
const previews = import.meta.env.MODE === 'stg' ? null : {
  dice: Dice,
  roulette: lazy(() => import('./previews/RoulettePreview')),
  board: lazy(() => import('./previews/BoardPreview')),
  effects: lazy(() => import('./previews/EffectsPreview')),
  players: lazy(() => import('./previews/PlayersPreview')),
  casino: Casino,
  bank: lazy(() => import('./previews/BankPreview')),
  result: lazy(() => import('./previews/ResultPreview')),
};

type PreviewId = keyof NonNullable<typeof previews>;
const gamblerPreview = 'gambler';

const options: readonly { id: PreviewId; label: string; description: string }[] = [
  { id: 'dice', label: '3D ダイス', description: '物理ロールとルーム同期' },
  { id: 'roulette', label: 'ルーレット', description: 'BET、回転、配当と結果の演出' },
  { id: 'board', label: 'ボード', description: '盤面、配置、得点演出' },
  { id: 'effects', label: 'エフェクト', description: '停止、配置、勝利演出' },
  { id: 'players', label: 'プレイヤー', description: 'VIP 情報、順位、通知' },
  { id: 'casino', label: 'カジノエントリー', description: '入場、ルーム作成・参加、READY' },
  { id: 'bank', label: 'バンク', description: 'コインと金庫の取引演出' },
  { id: 'result', label: '最終結果', description: '順位と再戦・待機室への移動' },
];

function App() {
  const params = new URLSearchParams(location.search);
  const gameLocation = resolveGameLocation(params, gameScreens);
  const value = import.meta.env.MODE === 'stg' ? null : params.get('preview');
  const selected = value && previews && Object.hasOwn(previews, value) ? value as PreviewId : null;
  const showList = value === gamblerPreview;
  if (gameLocation) {
    const Game = gameLocation.game;
    return <Suspense fallback={<div className="preview-loading" role="status">ゲームを読み込んでいます…</div>}>
      <Game room={gameLocation.room} />
    </Suspense>;
  }
  if (selected && previews) {
    const listHref = `/?preview=${gamblerPreview}`;
    if (selected === 'roulette') {
      const Roulette = previews.roulette;
      return <Suspense fallback={<div className="preview-loading" role="status">デモを読み込んでいます…</div>}>
        <Roulette demoId={params.get('demo')} backHref={listHref} />
      </Suspense>;
    }
    const Preview = previews[selected];
    const label = options.find(option => option.id === selected)?.label ?? 'プレビュー';
    return <>
      <a className="preview-back" href={listHref} aria-label="デモ一覧に戻る">
        <span aria-hidden="true">←</span> デモ一覧
      </a>
      <Suspense fallback={<div className="preview-loading" role="status">デモを読み込んでいます…</div>}>
        <Preview key={selected} />
      </Suspense>
      <span className="preview-current" aria-live="polite">{label}</span>
    </>;
  }

  if (!showList) {
    return <Suspense fallback={<div className="preview-loading" role="status">カジノを読み込んでいます…</div>}>
      <Casino />
    </Suspense>;
  }

  return <main className="preview-home">
    <header className="preview-brand"><span className="brand-mark" aria-hidden="true">◇</span><span>ATELIER NOIR</span></header>
    <section className="preview-intro">
      <p className="eyebrow">GAMBLER COMPONENTS</p>
      <h1>デモ一覧</h1>
      <p>見たい要素を選ぶと、単独のプレビューを開きます。</p>
    </section>
    <nav className="preview-grid" aria-label="デモを選択">
      {options.map((option, index) => <a className="preview-card" key={option.id}
        href={`/?preview=${option.id}`}>
        <span className="preview-card-number">0{index + 1}</span>
        <strong>{option.label}</strong>
        <span>{option.description}</span>
        <span className="preview-card-arrow" aria-hidden="true">↗</span>
      </a>)}
    </nav>
    <footer className="preview-footer">開発用デモ一覧 · {options.length}要素</footer>
  </main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('プレビューの表示先が見つかりません。');
document.addEventListener('contextmenu', event => event.preventDefault(), { capture: true });
document.addEventListener('keydown', event => {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) event.preventDefault();
}, { capture: true });

createRoot(root).render(<App />);
