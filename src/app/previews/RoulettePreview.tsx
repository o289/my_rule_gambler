import { useEffect, useMemo, useState } from 'react';
import {
  advanceDemo, commandDemo, createRouletteDemo, nextDemoTime, resolveRoulettePreviewPage,
  roulettePreviewHref, roulettePreviewPages, rouletteScenarios, skipDemo, viewRouletteDemo,
} from '../../dev/preview-data/roulette-demo';
import type { RoulettePreviewPage, RouletteScenario } from '../../dev/preview-data/roulette-demo';
import { RouletteMatch } from '../../game/roulette/ui/Game';

function clock() {
  return Math.floor(performance.timeOrigin + performance.now());
}

export default function RoulettePreview({ demoId, backHref }: { demoId: string | null; backHref: string }) {
  const page = resolveRoulettePreviewPage(demoId);
  if (page) return <RouletteDemoPage key={page.id} page={page} />;

  return <main className="preview-home">
    <a className="preview-back" href={backHref} aria-label="デモ一覧に戻る"><span aria-hidden="true">←</span> デモ一覧</a>
    <section className="preview-intro"><h1>ルーレットのプレビュー</h1></section>
    <nav className="preview-grid" aria-label="ルーレットのデモを選択">
      {roulettePreviewPages.map(item => <a key={item.id} className="preview-card" href={roulettePreviewHref(item.id)}>
        <strong>{item.label}</strong>
        <span>{item.description}</span>
        <span className="preview-card-arrow" aria-hidden="true">↗</span>
      </a>)}
    </nav>
  </main>;
}

function RouletteDemoPage({ page }: { page: RoulettePreviewPage }) {
  const pageScenarios: readonly RouletteScenario[] = page.scenarios;
  const options = pageScenarios.flatMap(id => rouletteScenarios.filter(scenario => scenario.id === id));
  const [session, setSession] = useState(() => ({
    scene: 0, demo: createRouletteDemo(page.scenarios[0], clock(), false),
  }));
  const { demo, scene } = session;
  const scenario = demo.scenario;
  const view = useMemo(() => viewRouletteDemo(demo), [demo]);
  const due = nextDemoTime(demo);

  useEffect(() => {
    if (due === null) return;
    const timer = window.setTimeout(() => {
      setSession(current => current.scene === scene && current.demo === demo
        ? { ...current, demo: advanceDemo(demo, Math.max(due, clock())) } : current);
    }, Math.max(0, due - clock()));
    return () => window.clearTimeout(timer);
  }, [demo, due, scene]);

  function reset(scenario: RouletteScenario, running: boolean) {
    setSession(current => ({ scene: current.scene + 1, demo: createRouletteDemo(scenario, clock(), running) }));
  }

  return <RouletteMatch view={view} now={demo.running ? clock : () => demo.pausedAt}
    online={demo.running && scenario !== 'chips'}
    send={command => setSession(current => ({ ...current, demo: commandDemo(current.demo, command, clock()) }))}
    preview={{ scene, backHref: roulettePreviewHref(), controls: <section className="roulette-card roulette-preview-controls" aria-label="デモ操作">
      <h2>{page.label}</h2>
      <div className="roulette-inline">
        {options.length > 1 && <label>シナリオ <select value={scenario} onChange={event => {
          const choice = options.find(item => item.id === event.target.value);
          if (choice) reset(choice.id, false);
        }}>
          {options.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>}
        <button className="roulette-primary" type="button" onClick={() => reset(scenario, true)}>再生</button>
        <button type="button" onClick={() => reset(scenario, false)}>リセット</button>
        {due !== null && scenario !== 'chips' && <button type="button"
          onClick={() => setSession(current => current.demo === demo
            ? { ...current, demo: skipDemo(demo, clock()) } : current)}>次の段階へ</button>}
        <output aria-live="polite">{demo.running ? '再生中' : '停止中'}</output>
      </div>
    </section> }} />;
}
