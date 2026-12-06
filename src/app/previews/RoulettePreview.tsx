import { useEffect, useMemo, useState } from 'react';
import { advanceDemo, commandDemo, createRouletteDemo, nextDemoTime, rouletteScenarios, skipDemo, viewRouletteDemo } from '../../dev/preview-data/roulette-demo';
import type { RouletteScenario } from '../../dev/preview-data/roulette-demo';
import { RouletteMatch } from '../../game/roulette/ui/Game';

function clock() {
  return Math.floor(performance.timeOrigin + performance.now());
}

export default function RoulettePreview({ backHref }: { backHref: string }) {
  const [session, setSession] = useState(() => ({
    scene: 0, demo: createRouletteDemo('chips', clock(), false),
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
    preview={{ scene, backHref, controls: <section className="roulette-card roulette-preview-controls" aria-label="デモ操作">
      <h2>開発用プレビュー</h2>
      <div className="roulette-inline">
        <label>シナリオ <select value={scenario} onChange={event => {
          const choice = rouletteScenarios.find(item => item.id === event.target.value);
          if (choice) reset(choice.id, false);
        }}>
          {rouletteScenarios.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select></label>
        <button className="roulette-primary" type="button" onClick={() => reset(scenario, true)}>再生</button>
        <button type="button" onClick={() => reset(scenario, false)}>リセット</button>
        {due !== null && scenario !== 'chips' && <button type="button"
          onClick={() => setSession(current => current.demo === demo
            ? { ...current, demo: skipDemo(demo, clock()) } : current)}>次の段階へ</button>}
        <output aria-live="polite">{demo.running ? '再生中' : '停止中'}</output>
      </div>
    </section> }} />;
}
