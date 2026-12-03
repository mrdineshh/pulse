import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

const THEME_KEY = 'taskapp.theme';
/** The dark theme is switched off for now (the light theme only). Set this to true to bring the button and the dark theme back; its styles are all still in the code. */
export const DARK_THEME_ENABLED = false;
export type ThemePreference = 'light' | 'dark' | 'system';

function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (!DARK_THEME_ENABLED) return 'light';
  if (pref === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return pref;
}

const setDarkClass = (dark: boolean) => document.documentElement.classList.toggle('dark', dark);

/**
 * Runs a theme change as one smooth cross-fade. The browser takes a picture of the screen BEFORE anything changes, then the whole change
 * (the stored choice, the page re-drawing, the dark class) happens in one step underneath, and the picture fades into the new screen. Nothing
 * is half changed while it fades, so there is no flicker. Browsers without that feature fade the colours instead; people who asked their
 * computer for less motion get an instant change.
 */
function withFade(change: () => void) {
  const root = document.documentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (reduce) { change(); return; }
  if (typeof doc.startViewTransition === 'function') { doc.startViewTransition(change); return; }
  root.classList.add('theme-anim');
  change();
  window.setTimeout(() => root.classList.remove('theme-anim'), 650);
}

/** Light, dark, or follow the computer. The class is also set by index.html before React starts, so there is no flash. */
export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => (localStorage.getItem(THEME_KEY) as ThemePreference | null) ?? 'light');

  // the first paint and any change that did not come from the button (it is a no-op when the class already matches)
  useEffect(() => {
    const dark = resolveTheme(preference) === 'dark';
    if (document.documentElement.classList.contains('dark') !== dark) setDarkClass(dark);
    if (preference !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => withFade(() => setDarkClass(resolveTheme('system') === 'dark'));
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, [preference]);

  const setTheme = useCallback((next: ThemePreference) => {
    withFade(() => {
      localStorage.setItem(THEME_KEY, next);
      // draw the page for the new choice right now, inside the fade, so the picture of the old screen is taken before any of it changed
      flushSync(() => setPreference(next));
      setDarkClass(resolveTheme(next) === 'dark');
    });
  }, []);

  return { theme: resolveTheme(preference), preference, setTheme };
}
