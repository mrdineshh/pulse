import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from '../lib/toast/toast-store';
import { useLocation } from 'react-router-dom';

/** The name of the main script file in a page's HTML, such as /assets/index-AbC123.js (it changes with every new version). */
const MAIN_SCRIPT = /\/assets\/index-[^"'\s]+\.js/;

/**
 * A tab that was opened before an update keeps running the old version until it is reloaded. This notices when a newer version has been
 * published (when the person comes back to the tab, and every few minutes) and offers a one-click refresh, so nobody keeps working on
 * old screens without knowing.
 */
export function NewVersionBanner() {
  const [stale, setStale] = useState(false);
  const { pathname } = useLocation();
  const staleOn = useRef<string | null>(null);

  // Old screen code can break against a newer server. Once a newer version is known, the next change of page loads it: nothing typed is
  // lost, because the person is leaving the page anyway.
  useEffect(() => {
    if (!stale) return;
    if (staleOn.current === null) staleOn.current = pathname;
    else if (staleOn.current !== pathname) window.location.reload();
  }, [stale, pathname]);

  useEffect(() => {
    const running = [...document.scripts].map((s) => s.src).find((src) => MAIN_SCRIPT.test(src));
    if (!running) return; // development: no versioned file
    const current = running.match(MAIN_SCRIPT)![0];
    const check = async () => {
      try {
        const res = await fetch('/index.html', { cache: 'no-store' });
        const latest = (await res.text()).match(MAIN_SCRIPT)?.[0];
        if (latest && latest !== current) setStale(true);
      } catch {
        /* offline: try again later */
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, 5 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!stale) return;
    toast.show({ id: 'new-version', message: 'A new version of Pulse is ready.', icon: RefreshCw, ms: 0, fixed: true, action: { label: 'Refresh', run: () => window.location.reload() } });
    return () => toast.dismiss('new-version');
  }, [stale]);

  return null;
}
