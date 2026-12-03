import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useLocation, useNavigationType } from 'react-router-dom';
import { usePageLoader } from '../../lib/motion/pageLoader';
import { enterPage, watchChanges, type Direction } from '../../lib/motion/enterPage';

/** A page is shown after this long even if something is still on the way, so a slow or failing request can never hide it for ever. */
const LONGEST_WAIT_MS = 9000;
/** Quiet for this long after the last piece arrived means the page is complete (one request can start the next). */
const SETTLE_MS = 100;
/** Long enough for a page to have asked for its data after it is first drawn. */
const FIRST_LOOK_MS = 50;

/** Requests of the frame around every page: the bell, pictures, badges and notices. A page does not wait for them. */
function isFrameQuery(key: readonly unknown[], pathname: string): boolean {
  const [first, second] = key;
  if (first === 'notifications') return !pathname.startsWith('/notifications');
  if (first === 'requests-inbox') return !pathname.startsWith('/settings');
  if (first === 'dashboards') return second === 'review-queue';
  return first === 'notification-preferences' || first === 'avatars' || first === 'whats-new' || first === 'collaborator-invites';
}

interface Stage {
  /** Has the page arrived? */
  ready: boolean;
  /** Keep the page waiting (something in it is still loading that is not a data request). Returns the release. */
  hold: () => () => void;
}

const StageContext = createContext<Stage | null>(null);
export const useStage = () => useContext(StageContext);

/**
 * The stage a page is put on. When the page changes, the new one is prepared out of sight while the loader waits in the middle of the
 * window: empty cards, zeros and half drawn tables are never seen. Once its data has arrived it comes in, container by container.
 * Later refreshes of a page that is already showing never hide it.
 *
 * A stage inside another (the pages of the admin area, beside their menu) only acts once the outer one has arrived.
 */
export function PageStage({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const outer = useStage();
  const outerWaiting = !!outer && !outer.ready;
  const [shownKey, setShownKey] = useState<string | null>(null);
  const [holds, setHolds] = useState(0);
  const ready = shownKey === pageKey;
  // requests that have nothing to show yet; a refresh of something already on screen does not count
  // (what the top bar and the menu fetch for themselves never holds a page back)
  const { pathname } = useLocation();
  const arriving = useIsFetching({ predicate: (q) => q.state.status === 'pending' && !isFrameQuery(q.queryKey, pathname) });

  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, []);

  // which way the person is moving, for the direction the page comes from
  const how = useNavigationType();
  const previous = useRef(pathname);
  const direction = useRef<Direction>('same');
  useLayoutEffect(() => {
    const from = previous.current;
    if (from === pathname) { direction.current = how === 'POP' ? 'back' : 'same'; return; }
    direction.current = how === 'POP' || from.startsWith(`${pathname}/`) ? 'back' : pathname.startsWith(`${from}/`) || pathname.split('/').length > from.split('/').length ? 'deeper' : 'same';
    previous.current = pathname;
  }, [pageKey, pathname, how]);

  const waited = useRef(false);
  useEffect(() => { waited.current = false; }, [pageKey]);
  useEffect(() => {
    if (ready) return;
    // the outer stage brings everything in together
    if (outerWaiting) { setShownKey(pageKey); return; }
    if (arriving > 0 || holds > 0) { waited.current = true; return; }
    const t = window.setTimeout(() => setShownKey(pageKey), waited.current ? SETTLE_MS : FIRST_LOOK_MS);
    return () => window.clearTimeout(t);
  }, [ready, outerWaiting, arriving, holds, pageKey]);
  useEffect(() => {
    if (ready) return;
    const t = window.setTimeout(() => setShownKey(pageKey), LONGEST_WAIT_MS);
    return () => window.clearTimeout(t);
  }, [ready, pageKey]);

  usePageLoader(!ready && !outerWaiting);

  const ref = useRef<HTMLDivElement>(null);
  const cameWithOuter = useRef(false);
  if (outerWaiting) cameWithOuter.current = true;
  useLayoutEffect(() => {
    if (!ready || outerWaiting || !ref.current) return;
    if (cameWithOuter.current) cameWithOuter.current = false;
    else enterPage(ref.current, direction.current);
    return watchChanges(ref.current);
  }, [ready, outerWaiting, pageKey]);

  return (
    <StageContext.Provider value={outerWaiting ? outer : { ready, hold }}>
      <div ref={ref} className={`page-stage ${ready ? 'is-ready' : 'is-waiting'}`} aria-busy={!ready}>
        {children}
      </div>
    </StageContext.Provider>
  );
}
