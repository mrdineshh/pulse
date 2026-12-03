import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { PulseMark } from '../PulseLogo';
import { usePageLoaderLabel, usePageLoaderWanted } from '../../lib/motion/pageLoader';

/** A wait shorter than this shows nothing at all, so quick pages never flash a loader. */
const SHOW_AFTER_MS = 260;
/** A hand-over from one asker to the next can leave a moment with nobody asking: the loader stays through it. */
const BRIDGE_MS = 60;
/** How long the loader takes to leave (see .pm-leave in the styles). */
const LEAVE_MS = 120;

/** The one page loader, in the middle of the window. It fades in only when there is a real wait, and fades away when the page is ready. */
export function PageLoaderHost() {
  const wanted = usePageLoaderWanted();
  const label = usePageLoaderLabel();
  const [phase, setPhase] = useState<'off' | 'on' | 'leaving'>('off');

  useEffect(() => {
    if (wanted) {
      if (phase === 'on') return;
      const t = window.setTimeout(() => setPhase('on'), phase === 'leaving' ? 0 : SHOW_AFTER_MS);
      return () => window.clearTimeout(t);
    }
    if (phase === 'off') return;
    const t = window.setTimeout(() => setPhase(phase === 'on' ? 'leaving' : 'off'), phase === 'on' ? BRIDGE_MS : LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [wanted, phase]);

  // the small loaders inside a page stay quiet while this one is up (a class, which costs the browser far less than looking for it)
  useEffect(() => {
    document.body.classList.toggle('pm-waiting', phase !== 'off');
    return () => document.body.classList.remove('pm-waiting');
  }, [phase]);

  if (phase === 'off') return null;
  // while the start screen is still there it shows the same mark in the same spot, so this one takes over without growing in again
  return createPortal(
    <div className={`pm-window ${phase === 'leaving' ? 'pm-leave' : document.getElementById('boot-splash') ? 'pm-now' : ''}`} role="status" aria-live="polite" aria-label={label ?? 'Loading'}>
      <PulseMark size={104} />
      {label && <p className="pm-label">{label}</p>}
    </div>,
    document.body,
  );
}
