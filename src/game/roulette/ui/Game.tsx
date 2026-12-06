import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Phase, Role } from '../model';
import { betPosition, betTable, pockets, readAmount, redPockets, stake } from '../bets';
import { serverTime, useRoulette } from './connection';
import type { RouletteView } from './match-view';
import { betLabel } from './match-view';
import TableScene from './TableScene';
import type { BoardSelection } from './table-scene';
import './roulette.css';

const phases: Record<Phase, string> = {
  betting: 'BET', dealer: 'ディーラー判断', spinning: 'ルーレット回転中', landing: 'ボール着地',
  settlement: '精算', discussion: '議論', voting: '投票・告発', expulsion: '追放', finished: '対戦終了',
};
const roles: Record<Role, string> = { citizen: '市民', wolf: '人狼', dealer: 'ディーラー' };
const betKinds: Record<string, string> = {
  split: 'スプリット', street: 'ストリート', trio: 'トリオ', corner: 'コーナー',
  'first-four': 'ファーストフォー', 'six-line': 'シックスライン', straight: 'ストレート',
  dozen: 'ダズン', column: 'カラム', red: '赤', black: '黒', odd: '奇数', even: '偶数', low: '1–18', high: '19–36',
};

function color(number: number) {
  return number === 0 ? 'green' : redPockets.some(red => red === number) ? 'red' : 'black';
}

function coins(value: string) { return BigInt(value).toLocaleString('ja-JP'); }
function change(value: string) { return value.startsWith('-') || value === '0' ? coins(value) : `+${coins(value)}`; }

function PlayerTable({ view }: { view: RouletteView }) {
  const display = (id: string) => view.players.find(player => player.id === id)?.name ?? id;
  return <aside className="roulette-card roulette-roster">
    <h2>プレイヤー</h2>
    <ul>{view.players.map(player => <li key={player.id} data-you={player.id === view.self?.id}>
      <div><strong>{player.name}</strong>{player.id === view.self?.id && <small> 自分</small>}
        {player.out && <small> 観戦 · {player.revealedRole && roles[player.revealedRole]}</small>}</div>
      <span>{player.balance === null ? 'ディーラー' : `${player.rank === null ? '' : `${player.rank}位 · `}${coins(player.balance)}`}</span>
      {player.bets.length > 0 && <details><summary>BET {coins(stake(player.bets).toString())}</summary>
        <ul>{player.bets.map(([id, amount]) => <li key={id}>{betLabel(id)} · {coins(amount)}</li>)}</ul>
      </details>}
    </li>)}</ul>
    {view.self && <div className="roulette-role">
      <span>あなたの役職</span><strong>{roles[view.self.role]}</strong>
      {view.self.allies.map(ally => <small key={ally.id}>{roles[ally.role]} · {display(ally.id)}</small>)}
    </div>}
  </aside>;
}

function History({ view }: { view: RouletteView }) {
  const display = (id: string) => view.players.find(player => player.id === id)?.name ?? id;
  return <section className="roulette-card roulette-history">
    <h2>ターン履歴</h2>
    {view.history.length === 0 && <p>精算後に出目と収支が表示されます。</p>}
    {[...view.history].reverse().map(record => <details key={record.turn}>
      <summary><span>ターン {record.turn}</span> <b data-color={color(record.pocket)}>{record.pocket}</b>
        {record.expelled.length > 0 && <small>
          {record.expelled.map(person => `${display(person.id)}（${roles[person.role]}）`).join('、')}
        </small>}
        {record.expelled.length === 0 && (record.turn < view.turn || view.phase === 'finished') && <small>追放者なし</small>}
      </summary>
      <div className="roulette-ledger">{record.ledger.map(entry => <div key={entry.id}>
        <strong>{display(entry.id)}</strong> <span className={entry.net.startsWith('-') ? 'loss' : 'gain'}>{change(entry.net)}</span>
        <span>残高 {coins(entry.balance)}</span>
        <small>{entry.bets.map(([id, stake]) => `${betLabel(id)} · ${coins(stake)}`).join(' / ') || 'BETなし'}</small>
      </div>)}</div>
    </details>)}
  </section>;
}

type GameConnection = ReturnType<typeof useRoulette>;
type Send = GameConnection['send'];

function Betting({ view, selection, send }: { view: RouletteView; selection: BoardSelection; send: Send }) {
  const [amount, setAmount] = useState('10');
  const { enabled, position, select } = selection;
  const player = view.players.find(person => person.id === view.self?.id);
  const wager = player?.bets.find(([id]) => id === position)?.[1] ?? '0';
  const available = BigInt(player?.balance ?? '0') - stake(player?.bets ?? []) + BigInt(wager);
  const parsed = readAmount(amount);
  const bet = betPosition(position);
  const label = bet ? betLabel(bet.id) : '';
  const kind = bet ? betKinds[bet.kind] : '';
  const target = kind === label ? label : kind + ' ' + label;
  function setBet(coins: string) {
    if (enabled && bet) send({ type: 'set-bet', turn: view.turn, position: bet.id, coins });
  }

  return <section className="roulette-card roulette-betting">
    <div className="roulette-section-head"><h2>BETボード</h2><span>所持金 {player?.balance ? coins(player.balance) : '―'}</span></div>
    <p className="roulette-bet-target" aria-live="polite">{bet ? target : '卓のBETボードで賭け先を選ぶ'}</p>
    <details className="roulette-bet-picker">
      <summary>スプリットなどをリストで選ぶ</summary>
      <label>BET箇所<select disabled={!enabled} value={position ?? ''} onChange={event => select(Number(event.target.value))}>
        <option value="" disabled>選択してください</option>
        {Object.entries(betKinds).map(([kind, label]) =>
          <optgroup key={kind} label={label}>
            {betTable.filter(entry => entry.kind === kind).map(entry => <option key={entry.id} value={entry.id}>
              {betLabel(entry.id)}（利益 {entry.profit}倍）
            </option>)}
          </optgroup>)}
      </select></label>
    </details>
    <div className="roulette-bet-controls">
      <label>設定額<input disabled={!enabled} value={amount} inputMode="numeric" pattern="[0-9]*" maxLength={36}
        onChange={event => setAmount(event.target.value)} /></label>
      <button type="button" disabled={!enabled || !bet || available < 10n || parsed === undefined || parsed === '0' || BigInt(parsed) > available}
        onClick={() => { if (parsed !== undefined) setBet(parsed); }}>金額を設定</button>
      <button type="button" disabled={!enabled || !bet || available === 0n || BigInt(wager) === available} onClick={() => setBet('all-in')}>ALL IN</button>
      <button type="button" disabled={!enabled || wager === '0'} onClick={() => setBet('0')}>このBETを取消</button>
    </div>
    <div className="roulette-section-head roulette-bet-total">
      <p>設定済み {coins(wager)} ／ 使用可能 {coins(available.toString())} コイン</p>
      <button type="button" className="roulette-primary" disabled={!enabled} onClick={() => send({ type: 'confirm-bets', turn: view.turn })}>
        {player?.confirmed ? 'BET確定済み' : 'BETを確定'}
      </button>
    </div>
  </section>;
}

function Dealer({ view, enabled, send }: { view: RouletteView; enabled: boolean; send: Send }) {
  const [target, setTarget] = useState(0);
  return <section className="roulette-card">
    <h2>ディーラー操作</h2>
    <div className="roulette-inline">
      <button type="button" disabled={!enabled} className="roulette-primary" onClick={() => send({ type: 'normal-spin', turn: view.turn })}>通常抽選</button>
      <label>指定する出目 <select value={target} disabled={!enabled} onChange={event => setTarget(Number(event.target.value))}>
        {pockets.map(number => <option key={number} value={number}>{number}</option>)}
      </select></label>
      <button type="button" disabled={!enabled} onClick={() => send({ type: 'set-pocket', turn: view.turn, pocket: target })}>出目を指定</button>
    </div>
  </section>;
}

function Voting({ view, enabled, send }: { view: RouletteView; enabled: boolean; send: Send }) {
  const targets = view.players.filter(player => !player.out && player.balance !== null && player.id !== view.self?.id);
  const [selected, setSelected] = useState('');
  const target = targets.some(player => player.id === selected) ? selected : '';
  return <section className="roulette-card">
    <h2>投票・告発</h2>
    <div className="roulette-inline">
      <label>投票先 <select disabled={!enabled} value={target} onChange={event => setSelected(event.target.value)}>
        <option value="">選択してください</option>
        {targets.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}
      </select></label>
      <button type="button" className="roulette-primary" disabled={!enabled || !target}
        onClick={() => send({ type: 'vote', turn: view.turn, target })}>投票する</button>
      {view.self?.role === 'citizen' && <button type="button" disabled={!enabled || !view.self.mayAccuse}
        onClick={() => send({ type: 'accuse', turn: view.turn })}>ディーラーを告発</button>}
      <button type="button" disabled={!enabled} onClick={() => send({ type: 'abstain', turn: view.turn })}>棄権する</button>
    </div>
  </section>;
}

function Result({ view, elapsed }: { view: RouletteView; elapsed: number }) {
  const result = view.history.find(record => record.turn === view.turn);
  const win = view.winner;
  if (win) return <section className={elapsed < view.settings.victoryMs ? 'roulette-result victory' : 'roulette-result'} role="status">
    <p>対戦終了</p><h2>{win === 'citizens' ? '市民陣営' : '人狼陣営'}の勝利</h2>
  </section>;
  if (view.phase === 'expulsion' && result?.expelled.length) {
    return <section className="roulette-result expulsion" role="status">
      <p>追放結果</p><h2>{result.expelled.map(expelled =>
        `${view.players.find(player => player.id === expelled.id)?.name ?? expelled.id}（${roles[expelled.role]}）`).join('、')}</h2>
    </section>;
  }
  if (result) {
    const big = view.phase === 'settlement' && result.ledger.some(entry => entry.bigWin);
    return <section className={big ? 'roulette-result big-win' : 'roulette-result'} role="status">
      <p>{big ? '大勝利' : '精算結果'}</p>
      <h2>出目 {result.pocket}</h2>
      <div className="roulette-dividends">{result.ledger.map(entry => <span key={entry.id}>
        {view.players.find(player => player.id === entry.id)?.name ?? entry.id} <b>{change(entry.net)}</b>
      </span>)}</div>
    </section>;
  }
  return <section className="roulette-card">
    <h2>{view.outcome === null ? '結果' : `出目 ${view.outcome}`}</h2>
    {view.outcome === null && <p>抽選後に結果が表示されます。</p>}
  </section>;
}

export default function Game({ room }: { room: string | null }) {
  const { received, status, online, send } = useRoulette(room);
  if (!received) return <main className="roulette roulette-loading">
    <h1>ルーレット × 人狼</h1><p role="status">{status || 'カジノから対戦に参加してください。'}</p>
    <a href="/">カジノへ</a>
  </main>;

  return <RouletteMatch view={received.state} now={() => serverTime(received)} status={status} online={online} send={send} />;
}

const matchPanels = [
  { id: 'turn', label: 'ターン・残り時間' },
  { id: 'actions', label: '操作' },
  { id: 'players', label: 'プレイヤー' },
  { id: 'history', label: '履歴' },
  { id: 'result', label: '結果' },
] as const;
const demoPanel = { id: 'demo', label: 'デモ操作' } as const;
type PanelId = typeof matchPanels[number]['id'] | typeof demoPanel.id;

export function RouletteMatch({ view, now, online, send, status, preview }: {
  view: RouletteView;
  now: () => number;
  online: boolean;
  send: Send;
  status?: string;
  preview?: { scene: number; controls: ReactNode; backHref: string };
}) {
  const [, refresh] = useState(0);
  const [selectedBet, setSelectedBet] = useState<{ turn: number; position: number; scene: number | undefined }>();
  const [openPanel, setOpenPanel] = useState<PanelId | null>(null);
  const [sceneUnavailable, setSceneUnavailable] = useState(false);
  const panelPrefix = useId();
  const overlay = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const timer = window.setInterval(() => refresh(value => value + 1), 180);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (openPanel) overlay.current?.querySelector<HTMLElement>('section[data-panel]:not([hidden])')?.focus();
  }, [openPanel]);

  function closePanel() {
    setOpenPanel(null);
    opener.current?.focus();
  }

  const panels = preview ? [...matchPanels, demoPanel] : matchPanels;
  const currentTime = now();
  const remain = view.deadline === null ? null : Math.max(0, view.deadline - currentTime);
  const canAct = online && remain !== null && remain > 0;
  const observing = !view.self || view.players.some(player => player.id === view.self?.id && player.out);
  function canSelectBet(time: number) {
    return online && !observing && view.phase === 'betting' && Boolean(view.self?.mayBet) &&
      view.deadline !== null && time < view.deadline;
  }
  const selection: BoardSelection = {
    enabled: canSelectBet(currentTime),
    position: view.phase === 'betting' && selectedBet?.turn === view.turn && selectedBet.scene === preview?.scene ? selectedBet.position : null,
    select: position => {
      if (betPosition(position) && canSelectBet(now())) setSelectedBet({ turn: view.turn, position, scene: preview?.scene });
    },
  };


  const actionLabels: Partial<Record<Phase, string>> = {
    betting: 'BETボード', dealer: 'ディーラー', discussion: '議論', voting: '投票・告発',
  };
  const actions: Partial<Record<Phase, ReactNode>> = {
    betting: <Betting key={view.turn} view={view} selection={selection} send={send} />,
    dealer: view.self?.role === 'dealer'
      ? <Dealer view={view} enabled={canAct && view.self.maySpin && currentTime - view.phaseStartedAt >= view.settings.cameraMs} send={send} />
      : <p className="roulette-notice">ディーラーの操作を待っています。</p>,
    discussion: <section className="roulette-card">
      <h2>議論</h2><p>BETと収支を確認し、ボイスチャットで話し合ってください。</p>
    </section>,
    voting: view.self?.role !== 'dealer' && !observing
      ? <Voting view={view} enabled={canAct && Boolean(view.self?.mayVote)} send={send} />
      : <p className="roulette-notice">投票・告発の結果を待っています。</p>,
  };
  const content: Record<PanelId, ReactNode> = {
    turn: <section className="roulette-card">
      <h2>ターン {view.turn} / {view.settings.maxTurns}</h2>
      <div className="roulette-phase">
        <strong>{phases[view.phase]}</strong>
        {remain !== null && <time aria-label="残り時間" dateTime={`PT${Math.ceil(remain / 1000)}S`}>{Math.ceil(remain / 1000)} 秒</time>}
      </div>
      {status && <p role="status">{status}</p>}
      {observing && <p>観戦中</p>}
      {sceneUnavailable && <p>この端末では3D表示を利用できません。</p>}
    </section>,
    actions: <div key={preview?.scene}>{actions[view.phase] ?? <p className="roulette-notice">この段階で行える操作はありません。</p>}</div>,
    players: <PlayerTable key={preview?.scene} view={view} />,
    history: <History key={preview?.scene} view={view} />,
    result: <Result view={view} elapsed={currentTime - view.phaseStartedAt} />,
    demo: preview?.controls,
  };

  return <main className="roulette roulette-match" aria-label="ルーレット × 人狼"
    data-phase={view.phase} onKeyDown={event => {
      if (event.key === 'Escape' && openPanel) {
        event.preventDefault();
        closePanel();
      }
    }}>
    <TableScene key={preview?.scene} view={view} now={now} selection={selection} onUnavailable={setSceneUnavailable} />
    <div className="roulette-overlay" ref={overlay}>
      <nav className="roulette-launchers" aria-label="対戦メニュー">
        {panels.map(panel => <button key={panel.id} type="button" id={`${panelPrefix}-${panel.id}-button`}
          aria-controls={`${panelPrefix}-${panel.id}`} aria-expanded={openPanel === panel.id}
          onClick={event => {
            opener.current = event.currentTarget;
            setOpenPanel(openPanel === panel.id ? null : panel.id);
          }}>{panel.id === 'actions' ? actionLabels[view.phase] ?? panel.label : panel.label}</button>)}
        <a href={preview?.backHref ?? '/'}>{preview ? 'ルーレット一覧に戻る' : 'カジノへ'}</a>
      </nav>
      {panels.map(panel => <section key={panel.id} className="roulette-panel" data-panel={panel.id}
        hidden={openPanel !== panel.id} aria-labelledby={`${panelPrefix}-${panel.id}-button`}
        id={`${panelPrefix}-${panel.id}`} tabIndex={-1}>
        <div className="roulette-panel-toolbar"><button type="button" onClick={closePanel}>閉じる</button></div>
        {content[panel.id]}
      </section>)}
    </div>
  </main>;
}
