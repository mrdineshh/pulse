import { useEffect, useRef, type ReactNode } from 'react';
import { calm } from '../../lib/motion/pulse';

/** A row shown as a carousel with depth: the card in the middle stands in front, its neighbours fall back. */
export function Deck({ className, children }: { className: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const step = () => ((row.current?.firstElementChild as HTMLElement | null)?.offsetWidth ?? 240) + 12;

  const depth = () => {
    const el = row.current;
    if (!el) return;
    const mid = el.scrollLeft + el.clientWidth / 2;
    for (const c of el.children as HTMLCollectionOf<HTMLElement>) {
      const d = Math.max(-1.6, Math.min(1.6, (c.offsetLeft + c.offsetWidth / 2 - mid) / c.offsetWidth));
      c.style.transform = calm() ? '' : `perspective(900px) rotateY(${-d * 14}deg) scale(${1 - Math.min(1, Math.abs(d)) * 0.12})`;
      c.style.opacity = String(1 - Math.min(0.45, Math.abs(d) * 0.28));
      c.classList.toggle('front', Math.abs(d) < 0.5);
    }
  };

  const count = row.current?.children.length;
  // opens on the second or third card, so there is depth on both sides
  useEffect(() => {
    const el = row.current;
    if (el) { el.scrollLeft = step() * Math.min(2, Math.floor((el.children.length - 1) / 2)); depth(); }
  }, [count]);
  useEffect(() => { depth(); });

  const go = (by: number) => row.current?.scrollBy({ left: by * step(), behavior: calm() ? 'instant' : 'smooth' });

  return (
    <div className="deckwrap">
      <div className={`${className} deck`} ref={row} onScroll={() => requestAnimationFrame(depth)}>{children}</div>
      <button type="button" className="deckgo" data-go="-1" aria-label="Previous" onClick={() => go(-1)}>‹</button>
      <button type="button" className="deckgo" data-go="1" aria-label="Next" onClick={() => go(1)}>›</button>
    </div>
  );
}
