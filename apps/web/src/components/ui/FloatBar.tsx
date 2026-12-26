import { useEffect, type ReactNode } from 'react';
import { Portal } from './Portal';

/** The floating bar for picked rows: their names in a small pile, how many, what can be done with them, and Clear. */
export function FloatBar({ names, count, onClear, children }: { names: string[]; count: number; onClear: () => void; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.classList.add('floating');
    return () => document.documentElement.classList.remove('floating');
  }, []);
  const top = names.slice(-3);
  return (
    <Portal>
      <div id="floatbar">
        <span className="pile" aria-hidden="true">{top.map((t, i) => <i key={`${t}${i}`} style={{ ['--d' as string]: top.length - 1 - i }}>{t}</i>)}</span>
        <b aria-live="polite">{count} selected</b>
        {children}
        <button type="button" className="btn small" onClick={onClear}>Clear</button>
      </div>
    </Portal>
  );
}
