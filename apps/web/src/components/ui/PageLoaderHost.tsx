import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePageLoaderLabel, usePageLoaderWanted } from '../../lib/motion/pageLoader';

/** A wait shorter than this shows nothing at all, so quick pages never flash a loader. */
const SHOW_AFTER_MS = 250;
/** A hand-over from one asker to the next can leave a moment with nobody asking: the loader stays through it. */
const BRIDGE_MS = 60;
/** Once seen it stays long enough not to flash. */
const LEAST_MS = 500;
/** How long the loader takes to leave (see .pm-leave in the styles). */
const LEAVE_MS = 180;
const BEAT = 'M4 60h62l13-15 11 15h18l13-48 22 92 20-70 13 26h20l14-14 12 14h34';

/** The one page loader, in the middle of the window. It fades in only when there is a real wait, and fades away when the page is ready. */
export function PageLoaderHost() {
  const wanted = usePageLoaderWanted();
  const label = usePageLoaderLabel();
  const [phase, setPhase] = useState<'off' | 'on' | 'leaving'>('off');

  const shownAt = useRef(0);
  useEffect(() => {
    if (wanted) {
      if (phase === 'on') return;
      const t = window.setTimeout(() => { shownAt.current = performance.now(); setPhase('on'); }, phase === 'leaving' ? 0 : SHOW_AFTER_MS);
      return () => window.clearTimeout(t);
    }
    if (phase === 'off') return;
    const t = window.setTimeout(() => setPhase(phase === 'on' ? 'leaving' : 'off'), phase === 'on' ? Math.max(BRIDGE_MS, LEAST_MS - (performance.now() - shownAt.current)) : LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [wanted, phase]);

  // the small loaders inside a page stay quiet while this one is up (a class, which costs the browser far less than looking for it)
  useEffect(() => {
    document.body.classList.toggle('pm-waiting', phase !== 'off');
    return () => document.body.classList.remove('pm-waiting');
  }, [phase]);

  if (phase === 'off') return null;
  return createPortal(
    <div id="loader" className={phase === 'leaving' ? 'pm-leave' : ''} style={document.getElementById('boot-splash') ? { animation: 'none' } : undefined} role="status" aria-live="polite" aria-label={label ?? 'Loading'}>
      <svg viewBox="0 0 260 120" aria-hidden="true"><path className="base" d={BEAT} /><path className="run" pathLength={100} d={BEAT} /></svg>
      {label && <p className="pm-label">{label}</p>}
    </div>,
    document.body,
  );
}
