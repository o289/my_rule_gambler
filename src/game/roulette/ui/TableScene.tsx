import { useEffect, useRef, useState } from 'react';
import type { RouletteView } from './match-view';
import type { TableFrame } from './table-scene';
import { makeTableScene } from './table-scene';

export default function TableScene({ view, now }: { view: RouletteView; now: () => number }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const frame = useRef<TableFrame>({ view, now });
  frame.current = { view, now };

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    let closed = false;
    let stop: (() => void) | undefined;
    makeTableScene(host, () => frame.current).then(dispose => {
      if (closed) dispose();
      else stop = dispose;
    }).catch(() => {
      if (!closed) setFailed(true);
    });
    return () => { closed = true; stop?.(); };
  }, []);

  return <div className="roulette-scene" data-phase={view.phase}>
    <div className="roulette-canvas" ref={container} aria-hidden="true" />
    {failed && <p className="roulette-scene-status" role="status">この端末では3D表示を利用できません。</p>}
    {view.outcome !== null && <output className="roulette-wheel-result" aria-label="出目">{view.outcome}</output>}
  </div>;
}
