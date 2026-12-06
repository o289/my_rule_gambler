import { useEffect, useRef } from 'react';
import type { RouletteView } from './match-view';
import type { TableFrame } from './table-scene';
import { makeTableScene } from './table-scene';

export default function TableScene({ view, now, onUnavailable }: {
  view: RouletteView;
  now: () => number;
  onUnavailable: (value: boolean) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<TableFrame>({ view, now });
  frame.current = { view, now };

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    onUnavailable(false);
    let closed = false;
    let stop: (() => void) | undefined;
    makeTableScene(host, () => frame.current).then(dispose => {
      if (closed) dispose();
      else stop = dispose;
    }).catch(() => {
      if (!closed) onUnavailable(true);
    });
    return () => { closed = true; stop?.(); };
  }, [onUnavailable]);

  return <div className="roulette-scene" aria-hidden="true">
    <div className="roulette-canvas" ref={container} />
  </div>;
}
