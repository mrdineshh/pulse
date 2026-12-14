import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { PulseMark } from './PulseLogo';
import { hideBootSplash } from '../lib/bootSplash';
import { usePageLoader } from '../lib/motion/pageLoader';

/**
 * While the app is starting, the still logo from index.html is on screen. If the start takes unusually long, say so and offer a way
 * out, instead of leaving the logo (and then an empty page) for ever.
 */
export function StartingUp({ after = 7000 }: { after?: number }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => { setSlow(true); hideBootSplash(); }, after);
    return () => window.clearTimeout(t);
  }, [after]);
  if (!slow) return null;
  // the mark stays exactly where (and as big as) the loader was, so nothing jumps: only the message and the button are added under it
  return (
    <div className="fixed inset-0 z-[9000]" style={{ background: '#f3f5fa' /* the colour of the start screen in index.html, so the background does not flash */ }} role="status">
      <div className="absolute inset-0 flex items-center justify-center"><PulseMark size={104} /></div>
      <div className="absolute inset-x-0 flex flex-col items-center gap-3 px-6 text-center" style={{ top: 'calc(50% + 72px)' }}>
        <div>
          <p className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Pulse is taking longer than usual to start</p>
          <p className="mt-1 max-w-sm text-sm" style={{ color: 'var(--text-muted)' }}>Still connecting. It retries by itself.</p>
        </div>
        <button type="button" className="btn-primary gap-2" onClick={() => window.location.reload()}><RefreshCw className="h-4 w-4" /> Reload</button>
      </div>
    </div>
  );
}

/** The sign-in could not be restored because the server could not be reached (not because the person was signed out). */
export function ConnectionProblem({ onRetry }: { onRetry: () => void }) {
  useEffect(() => { hideBootSplash(); }, []);
  return (
    <div className="fixed inset-0 z-[9000] flex flex-col items-center justify-center gap-4 p-6 text-center" style={{ background: 'var(--neu-bg)' }} role="alert">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: 'color-mix(in srgb, rgb(16,102,240) 30%, var(--surface))', color: 'var(--t-blue)' }}><AlertTriangle className="h-7 w-7" /></div>
      <div>
        <p className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>Cannot reach Pulse right now</p>
        <p className="mt-1 max-w-sm text-sm" style={{ color: 'var(--text-muted)' }}>Nothing is lost. Try again in a moment.</p>
      </div>
      <button type="button" className="btn-primary gap-2" onClick={onRetry}><RefreshCw className="h-4 w-4" /> Try again</button>
    </div>
  );
}

/** For a page whose code is still arriving: the page loader in the middle of the window, and a way out if it never comes. */
export function PageLoading() {
  const [late, setLate] = useState(false);
  usePageLoader(true);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), 12000);
    return () => window.clearTimeout(t);
  }, []);
  if (!late) return null;
  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-end gap-3 pb-10">
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>This is taking longer than usual.</p>
      <button type="button" className="btn-neu !text-xs gap-1.5" onClick={() => window.location.reload()}><RefreshCw className="h-3.5 w-3.5" /> Reload</button>
    </div>
  );
}
