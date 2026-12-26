import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { calm } from '../../lib/motion/pulse';

/**
 * A long list shown a page at a time: the rows slide out one way and the next ones slide in from the other.
 * Returns the rows to show, the box to put them in, and the ‹ 1 to 15 of 68 › bar (null when one page holds everything).
 */
export function useFlow<T>(items: T[], size: number, resetKey: string) {
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const from = useRef(0);
  const busy = useRef(false);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(at, pages - 1);

  useEffect(() => { setAt(0); if (box.current) box.current.style.minHeight = ''; }, [resetKey]);

  // a shorter last page keeps the height of a full one
  const hold = () => { const el = box.current; if (el && el.offsetHeight > parseFloat(el.style.minHeight || '0')) el.style.minHeight = `${el.offsetHeight}px`; };

  const rows = () => [...(box.current?.children ?? [])].filter((c) => !c.matches('.cols-head, .th')) as HTMLElement[];

  useLayoutEffect(() => {
    const el = box.current, by = from.current;
    if (!el) return;
    if (pages < 2) el.style.minHeight = '';
    if (!by) return;
    from.current = 0;
    const incoming = rows().map((c, i) => c.animate([{ translate: `${60 * by}px 0`, opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 280, delay: i * 18, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'backwards' }));
    void Promise.all(incoming.map((a) => a.finished)).catch(() => {}).then(() => { busy.current = false; });
  }, [page, pages]);

  const turn = (by: number) => {
    if (busy.current) return;
    hold();
    if (calm()) { setAt(page + by); return; }
    busy.current = true;
    const out = rows().map((c) => c.animate([{ translate: '0 0', opacity: 1 }, { translate: `${-60 * by}px 0`, opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' }));
    void Promise.all(out.map((a) => a.finished)).catch(() => {}).then(() => {
      from.current = by;
      setAt(page + by);
      out.forEach((a) => a.cancel());
    });
  };

  const bar = pages < 2 ? null : (
    <div className="flow">
      <button type="button" className="flowgo" disabled={page === 0} onClick={() => turn(-1)} aria-label="Previous">‹</button>
      <span className="small muted" aria-live="polite">{page * size + 1} to {Math.min(items.length, (page + 1) * size)} of {items.length}</span>
      <button type="button" className="flowgo" disabled={page === pages - 1} onClick={() => turn(1)} aria-label="Next">›</button>
    </div>
  );

  /** Jump straight to a page. */
  const go = (n: number) => setAt(Math.max(0, Math.min(pages - 1, n)));

  return { shown: items.slice(page * size, (page + 1) * size), box, bar, go };
}

/** The same paging for a list built inside a loop: the box, its page of items and the ‹ › bar. */
export function Flow<T>({ items, size, className, resetKey = '', inside, follow, children }: { items: T[]; size: number; className: string; resetKey?: string; inside?: ReactNode; follow?: boolean; children: (item: T, at: number) => ReactNode }) {
  const { shown, box, bar, go } = useFlow(items, size, resetKey);
  const had = useRef(items.length);
  // `follow`: something just added at the end is shown, not left on a later page
  useEffect(() => { if (follow && had.current && items.length > had.current) go(Infinity); had.current = items.length; }, [items.length]);
  return (
    <>
      <div className={className} ref={box}>{shown.map(children)}{inside}</div>
      {bar}
    </>
  );
}
