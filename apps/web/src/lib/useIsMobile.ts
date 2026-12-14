import { useSyncExternalStore } from 'react';

/**
 * The one definition of "a phone-sized screen". The CSS in styles/mobile.css uses the same number (767px), so what the code swaps and what the
 * style sheet reshapes always change at the same moment. Tablets in portrait and up get the desktop layout.
 */
export const MOBILE_MAX_WIDTH = 767;
const QUERY = `(max-width: ${MOBILE_MAX_WIDTH}px)`;

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
